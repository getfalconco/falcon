/**
 * The daily price job's universe: every US ticker Falcon shows or scores.
 *
 *   - the filing graph: every company it names and both ends of every link
 *     (data/graph.json; the point-in-time graph-pit.json too);
 *   - stories: the tickers of every stored news item and SEC filing
 *     (news_items.symbols, news_filings.symbols), every company a
 *     classification marked affected, and every ticker a processed story
 *     made a claim or hypothesis on (news_claims);
 *   - calendars: calendar_events and earnings_calendar;
 *   - the SPDR sector ETFs and SPY (daily.ts BENCHMARK_ETFS).
 *
 * Before 2026-12-10 it was the graph's named companies alone (1,637), so
 * 143 tickers with news claims (PHM, NVR and URI among them) had no prices:
 * a story could name any of the news universe's ~5,500 symbols, the price
 * job only knew the graph.
 *
 * Tickers are stored as prices_daily spells them (BRK-B); anything not
 * shaped like a US listing (chains.ts US_TICKER) is left out. A symbol
 * Databento cannot resolve costs nothing and returns no bar.
 */

import fs from "node:fs";
import path from "node:path";
import pg from "pg";
import { ENGINE_ROOT } from "../http.ts";
import { US_TICKER } from "../options/chains.ts";

/** One query per source, so a table that does not exist yet only drops its own tickers. */
export const STORY_TICKER_SOURCES: readonly { name: string; sql: string }[] = [
  { name: "news_items", sql: `select distinct unnest(symbols) as t from public.news_items` },
  { name: "news_filings", sql: `select distinct unnest(symbols) as t from public.news_filings` },
  {
    name: "news_classifications",
    sql: `select distinct a->>'ticker' as t from public.news_classifications, jsonb_array_elements(case when jsonb_typeof(affected) = 'array' then affected else '[]'::jsonb end) a`,
  },
  { name: "news_claims", sql: `select distinct ticker as t from public.news_claims` },
  { name: "calendar_events", sql: `select distinct ticker as t from public.calendar_events where ticker is not null` },
  { name: "earnings_calendar", sql: `select distinct ticker as t from public.earnings_calendar where ticker is not null` },
];

/** A ticker as prices_daily stores it (upper case, BRK.B -> BRK-B), or null when it is not shaped like a US listing. Pure. */
export function priceTicker(raw: string | null | undefined): string | null {
  const t = (raw ?? "").trim().toUpperCase().replace(/\./g, "-");
  return t && US_TICKER.test(t) ? t : null;
}

type GraphLike = { names: Record<string, string>; edges: readonly { from?: string | null; to?: string | null }[] };

/** Every company the graph names and both ends of every edge (more graphs: the point-in-time one). Pure. */
export function graphTickers(...graphs: readonly (GraphLike | { edges: GraphLike["edges"] } | null | undefined)[]): string[] {
  const out = new Set<string>();
  for (const g of graphs) {
    if (!g) continue;
    if ("names" in g) for (const t of Object.keys(g.names)) out.add(t);
    for (const e of g.edges) {
      if (e.from) out.add(e.from);
      if (e.to) out.add(e.to);
    }
  }
  return [...out];
}

/** The union of the sources, normalized, deduplicated and sorted. Pure. */
export function mergeUniverse(...lists: readonly (readonly (string | null | undefined)[])[]): string[] {
  const out = new Set<string>();
  for (const list of lists) for (const raw of list) {
    const t = priceTicker(raw);
    if (t) out.add(t);
  }
  return [...out].sort();
}

/** The point-in-time graph's edges (data/graph-pit.json), or null when the file is missing. */
export function loadPitEdges(file = path.join(ENGINE_ROOT, "data", "graph-pit.json")): { edges: GraphLike["edges"] } | null {
  try {
    return { edges: (JSON.parse(fs.readFileSync(file, "utf8")) as { edges: GraphLike["edges"] }).edges ?? [] };
  } catch {
    return null;
  }
}

/** Tickers of stored stories and calendar events, per source; a source that fails (table missing) is reported and skipped. */
export async function readStoryTickers(databaseUrl: string): Promise<{ tickers: string[]; counts: Record<string, number>; failed: string[] }> {
  const local = /@(localhost|127\.0\.0\.1)(:|\/)/.test(databaseUrl);
  const c = new pg.Client({ connectionString: databaseUrl, ssl: local ? false : { rejectUnauthorized: false } });
  await c.connect();
  const all: string[] = [];
  const counts: Record<string, number> = {};
  const failed: string[] = [];
  try {
    for (const s of STORY_TICKER_SOURCES) {
      try {
        const { rows } = await c.query<{ t: string | null }>(s.sql);
        const list = rows.map((r) => r.t).filter((t): t is string => !!t);
        counts[s.name] = list.length;
        all.push(...list);
      } catch {
        failed.push(s.name);
      }
    }
  } finally {
    await c.end();
  }
  return { tickers: mergeUniverse(all), counts, failed };
}
