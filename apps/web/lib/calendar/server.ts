/**
 * The market calendar (server only; its GET /api/calendar route was removed
 * on 2026-12-22): earnings, macro releases, IPO
 * lock-up expirations, FDA decision dates, dividends, index changes and
 * options expirations between two New York dates, as normalized events
 * (packages/engine/src/calendar/events.ts MarketEvent).
 *
 * Where each type comes from, first that has it:
 *
 *   earnings  public.earnings_calendar (the daily options job's reconciled
 *             Yahoo + Nasdaq dates, about two weeks ahead; its latest fetch
 *             per ticker), then public.calendar_events earnings rows (the
 *             calendar refresh's 75-day window), then a live read (Nasdaq by
 *             date + Yahoo's quote). Falcon's expected move is added only
 *             where the ticker page's earnings card itself shows one
 *             (lib/earnings-move-server.ts loadEarningsMoveCard: a confirmed,
 *             undisputed date within 10 sessions and a stored straddle), and
 *             only when options data may be shown (OPTIONS_DISPLAY).
 *   macro, lockup, fda, dividend, index
 *             public.calendar_events when that type's latest refresh
 *             (public.calendar_refresh) is under STALE_MS old, else live
 *             (lib/calendar/live.ts), with a note. Lock-ups live only for
 *             asked tickers (a prospectus read is slow).
 *   opex      computed (engine calendar/opex.ts).
 *
 * Scope (engine calendar/scope.ts): earnings and dividends for the S&P 500
 * plus the asked tickers unless scope is "all"; the rest (FDA included) unfiltered.
 *
 * Never throws for a source: a type that cannot be read is left out and named
 * in `notes`. Server only.
 */

import pg from "pg";
import { compareEvents, eventOfRow, STORED_TYPES, type CalendarType, type MarketEvent, type StoredType } from "../../../../packages/engine/src/calendar/events.ts";
import { earningsEvent } from "../../../../packages/engine/src/calendar/earnings.ts";
import { opexEvents } from "../../../../packages/engine/src/calendar/opex.ts";
import { inScope, sp500 } from "../../../../packages/engine/src/calendar/scope.ts";
import { readRefresh, readStoredEvents, type RefreshRecord } from "../../../../packages/engine/src/calendar/store.ts";
import { CLUSTER_DAYS } from "../../../../packages/engine/src/options/earnings-calendar.ts";
import type { EarningsTime } from "../../../../packages/engine/src/options/earnings-straddle.ts";
import { addDays } from "../../../../packages/engine/src/study/abnormal.ts";
import { nyDate } from "../../../../packages/engine/src/study/earnings-events.ts";
import { CARD_WINDOW_SESSIONS, CALENDAR_FRESH_MS, type EarningsMoveCard } from "../earnings-move";
import { loadEarningsMoveCard } from "../earnings-move-server";
import { sessionAfter } from "../../../../packages/engine/src/options/earnings-straddle.ts";
import { liveDividends, liveEarnings, liveFda, liveIndex, liveLockups, liveMacro, type LiveResult } from "./live";
import type { CalendarResponse } from "./client";

/** A type's stored rows are used while its latest refresh is younger than this. */
export const STALE_MS = 3 * 86_400_000;
/** The most days one request may span. */
export const MAX_RANGE_DAYS = 92;
/** Live earnings and dividends read at most this many days (one Nasdaq call per weekday). */
export const LIVE_DAYS = 45;
/** Lock-ups are read live for at most this many asked tickers. */
export const LIVE_LOCKUP_TICKERS = 3;
const DEADLINE_MS = 15_000;

export type CalendarQuery = {
  from: string;
  to: string;
  types: readonly CalendarType[];
  tickers: readonly string[];
  weeklies: boolean;
  scope: "default" | "all";
  /** Options-derived numbers (the expected move) may be shown to this viewer. */
  expectedMoves: boolean;
  nowMs: number;
  signal?: AbortSignal;
};

let pool: pg.Pool | null = null;

function db(): pg.Pool | null {
  const url = process.env.DATABASE_URL;
  if (!url) return null;
  if (!pool) {
    const local = /@(localhost|127\.0\.0\.1)(:|\/)/.test(url);
    pool = new pg.Pool({ connectionString: url, ssl: local ? false : { rejectUnauthorized: false }, max: 3, idleTimeoutMillis: 10_000, connectionTimeoutMillis: 8_000 });
    pool.on("error", () => undefined);
  }
  return pool;
}

const msg = (err: unknown) => (err instanceof Error ? err.message : String(err)).replace(/postgres(ql)?:\/\/\S+/g, "postgres://***").slice(0, 160);
const isMissing = (err: unknown) => (err as { code?: string })?.code === "42P01";

/* ------------------------------------------------------------------ earnings */

type EcRow = { ticker: string; report_date: string; report_time: string; status: string; conflict: boolean; source: string };

/** public.earnings_calendar rows of the range: per ticker only its latest fetch, that fetch fresh. Null when the table is missing. */
async function readEarningsCalendar(p: pg.Pool, from: string, to: string, tickers: readonly string[] | null, nowMs: number): Promise<EcRow[] | null> {
  try {
    const res = await p.query(
      `with latest as (select ticker, max(fetched_at) as f from public.earnings_calendar ${tickers ? "where ticker = any($4::text[])" : ""} group by ticker)
       select e.ticker, e.report_date::text as report_date, e.report_time, e.status, e.conflict, e.source
         from public.earnings_calendar e join latest l on l.ticker = e.ticker and e.fetched_at = l.f
        where e.report_date between $1::date and $2::date and l.f >= $3::timestamptz`,
      tickers ? [from, to, new Date(nowMs - CALENDAR_FRESH_MS).toISOString(), tickers] : [from, to, new Date(nowMs - CALENDAR_FRESH_MS).toISOString()],
    );
    return res.rows as EcRow[];
  } catch (err) {
    if (isMissing(err)) return null;
    throw err;
  }
}

const TIMES: ReadonlySet<string> = new Set(["before_open", "during", "after_close", "unknown"]);
const dayGap = (a: string, b: string) => Math.abs(Date.parse(`${a}T12:00:00Z`) - Date.parse(`${b}T12:00:00Z`)) / 86_400_000;

/**
 * Earnings from the near-term table first; a wider-window row of the same
 * ticker within CLUSTER_DAYS of a near-term one is the same release and is
 * dropped. Pure.
 */
export function mergeEarnings(nearTerm: readonly MarketEvent[], wide: readonly MarketEvent[]): MarketEvent[] {
  const by = new Map<string, string[]>();
  for (const e of nearTerm) by.set(e.ticker!, [...(by.get(e.ticker!) ?? []), e.date]);
  return [...nearTerm, ...wide.filter((e) => !(by.get(e.ticker!) ?? []).some((d) => dayGap(d, e.date) <= CLUSTER_DAYS))];
}

/** The card's numbers as an earnings event's details. Pure. */
export function expectedMoveDetails(card: EarningsMoveCard): Record<string, unknown> {
  return {
    expected: card.expected,
    text: card.text.expected,
    range50: [card.low50, card.high50],
    range50Text: `${card.text.low} to ${card.text.high}`,
    range80: [card.low, card.high],
    optionsImplied: card.traders,
    optionsImpliedText: card.text.traders,
    optionsAsOf: card.text.optionsAsOf,
    // The straddle itself (to the first expiry after the report), its expiry and snapshot session: the brief shows
    // the straddle, since the event-only figure above subtracts ordinary days at trailing volatility.
    straddleImplied: card.inputs?.straddle ?? null,
    optionsExpiry: card.inputs?.expiry ?? null,
    optionsSnapshot: card.inputs?.snapshot ?? null,
    when: card.when,
    source: "Falcon v2 (ticker page earnings card)",
  };
}

/** Adds Falcon's expected move to near earnings events whose card shows (the card's own rules). */
async function addExpectedMoves(events: MarketEvent[], p: pg.Pool | null, nowMs: number, signal: AbortSignal): Promise<{ added: number; problems: string[] }> {
  const today = nyDate(nowMs);
  const last = sessionAfter(today, CARD_WINDOW_SESSIONS);
  const near = events.filter((e) => e.type === "earnings" && e.ticker && e.status === "confirmed" && e.date >= today && e.date <= last);
  if (!near.length || !p) return { added: 0, problems: [] };
  // Only tickers with a stored straddle can have a card (no straddle: no card), so the rest are not asked.
  let withStraddle: Set<string>;
  try {
    const res = await p.query(
      `select distinct ticker from public.options_daily where as_of >= $1::date and ticker = any($2::text[]) and (metrics ? 'earnings_straddle_daily' or metrics ? 'earnings_straddle')`,
      [addDays(today, -21), [...new Set(near.map((e) => e.ticker!))]],
    );
    withStraddle = new Set(res.rows.map((r) => String(r.ticker)));
  } catch (err) {
    return { added: 0, problems: [`expected moves skipped (${msg(err)})`] };
  }
  let added = 0;
  const problems: string[] = [];
  const list = near.filter((e) => withStraddle.has(e.ticker!));
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(6, list.length) }, async () => {
      while (i < list.length) {
        const e = list[i++]!;
        try {
          const r = await loadEarningsMoveCard(e.ticker!, nowMs, signal);
          // Only when the card is for this very report.
          if (r.card && r.card.date === e.date) {
            e.details = { ...e.details, expectedMove: expectedMoveDetails(r.card) };
            added++;
          }
        } catch (err) {
          if (problems.length < 3) problems.push(`${e.ticker} expected move: ${msg(err)}`);
        }
      }
    }),
  );
  return { added, problems };
}

/* ------------------------------------------------------------------ the calendar */

export async function loadCalendar(q: CalendarQuery): Promise<CalendarResponse> {
  const notes: string[] = [];
  const signal = AbortSignal.any([...(q.signal ? [q.signal] : []), AbortSignal.timeout(DEADLINE_MS)]);
  const want = new Set(q.types);
  const extra = new Set(q.tickers);
  const scoped = q.scope === "all" ? null : [...new Set([...sp500(), ...q.tickers])].sort();
  const p = db();
  const today = nyDate(q.nowMs);
  const events: MarketEvent[] = [];

  // The table and its refresh records.
  const storedTypes = STORED_TYPES.filter((t) => want.has(t));
  let stored: MarketEvent[] | null = null;
  let refresh: Map<StoredType, RefreshRecord> | null = null;
  if (p && storedTypes.length) {
    try {
      const [rows, rec] = await Promise.all([readStoredEvents(p, q.from, q.to, storedTypes), readRefresh(p)]);
      stored = rows ? rows.map(eventOfRow) : null;
      refresh = rec;
      if (rows === null || rec === null) console.info("[calendar] public.calendar_events is missing (migration 20261203 not applied): reading the sources on the fly");
    } catch (err) {
      notes.push(`The stored calendar could not be read (${msg(err)}); sources were read on the fly.`);
      console.warn("[calendar] stored events", msg(err));
    }
  } else if (!p) notes.push("DATABASE_URL is not set: stored events, earnings and the news-based types are unavailable.");
  const fresh = (t: StoredType) => {
    const r = refresh?.get(t);
    return !!stored && !!r && q.nowMs - Date.parse(r.refreshed_at) < STALE_MS;
  };
  const fromTable = (t: StoredType) => (stored ?? []).filter((e) => e.type === t);
  const live = async (label: string, f: () => Promise<LiveResult>): Promise<MarketEvent[]> => {
    try {
      const r = await f();
      for (const pr of r.problems) notes.push(`${label}: ${pr}.`);
      return r.events;
    } catch (err) {
      notes.push(`${label} could not be read (${msg(err)}).`);
      return [];
    }
  };
  const liveNote = (t: string) => console.info(`[calendar] ${t}: no fresh stored rows, read on the fly`);

  const jobs: Array<Promise<void>> = [];
  const liveTo = (from: string) => (q.to < addDays(from, LIVE_DAYS - 1) ? q.to : addDays(from, LIVE_DAYS - 1));

  if (want.has("macro")) {
    jobs.push(
      (async () => {
        if (fresh("macro")) events.push(...fromTable("macro"));
        else {
          liveNote("macro");
          events.push(...(await live("Macro schedules", () => liveMacro(signal))).filter((e) => e.date >= q.from && e.date <= q.to));
        }
      })(),
    );
  }
  if (want.has("dividend")) {
    jobs.push(
      (async () => {
        if (fresh("dividend")) events.push(...fromTable("dividend"));
        else {
          liveNote("dividend");
          const to = liveTo(q.from);
          if (to < q.to) notes.push(`Dividends were read live up to ${to} (at most ${LIVE_DAYS} days).`);
          events.push(...(await live("Dividends", () => liveDividends(q.from, to, signal))));
        }
      })(),
    );
  }
  if (want.has("fda")) {
    jobs.push(
      (async () => {
        if (fresh("fda")) events.push(...fromTable("fda"));
        else if (p) {
          liveNote("fda");
          notes.push("FDA dates come from the press releases the filings sweep holds until the daily refresh runs (fewer than the full EDGAR search).");
          events.push(...(await live("FDA dates", () => liveFda(p, q.from, q.to))));
        }
      })(),
    );
  }
  if (want.has("index")) {
    jobs.push(
      (async () => {
        if (fresh("index")) events.push(...fromTable("index"));
        else if (p) {
          liveNote("index");
          events.push(...(await live("Index changes", () => liveIndex(p, q.from, q.to))));
        }
      })(),
    );
  }
  if (want.has("lockup")) {
    jobs.push(
      (async () => {
        if (fresh("lockup")) events.push(...fromTable("lockup"));
        else {
          const asked = q.tickers.slice(0, LIVE_LOCKUP_TICKERS);
          // Rows from an older refresh are still the prospectus's own dates.
          const old = fromTable("lockup");
          if (old.length) events.push(...old);
          else if (asked.length) {
            liveNote("lockup");
            events.push(...(await live("Lock-ups", () => liveLockups(asked, today, signal))).filter((e) => e.date >= q.from && e.date <= q.to));
          }
          if (!old.length) notes.push(asked.length ? `Lock-ups were read live for ${asked.join(", ")} only; every recent IPO appears once the daily calendar refresh has run.` : "Lock-ups appear once the daily calendar refresh has run (or ask for tickers).");
        }
      })(),
    );
  }
  if (want.has("earnings")) {
    jobs.push(
      (async () => {
        let near: MarketEvent[] = [];
        let nearOk = false;
        if (p) {
          try {
            const rows = await readEarningsCalendar(p, q.from, q.to, scoped, q.nowMs);
            if (rows) {
              nearOk = true;
              near = rows.map((r) =>
                earningsEvent({ ticker: r.ticker, date: r.report_date.slice(0, 10), time: (TIMES.has(r.report_time) ? r.report_time : "unknown") as EarningsTime, status: r.status === "confirmed" ? "confirmed" : "estimated", conflict: r.conflict === true, source: r.source }, "earnings_calendar"),
              );
            }
          } catch (err) {
            notes.push(`The earnings calendar table could not be read (${msg(err)}).`);
          }
        }
        let wide: MarketEvent[] = [];
        if (fresh("earnings")) wide = fromTable("earnings");
        else if (!nearOk || q.to > sessionAfter(today, CARD_WINDOW_SESSIONS)) {
          // Neither table covers the range: Nasdaq by date and Yahoo's quote, live.
          liveNote("earnings");
          const from = q.from;
          const to = liveTo(from);
          if (to < q.to) notes.push(`Earnings were read live up to ${to} (at most ${LIVE_DAYS} days).`);
          wide = await live("Earnings dates", () => liveEarnings(from, to, scoped ?? [...q.tickers], signal));
        }
        const merged = mergeEarnings(near, wide);
        if (q.expectedMoves) {
          const em = await addExpectedMoves(merged, p, q.nowMs, signal);
          for (const pr of em.problems) notes.push(`${pr}.`);
        }
        events.push(...merged);
      })(),
    );
  }
  if (want.has("opex")) events.push(...opexEvents(q.from, q.to, q.weeklies));
  await Promise.all(jobs);

  // Scope, range, one event per id.
  const byId = new Map<string, MarketEvent>();
  for (const e of events) {
    if (e.date < q.from || e.date > q.to || !want.has(e.type)) continue;
    if (scoped && !inScope(e.type, e.ticker, extra)) continue;
    if (!byId.has(e.id)) byId.set(e.id, e);
  }
  const out = [...byId.values()].sort(compareEvents);
  const counts: Partial<Record<CalendarType, number>> = {};
  for (const e of out) counts[e.type] = (counts[e.type] ?? 0) + 1;
  return { from: q.from, to: q.to, types: [...q.types], scope: q.scope, tickers: [...q.tickers], events: out, counts, notes, fetchedAt: new Date(q.nowMs).toISOString() };
}
