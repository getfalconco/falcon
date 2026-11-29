/**
 * node --import tsx scripts/listing-audit.ts [--profiles] [--out FILE]
 *
 * Finds tickers in public.prices_daily whose stored bars may start with
 * another security's (a reused symbol) and proposes a listing start for
 * each. Read only (a read-only session); results go to stdout and to
 * out/listing-audit.json. Confirmed tickers go into
 * scripts/listing-cleanup.ts by hand.
 *
 * Evidence, per ticker:
 *   prices     restarts after RELIST_GAP_SESSIONS sessions without a bar
 *              (listings.ts relistingOf), and overnight jumps of 2x or more
 *              with no split in prices_splits.
 *   SEC        company_tickers_exchange.json (ticker to CIK) and each CIK's
 *              submissions: the first registration or periodic filing
 *              (S-1, F-1, 10-12B, 20-F, 40-F, 10-K, 10-Q, 8-K, 6-K, 424B...)
 *              more than 30 days after the first stored bar is suspect; a
 *              new registrant with continuous prices is a holding-company
 *              reorganization (XOM, VNOM, PNFP in 2025-2026), not a reuse.
 *   Finnhub    IPO calendar (priced or listed deals, month by month since
 *              the store's first day): an IPO after the first stored bar.
 *              --profiles: /stock/profile2 'ipo' for every suspect (one call
 *              every 4 s, so a local news sweep keeps its share of the 60 a
 *              minute).
 *   Nasdaq     nasdaqlisted.txt / otherlisted.txt: today's security name and
 *              ETF flag.
 *   Databento  symbology.resolve raw_symbol to instrument_id over the store's
 *              window (free; only with DATABENTO_API_KEY, which lives in the
 *              GitHub secrets): a symbol mapped to more than one instrument.
 *
 * Proposal: 'cut' when a restart after a long gap comes with a level jump
 * (the prices job's own rule) or an IPO falls in such a gap; 'review' for
 * every other suspect. The SEC and Finnhub answers are cached under
 * .cache/listing-audit (delete it to refresh).
 */

import fs from "node:fs";
import path from "node:path";
import pg from "pg";
import { env } from "../src/env.ts";
import { ENGINE_ROOT, SEC_USER_AGENT } from "../src/http.ts";
import { DatabentoClient } from "../src/options/client.ts";
import { PRICES_DATASET, PRICES_DATA_START, toDatabentoSymbol } from "../src/prices/daily.ts";
import { detectRelistings, type Listing } from "../src/prices/listings.ts";
import type { DayBar } from "../src/prices/store.ts";
import { addDays } from "../src/study/abnormal.ts";

const CACHE = path.join(ENGINE_ROOT, ".cache", "listing-audit");
const REG_FORMS = /^(S-1|F-1|S-4|F-4|S-11|10-12B|10-12G|20-F|40-F|10-K|10-KT|10-Q|8-K|6-K|8-A12B|8-A12G|424B[1-5]|DEF 14A|N-CSRS?|NPORT-P|485BPOS|497)(\/A)?$/;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Suspect = {
  ticker: string;
  firstBar: string;
  lastBar: string;
  bars: number;
  evidence: string[];
  proposed: { listedFrom: string; status: "cut" | "review" | "clear" } | null;
};

async function cachedJson(name: string, url: string, headers: Record<string, string>, minGapMs: number): Promise<unknown | null> {
  const f = path.join(CACHE, name);
  if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, "utf8"));
  for (let i = 0; i < 3; i++) {
    const res = await fetch(url, { headers }).catch(() => null);
    await sleep(minGapMs);
    if (res?.ok) {
      const body = await res.json();
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, JSON.stringify(body));
      return body;
    }
    if (res && res.status === 404) return null;
    await sleep(1500);
  }
  return null;
}

const sec = (name: string, url: string) => cachedJson(name, url, { "User-Agent": SEC_USER_AGENT, "Accept-Encoding": "gzip, deflate" }, 130);

/** The first registration or periodic filing of a CIK (the oldest page's start when there are older pages). Pure. */
export function firstRegistration(sub: { filings?: { recent?: { form?: string[]; filingDate?: string[] }; files?: Array<{ filingFrom?: string }> } }): { reg: string | null; prospectus: string | null } {
  const forms = sub.filings?.recent?.form ?? [];
  const dates = sub.filings?.recent?.filingDate ?? [];
  let reg: string | null = null;
  let prospectus: string | null = null;
  for (let i = 0; i < forms.length; i++) {
    const d = dates[i] ?? "";
    if (REG_FORMS.test(forms[i]!) && (!reg || d < reg)) reg = d;
    if (/^424B[14]$/.test(forms[i]!) && (!prospectus || d < prospectus)) prospectus = d;
  }
  const older = (sub.filings?.files ?? []).map((f) => f.filingFrom ?? "").filter(Boolean).sort()[0];
  if (older && (!reg || older < reg)) reg = older;
  return { reg, prospectus };
}

/** The first bar on or after `date`. Pure. */
const barOnOrAfter = (bars: readonly DayBar[], date: string) => bars.find((b) => b.date >= date) ?? null;

/** Whether the bars are continuous around `date`: no restart after a long gap and no 1.5x jump within 10 bars. Pure. */
export function continuousAround(bars: readonly DayBar[], date: string): boolean {
  const i = bars.findIndex((b) => b.date >= date);
  if (i < 0) return true;
  for (let k = Math.max(1, i - 10); k <= Math.min(bars.length - 1, i + 10); k++) {
    const a = bars[k - 1]!;
    const b = bars[k]!;
    if (detectRelistings("", [a, b]).length || Math.abs(Math.log(b.open / a.close)) >= Math.log(1.5)) return false;
  }
  return true;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const profiles = args.includes("--profiles");
  const outFile = args.includes("--out") ? args[args.indexOf("--out") + 1]! : path.join(ENGINE_ROOT, "out", "listing-audit.json");
  const url = env("DATABASE_URL");
  if (!url) throw new Error("DATABASE_URL is not set (environment or apps/web/.env.local)");
  const db = new pg.Client({ connectionString: url, ssl: /@(localhost|127\.0\.0\.1)/.test(url) ? false : { rejectUnauthorized: false }, options: "-c default_transaction_read_only=on" });
  await db.connect();
  const bars = new Map<string, DayBar[]>();
  const splitDays = new Set<string>();
  try {
    const res = await db.query(`select ticker, date::text as d, open, high, low, close, volume::text as v from public.prices_daily order by ticker, date`);
    for (const r of res.rows) {
      if (!bars.has(r.ticker)) bars.set(r.ticker, []);
      bars.get(r.ticker)!.push({ date: r.d, open: Number(r.open), high: Number(r.high), low: Number(r.low), close: Number(r.close), volume: Number(r.v) });
    }
    for (const r of (await db.query(`select ticker, date::text as d from public.prices_splits`)).rows) splitDays.add(`${r.ticker}|${r.d}`);
  } finally {
    await db.end().catch(() => undefined);
  }
  const tickers = [...bars.keys()].sort();
  console.log(`listing-audit: ${tickers.length} tickers in prices_daily`);
  const found = new Map<string, Suspect>();
  const suspect = (t: string): Suspect => {
    if (!found.has(t)) {
      const b = bars.get(t)!;
      found.set(t, { ticker: t, firstBar: b[0]!.date, lastBar: b[b.length - 1]!.date, bars: b.length, evidence: [], proposed: null });
    }
    return found.get(t)!;
  };
  const propose = (s: Suspect, listedFrom: string, status: "cut" | "review" | "clear") => {
    const rank = { cut: 3, review: 2, clear: 1 };
    if (!s.proposed || rank[status] > rank[s.proposed.status]) s.proposed = { listedFrom, status };
  };

  // Prices: restarts after a long gap, unexplained 2x jumps.
  const restarts = new Map<string, Listing[]>();
  for (const t of tickers) {
    const b = bars.get(t)!;
    const r = detectRelistings(t, b);
    if (r.length) restarts.set(t, r);
    for (const l of r) {
      const s = suspect(t);
      s.evidence.push(`prices: ${l.detail}`);
      propose(s, l.listedFrom, l.status);
    }
    for (let i = 1; i < b.length; i++) {
      const jump = Math.log(b[i]!.open / b[i - 1]!.close);
      if (Math.abs(jump) >= Math.log(2) && !splitDays.has(`${t}|${b[i]!.date}`) && !r.some((l) => l.listedFrom === b[i]!.date)) {
        suspect(t).evidence.push(`prices: ${b[i - 1]!.close} (${b[i - 1]!.date}) to open ${b[i]!.open} (${b[i]!.date}) with no split stored (a missed split, a crash or a reuse)`);
      }
    }
  }

  // SEC: ticker to CIK, first registration.
  const cte = (await sec("company_tickers_exchange.json", "https://www.sec.gov/files/company_tickers_exchange.json")) as { data: Array<[number, string, string, string]> } | null;
  const cikOf = new Map<string, [number, string]>();
  for (const [cik, name, t] of cte?.data ?? []) if (!cikOf.has(t)) cikOf.set(t, [cik, name]);
  let n = 0;
  for (const t of tickers) {
    const hit = cikOf.get(t);
    if (!hit) {
      suspect(t).evidence.push("SEC: no CIK for this ticker today (delisted, renamed or not an SEC filer)");
      continue;
    }
    const sub = (await sec(`sub/${hit[0]}.json`, `https://data.sec.gov/submissions/CIK${String(hit[0]).padStart(10, "0")}.json`)) as Parameters<typeof firstRegistration>[0] | null;
    if (++n % 200 === 0) console.log(`  SEC ${n}/${tickers.length}`);
    if (!sub) continue;
    const { reg, prospectus } = firstRegistration(sub);
    const b = bars.get(t)!;
    if (reg && reg > addDays(b[0]!.date, 30)) {
      const s = suspect(t);
      const at = prospectus && prospectus >= reg ? prospectus : reg;
      const cont = continuousAround(b, at);
      s.evidence.push(`SEC: CIK ${hit[0]} (${hit[1]}) first registration or periodic filing ${reg}${prospectus ? `, prospectus ${prospectus}` : ""}; prices ${cont ? "continuous there (a new registrant for the same listing?)" : "break there"}`);
      const first = barOnOrAfter(b, at);
      if (first) propose(s, first.date, cont ? "clear" : restarts.has(t) ? "cut" : "review");
    }
  }

  // Finnhub IPO calendar, month by month (it answers at most 200 deals a call).
  const key = env("FINNHUB_API_KEY");
  if (key) {
    const ipos = new Map<string, { date: string; name: string }>();
    for (let m = PRICES_DATA_START.slice(0, 7); m <= new Date().toISOString().slice(0, 7); m = addDays(`${m}-28`, 7).slice(0, 7)) {
      const body = (await cachedJson(`ipo/${m}.json`, `https://finnhub.io/api/v1/calendar/ipo?from=${m}-01&to=${m}-31`, { "X-Finnhub-Token": key }, 4000)) as { ipoCalendar?: Array<{ symbol?: string; date?: string; status?: string; name?: string }> } | null;
      for (const r of body?.ipoCalendar ?? []) {
        if (!r.symbol || !r.date || !["priced", "listed"].includes(String(r.status))) continue;
        ipos.set(r.symbol.replace(/\./g, "-"), { date: r.date, name: r.name ?? "" });
      }
    }
    for (const [t, ipo] of ipos) {
      const b = bars.get(t);
      if (!b || b[0]!.date >= ipo.date) continue;
      const s = suspect(t);
      s.evidence.push(`Finnhub IPO calendar: ${ipo.name} priced or listed ${ipo.date}, after the first stored bar ${b[0]!.date}`);
      const first = barOnOrAfter(b, ipo.date);
      const inGap = (restarts.get(t) ?? []).some((l) => first && l.listedFrom === first.date);
      if (first) propose(s, first.date, inGap ? "cut" : "review");
    }
    if (profiles) {
      for (const s of found.values()) {
        const p = (await cachedJson(`profile2/${s.ticker}.json`, `https://finnhub.io/api/v1/stock/profile2?symbol=${encodeURIComponent(s.ticker.replace(/-/g, "."))}`, { "X-Finnhub-Token": key }, 4000)) as { name?: string; ipo?: string } | null;
        if (p?.ipo) s.evidence.push(`Finnhub profile2: ${p.name ?? "?"}, ipo ${p.ipo}${p.ipo > s.firstBar ? " (after the first stored bar)" : ""}`);
      }
    }
  } else console.log("  FINNHUB_API_KEY is not set: no IPO calendar");

  // Nasdaq Trader: today's security name and ETF flag.
  const nasdaq = new Map<string, string>();
  for (const [file, symCol, nameCol, etfCol] of [["nasdaqlisted.txt", 0, 1, 6], ["otherlisted.txt", 0, 1, 4]] as const) {
    const txt = await fetch(`https://www.nasdaqtrader.com/dynamic/SymDir/${file}`).then((r) => (r.ok ? r.text() : ""), () => "");
    for (const line of txt.split("\n").slice(1)) {
      const c = line.split("|");
      if (c.length > etfCol) nasdaq.set(c[symCol]!.replace(/\./g, "-"), `${c[nameCol]}${c[etfCol] === "Y" ? " (ETF)" : ""}`);
    }
  }
  for (const s of found.values()) if (nasdaq.has(s.ticker)) s.evidence.push(`Nasdaq Trader today: ${nasdaq.get(s.ticker)}`);

  // Databento symbology (free) when the key is here.
  if (env("DATABENTO_API_KEY")) {
    const client = new DatabentoClient();
    for (let i = 0; i < tickers.length; i += 500) {
      const part = tickers.slice(i, i + 500);
      const body = (await client.resolve({ dataset: PRICES_DATASET, symbols: part.map(toDatabentoSymbol), stype_in: "raw_symbol", stype_out: "instrument_id", start_date: PRICES_DATA_START })) as { result?: Record<string, Array<{ d0: string; d1: string; s: string }>> };
      for (const t of part) {
        const spans = body.result?.[toDatabentoSymbol(t)] ?? [];
        const ids = [...new Set(spans.map((x) => x.s))];
        if (ids.length > 1) suspect(t).evidence.push(`Databento: ${toDatabentoSymbol(t)} maps to ${ids.length} instrument_ids (${spans.map((x) => `${x.s} ${x.d0}..${x.d1}`).join(", ")})`);
      }
    }
  } else console.log("  DATABENTO_API_KEY is not set: no symbology check (it runs in GitHub Actions)");

  const list = [...found.values()].sort((a, b) => {
    const rank = (s: Suspect) => (s.proposed?.status === "cut" ? 0 : s.proposed?.status === "review" ? 1 : s.proposed?.status === "clear" ? 3 : 2);
    return rank(a) - rank(b) || a.ticker.localeCompare(b.ticker);
  });
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, JSON.stringify({ at: new Date().toISOString(), tickers: tickers.length, suspects: list }, null, 2));
  for (const s of list) {
    if (!s.proposed) continue;
    console.log(`\n${s.ticker}  ${s.proposed.status.toUpperCase()} from ${s.proposed.listedFrom}  (stored ${s.firstBar} to ${s.lastBar}, ${s.bars} bars)`);
    for (const e of s.evidence) console.log(`  - ${e}`);
  }
  const other = list.filter((s) => !s.proposed);
  console.log(`\n${list.filter((s) => s.proposed?.status === "cut").length} to cut, ${list.filter((s) => s.proposed?.status === "review").length} to review, ${list.filter((s) => s.proposed?.status === "clear").length} cleared, ${other.length} with weaker signals (jumps without a stored split, no CIK): ${outFile}`);
}

const isMain = process.argv[1] && /listing-audit\.ts$/.test(process.argv[1]);
if (isMain) {
  main().catch((err) => {
    const msg = (err instanceof Error ? err.message : String(err)).replace(/postgres(ql)?:\/\/\S+/g, "postgres://***");
    console.error(`listing-audit failed: ${msg}`);
    process.exit(1);
  });
}
