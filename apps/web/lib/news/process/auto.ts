/**
 * News processing, automatic: every story classified after the cutover with
 * high impact is processed once, without a click (AUTO_IMPACTS). Mid impact
 * stories are not processed automatically: they run on demand when a member
 * opens one (server.ts readProcessing), or through the Message Batches API
 * when they touch a member's tickers and nobody opened them within the hour
 * (batch.ts). The manual "Process" item stays for older news.
 *
 *   trigger    the news-classify workflow (GitHub Actions, every 15 minutes),
 *              after classification: engine CLI news-process-auto, which
 *              calls runAuto here and runs the same pipeline as a click
 *              (run.ts processAttempt) in its own process, not through the
 *              Netlify background function (Netlify credits are tight).
 *   cutover    AUTO_FROM (NEWS_PROCESS_AUTO_FROM overrides): a story counts
 *              only when its classification and its earliest timestamp (the
 *              event, the publication, the first linked row) are on or after
 *              it, and when it is at most AUTO_MAX_AGE_HOURS old (claims need
 *              processing within 24 h of the event anyway). Never a backfill.
 *   lock       the same claim as the button (store.claim: INSERT ... ON
 *              CONFLICT DO NOTHING on the live attempt's unique index, or the
 *              dev file lock), so a story is never processed twice; a click
 *              on an auto-processed story shows its result. A story with any
 *              attempt (even a failed one) is left alone: a failure is
 *              retried by a click, never in a loop.
 *   step zero  applies first (origin.ts): a follow-up costs about $0.001 and
 *              skips the model analysis. Before it, a story of an event
 *              already analyzed reuses that analysis (dedupe.ts); two
 *              stories of one event are never run at the same time in a run
 *              (the second waits for the next run and is then reused).
 *   cap        its own daily cap (AUTO_DAILY_CAP_USD, NEWS_PROCESS_AUTO_DAILY_CAP_USD
 *              overrides) on attempts with trigger 'auto' in the trailing 24
 *              hours; newest first. The admin's clicks and card opens keep
 *              their own cap (server.ts dailyCap), members' opens theirs
 *              (server.ts userDailyCap).
 *
 * planAuto and autoSummary are pure; runAuto does the I/O.
 */

import type pg from "pg";
import { resolveKeys, isMissing } from "./keys.ts";
import { eventKey } from "./dedupe.ts";
import type { ProcessStore } from "./store.ts";
import { PROCESS_MODEL, PROCESS_PROMPT_VERSION } from "./types.ts";

/** The cutover: when automatic processing shipped. Nothing earlier is ever processed automatically. */
export const AUTO_FROM = "2026-12-07T09:00:00Z";
/** Default dollars of automatic processing in any 24 hours. */
export const AUTO_DAILY_CAP_USD = 40;
/** A story older than this when the job sees it is left for a click (a missed run never turns into a backfill). */
export const AUTO_MAX_AGE_HOURS = 24;
/** Dollars set aside per story in flight when checking the cap (a full analysis averages about $0.10; a follow-up $0.001). */
export const AUTO_RESERVE_USD = 0.25;
export const AUTO_CONCURRENCY = 2;
export const AUTO_PER_RUN = 40;
/** Impacts processed automatically. Mid impact runs on demand or in a batch (server.ts, batch.ts). */
export const AUTO_IMPACTS: readonly AutoCandidate["impact"][] = ["high"];

/** primary and eventType: the newest classification's, for the same-event guard (dedupe.ts eventKey). */
export type AutoCandidate = { storyId: string; headline: string; impact: "high" | "mid"; earliestAt: string; classifiedAt: string; primary?: string | null; eventType?: string | null };

export function autoFrom(): string {
  const v = process.env.NEWS_PROCESS_AUTO_FROM?.trim();
  return v && Number.isFinite(Date.parse(v)) ? new Date(v).toISOString() : AUTO_FROM;
}

export function autoDailyCap(): number {
  const v = Number(process.env.NEWS_PROCESS_AUTO_DAILY_CAP_USD);
  return Number.isFinite(v) && v >= 0 && process.env.NEWS_PROCESS_AUTO_DAILY_CAP_USD?.trim() ? v : AUTO_DAILY_CAP_USD;
}

/**
 * The run's order and what is left out: only high impact stories
 * (AUTO_IMPACTS; others are `notAuto`) on or after the cutover and at most
 * maxAgeHours old, newest first, at most perRun. Pure.
 */
export function planAuto(all: readonly AutoCandidate[], opts: { from: string; nowMs: number; maxAgeHours?: number; perRun?: number }): { queue: AutoCandidate[]; notAuto: AutoCandidate[]; beforeCutover: AutoCandidate[]; tooOld: AutoCandidate[]; overRun: AutoCandidate[] } {
  const from = Date.parse(opts.from);
  const oldest = opts.nowMs - (opts.maxAgeHours ?? AUTO_MAX_AGE_HOURS) * 3_600_000;
  const notAuto = all.filter((c) => !AUTO_IMPACTS.includes(c.impact));
  const cands = all.filter((c) => AUTO_IMPACTS.includes(c.impact));
  const beforeCutover = cands.filter((c) => Date.parse(c.earliestAt) < from || Date.parse(c.classifiedAt) < from);
  const rest = cands.filter((c) => !beforeCutover.includes(c));
  const tooOld = rest.filter((c) => Date.parse(c.earliestAt) < oldest);
  const ok = rest.filter((c) => !tooOld.includes(c)).sort((a, b) => Number(b.impact === "high") - Number(a.impact === "high") || b.earliestAt.localeCompare(a.earliestAt));
  const perRun = opts.perRun ?? AUTO_PER_RUN;
  return { queue: ok.slice(0, perRun), notAuto, beforeCutover, tooOld, overRun: ok.slice(perRun) };
}

/** Whether one more story may start: what was spent, plus a reserve for each one in flight and this one, stays under the cap. Pure. */
export function capAllows(spent: number, inFlight: number, cap: number, reserve = AUTO_RESERVE_USD): boolean {
  return spent + (inFlight + 1) * reserve <= cap + 1e-9;
}

export type AutoSummary = {
  candidates: number;
  /** Fully analyzed (the model analysis ran). */
  processed: number;
  /** Linked to an older event by step zero, no analysis. */
  followUps: number;
  /** Same event as a story already analyzed: its analysis reused, no model call (dedupe.ts). */
  duplicates: number;
  failed: number;
  alreadyHeld: number;
  skippedCap: { high: number; mid: number };
  skippedOld: number;
  leftForNextRun: number;
  spentUsd: number;
  spentLast24hUsd: number;
  capUsd: number;
};

/** One line for the run log. Pure. */
export function autoSummaryLine(s: AutoSummary): string {
  return `[news-process-auto] candidates=${s.candidates} processed=${s.processed} follow_up=${s.followUps} same_event=${s.duplicates} failed=${s.failed} already_held=${s.alreadyHeld} skipped_cap=${s.skippedCap.high + s.skippedCap.mid} (high ${s.skippedCap.high}, mid ${s.skippedCap.mid}) skipped_old=${s.skippedOld} next_run=${s.leftForNextRun} spent=$${s.spentUsd.toFixed(4)} last24h=$${s.spentLast24hUsd.toFixed(2)}/$${s.capUsd.toFixed(2)}`;
}

/**
 * Stories classified high (AUTO_IMPACTS) since `from` that no attempt holds yet, with their earliest
 * timestamp, primary and event type; only those whose earliest timestamp is on or after `since` (the age bound) when given.
 * Held and too-old stories are left out here, not after the limit: held high impact stories
 * would otherwise fill any fixed limit within a few days, and the new ones behind them were never read.
 */
export async function readAutoCandidates(pool: Pick<pg.Pool, "query">, from: string, opts: { since?: string; limit?: number } = {}): Promise<AutoCandidate[]> {
  const { rows } = await pool.query<{ id: string; headline: string; impact: "high" | "mid"; classified_at: Date; earliest: Date; prim: string | null; event_type: string | null }>(
    `with c as (
       select distinct on (story_id) story_id, impact, status, event_type, affected, created_at from public.news_classifications
        where created_at >= $1::timestamptz order by story_id, created_at desc),
     q as (
       select s.id, s.headline, s.event_at, c.impact, c.event_type, c.created_at as classified_at,
              coalesce((select a->>'ticker' from jsonb_array_elements(c.affected) a where a->>'role' = 'primary' and a->>'ticker' <> '' limit 1), s.primary_ticker) as prim,
              least(s.event_at, s.published_at, coalesce((select min(x.published_at) from public.news_story_sources x where x.story_id = s.id), s.published_at)) as earliest
         from c join public.news_stories s on s.id = c.story_id
        where c.status = 'ok' and c.impact = any($4::text[])
          and not exists (select 1 from public.news_processing p where p.story_id = s.id))
     select id, headline, impact, classified_at, earliest, prim, event_type from q
      where $3::timestamptz is null or earliest >= $3::timestamptz
      order by event_at desc limit $2`,
    [from, opts.limit ?? 400, opts.since ?? null, [...AUTO_IMPACTS]],
  );
  return rows.map((r) => ({ storyId: r.id, headline: r.headline, impact: r.impact, classifiedAt: r.classified_at.toISOString(), earliestAt: r.earliest.toISOString(), primary: r.prim, eventType: r.event_type }));
}

/**
 * The shape of run.ts processAttempt as the engine CLI news-process-auto calls
 * it. The CLI loads run.ts at run time by path and types it with this, so the
 * engine's type check never reaches run.ts and the website's Desk modules
 * behind it (they use the website's "@/" paths and bundler resolution, which
 * the engine's NodeNext check cannot follow); run.ts checks that it matches.
 */
export type AutoAttempt = (store: ProcessStore, id: string, deps: { pool: pg.Pool; trigger: "auto"; log: (l: string) => void }) => Promise<"done" | "failed" | "skipped">;

export type AutoDeps = {
  pool: pg.Pool;
  store: ProcessStore;
  /** Runs one claimed attempt (run.ts processAttempt with trigger "auto"). */
  process: (id: string) => Promise<"done" | "failed" | "skipped">;
  log?: (l: string) => void;
  now?: () => number;
};

/** One run: plan, claim and process within the cap; never throws for one story. */
export async function runAuto(deps: AutoDeps, opts: { from?: string; cap?: number; maxAgeHours?: number; perRun?: number; concurrency?: number; maxMs?: number; dryRun?: boolean; candidates?: AutoCandidate[] } = {}): Promise<AutoSummary> {
  const log = deps.log ?? (() => undefined);
  const now = deps.now ?? Date.now;
  const t0 = now();
  const from = opts.from ?? autoFrom();
  const cap = opts.cap ?? autoDailyCap();
  let cands: AutoCandidate[];
  try {
    const since = new Date(now() - (opts.maxAgeHours ?? AUTO_MAX_AGE_HOURS) * 3_600_000).toISOString();
    cands = opts.candidates ?? (await readAutoCandidates(deps.pool, from, { since }));
  } catch (err) {
    if (isMissing(err)) cands = [];
    else throw err;
  }
  // The whole eligible list, not its first perRun: a held story must not take a place in the run
  // (the newest ones are all held, so a sliced queue started nothing else and the older ones waited forever).
  const plan = planAuto(cands, { from, nowMs: now(), maxAgeHours: opts.maxAgeHours, perRun: Number.POSITIVE_INFINITY });
  const perRun = opts.perRun ?? AUTO_PER_RUN;
  let started = 0;
  const summary: AutoSummary = { candidates: cands.length, processed: 0, followUps: 0, duplicates: 0, failed: 0, alreadyHeld: 0, skippedCap: { high: 0, mid: 0 }, skippedOld: plan.tooOld.length, leftForNextRun: 0, spentUsd: 0, spentLast24hUsd: 0, capUsd: cap };
  const startSpent = await deps.store.spentLast24h("auto");
  let spent = startSpent;
  let inFlight = 0;
  let next = 0;
  // Same-event guard (dedupe.ts): two stories of one event are never analyzed at once; the second waits for the next run and reuses the first.
  const running = new Set<string>();
  const work = async () => {
    for (;;) {
      const i = next++;
      const c = plan.queue[i];
      if (!c) return;
      if (started >= perRun || (opts.maxMs && now() - t0 > opts.maxMs)) {
        summary.leftForNextRun++;
        continue;
      }
      const keys = await resolveKeys(deps.pool, { storyId: c.storyId });
      if (!keys) continue;
      const held = await deps.store.find(keys.storyId, keys.sourceKey);
      if (held) {
        summary.alreadyHeld++;
        continue;
      }
      if (!capAllows(spent, inFlight, cap)) {
        summary.skippedCap[c.impact]++;
        continue;
      }
      // Checked again after the awaits above: another worker may have taken the last place meanwhile.
      if (started >= perRun) {
        summary.leftForNextRun++;
        continue;
      }
      const key = eventKey({ primary: c.primary ?? null, eventType: c.eventType ?? null });
      if (key && running.has(key)) {
        summary.leftForNextRun++;
        continue;
      }
      started++;
      if (opts.dryRun) {
        log(`[news-process-auto] would process ${c.impact} ${c.storyId}: ${c.headline.slice(0, 90)}`);
        summary.processed++;
        continue;
      }
      inFlight++;
      if (key) running.add(key);
      try {
        const { row, created } = await deps.store.claim({ storyId: keys.storyId, sourceKey: keys.sourceKey, userId: null, model: PROCESS_MODEL, promptVersion: PROCESS_PROMPT_VERSION, trigger: "auto" });
        if (!created) {
          started--;
          summary.alreadyHeld++;
          continue;
        }
        log(`[news-process-auto] ${c.impact} ${c.storyId}: ${c.headline.slice(0, 90)}`);
        const out = await deps.process(row.id);
        const after = await deps.store.find(keys.storyId, keys.sourceKey);
        if (out === "done" && after?.result) {
          if (after.result.followUp) summary.followUps++;
          else if (after.result.duplicateOf) summary.duplicates++;
          else summary.processed++;
        } else if (out === "failed") summary.failed++;
        spent = await deps.store.spentLast24h("auto");
      } catch (err) {
        summary.failed++;
        log(`[news-process-auto] ${c.storyId}: ${err instanceof Error ? err.message.slice(0, 200) : String(err)}`);
      } finally {
        inFlight--;
        if (key) running.delete(key);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, opts.concurrency ?? AUTO_CONCURRENCY) }, work));
  summary.spentLast24hUsd = opts.dryRun ? startSpent : await deps.store.spentLast24h("auto");
  summary.spentUsd = summary.spentLast24hUsd - startSpent;
  return summary;
}
