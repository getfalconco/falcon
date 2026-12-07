/**
 * Ticker audit of the point-in-time filing graph: writes
 * packages/engine/data/graph-ticker-audit.json, which the News Process graph
 * helper (lib/news/process/links.ts) reads to drop links whose ticker is not
 * the company the filing named, and to show a renamed company's former name.
 *
 *   cd apps/web && npx tsx --env-file=.env.local scripts/graph-ticker-audit.mts             # prints counts and examples, writes the file
 *   cd apps/web && npx tsx --env-file=.env.local scripts/graph-ticker-audit.mts --dry-run   # prints only (--verbose: every row)
 *
 * Reads (no network calls):
 *   packages/engine/data/graph-pit.json
 *   packages/engine/.cache/listing-audit/company_tickers_exchange.json  (SEC ticker map)
 *   packages/engine/.cache/listing-audit/sub/<cik>.json                (SEC submissions: formerNames)
 *   public.prices_listings and public.news_sweep_state (read-only session; DATABASE_URL in .env.local)
 *
 * Verdicts are lib/news/process/ticker-audit.ts auditTicker's. `reused` links
 * are dropped; `mismatch` links are dropped only when listed in CONFIRMED_WRONG
 * below after a person read the filing's sentence (the rest stay, flagged).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { displayName } from "../../../packages/engine/src/graph/resolve.ts";
import { auditTicker, isSuspect, sameCompany, type AuditVerdict, type SecCompany, type TickerAuditFile } from "../lib/news/process/ticker-audit.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const engine = path.resolve(here, "..", "..", "..", "packages", "engine");
const cache = path.join(engine, ".cache", "listing-audit");
const dry = process.argv.includes("--dry-run");
const verbose = process.argv.includes("--verbose");

/**
 * Mismatches confirmed wrong by reading the filing's sentence: the ticker is
 * another company's. Link id -> why.
 */
const CONFIRMED_WRONG: Record<string, string> = {};

type Edge = { id: string; from: string; to: string | null; toName?: string | null; firstSeen: { filedAt: string } | string; endedAt: string | null };
const graph = JSON.parse(fs.readFileSync(path.join(engine, "data", "graph-pit.json"), "utf8")) as { edges: Edge[] };
const exchange = JSON.parse(fs.readFileSync(path.join(cache, "company_tickers_exchange.json"), "utf8")) as { fields: string[]; data: unknown[][] };
const fi = (k: string) => exchange.fields.indexOf(k);
const secRow = new Map<string, { cik: string; name: string; exchange: string | null }>();
for (const r of exchange.data) {
  const t = String(r[fi("ticker")]).toUpperCase();
  if (!secRow.has(t)) secRow.set(t, { cik: String(r[fi("cik")]), name: String(r[fi("name")]), exchange: (r[fi("exchange")] as string | null) ?? null });
}
type Sub = { formerNames?: SecCompany["formerNames"]; filings?: { recent?: { filingDate?: string[] }; files?: { filingFrom?: string }[] } };
const subCache = new Map<string, { formerNames: SecCompany["formerNames"]; firstFiled: string | null }>();
/** A CIK's former names and first filing date (submissions JSON in the listing-audit cache). */
function sub(cik: string) {
  if (!subCache.has(cik)) {
    const f = path.join(cache, "sub", `${Number(cik)}.json`);
    const j = fs.existsSync(f) ? (JSON.parse(fs.readFileSync(f, "utf8")) as Sub) : {};
    const dates = [...(j.filings?.recent?.filingDate ?? []), ...(j.filings?.files ?? []).map((x) => x.filingFrom ?? "")].filter(Boolean).sort();
    subCache.set(cik, { formerNames: j.formerNames ?? [], firstFiled: dates[0] ?? null });
  }
  return subCache.get(cik)!;
}
function secOf(ticker: string): (SecCompany & { firstFiled: string | null }) | null {
  const t = ticker.toUpperCase();
  const r = secRow.get(t) ?? secRow.get(t.replace(".", "-")) ?? secRow.get(t.replace("-", "."));
  return r ? { ...r, ...sub(r.cik) } : null;
}
const upper = (s: string) => s.replace(/[^A-Z]/g, "").length;
/** Placeholder names a reorganization or SPAC files under before it takes its real name. */
const SHELL = /\b(acquisition corp|holdco|newco|spinco|pubco|parent|sub holdings|merger sub|new pluto)\b/i;
/** The name a company had before a rename since 2024 that changed what it is called (not a suffix or casing), or null. */
function renamedFrom(sec: SecCompany | null): string | null {
  if (!sec) return null;
  const recent = sec.formerNames
    .filter((f) => f.to && f.to.slice(0, 10) >= "2024-01-01" && !sameCompany(f.name, sec.name) && !SHELL.test(f.name))
    .sort((a, b) => b.to.localeCompare(a.to) || upper(a.name) - upper(b.name));
  return recent[0] ? displayName(recent[0].name) : null;
}

const url = process.env.DATABASE_URL;
const listedFrom = new Map<string, string>();
let universe = new Set<string>();
if (url) {
  const pool = new pg.Pool({ connectionString: url, ssl: { rejectUnauthorized: false }, max: 1 });
  const c = await pool.connect();
  try {
    await c.query("begin read only");
    for (const r of (await c.query<{ ticker: string; d: string }>(`select ticker, listed_from::text as d from public.prices_listings where status = 'cut'`)).rows) listedFrom.set(r.ticker.toUpperCase().replace(/\./g, "-"), r.d);
    universe = new Set(((await c.query<{ universe: string[] }>(`select universe from public.news_sweep_state where id = 1`)).rows[0]?.universe ?? []).map((t) => t.toUpperCase().replace(/\./g, "-")));
    await c.query("rollback");
  } finally {
    c.release();
    await pool.end();
  }
} else console.warn("graph-ticker-audit: no DATABASE_URL, so no prices_listings cuts or universe check");

const firstSeenOf = (e: Edge) => (typeof e.firstSeen === "string" ? e.firstSeen : e.firstSeen?.filedAt ?? "");
const counts = { ok_name: 0, ok_alias: 0, renamed: 0, listed_later: 0, reused: 0, not_listed: 0, mismatch: 0 } as Record<AuditVerdict, number>;
const drop: TickerAuditFile["drop"] = [];
const flagged: TickerAuditFile["flagged"] = [];
const renamed: Record<string, string> = {};
const tickers = new Set<string>();
let notInUniverse = 0;
let links = 0;
for (const e of graph.edges) {
  if (!e.to) continue;
  links++;
  const t = e.to.toUpperCase();
  tickers.add(t);
  if (universe.size && !universe.has(t.replace(/\./g, "-"))) notInUniverse++;
  const sec = secOf(t);
  const r = auditTicker({ toName: e.toName ?? null, ticker: t, firstSeen: firstSeenOf(e), sec, listedFrom: listedFrom.get(t.replace(/\./g, "-")) ?? null, firstFiled: sec?.firstFiled ?? null });
  counts[r.verdict]++;
  const row = { id: e.id, ticker: t, toName: e.toName ?? null, verdict: r.verdict, reason: r.reason };
  if (r.verdict === "reused" || CONFIRMED_WRONG[e.id]) drop.push(CONFIRMED_WRONG[e.id] ? { ...row, reason: `${row.reason}; confirmed: ${CONFIRMED_WRONG[e.id]}` } : row);
  else if (isSuspect(r.verdict)) flagged.push(row);
}
// Companies on either side renamed since 2024: "P" files as Everpure, Inc., formerly Pure Storage (ticker PSTG).
for (const t of new Set(graph.edges.flatMap((e) => [e.from, e.to ?? ""]).filter(Boolean).map((x) => x.toUpperCase()))) {
  const f = renamedFrom(secOf(t));
  if (f) renamed[t] = f;
}

const out: TickerAuditFile = {
  generatedAt: new Date().toISOString().slice(0, 10),
  method:
    "Each graph-pit.json link's counterparty ticker checked against SEC company_tickers_exchange (ticker -> CIK and title), that CIK's former names (submissions), prices_listings cuts (a ticker reused after the link was stated) and the graph resolver's aliases; see apps/web/lib/news/process/ticker-audit.ts. Dropped: reused tickers and mismatches confirmed by reading the filing. Renamed: companies renamed since 2024 (their former name is shown beside the ticker).",
  counts: { ...counts, links, tickers: tickers.size },
  drop,
  flagged,
  renamed: Object.fromEntries(Object.entries(renamed).sort(([a], [b]) => a.localeCompare(b))),
};

console.log(`graph-ticker-audit: ${links} links with a ticker, ${tickers.size} tickers; ${notInUniverse} links point outside the news universe (${universe.size} symbols)`);
for (const [k, v] of Object.entries(counts)) console.log(`  ${k.padEnd(11)} ${v}`);
console.log(`  dropped ${drop.length}, flagged ${flagged.length}, renamed tickers ${Object.keys(out.renamed).length}`);
const show = (title: string, rows: TickerAuditFile["drop"]) => {
  if (!rows.length) return;
  console.log(`\n${title}`);
  for (const r of rows.slice(0, verbose ? rows.length : 12)) console.log(`  ${r.id.padEnd(28)} ${r.verdict.padEnd(10)} ${r.reason}`);
};
show("Dropped", drop);
show("Flagged (kept)", flagged);
console.log("\nRenamed:", JSON.stringify(out.renamed));
if (!dry) {
  const file = path.join(engine, "data", "graph-ticker-audit.json");
  fs.writeFileSync(file, `${JSON.stringify(out, null, 1)}\n`);
  console.log(`\nwrote ${path.relative(process.cwd(), file)}`);
}
