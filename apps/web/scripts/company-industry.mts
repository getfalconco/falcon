/**
 * Writes packages/engine/data/company-industry.json: the SEC SIC code and
 * market cap of every company in the news universe and the filing graph,
 * which the News Process graph helper (lib/news/process/related.ts) reads to
 * list a primary's industry peers ("peer (same industry)", ranked by market
 * cap). Run by hand every few months (SIC codes rarely change; the market
 * caps only order the peers):
 *
 *   cd apps/web && npx tsx --env-file=.env.local scripts/company-industry.mts
 *
 * Sources:
 *   universe  public.news_sweep_state (read-only session) plus graph.json's companies
 *   ticker -> CIK   SEC company_tickers_exchange (engine listing-audit cache)
 *   SIC       packages/engine/data/company-sic.json, then the engine's cached
 *             SEC submissions, then SEC submissions through the engine's
 *             polite SEC pool (declared User-Agent, at most 6 a second)
 *   market cap  Yahoo's v7 quote (marketCap, USD listings only), 50 symbols a call
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { filerMeta } from "../../../packages/engine/src/feed/companies.ts";
import { yahooQuotes } from "../lib/desk/tools/yahoo.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const engine = path.resolve(here, "..", "..", "..", "packages", "engine");
const dashed = (t: string) => t.toUpperCase().replace(/\./g, "-");

const graph = JSON.parse(fs.readFileSync(path.join(engine, "data", "graph.json"), "utf8")) as { edges: { from: string; to: string | null }[] };
const knownSic = (JSON.parse(fs.readFileSync(path.join(engine, "data", "company-sic.json"), "utf8")) as { sic: Record<string, number> }).sic;
const exchange = JSON.parse(fs.readFileSync(path.join(engine, ".cache", "listing-audit", "company_tickers_exchange.json"), "utf8")) as { fields: string[]; data: unknown[][] };
const fi = (k: string) => exchange.fields.indexOf(k);
const cikOf = new Map<string, string>();
for (const r of exchange.data) {
  const t = dashed(String(r[fi("ticker")]));
  if (!cikOf.has(t)) cikOf.set(t, String(r[fi("cik")]));
}

const tickers = new Set<string>();
for (const e of graph.edges) for (const t of [e.from, e.to]) if (t) tickers.add(dashed(t));
const url = process.env.DATABASE_URL;
if (url) {
  const pool = new pg.Pool({ connectionString: url, ssl: { rejectUnauthorized: false }, max: 1 });
  const c = await pool.connect();
  try {
    await c.query("begin read only");
    for (const t of (await c.query<{ universe: string[] }>(`select universe from public.news_sweep_state where id = 1`)).rows[0]?.universe ?? []) tickers.add(dashed(t));
    await c.query("rollback");
  } finally {
    c.release();
    await pool.end();
  }
} else console.warn("company-industry: no DATABASE_URL, graph companies only");

// SIC: committed, then cached submissions, then SEC.
const sic: Record<string, number> = {};
const need: string[] = [];
for (const t of tickers) {
  const k = knownSic[t] ?? knownSic[t.replace("-", ".")];
  if (k) sic[t] = k;
  else need.push(t);
}
const subDir = path.join(engine, ".cache", "listing-audit", "sub");
const fetchList: string[] = [];
for (const t of need) {
  const cik = cikOf.get(t);
  if (!cik) continue;
  const f = path.join(subDir, `${Number(cik)}.json`);
  const code = fs.existsSync(f) ? Number((JSON.parse(fs.readFileSync(f, "utf8")) as { sic?: string }).sic) : NaN;
  if (code > 0) sic[t] = code;
  else fetchList.push(t);
}
console.log(`company-industry: ${tickers.size} companies; SIC known for ${Object.keys(sic).length}, fetching ${fetchList.length} from SEC`);
let done = 0;
await Promise.all(
  fetchList.map(async (t) => {
    try {
      const m = await filerMeta(cikOf.get(t)!);
      const code = Number(m?.sic);
      if (code > 0) sic[t] = code;
    } catch (err) {
      console.warn(`  ${t}: ${(err as Error).message}`);
    }
    if (++done % 250 === 0) console.log(`  ${done}/${fetchList.length}`);
  }),
);

// Market caps (USD billions, one decimal).
const cap: Record<string, number> = {};
const list = Object.keys(sic).sort();
for (let i = 0; i < list.length; i += 50) {
  const batch = list.slice(i, i + 50);
  try {
    for (const q of await yahooQuotes(batch)) {
      const v = Number(q.marketCap);
      const currency = q.currency === undefined ? "USD" : String(q.currency);
      if (q.symbol && Number.isFinite(v) && v > 0 && currency === "USD") cap[dashed(String(q.symbol))] = Math.round(v / 1e8) / 10;
    }
  } catch (err) {
    console.warn(`  Yahoo batch ${i}: ${(err as Error).message}`);
  }
}

const companies: Record<string, [number, number | null]> = {};
for (const t of list) companies[t] = [sic[t]!, cap[t] ?? null];
const out = {
  source: "SEC EDGAR submissions (sic); Yahoo v7 quote (marketCap, USD billions)",
  generatedAt: new Date().toISOString().slice(0, 10),
  method: "Every news-universe and filing-graph company with a SEC SIC code: [sic, market cap in USD billions or null]. Written by apps/web/scripts/company-industry.mts; read by apps/web/lib/news/process/related.ts for industry peers.",
  companies,
};
const file = path.join(engine, "data", "company-industry.json");
fs.writeFileSync(file, `${JSON.stringify(out)}\n`);
console.log(`company-industry: ${list.length} with a SIC, ${Object.keys(cap).length} with a market cap -> ${path.relative(process.cwd(), file)}`);
