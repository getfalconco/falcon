/** The companies table: SEC's list of listed companies, with the sector and size the collectors know. */

import fs from "node:fs";
import type { FilingSweepResult } from "@falcon/collectors";
import type { Db, Query } from "./db.ts";

/** cik -> [name, tickers], as `collect filings` reads it from SEC (tickers with a dot: BRK.B). */
export type CikMap = FilingSweepResult["ciks"];

type Facts = { generatedAt: string; companies: Record<string, [number, string | null, number | null, string]> };
export const facts = (): Facts => JSON.parse(fs.readFileSync(new URL("../data/company-facts.json", import.meta.url), "utf8")) as Facts;

/** SPY's trust: kept to compare results with the market. SEC lists it on NYSE Arca, which the company list leaves out. */
export const BENCHMARK = { cik: 884394, ticker: "SPY", name: "SPDR S&P 500 ETF Trust" };

export const dashed = (ticker: string) => ticker.toUpperCase().replace(/[./]/g, "-");

export type CompanyRow = { cik: number; name: string; ticker: string; symbols: string[]; sic: number | null; sector: string | null; size_group: string; market_cap_usd_bn: number | null; size_as_of: string | null; is_benchmark: boolean };

/** One row per company. Its ticker is the first SEC lists that the facts know, else the first plain one. Pure. */
export function companyRows(ciks: CikMap, known: Facts): CompanyRow[] {
  const taken = new Set<string>();
  const out: CompanyRow[] = [];
  const add = (cik: number, name: string, symbols: string[], ticker: string, is_benchmark: boolean) => {
    if (taken.has(ticker)) return;
    taken.add(ticker);
    const f = known.companies[ticker];
    out.push({ cik, name, ticker, symbols, sic: f?.[0] ?? null, sector: f?.[1] ?? null, market_cap_usd_bn: f?.[2] ?? null, size_group: f?.[3] ?? "unknown", size_as_of: f && f[2] !== null ? known.generatedAt.slice(0, 10) : null, is_benchmark });
  };
  add(BENCHMARK.cik, BENCHMARK.name, [BENCHMARK.ticker], BENCHMARK.ticker, true);
  for (const [cik, [name, tickers]] of Object.entries(ciks)) {
    if (Number(cik) === BENCHMARK.cik || !tickers.length) continue;
    const symbols = tickers.map(dashed);
    const ticker = symbols.find((t) => known.companies[t]) ?? symbols.find((t) => /^[A-Z]{1,5}$/.test(t)) ?? symbols[0]!;
    add(Number(cik), name, symbols, ticker, false);
  }
  return out;
}

/**
 * Saves the list. A new ticker closes the old one in ticker_history from today on. A company SEC no longer lists
 * loses its ticker but keeps its rows; if it comes back under the same one, its history goes on. A list much shorter than what is stored is a broken download and is refused.
 */
export async function saveCompanies(db: Db, rows: readonly CompanyRow[], today: string): Promise<{ changed: number; gone: number }> {
  return db.tx(async (q: Query) => {
    const listed = Number((await q(`select count(*)::int as n from falcon.companies where ticker is not null`))[0]!.n);
    if (rows.length < 0.8 * listed) throw new Error(`SEC's list has ${rows.length} companies, ${listed} are stored: not used`);
    const json = JSON.stringify(rows);
    const incoming = `jsonb_to_recordset($1::jsonb) as x(cik bigint, name text, ticker text, symbols text[], sic int, sector text, size_group text, market_cap_usd_bn float8, size_as_of date, is_benchmark boolean)`;
    // Free every ticker that moves first, so two companies can swap one within the statement after.
    const gone = await q(
      `with x as (select * from ${incoming})
       update falcon.companies c set ticker = null, updated_at = now(),
         ticker_history = case when jsonb_array_length(c.ticker_history) = 0 then c.ticker_history
           else jsonb_set(c.ticker_history, '{-1,to}', to_jsonb($2::text)) end
       where c.ticker is not null and not exists (select 1 from x where x.cik = c.cik and x.ticker = c.ticker)
       returning c.cik, exists (select 1 from x where x.cik = c.cik) as renamed`,
      [json, today],
    );
    const changed = await q(
      `insert into falcon.companies as c (cik, name, ticker, symbols, sic, sector, size_group, market_cap_usd_bn, size_as_of, is_benchmark, ticker_history)
       select cik, name, ticker, symbols, sic, sector, size_group, market_cap_usd_bn, size_as_of, is_benchmark,
         jsonb_build_array(jsonb_build_object('ticker', ticker, 'from', null, 'to', null)) from ${incoming}
       on conflict (cik) do update set name = excluded.name, ticker = excluded.ticker, symbols = excluded.symbols,
         sic = coalesce(excluded.sic, c.sic), sector = coalesce(excluded.sector, c.sector),
         size_group = case when excluded.size_group = 'unknown' then c.size_group else excluded.size_group end,
         market_cap_usd_bn = coalesce(excluded.market_cap_usd_bn, c.market_cap_usd_bn), size_as_of = coalesce(excluded.size_as_of, c.size_as_of),
         updated_at = now(),
         ticker_history = case when c.ticker is not null then c.ticker_history
           when c.ticker_history->-1->>'ticker' = excluded.ticker then jsonb_set(c.ticker_history, '{-1,to}', 'null')
           else c.ticker_history || jsonb_build_array(jsonb_build_object('ticker', excluded.ticker, 'from', $2::text, 'to', null)) end
       where (c.name, c.ticker, c.symbols, c.sic, c.sector, c.size_group, c.market_cap_usd_bn) is distinct from
         (excluded.name, excluded.ticker, excluded.symbols, coalesce(excluded.sic, c.sic), coalesce(excluded.sector, c.sector),
          case when excluded.size_group = 'unknown' then c.size_group else excluded.size_group end, coalesce(excluded.market_cap_usd_bn, c.market_cap_usd_bn))
       returning c.cik`,
      [json, today],
    );
    return { changed: changed.length, gone: gone.filter((r) => !r.renamed).length };
  });
}

export type Company = { cik: number; ticker: string; from: string | null };

/** Every company with a ticker, and the day the ticker became its own (null: always, as far as we know). */
export async function listedCompanies(db: Db): Promise<Company[]> {
  return (await db.query(`select cik::float8 as cik, ticker, ticker_history->-1->>'from' as "from" from falcon.companies where ticker is not null order by ticker`)) as Company[];
}
