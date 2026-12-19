/**
 * What sets the office's follow-up work off, and the switches each waits for
 * (apps/web/lib/office/README.md, "Triggers"):
 *
 *   - a shared event_note or test_report clears (pipeline.ts reviewPhase):
 *     thesis checks for the members watching its tickers. Event driven, so
 *     they may run while OFFICE_SCHEDULES is off, but then only for documents
 *     a member asked for (a `requested` job); they are user-layer jobs, so
 *     they count against the user cap like any other.
 *   - a test_report clears (the end of research, then quant): a Twin round
 *     for each member whose paper portfolio holds its tickers, once a member
 *     a day, only while Falcon Duo is on (OFFICE_TWIN, or its settings'
 *     master switch) and event rounds are switched on (and, with schedules
 *     off, again only for member-asked documents). The kinds that do this
 *     are Duo's settings (schedule.eventTriggerKinds, test_report by
 *     default).
 *   - the Twin's schedule (enqueueTwinSchedule, from the scheduled function,
 *     OFFICE_SCHEDULES on and Duo on): a build round for every book not
 *     built yet, on a session day from 10:00 New York until half an hour
 *     before the close; the weekly review of every built book on the week's
 *     Wednesday session (Thursday when Wednesday is a holiday) from 11:00
 *     until half an hour before the close. Those times are the defaults of
 *     Duo's settings (duo-config.ts schedule). Quotes are live then, so the
 *     fills pass the 20-minute check.
 *   - the news classifier marks a story high impact (cli/news-classify.ts
 *     live): an alert job, only while OFFICE_SCHEDULES is on (with no
 *     runner draining the queue the jobs would only pile up) and only when
 *     a member holds one of its tickers.
 *   - the morning notes (dueMorningMembers, enqueueDueMorningNotes): the
 *     scheduled function apps/web/netlify/functions/office-schedule.mts, which
 *     returns at once while OFFICE_SCHEDULES is off.
 *
 * Nothing here throws into its caller's work: a trigger that fails is
 * logged (no member data) and the document or label stands.
 */

import { closeMinutes, nyClock } from "../../fund/schedule.ts";
import { addDays, isNyseSession } from "../../study/abnormal.ts";
import { estimateTwinBuildUsd, estimateTwinRoundUsd, twinPricing, type OfficeConfig } from "../budget.ts";
import type { Db } from "../db.ts";
import { DEFAULT_DUO_CONFIG, DUO_DOC_KINDS, duoMasterOn, loadDuoConfig, type DuoConfig } from "../duo-config.ts";
import { cleanTickers, jobDedupeKey, nyDay } from "../keys.ts";
import { enqueueJob } from "../queue.ts";
import type { Job, OfficeDoc } from "../types.ts";
import { enqueueStoryAlert } from "./alert.ts";
import { enqueueMorningNote } from "./morning.ts";
import { holdersOf, localDay, noteSettingsOf, zonedInstant, type NoteSettings } from "./notes.ts";
import { enqueueThesisChecks, WATCHED_KINDS } from "./thesis.ts";

type Counts = { queued: number; existing: number; refused: number };
const zero = (): Counts => ({ queued: 0, existing: 0, refused: 0 });

const log = (what: string, err: unknown) => console.warn("[office/triggers]", what, err instanceof Error ? err.message.slice(0, 200) : "failed");

/** Whether follow-ups of a document may be queued: always with schedules on; with them off only for a member-asked job's document. Pure. */
export function followUpsAllowed(job: Pick<Job, "layer"> | null, config: Pick<OfficeConfig, "schedulesOn">): boolean {
  return config.schedulesOn || job?.layer === "requested";
}

/** Members with Falcon Duo on (started, not paused) whose paper portfolio holds any of the tickers. */
export async function twinHoldersOf(db: Db, tickers: readonly string[]): Promise<string[]> {
  const list = cleanTickers(tickers);
  if (!list.length) return [];
  const r = await db.query<{ user_id: string }>(
    `select b.user_id::text as user_id from public.twin_books b
      where b.status = 'active' and b.enabled_at is not null
        and exists (select 1 from jsonb_array_elements(b.positions) e where upper(e->>'ticker') = any($1::text[]) and (e->>'shares')::numeric > 0)`,
    [list],
  );
  return r.rows.map((x) => x.user_id);
}

const hm = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const weekdayOf = (ymd: string) => new Date(`${ymd}T12:00:00Z`).getUTCDay();

/**
 * Whether `ymd` (a session day) is a weekly review day: one of the review
 * weekdays, or, with `nextDayOnHoliday`, the first session day after a
 * review weekday that had no session (a holiday or a weekend). Pure.
 */
export function isTwinReviewDay(ymd: string, s: Pick<DuoConfig["schedule"], "reviewWeekdays" | "reviewNextDayOnHoliday">): boolean {
  if (s.reviewWeekdays.includes(weekdayOf(ymd))) return true;
  if (!s.reviewNextDayOnHoliday) return false;
  for (let i = 1, d = addDays(ymd, -1); i <= 7 && !isNyseSession(d); i++, d = addDays(d, -1)) if (s.reviewWeekdays.includes(weekdayOf(d))) return true;
  return false;
}

/** What the Twin's schedule queues at an instant, by Duo's settings (`schedule`; the defaults: builds on any session day from 10:00 New York to half an hour before the close, the weekly review on Wednesday's session, or Thursday's after a Wednesday holiday, from 11:00). Pure. */
export function twinScheduleDue(nowMs: number, schedule: DuoConfig["schedule"] = DEFAULT_DUO_CONFIG.schedule): { build: boolean; review: boolean } {
  const { ymd, minutes } = nyClock(nowMs);
  if (!isNyseSession(ymd)) return { build: false, review: false };
  const until = closeMinutes(ymd) - schedule.endBeforeCloseMin;
  const build = minutes >= hm(schedule.buildStart) && minutes < until;
  return { build, review: isTwinReviewDay(ymd, schedule) && minutes >= hm(schedule.reviewStart) && minutes < until };
}

/**
 * The Twin's scheduled rounds (the scheduled function, every 10 minutes):
 * a build job for every book with Duo on (started by its member, not
 * paused) not built yet and a weekly review job for every built one, when due (twinScheduleDue). One job a member a day
 * each (the key carries the day); a book that already had a round today
 * ends its job without a model call. Nothing while OFFICE_SCHEDULES is off
 * or Duo is off (duoMasterOn over OFFICE_TWIN); builds and reviews each
 * wait for their switch in Duo's settings (`duo`, loaded when absent).
 * Never throws.
 */
export async function enqueueTwinSchedule(db: Db, config: OfficeConfig, nowMs = Date.now(), duoIn?: DuoConfig): Promise<Counts & { builds: number; reviews: number }> {
  const out = { ...zero(), builds: 0, reviews: 0 };
  if (!config.schedulesOn) return out;
  const duo = duoIn ?? (await loadDuoConfig(db)).config;
  if (!duoMasterOn(duo, config.twinOn)) return out;
  const when = twinScheduleDue(nowMs, duo.schedule);
  const due = { build: when.build && duo.switches.builds, review: when.review && duo.switches.weeklyReview };
  if (!due.build && !due.review) return out;
  const pricing = twinPricing(duo);
  const day = nyDay(nowMs);
  try {
    const r = await db.query<{ user_id: string; built: boolean }>(
      `select b.user_id::text as user_id, b.built_at is not null as built from public.twin_books b
        where b.status = 'active' and b.enabled_at is not null and b.last_round_day is distinct from $1::date
        order by b.created_at limit 500`,
      [day],
    );
    for (const b of r.rows) {
      const build = !b.built;
      if (build ? !due.build : !due.review) continue;
      const eventRef = build ? "twin:build" : "twin:weekly";
      try {
        const e = await enqueueJob(
          db,
          { queue: "twin", source: "schedule", layer: "user", userId: b.user_id, tickers: [], eventRef, day, payload: { mode: build ? "build" : "review" } },
          { config, nowMs, duo, estimateUsd: build ? estimateTwinBuildUsd(pricing) : estimateTwinRoundUsd(pricing) },
        );
        out[e.outcome]++;
        if (e.outcome === "queued") build ? out.builds++ : out.reviews++;
      } catch (err) {
        log("twin schedule", err);
      }
    }
  } catch (err) {
    log("twin schedule", err);
  }
  return out;
}

/** Queues one Twin round per holder (one a member a day: the key leaves the document out); nothing while Duo or its event rounds are off (`duo`, loaded when absent). */
export async function enqueueTwinRounds(db: Db, doc: Pick<OfficeDoc, "id" | "tickers">, config: OfficeConfig, nowMs = Date.now(), duoIn?: DuoConfig): Promise<Counts> {
  const out = zero();
  const duo = duoIn ?? (await loadDuoConfig(db)).config;
  if (!duoMasterOn(duo, config.twinOn) || !duo.switches.eventRounds) return out;
  const estimateUsd = estimateTwinRoundUsd(twinPricing(duo));
  const day = nyDay(nowMs);
  for (const userId of await twinHoldersOf(db, doc.tickers)) {
    const dedupeKey = jobDedupeKey({ queue: "twin", layer: "user", userId, tickers: [], eventRef: null, day, question: null });
    const e = await enqueueJob(db, { queue: "twin", source: "alert", layer: "user", userId, tickers: cleanTickers(doc.tickers), eventRef: doc.id, day, dedupeKey }, { config, nowMs, duo, estimateUsd });
    out[e.outcome]++;
  }
  return out;
}

/**
 * After a shared document cleared: thesis checks (event_note, test_report)
 * and Twin rounds (the kinds in Duo's schedule.eventTriggerKinds, test_report
 * by default). `job` is the job that wrote it. Safe to call again (the queue
 * dedupes). Never throws.
 */
export async function afterDocCleared(db: Db, doc: Pick<OfficeDoc, "id" | "kind" | "scope" | "status" | "tickers">, job: Pick<Job, "layer"> | null, config: OfficeConfig, duoIn?: DuoConfig): Promise<{ thesis: Counts; twin: Counts }> {
  const out = { thesis: zero(), twin: zero() };
  if (doc.scope !== "shared" || doc.status !== "cleared") return out;
  const thesisKind = (WATCHED_KINDS as readonly string[]).includes(doc.kind);
  if (!thesisKind && !(DUO_DOC_KINDS as readonly string[]).includes(doc.kind)) return out;
  if (!followUpsAllowed(job, config)) return out;
  if (thesisKind) {
    try {
      out.thesis = await enqueueThesisChecks(db, doc, config);
    } catch (err) {
      log("thesis checks", err);
    }
  }
  try {
    const duo = duoIn ?? (await loadDuoConfig(db)).config;
    if (duo.schedule.eventTriggerKinds.includes(doc.kind) && duoMasterOn(duo, config.twinOn)) out.twin = await enqueueTwinRounds(db, doc, config, Date.now(), duo);
  } catch (err) {
    log("twin rounds", err);
  }
  return out;
}

/**
 * Alert jobs for stories the classifier just marked high impact: nothing
 * while OFFICE_SCHEDULES is off, and only stories on a ticker some member
 * holds (an alert job for nobody would still reserve its estimate). Never
 * throws.
 */
export async function queueStoryAlerts(db: Db, stories: readonly { storyId: string; tickers: readonly string[] }[], config: OfficeConfig): Promise<{ queued: number; existing: number; refused: number; skipped: number }> {
  const out = { queued: 0, existing: 0, refused: 0, skipped: 0 };
  if (!config.schedulesOn || !stories.length) return out;
  try {
    const held = new Set((await holdersOf(db, [...new Set(stories.flatMap((s) => cleanTickers(s.tickers)))])).map((h) => h.ticker));
    for (const s of stories) {
      if (!cleanTickers(s.tickers).some((t) => held.has(t))) {
        out.skipped++;
        continue;
      }
      const e = await enqueueStoryAlert(db, s.storyId, config);
      if (e.outcome === "skipped") out.skipped++;
      else out[e.outcome]++;
    }
  } catch (err) {
    log("story alerts", err);
  }
  return out;
}

/* ------------------------------------------------------------------ the morning schedule */

/** How long before a member's chosen time their note is queued, and how late a missed run still queues it. */
export const MORNING_LEAD_MS = 30 * 60_000;
export const MORNING_LATE_MS = 3 * 3_600_000;

/** Whether a member's morning note is due at `nowMs`: from MORNING_LEAD_MS before their time, on their local date, until MORNING_LATE_MS after it. Pure. */
export function morningDue(nowMs: number, s: Pick<NoteSettings, "morningNote" | "timeZone">): boolean {
  // The coming time, or one that passed late in the evening before midnight.
  const days = new Set([localDay(nowMs + MORNING_LEAD_MS, s.timeZone), localDay(nowMs - MORNING_LATE_MS, s.timeZone)]);
  return [...days].some((day) => {
    const at = zonedInstant(day, s.morningNote, s.timeZone);
    return nowMs >= at - MORNING_LEAD_MS && nowMs < at + MORNING_LATE_MS;
  });
}

/** Members a morning note is for (stored holdings or an active thesis) whose note is due now. */
export async function dueMorningMembers(db: Db, nowMs = Date.now(), limit = 500): Promise<string[]> {
  const r = await db.query<{ id: string; meta: Record<string, unknown> | null }>(
    `select u.id::text as id, u.raw_user_meta_data as meta from auth.users u
      where exists (select 1 from public.portfolio_positions p where p.user_id = u.id)
         or exists (select 1 from public.user_theses t where t.user_id = u.id and t.status = 'active')
      order by u.created_at limit $1`,
    [limit],
  );
  return r.rows.filter((x) => morningDue(nowMs, noteSettingsOf(x.meta ?? {}))).map((x) => x.id);
}

/** Queues today's note for every member it is due for (scheduled source: refused while OFFICE_SCHEDULES is off; the queue dedupes a member's day). */
export async function enqueueDueMorningNotes(db: Db, config: OfficeConfig, nowMs = Date.now()): Promise<Counts & { due: number }> {
  const out = { ...zero(), due: 0 };
  if (!config.schedulesOn) return out;
  const due = await dueMorningMembers(db, nowMs);
  out.due = due.length;
  for (const userId of due) {
    try {
      const e = await enqueueMorningNote(db, userId, config, { source: "schedule" });
      out[e.outcome]++;
    } catch (err) {
      log("morning note", err);
    }
  }
  return out;
}
