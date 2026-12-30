/** One option snapshot a day for the companies that report within ten sessions, and the forecasts locked on them. */

import { collectCalendar, collectOptions, yahooMarketData, type DatabentoClient, type OptionsRow } from "@falcon/collectors";
import { addDays, closeMinute, nyInstant, snapshotMinute, type EarningsTime } from "./calendar.ts";
import { listedCompanies } from "./companies.ts";
import type { Db } from "./db.ts";

export type Release = { date: string; time: EarningsTime };
export type OptionsDeps = {
  calendar?: typeof collectCalendar;
  options?: typeof collectOptions;
  /** Null: no liquidity check (tests). */
  market?: ReturnType<typeof yahooMarketData> | null;
  log: (line: string) => void;
};

/** Whether Databento has the 15:45 snapshot of a session yet (a free question). */
export async function snapshotReady(client: DatabentoClient, session: string): Promise<boolean> {
  const range = await client.getDatasetRange("OPRA.PILLAR");
  return Date.parse(range.schema?.["cbbo-1m"]?.end ?? range.end) >= nyInstant(session, snapshotMinute(session) + 1);
}

/** Confirmed earnings dates of our companies around a session. */
export async function earningsDates(tickers: readonly string[], today: string, until: string, deps: OptionsDeps): Promise<Map<string, Release[]>> {
  const { events, reports } = await (deps.calendar ?? collectCalendar)({ types: ["earnings"], tickers, today, until, log: deps.log });
  const out = new Map<string, Release[]>();
  for (const e of events) {
    if (e.type !== "earnings" || e.status !== "confirmed" || !e.ticker) continue;
    out.set(e.ticker, [...(out.get(e.ticker) ?? []), { date: e.date, time: (e.details.time as EarningsTime | undefined) ?? "unknown" }]);
  }
  if (!out.size) throw new Error(`no confirmed earnings date found${reports[0]?.problems.length ? ` (${reports[0].problems[0]})` : ""}`);
  return out;
}

type Straddle = { implied_move: number; expiry: string; strike: number; call_mid: number; put_mid: number; spot: number; as_of: string; earnings_date: string; earnings_time: string; t1?: number };

/** Only what the forecast needs from a collector row. Pure. */
export function snapshotOf(r: OptionsRow): Record<string, unknown> {
  const m = r.metrics as { earnings_straddle_daily?: Straddle; earnings_straddle?: Straddle } | null;
  const s = m?.earnings_straddle_daily ?? m?.earnings_straddle;
  if (!s) return { ticker: r.ticker, session: r.date, skip: r.skip ?? "no usable call and put near the share price" };
  return { ticker: r.ticker, session: r.date, as_of: s.as_of, earnings_date: s.earnings_date, earnings_time: s.earnings_time, implied_move: s.implied_move, expiry: s.expiry, strike: s.strike, call_mid: s.call_mid, put_mid: s.put_mid, spot: s.spot, sessions_to_expiry: s.t1 ?? null, skip: null };
}

export async function saveSnapshots(db: Pick<Db, "query">, rows: readonly OptionsRow[]): Promise<number> {
  if (!rows.length) return 0;
  return (
    await db.query(
      `insert into falcon.option_snapshots (cik, session, ticker, as_of, earnings_date, earnings_time, implied_move, expiry, strike, call_mid, put_mid, spot, sessions_to_expiry, skip)
       select c.cik, x.session, x.ticker, x.as_of, x.earnings_date, x.earnings_time, x.implied_move, x.expiry, x.strike, x.call_mid, x.put_mid, x.spot, x.sessions_to_expiry, x.skip
       from jsonb_to_recordset($1::jsonb) as x(ticker text, session date, as_of timestamptz, earnings_date date, earnings_time text, implied_move float8, expiry date, strike float8, call_mid float8, put_mid float8, spot float8, sessions_to_expiry int, skip text)
       join falcon.companies c on c.ticker = x.ticker on conflict do nothing returning 1`,
      [JSON.stringify(rows.map(snapshotOf))],
    )
  ).length;
}

/** Buys one session's snapshots for the companies that report within ten sessions of it and have none yet. */
export async function buySnapshots(db: Db, client: DatabentoClient, session: string, today: string, deps: OptionsDeps, dryRun = false): Promise<{ asked: number; saved: number; pricedUsd: number; line: string }> {
  const companies = await listedCompanies(db);
  const dates = await earningsDates(companies.filter((c) => c.ticker !== "SPY").map((c) => c.ticker), today, addDays(session, 20), deps);
  const have = new Set((await db.query(`select ticker from falcon.option_snapshots where session = $1`, [session])).map((r) => r.ticker as string));
  let saved = 0;
  let failed: unknown = null;
  const s = await (deps.options ?? collectOptions)({
    client,
    market: deps.market === undefined ? yahooMarketData() : deps.market,
    noLiquidity: deps.market === null,
    // Never the whole market: no tickers of our own, only the ones `earnings` names.
    tickers: [],
    sessions: 1,
    // Shortly after that session's close, so the collector takes exactly this session's snapshot.
    nowMs: nyInstant(session, closeMinute(session) + 30),
    // One company a request: a saved file then answers the same request whatever else is asked that day.
    batchSize: 1,
    pullConcurrency: 8,
    maxMinutes: 90,
    dryRun,
    log: deps.log,
    earnings: async (_tickers, from) => ({ releases: from === session ? new Map([...dates].filter(([t]) => !have.has(t))) : new Map(), problems: [] }),
    onRows: async (rows) => {
      // The collector only logs an error thrown here, so it is kept and thrown at the end.
      try {
        saved += await saveSnapshots(db, rows);
      } catch (err) {
        failed = err;
      }
    },
  });
  if (failed) throw failed;
  if (s.stopped) throw new Error(s.stopped);
  if (!dryRun && have.size + saved === 0) throw new Error(`no company got a snapshot (${s.wanted} asked for)`);
  const broken = s.skipped.filter((x) => /HTTP|pull failed|not pulled/.test(x.why));
  if (broken.length) throw new Error(`${broken.length} companies could not be read: ${broken[0]!.ticker} ${broken[0]!.why}`);
  return { asked: s.wanted, saved, pricedUsd: s.pricedUsd, line: s.line };
}
