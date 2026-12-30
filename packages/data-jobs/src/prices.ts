/** Daily prices: buys a session's bars, saves them, then looks for splits and reused tickers in what is stored. */

import zlib from "node:zlib";
import { DatabentoClient, SpendGuard, collectPrices, type PriceRow, type PricesSummary } from "@falcon/collectors";
import { addDays } from "./calendar.ts";
import { dashed, listedCompanies, type Company } from "./companies.ts";
import type { Db } from "./db.ts";
import { checkCompany, suspectsIn, verdict, type Bar, type Suspect } from "./splits.ts";

/**
 * EQUS.SUMMARY's first day. The collector still assumes 2024-07-01, which Databento now refuses (HTTP 422), so every
 * call here gives its own start.
 */
export const PRICES_START = "2024-07-02";
const DATASET = "EQUS.SUMMARY";
/** A session is complete with this share of the bars the session before had. */
const COMPLETE_SHARE = 0.8;

/** Node has it from 22.15; its older type package does not know it. */
const zstdCompress = (b: Buffer) => (zlib as unknown as { zstdCompressSync: (b: Buffer) => Buffer }).zstdCompressSync(b);

/** Saves bars that are not stored yet. Returns how many were new. */
export async function savePrices(db: Pick<Db, "query">, rows: readonly PriceRow[], cikOf: ReadonlyMap<string, number>): Promise<number> {
  let saved = 0;
  for (let i = 0; i < rows.length; i += 10_000) {
    const part = rows.slice(i, i + 10_000).flatMap((r) => {
      const cik = cikOf.get(r.ticker);
      return cik ? [{ cik, date: r.date, open: r.open, high: r.high, low: r.low, close: r.close, volume: Math.round(r.volume) }] : [];
    });
    if (!part.length) continue;
    const got = await db.query(
      `with added as (insert into falcon.prices (cik, date, open, high, low, close, volume)
         select * from jsonb_to_recordset($1::jsonb) as x(cik bigint, date date, open float8, high float8, low float8, close float8, volume bigint)
         on conflict do nothing returning 1)
       select count(*)::int as n from added`,
      [JSON.stringify(part)],
    );
    saved += got[0]!.n;
  }
  return saved;
}

export const listingsOf = (companies: readonly Company[]) => companies.filter((c) => c.from).map((c) => ({ ticker: c.ticker, listedFrom: c.from!, status: "cut" as const, source: "manual" as const, detail: "ticker history" }));

/** The newest session Databento has daily bars for (a free question). */
export async function newestPrices(client: DatabentoClient): Promise<string> {
  const range = await client.getDatasetRange(DATASET);
  return addDays((range.schema?.["ohlcv-1d"]?.end ?? range.end).slice(0, 10), -1);
}

/** Buys one session for the companies that have no bar for it. Companies already stored are never asked for again. */
export async function buySession(db: Db, client: DatabentoClient, session: string, log: (line: string) => void): Promise<{ asked: number; got: number; saved: number }> {
  const have = new Set((await db.query(`select cik::float8 as cik from falcon.prices where date = $1`, [session])).map((r) => r.cik as number));
  const companies = (await listedCompanies(db)).filter((c) => !have.has(c.cik));
  if (!companies.length) return { asked: 0, got: 0, saved: 0 };
  const cikOf = new Map(companies.map((c) => [c.ticker, c.cik]));
  let saved = 0;
  const s: PricesSummary = await collectPrices({
    client, mode: "daily", tickers: companies.map((c) => c.ticker), listings: listingsOf(companies), from: session, to: session, log,
    onRows: async (rows) => {
      saved += await savePrices(db, rows, cikOf);
    },
  });
  if (s.stopped) throw new Error(s.stopped);
  const before = (await db.query(`select count(*)::int as n from falcon.prices where date = (select max(date) from falcon.prices where date < $1)`, [session]))[0]!.n as number;
  const now = have.size + saved;
  if (now === 0 || now < COMPLETE_SHARE * before) throw new Error(`only ${now} companies have a price for ${session}, ${before} had one the session before`);
  return { asked: companies.length, got: s.rows, saved };
}

/** A client that answers from the bars given to it, at no cost: the collector's own split detection then runs on stored rows. */
function storedClient(session: string, bars: readonly PriceRow[]): DatabentoClient {
  const reply = (body: Buffer) => ({ status: 200, headers: { get: () => null }, text: async () => body.toString("utf8"), arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) as ArrayBuffer });
  return new DatabentoClient({
    apiKey: "stored rows, nothing is asked",
    guard: new SpendGuard(1),
    http: async (url, init) => {
      if (url.includes("get_dataset_range")) return reply(Buffer.from(JSON.stringify({ start: PRICES_START, end: addDays(session, 1), schema: {} })));
      if (url.endsWith("get_cost")) return reply(Buffer.from("0"));
      const p = new URLSearchParams(init.body ?? "");
      const lines = bars.map((b, i) => JSON.stringify({ hd: { instrument_id: i + 1, ts_event: `${b.date}T00:00:00.000000000Z` }, symbol: b.ticker.replace(/-/g, "."), open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume })).join("\n");
      const body = Buffer.from(lines);
      return reply(p.get("compression") === "zstd" ? zstdCompress(body) : body);
    },
  });
}

/**
 * Splits and reused tickers on one stored session. Reads only the companies whose price jumped or that were away for
 * a month, so little leaves the database. Safe to run again.
 */
export async function markSplits(db: Db, session: string, log: (line: string) => void): Promise<{ splits: number; restarts: number }> {
  const suspects = await db.query(
    `select p.cik::float8 as cik, c.ticker from falcon.prices p join falcon.companies c on c.cik = p.cik and c.ticker is not null
     cross join lateral (select b.close, b.date from falcon.prices b where b.cik = p.cik and b.date < p.date order by b.date desc limit 1) b
     where p.date = $1 and p.open > 0 and (greatest(p.open / b.close, b.close / p.open) >= 1.35 or p.date - b.date > 25)
       and coalesce(c.ticker_history->-1->>'from', '') <= b.date::text`,
    [session],
  );
  if (!suspects.length) return { splits: 0, restarts: 0 };
  const cikOf = new Map(suspects.map((r) => [r.ticker as string, r.cik as number]));
  const bars = (await db.query(
    `select c.ticker, b.date::text as date, b.open, b.high, b.low, b.close, b.volume::float8 as volume, 'stored' as source
     from falcon.companies c cross join lateral (select * from falcon.prices p where p.cik = c.cik and p.date <= $2 order by p.date desc limit 31) b
     where c.cik = any($1::bigint[])`,
    [[...cikOf.values()], session],
  )) as PriceRow[];
  const s = await collectPrices({ client: storedClient(session, bars.filter((b) => b.date === session)), mode: "daily", tickers: [...cikOf.keys()], previous: bars.filter((b) => b.date < session), from: session, to: session, log: () => undefined });
  if (s.stopped) throw new Error(`split check: ${s.stopped}`);
  await saveSplits(db, s.splits, cikOf);
  const restarts = s.listings.filter((l) => l.status === "cut");
  for (const l of restarts) {
    log(`prices: ${l.ticker} counts from ${l.listedFrom} on: ${l.detail}`);
    await db.query(`update falcon.companies set ticker_history = jsonb_set(ticker_history, '{-1,from}', to_jsonb($2::text)), updated_at = now() where cik = $1`, [cikOf.get(l.ticker), l.listedFrom]);
  }
  return { splits: s.splits.length, restarts: restarts.length };
}

/** How long a jump is asked about again: the filing can come a few days after the split. */
const ASK_DAYS = 14;

/**
 * Asks SEC about the jumps of the last two weeks that no filing has settled yet, whether the prices alone made them a
 * split or not. split_detail then starts with "SEC" and the filing, or with "unclear" where the price cannot be
 * compared with the ones before and the ratio is not known. Safe to run again.
 */
export async function confirmSplits(db: Db, session: string, log: (line: string) => void, ask: typeof checkCompany = checkCompany): Promise<{ confirmed: number; unclear: number }> {
  const jumps = await db.query(
    `select p.cik::float8 as cik, p.date::text as date from falcon.prices p join falcon.companies c on c.cik = p.cik and not c.is_benchmark
     cross join lateral (select b.close from falcon.prices b where b.cik = p.cik and b.date < p.date order by b.date desc limit 1) b
     where p.date between $1::date - ${ASK_DAYS} and $1 and p.open > 0 and coalesce(p.split_detail, '') not like 'SEC %'
       and (p.split_ratio is not null or greatest(p.open / b.close, b.close / p.open) >= 1.25) order by p.cik, p.date`,
    [session],
  );
  const days = new Map<number, Set<string>>();
  for (const j of jumps) days.set(j.cik as number, (days.get(j.cik as number) ?? new Set()).add(j.date as string));
  let [confirmed, unclear] = [0, 0];
  for (const [cik, dates] of days) {
    const bars = (await db.query(`select date::text as date, open, close, volume::float8 as volume, split_ratio as split from falcon.prices where cik = $1 and date <= $2 order by date desc limit 45`, [cik, session])).reverse() as unknown as Bar[];
    const suspects: Suspect[] = suspectsIn(cik, bars, () => true).filter((s) => dates.has(s.date));
    if (!suspects.length) continue;
    for (const c of await ask(cik, suspects)) {
      const v = verdict(c);
      const detail = c.proof ? `SEC ${c.proof.form} ${c.proof.accession}: ${c.proof.quote}` : v === "break" ? "unclear: the price jumped with ordinary trade, and no filing names a ratio" : null;
      if (!detail) continue;
      await db.query(`update falcon.prices set split_ratio = $3, split_detail = $4 where cik = $1 and date = $2`, [cik, c.date, typeof v === "number" ? v : null, detail]);
      if (c.proof) confirmed++;
      else unclear++;
    }
  }
  if (confirmed || unclear) log(`prices: ${confirmed} splits confirmed by a filing, ${unclear} jumps unclear`);
  return { confirmed, unclear };
}

export async function saveSplits(db: Pick<Db, "query">, splits: ReadonlyArray<{ ticker: string; date: string; ratio: number; detail: string }>, cikOf: ReadonlyMap<string, number>): Promise<number> {
  const rows = splits.flatMap((s) => (cikOf.has(dashed(s.ticker)) ? [{ cik: cikOf.get(dashed(s.ticker)), date: s.date, ratio: s.ratio, detail: s.detail }] : []));
  if (!rows.length) return 0;
  return (await db.query(
    `update falcon.prices p set split_ratio = x.ratio, split_detail = x.detail
     from jsonb_to_recordset($1::jsonb) as x(cik bigint, date date, ratio float8, detail text) where p.cik = x.cik and p.date = x.date returning 1`,
    [JSON.stringify(rows)],
  )).length;
}

/** Buys the whole history of `companies` in [from, to], or only prices it (dryRun). */
export async function buyHistory(db: Db | null, client: DatabentoClient, companies: readonly Company[], from: string, to: string, dryRun: boolean, log: (line: string) => void): Promise<PricesSummary & { saved: number }> {
  const cikOf = new Map(companies.map((c) => [c.ticker, c.cik]));
  let saved = 0;
  const s = await collectPrices({
    client, mode: "backfill", tickers: companies.map((c) => c.ticker), listings: listingsOf(companies), from: from < PRICES_START ? PRICES_START : from, to, dryRun, log,
    onRows: async (rows) => {
      if (db) saved += await savePrices(db, rows, cikOf);
    },
  });
  if (db && !dryRun) await saveSplits(db, s.splits, cikOf);
  return { ...s, saved };
}
