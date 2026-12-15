/**
 * Direction AFTER events, two tests, walk-forward and out of sample:
 *
 *   A. Post-earnings drift: after the earnings reaction day, does the stock
 *      keep moving the way it reacted over the next 5, 10 and 20 sessions
 *      (abnormal vs its sector ETF, measured from the reaction-day close)?
 *   B. Ripple after big moves: after any stock moves 5%+ vs its sector ETF in
 *      a day, do its point-in-time suppliers, customers and competitors move
 *      the same way or the opposite way over the next 1, 5 and 10 sessions
 *      (from the trigger-day close)?
 *
 * Re-run from the repo root with:
 *
 *   pnpm --dir packages/engine exec node --import tsx ../../research/direction-after-events/run.ts
 *
 * Reads Supabase with SELECT only inside a read-only transaction, plus the
 * point-in-time link graph (apps/web/data/graph/_pit) and the stored SIC
 * sector files. Writes report.md, oos_test_a.csv and oos_test_b.csv in this
 * folder. No LLM, no paid data, no downloads, no other writes. Every number
 * in the report is computed here. Helpers copied from
 * research/earnings-direction/run.ts (that file runs on import, so it is not
 * imported).
 */

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { env } from "../../packages/engine/src/env.ts";
import { addDays } from "../../packages/engine/src/study/abnormal.ts";
import { SECTOR_ETF } from "../../packages/engine/src/study/earnings-events.ts";

const require = createRequire(new URL("../../packages/engine/package.json", import.meta.url));
const pg = require("pg") as typeof import("pg");

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
const COMMAND = "pnpm --dir packages/engine exec node --import tsx ../../research/direction-after-events/run.ts";
const SEED = 20261215;
const BOOT = 4000;
const PRICE_FROM = "2024-07-01";
const BAD_FLAGS = ["cik_mismatch", "price_source_disagree", "before_first_price", "amended"];
const ETFS = [...new Set(Object.values(SECTOR_ETF))];
const H_A = [5, 10, 20];
const H_B = [1, 5, 10];
const MIN_TRAIN_A = 1000; // a month is tested once this many earlier events have a known 20-session outcome
const MIN_TRAIN_B = 1000; // and for B once this many earlier link observations have a known 10-session outcome
const MIN_TRAIN_CELL = 100; // a cell gets a call in a month only with this many training observations
const TRIGGER = 0.05; // abnormal daily move that makes a trigger
const MAX_MOVE = 1.0; // daily abnormal moves beyond this are treated as data errors
const CLIP = 0.5; // forward abnormal returns are clipped here for the means (not for the hit rates)
const MIN_PRICE = 1; // trigger and linked stocks need a prior close of at least this

/* ------------------------------------------------------------ small helpers */

const pct = (x: number | null | undefined, d = 1) => (x === null || x === undefined || !Number.isFinite(x) ? "n/a" : (x * 100).toFixed(d) + "%");
const pp = (x: number | null | undefined, d = 2) => (x === null || x === undefined || !Number.isFinite(x) ? "n/a" : (x >= 0 ? "+" : "") + (x * 100).toFixed(d) + "%");
const fp = (p: number | null | undefined) => (p === null || p === undefined || !Number.isFinite(p) ? "n/a" : p < 0.0001 ? "<0.0001" : p.toFixed(4));
const sgn = (x: number) => (x > 0 ? 1 : x < 0 ? -1 : 0);
const clip = (x: number) => Math.max(-CLIP, Math.min(CLIP, x));
const table = (h: string[], rows: Array<Array<string | number>>) => [`| ${h.join(" | ")} |`, `| ${h.map(() => "---").join(" | ")} |`, ...rows.map((r) => `| ${r.join(" | ")} |`)].join("\n");

function mulberry32(a: number) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function wilson(k: number, n: number, z = 1.959964): { lo: number; hi: number } {
  if (n === 0) return { lo: NaN, hi: NaN };
  const p = k / n;
  const den = 1 + (z * z) / n;
  const c = p + (z * z) / (2 * n);
  const h = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return { lo: (c - h) / den, hi: (c + h) / den };
}

function quantile(sorted: readonly number[], q: number): number {
  if (!sorted.length) return NaN;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}

function normCdf(x: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989422804014327 * Math.exp((-x * x) / 2);
  const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x > 0 ? 1 - p : p;
}
const p2 = (z: number) => (Number.isFinite(z) ? Math.min(1, 2 * (1 - normCdf(Math.abs(z)))) : NaN);

function readJson<T>(file: string): T {
  return JSON.parse(fs.readFileSync(file, "utf8")) as T;
}

const weekOf = (d: string) => {
  const wd = new Date(`${d}T12:00:00Z`).getUTCDay();
  return addDays(d, -((wd + 6) % 7));
};
const weekIndex = (d: string) => Math.round(Date.parse(`${weekOf(d)}T12:00:00Z`) / (7 * 86400000));

/* ------------------------------------------------------------ scoring rows */

/** One out-of-sample observation: the rule's call, the event sign it refers to, the forward abnormal return. */
type Obs = { wk: number; pred: number; ref: number; y: number };

type Row = {
  test: "A" | "B";
  h: number;
  cell: string; // bucket or role/tier label
  split: string; // A: both/up/down reactions; B: always "all"
  obs: Obs[];
  monthsSame: number; // months the training data chose continuation / same way
  monthsOpp: number;
  trainNs: number[];
  n: number;
  hits: number;
  same: number; // continuation (A) or same way (B)
  ups: number;
  callUp: number;
  meanS: number; // mean clipped forward abnormal return in the event direction (continuation / same way)
  hit?: number;
  base?: number;
  bHit?: [number, number];
  bMean?: [number, number];
  bDiff?: [number, number];
  pHit?: number;
  pBase?: number;
  pMean?: number;
  pBinom?: number;
  qHit?: number;
  qBase?: number;
  qMean?: number;
};

function finishRow(r: Row) {
  r.n = r.obs.length;
  r.hits = r.obs.filter((o) => sgn(o.y) === o.pred).length;
  r.same = r.obs.filter((o) => sgn(o.y) === o.ref).length;
  r.ups = r.obs.filter((o) => o.y > 0).length;
  r.callUp = r.obs.filter((o) => o.pred === 1).length;
  r.meanS = r.n ? r.obs.reduce((a, o) => a + clip(o.y) * o.ref, 0) / r.n : NaN;
  r.hit = r.n ? r.hits / r.n : NaN;
}

/**
 * Joint block bootstrap over the population of out-of-sample observations of
 * one test and horizon: blocks of `bw` consecutive weeks are resampled with
 * replacement; each draw recomputes the row's rule hit rate, its mean drift
 * and the population's up share (for the base rate of the called direction).
 */
function bootstrapRows(rows: Row[], pop: Obs[], bw: number, rng: () => number) {
  const blockOf = (wk: number) => Math.floor(wk / bw);
  const blocks = [...new Set(pop.map((o) => blockOf(o.wk)))].sort((a, b) => a - b);
  const bi = new Map(blocks.map((b, i) => [b, i]));
  const B = blocks.length;
  const popN = new Float64Array(B);
  const popUp = new Float64Array(B);
  for (const o of pop) {
    const i = bi.get(blockOf(o.wk))!;
    popN[i]++;
    if (o.y > 0) popUp[i]++;
  }
  const upAll = popUp.reduce((a, b) => a + b, 0) / popN.reduce((a, b) => a + b, 0);
  const draws: number[][] = [];
  for (let b = 0; b < BOOT; b++) draws.push(Array.from({ length: B }, () => Math.floor(rng() * B)));
  for (const r of rows) {
    if (r.n < 30) continue;
    const n = new Float64Array(B);
    const h = new Float64Array(B);
    const cu = new Float64Array(B);
    const s = new Float64Array(B);
    for (const o of r.obs) {
      const i = bi.get(blockOf(o.wk))!;
      n[i]++;
      if (sgn(o.y) === o.pred) h[i]++;
      if (o.pred === 1) cu[i]++;
      s[i] += clip(o.y) * o.ref;
    }
    r.base = (r.callUp * upAll + (r.n - r.callUp) * (1 - upAll)) / r.n;
    const hs: number[] = [];
    const ms: number[] = [];
    const ds: number[] = [];
    for (const d of draws) {
      let N = 0, H = 0, CU = 0, S = 0, PN = 0, PU = 0;
      for (const i of d) {
        N += n[i]!;
        H += h[i]!;
        CU += cu[i]!;
        S += s[i]!;
        PN += popN[i]!;
        PU += popUp[i]!;
      }
      if (!N || !PN) continue;
      const u = PU / PN;
      hs.push(H / N);
      ms.push(S / N);
      ds.push(H / N - (CU * u + (N - CU) * (1 - u)) / N);
    }
    const sd = (xs: number[]) => {
      const m = xs.reduce((a, b) => a + b, 0) / xs.length;
      return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1));
    };
    const ci = (xs: number[]): [number, number] => {
      const so = [...xs].sort((a, b) => a - b);
      return [quantile(so, 0.025), quantile(so, 0.975)];
    };
    r.bHit = ci(hs);
    r.bMean = ci(ms);
    r.bDiff = ci(ds);
    r.pHit = p2((r.hit! - 0.5) / sd(hs));
    r.pMean = p2(r.meanS / sd(ms));
    r.pBase = p2((r.hit! - r.base) / sd(ds));
  }
  return upAll;
}

/* ------------------------------------------------------------ main */

async function main() {
  const log = (s: string) => console.log(s);

  // Link graph (point in time) and the tickers it covers.
  type Edge = { from: string; to: string; category: string; tier: string; firstSeen: string; endedAt: string | null };
  const pitDir = path.join(ROOT, "apps", "web", "data", "graph", "_pit");
  const edgeSet = new Map<string, Edge>();
  for (const f of fs.readdirSync(pitDir)) {
    const j = readJson<{ edges?: unknown }>(path.join(pitDir, f));
    if (!Array.isArray(j.edges)) continue;
    for (const e of j.edges as Edge[]) edgeSet.set(`${e.from}:${e.category}:${e.to}`, e);
  }
  const ROLES = ["supplier", "customer", "competitor"] as const;
  type Role = (typeof ROLES)[number];
  const inverse: Record<Role, Role> = { supplier: "customer", customer: "supplier", competitor: "competitor" };
  const TIER_RANK: Record<string, number> = { critical: 3, important: 2, marginal: 1 };
  type Link = { other: string; role: Role; tier: string; firstSeen: string; endedAt: string | null };
  const links = new Map<string, Link[]>();
  const edgeCount: Record<string, number> = {};
  let edgesUsed = 0;
  for (const e of edgeSet.values()) {
    if (!ROLES.includes(e.category as Role) || !e.to || !e.from || e.to === e.from) continue;
    edgesUsed++;
    edgeCount[`${e.category}|${e.tier}`] = (edgeCount[`${e.category}|${e.tier}`] ?? 0) + 1;
    const c = e.category as Role;
    // Edge from F to T with category C: T is F's C. Seen from T, F is the inverse.
    links.set(e.from, [...(links.get(e.from) ?? []), { other: e.to, role: c, tier: e.tier, firstSeen: e.firstSeen, endedAt: e.endedAt }]);
    links.set(e.to, [...(links.get(e.to) ?? []), { other: e.from, role: inverse[c], tier: e.tier, firstSeen: e.firstSeen, endedAt: e.endedAt }]);
  }
  const graphTickers = [...links.keys()];
  log(`graph: ${edgeSet.size} edges, ${edgesUsed} supplier/customer/competitor, ${graphTickers.length} tickers`);

  // Database reads (SELECT only, read-only transaction).
  const db = new pg.Client({ connectionString: env("DATABASE_URL")!, ssl: { rejectUnauthorized: false } });
  await db.connect();
  await db.query("begin transaction read only");
  const he = (
    await db.query(
      `select ticker, event_date::text as d, event_kind as kind, flags, sector_etf
       from public.historical_events where event_kind in ('earnings', 'preliminary') and event_date >= $1 order by ticker, event_date, filed_at, accession`,
      [PRICE_FROM],
    )
  ).rows as Array<{ ticker: string; d: string; kind: string; flags: string[] | null; sector_etf: string | null }>;
  const etfRows = (await db.query(`select distinct on (ticker) ticker, sector_etf from public.historical_events where sector_etf is not null order by ticker, event_date desc`)).rows as Array<{ ticker: string; sector_etf: string }>;
  const priceTickers = [...new Set([...he.map((r) => r.ticker), ...graphTickers, ...ETFS, "SPY"])];
  type Bar = { close: number; volume: number };
  const px = new Map<string, Map<string, Bar>>();
  for (let i = 0; i < priceTickers.length; i += 150) {
    const part = priceTickers.slice(i, i + 150);
    const rows = (await db.query(`select ticker, date::text as date, close, volume from public.prices_daily where ticker = any($1::text[]) and date >= $2`, [part, PRICE_FROM])).rows as Array<{ ticker: string; date: string; close: number; volume: string }>;
    for (const r of rows) {
      let m = px.get(r.ticker);
      if (!m) px.set(r.ticker, (m = new Map()));
      m.set(r.date, { close: Number(r.close), volume: Number(r.volume) });
    }
  }
  const splitRows = (await db.query(`select ticker, date::text as date, ratio from public.prices_splits where ratio <> 1`)).rows as Array<{ ticker: string; date: string; ratio: number }>;
  await db.query("rollback");
  await db.end();
  log(`prices for ${px.size} tickers; ${he.length} earnings/preliminary rows; ${splitRows.length} splits`);

  // Session calendar and split-adjusted closes (all on the latest share basis; returns are ratios so the basis does not matter).
  const sessions = [...px.get("SPY")!.keys()].sort();
  const sIdx = new Map(sessions.map((d, i) => [d, i]));
  const S = sessions.length;
  const lastPrice = sessions.at(-1)!;
  const splitsBy = new Map<string, Array<{ date: string; ratio: number }>>();
  for (const s of splitRows) splitsBy.set(s.ticker, [...(splitsBy.get(s.ticker) ?? []), { date: s.date, ratio: Number(s.ratio) }]);
  const adj = new Map<string, Float64Array>();
  const raw = new Map<string, Float64Array>();
  for (const [t, m] of px) {
    const a = new Float64Array(S).fill(NaN);
    const r = new Float64Array(S).fill(NaN);
    const sp = splitsBy.get(t) ?? [];
    for (let i = 0; i < S; i++) {
      const b = m.get(sessions[i]!);
      if (!b || !(b.close > 0) || b.volume === 0) continue;
      let f = 1;
      for (const s of sp) if (s.date > sessions[i]!) f *= s.ratio;
      a[i] = b.close / f;
      r[i] = b.close;
    }
    adj.set(t, a);
    raw.set(t, r);
  }
  const ret = (t: string, i0: number, i1: number): number | null => {
    const a = adj.get(t);
    if (!a || i0 < 0 || i1 >= S) return null;
    const x = a[i0]!;
    const y = a[i1]!;
    return Number.isFinite(x) && Number.isFinite(y) ? y / x - 1 : null;
  };
  const abn = (t: string, etf: string, i0: number, i1: number): number | null => {
    const r = ret(t, i0, i1);
    const e = ret(etf, i0, i1);
    return r === null || e === null ? null : r - e;
  };

  // Sector ETF per ticker: historical_events first (as in the earlier study), then the SEC SIC code, then the graph's own sector.
  const { sectorFor } = (await import(pathToFileURL(path.join(ROOT, "apps", "web", "scripts", "sic-sectors.mjs")).href)) as { sectorFor: (t: string, sic: number | undefined) => string | null };
  const sic = readJson<{ sic: Record<string, number> }>(path.join(ROOT, "packages", "engine", "data", "company-sic.json")).sic;
  const ind = readJson<{ companies: Record<string, [number, number | null]> }>(path.join(ROOT, "packages", "engine", "data", "company-industry.json")).companies;
  const allNodes = readJson<{ n: Array<[string, string, number, string]> }>(path.join(ROOT, "apps", "web", "data", "graph", "_all.json")).n;
  const graphSector = new Map(allNodes.map((n) => [n[0], n[3]]));
  const etfOf = new Map<string, string>(etfRows.map((r) => [r.ticker, r.sector_etf]));
  const etfSource: Record<string, number> = { historical_events: 0, sic: 0, graph_sector: 0, none: 0 };
  const etfFor = (t: string): string | null => {
    if (etfOf.has(t)) return etfOf.get(t)!;
    const s1 = sectorFor(t, sic[t] ?? ind[t]?.[0]);
    if (s1 && SECTOR_ETF[s1]) return SECTOR_ETF[s1]!;
    const s2 = graphSector.get(t);
    if (s2 && SECTOR_ETF[s2]) return SECTOR_ETF[s2]!;
    return null;
  };
  for (const t of graphTickers) {
    if (etfOf.has(t)) etfSource.historical_events!++;
    else if (sectorFor(t, sic[t] ?? ind[t]?.[0])) etfSource.sic!++;
    else if (graphSector.get(t) && SECTOR_ETF[graphSector.get(t)!]) etfSource.graph_sector!++;
    else etfSource.none!++;
  }

  // Earnings (and preliminary results) reaction days, for Test A and for the Test B exclusion.
  const earnDay = new Set<string>();
  for (const r of he) earnDay.add(`${r.ticker}:${r.d}`);
  const heTickers = new Set(he.map((r) => r.ticker));

  const months = (from: string, to: string) => {
    const out: string[] = [];
    let m = from.slice(0, 7);
    while (m <= to.slice(0, 7)) {
      out.push(m);
      const [y, mo] = m.split("-").map(Number) as [number, number];
      m = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, "0")}`;
    }
    return out;
  };
  const monthStart = (m: string) => `${m}-01`;
  const knownBy = (i: number, h: number, mStart: string) => i + h < S && sessions[i + h]! < mStart;

  /* ============================================================ Test A */

  type EvA = { ticker: string; etf: string; d: string; i: number; month: string; wk: number; r: number; fwd: Record<number, number | null>; q?: number; calls: Record<string, number> };
  const evs: EvA[] = [];
  const dropA: Record<string, number> = {};
  const dA = (k: string) => (dropA[k] = (dropA[k] ?? 0) + 1);
  {
    const seen = new Set<string>();
    for (const r of he) {
      if (r.kind !== "earnings") continue;
      const k = `${r.ticker}:${r.d}`;
      if (seen.has(k)) continue;
      seen.add(k);
      if (r.flags?.some((f) => BAD_FLAGS.includes(f))) { dA("flagged (CIK mismatch, price source disagreement, amended, before first price)"); continue; }
      const etf = r.sector_etf ?? etfFor(r.ticker);
      if (!etf || etf === r.ticker) { dA("no sector ETF"); continue; }
      const i = sIdx.get(r.d);
      if (i === undefined || i < 1) { dA("reaction day not a stored session"); continue; }
      const rr = abn(r.ticker, etf, i - 1, i);
      if (rr === null) { dA("missing price on the reaction day or the day before"); continue; }
      if (Math.abs(rr) > MAX_MOVE) { dA("abnormal reaction over 100% (data error guard)"); continue; }
      if (rr === 0) { dA("zero abnormal reaction"); continue; }
      const fwd: Record<number, number | null> = {};
      for (const h of H_A) fwd[h] = abn(r.ticker, etf, i, i + h);
      evs.push({ ticker: r.ticker, etf, d: r.d, i, month: r.d.slice(0, 7), wk: weekIndex(r.d), r: rr, fwd, calls: {} });
    }
  }
  log(`Test A: ${evs.length} earnings reactions`);

  const BUCKETS_A = ["all", "Q1", "Q2", "Q3", "Q4", "Q5", "5%+", "10%+"];
  const SPLITS_A = ["both", "up", "down"];
  const inBucket = (e: EvA, q: number, b: string) => b === "all" || (b === "5%+" ? Math.abs(e.r) >= 0.05 : b === "10%+" ? Math.abs(e.r) >= 0.1 : `Q${q + 1}` === b);
  const inSplit = (e: EvA, s: string) => s === "both" || (s === "up" ? e.r > 0 : e.r < 0);
  const monthsA = months(evs.map((e) => e.d).sort()[0]!, evs.map((e) => e.d).sort().at(-1)!);
  const testMonthsA = monthsA.filter((m) => evs.filter((e) => knownBy(e.i, 20, monthStart(m))).length >= MIN_TRAIN_A);
  const edgesA = new Map<string, number[]>();
  const rowsA: Row[] = [];
  const rowA = new Map<string, Row>();
  for (const h of H_A)
    for (const b of BUCKETS_A)
      for (const s of SPLITS_A) {
        const r: Row = { test: "A", h, cell: b, split: s, obs: [], monthsSame: 0, monthsOpp: 0, trainNs: [], n: 0, hits: 0, same: 0, ups: 0, callUp: 0, meanS: NaN };
        rowsA.push(r);
        rowA.set(`${h}|${b}|${s}`, r);
      }
  for (const m of testMonthsA) {
    const ms = monthStart(m);
    const prior = evs.filter((e) => e.d < ms);
    const edges = [0.2, 0.4, 0.6, 0.8].map((q) => quantile(prior.map((e) => Math.abs(e.r)).sort((a, b) => a - b), q));
    edgesA.set(m, edges);
    const qOf = (e: EvA) => edges.filter((x) => Math.abs(e.r) > x).length;
    const test = evs.filter((e) => e.month === m);
    for (const e of test) e.q = qOf(e);
    for (const h of H_A) {
      const train = prior.filter((e) => knownBy(e.i, h, ms) && e.fwd[h] !== null && e.fwd[h] !== 0).map((e) => ({ e, q: qOf(e) }));
      for (const b of BUCKETS_A)
        for (const s of SPLITS_A) {
          const tr = train.filter((x) => inBucket(x.e, x.q, b) && inSplit(x.e, s));
          if (tr.length < MIN_TRAIN_CELL) continue;
          const cont = tr.filter((x) => sgn(x.e.fwd[h]!) === sgn(x.e.r)).length / tr.length;
          const dir = cont >= 0.5 ? 1 : -1;
          const row = rowA.get(`${h}|${b}|${s}`)!;
          if (dir === 1) row.monthsSame++;
          else row.monthsOpp++;
          row.trainNs.push(tr.length);
          for (const e of test) {
            const y = e.fwd[h];
            if (y === null || y === 0 || !inBucket(e, e.q!, b) || !inSplit(e, s)) continue;
            row.obs.push({ wk: e.wk, pred: dir * sgn(e.r), ref: sgn(e.r), y });
            if (b === "all" && s === "both") e.calls[`h${h}`] = dir * sgn(e.r);
          }
        }
    }
  }
  for (const r of rowsA) finishRow(r);

  /* ============================================================ Test B */

  type Trig = { t: string; i: number; a: number; earn: boolean };
  const triggers: Trig[] = [];
  let triggerGuard = 0;
  let triggerDays = 0;
  for (const t of graphTickers) {
    const etf = etfFor(t);
    const rw = raw.get(t);
    if (!etf || !rw || etf === t) continue;
    for (let i = 1; i < S; i++) {
      const a = abn(t, etf, i - 1, i);
      if (a === null) continue;
      triggerDays++;
      if (!(rw[i - 1]! >= MIN_PRICE) || Math.abs(a) < TRIGGER) continue;
      if (Math.abs(a) > MAX_MOVE) { triggerGuard++; continue; }
      triggers.push({ t, i, a, earn: earnDay.has(`${t}:${sessions[i]}`) });
    }
  }
  log(`Test B: ${triggers.length} triggers over ${triggerDays} stock-days`);

  type Pair = { T: string; L: string; i: number; wk: number; month: string; a: number; earn: boolean; role: Role; tier: string; fwd: Record<number, number | null>; lEarnIn: Record<number, boolean> };
  const pairs: Pair[] = [];
  const dropB: Record<string, number> = {};
  const dB = (k: string) => (dropB[k] = (dropB[k] ?? 0) + 1);
  let trigWithLink = 0;
  for (const tr of triggers) {
    const d = sessions[tr.i]!;
    const best = new Map<string, Link>(); // per linked ticker and role, the highest tier among active links
    for (const l of links.get(tr.t) ?? []) {
      if (!(l.firstSeen < d) || (l.endedAt && l.endedAt <= d)) continue;
      const k = `${l.other}|${l.role}`;
      const prev = best.get(k);
      if (!prev || (TIER_RANK[l.tier] ?? 0) > (TIER_RANK[prev.tier] ?? 0)) best.set(k, l);
    }
    if (best.size) trigWithLink++;
    for (const l of best.values()) {
      const etfL = etfFor(l.other);
      if (!etfL || etfL === l.other) { dB("linked stock has no sector ETF"); continue; }
      const own = abn(l.other, etfL, tr.i - 1, tr.i);
      if (own === null) { dB("linked stock has no price on the trigger day or the day before"); continue; }
      if (!(raw.get(l.other)![tr.i]! >= MIN_PRICE)) { dB("linked stock closed under $1 on the trigger day"); continue; }
      if (earnDay.has(`${l.other}:${d}`)) { dB("linked stock had its own earnings on the trigger day"); continue; }
      if (Math.abs(own) >= TRIGGER) { dB("linked stock had its own 5%+ abnormal move on the trigger day"); continue; }
      const fwd: Record<number, number | null> = {};
      const lEarnIn: Record<number, boolean> = {};
      for (const h of H_B) {
        fwd[h] = abn(l.other, etfL, tr.i, tr.i + h);
        lEarnIn[h] = false;
        for (let k = 1; k <= h && tr.i + k < S; k++) if (earnDay.has(`${l.other}:${sessions[tr.i + k]}`)) lEarnIn[h] = true;
      }
      pairs.push({ T: tr.t, L: l.other, i: tr.i, wk: weekIndex(d), month: d.slice(0, 7), a: tr.a, earn: tr.earn, role: l.role, tier: l.tier, fwd, lEarnIn });
    }
  }
  log(`Test B: ${trigWithLink} triggers with an active link, ${pairs.length} pairs kept`);

  type CellB = { key: string; label: string; f: (p: Pair) => boolean };
  const RN: Record<Role, string> = { supplier: "Suppliers", customer: "Customers", competitor: "Competitors" };
  const CELLS_B: CellB[] = [{ key: "all", label: "All links", f: () => true }];
  for (const r of ROLES) {
    CELLS_B.push({ key: r, label: `${RN[r]}, all tiers`, f: (p) => p.role === r });
    for (const t of r === "competitor" ? ["important", "marginal"] : ["critical", "important", "marginal"]) CELLS_B.push({ key: `${r}|${t}`, label: `${RN[r]}, ${t} tier`, f: (p) => p.role === r && p.tier === t });
  }
  for (const r of ROLES) {
    CELLS_B.push({ key: `${r}|5-10`, label: `${RN[r]}, trigger 5% to 10%`, f: (p) => p.role === r && Math.abs(p.a) < 0.1 });
    CELLS_B.push({ key: `${r}|10+`, label: `${RN[r]}, trigger 10%+`, f: (p) => p.role === r && Math.abs(p.a) >= 0.1 });
  }
  for (const r of ROLES) {
    CELLS_B.push({ key: `${r}|earn`, label: `${RN[r]}, trigger on its earnings day`, f: (p) => p.role === r && p.earn });
    CELLS_B.push({ key: `${r}|other`, label: `${RN[r]}, trigger on another day`, f: (p) => p.role === r && !p.earn });
  }

  // Dedupe inside each cell: one observation per linked stock and trigger day; the trigger sign is the sign of the summed trigger moves.
  type ObsB = { L: string; i: number; wk: number; month: string; ref: number; fwd: Record<number, number | null>; nPairs: number };
  const dedupe = (ps: Pair[]): { obs: ObsB[]; conflicts: number } => {
    const g = new Map<string, { L: string; i: number; wk: number; month: string; sum: number; fwd: Record<number, number | null>; n: number; signs: Set<number> }>();
    for (const p of ps) {
      const k = `${p.L}|${p.i}`;
      const x = g.get(k) ?? { L: p.L, i: p.i, wk: p.wk, month: p.month, sum: 0, fwd: p.fwd, n: 0, signs: new Set<number>() };
      x.sum += p.a;
      x.n++;
      x.signs.add(sgn(p.a));
      g.set(k, x);
    }
    const obs: ObsB[] = [];
    let conflicts = 0;
    for (const x of g.values()) {
      if (x.signs.size > 1) conflicts++;
      if (sgn(x.sum) === 0) continue;
      obs.push({ L: x.L, i: x.i, wk: x.wk, month: x.month, ref: sgn(x.sum), fwd: x.fwd, nPairs: x.n });
    }
    return { obs, conflicts };
  };
  const cellData = new Map<string, { pairs: number; obs: ObsB[]; conflicts: number; trig: number }>();
  for (const c of CELLS_B) {
    const ps = pairs.filter(c.f);
    const { obs, conflicts } = dedupe(ps);
    cellData.set(c.key, { pairs: ps.length, obs, conflicts, trig: new Set(ps.map((p) => `${p.T}|${p.i}`)).size });
  }
  const allObs = cellData.get("all")!.obs;
  const monthsB = months(sessions[1]!, lastPrice);
  const testMonthsB = monthsB.filter((m) => allObs.filter((o) => knownBy(o.i, 10, monthStart(m)) && o.fwd[10] !== null).length >= MIN_TRAIN_B);
  const rowsB: Row[] = [];
  const rowB = new Map<string, Row>();
  const callsB = new Map<string, number>(); // `${cell}|${L}|${i}|${h}` -> call
  for (const h of H_B)
    for (const c of CELLS_B) {
      const r: Row = { test: "B", h, cell: c.key, split: "all", obs: [], monthsSame: 0, monthsOpp: 0, trainNs: [], n: 0, hits: 0, same: 0, ups: 0, callUp: 0, meanS: NaN };
      rowsB.push(r);
      rowB.set(`${h}|${c.key}`, r);
    }
  for (const m of testMonthsB) {
    const ms = monthStart(m);
    for (const c of CELLS_B) {
      const obs = cellData.get(c.key)!.obs;
      for (const h of H_B) {
        const tr = obs.filter((o) => knownBy(o.i, h, ms) && o.fwd[h] !== null && o.fwd[h] !== 0);
        if (tr.length < MIN_TRAIN_CELL) continue;
        const same = tr.filter((o) => sgn(o.fwd[h]!) === o.ref).length / tr.length;
        const dir = same >= 0.5 ? 1 : -1;
        const row = rowB.get(`${h}|${c.key}`)!;
        if (dir === 1) row.monthsSame++;
        else row.monthsOpp++;
        row.trainNs.push(tr.length);
        for (const o of obs) {
          const y = o.fwd[h];
          if (o.month !== m || y === null || y === 0) continue;
          row.obs.push({ wk: o.wk, pred: dir * o.ref, ref: o.ref, y });
          callsB.set(`${c.key}|${o.L}|${o.i}|${h}`, dir * o.ref);
        }
      }
    }
  }
  for (const r of rowsB) finishRow(r);

  /* ============================================================ statistics */

  const rng = mulberry32(SEED);
  const upAllA = new Map<number, number>();
  const upAllB = new Map<number, number>();
  for (const h of H_A) upAllA.set(h, bootstrapRows(rowsA.filter((r) => r.h === h), rowA.get(`${h}|all|both`)!.obs, Math.ceil(h / 5), rng));
  for (const h of H_B) upAllB.set(h, bootstrapRows(rowsB.filter((r) => r.h === h), rowB.get(`${h}|all`)!.obs, Math.ceil(h / 5), rng));
  const allRows = [...rowsA, ...rowsB];
  for (const r of allRows) {
    // Exact binomial against 50% for reference only (ignores clustering; the BH uses the block-bootstrap p values).
    if (r.n >= 30) r.pBinom = binom2(r.hits, r.n);
  }

  // Benjamini-Hochberg over every test of every row with at least 30 observations: rule hit vs 50%, rule hit vs base, mean drift vs 0.
  type T = { r: Row; kind: "hit" | "base" | "mean"; p: number };
  const tests: T[] = [];
  for (const r of allRows) {
    if (r.n < 30) continue;
    for (const kind of ["hit", "base", "mean"] as const) {
      const p = kind === "hit" ? r.pHit! : kind === "base" ? r.pBase! : r.pMean!;
      if (Number.isFinite(p)) tests.push({ r, kind, p });
    }
  }
  {
    const sorted = [...tests].sort((a, b) => a.p - b.p);
    let prev = 1;
    for (let i = sorted.length - 1; i >= 0; i--) {
      const q = Math.min(prev, (sorted[i]!.p * sorted.length) / (i + 1));
      const t = sorted[i]!;
      if (t.kind === "hit") t.r.qHit = q;
      else if (t.kind === "base") t.r.qBase = q;
      else t.r.qMean = q;
      prev = q;
    }
  }
  const M = tests.length;
  const tested = allRows.filter((r) => r.n >= 30);
  const ship = tested.filter((r) => r.n >= 200 && r.hit! >= 0.6 && r.qHit! < 0.05 && r.qBase! < 0.05 && r.hit! > r.base!);
  const sig = tests.filter((t) => (t.kind === "hit" ? t.r.qHit : t.kind === "base" ? t.r.qBase : t.r.qMean)! < 0.05);

  /* ============================================================ outputs */

  const cell = (v: unknown) => (v === null || v === undefined || (typeof v === "number" && !Number.isFinite(v)) ? "" : typeof v === "number" ? String(Math.round(v * 1e6) / 1e6) : String(v));
  {
    const cols = ["ticker", "sector_etf", "reaction_session", "abnormal_reaction", "reaction_quintile", ...H_A.map((h) => `abn_drift_${h}`), ...H_A.map((h) => `call_${h}`)];
    const out = [cols.join(",")];
    for (const e of evs.filter((e) => testMonthsA.includes(e.month))) out.push([e.ticker, e.etf, e.d, e.r, e.q! + 1, ...H_A.map((h) => e.fwd[h]), ...H_A.map((h) => e.calls[`h${h}`])].map(cell).join(","));
    fs.writeFileSync(path.join(HERE, "oos_test_a.csv"), out.join("\n") + "\n");
  }
  {
    const cols = ["trigger", "linked", "trigger_session", "trigger_abnormal", "trigger_on_earnings", "role", "tier", ...H_B.map((h) => `linked_abn_${h}`), ...H_B.map((h) => `linked_earnings_within_${h}`), ...H_B.map((h) => `role_cell_call_${h}`)];
    const out = [cols.join(",")];
    for (const p of pairs.filter((p) => testMonthsB.includes(p.month))) out.push([p.T, p.L, sessions[p.i], p.a, p.earn ? 1 : 0, p.role, p.tier, ...H_B.map((h) => p.fwd[h]), ...H_B.map((h) => (p.lEarnIn[h] ? 1 : 0)), ...H_B.map((h) => callsB.get(`${p.role}|${p.L}|${p.i}|${h}`))].map(cell).join(","));
    fs.writeFileSync(path.join(HERE, "oos_test_b.csv"), out.join("\n") + "\n");
  }

  const BL: Record<string, string> = { all: "All reactions", Q1: "Q1 (smallest)", Q2: "Q2", Q3: "Q3", Q4: "Q4", Q5: "Q5 (largest)", "5%+": "5%+ abnormal", "10%+": "10%+ abnormal" };
  const SL: Record<string, string> = { both: "up and down", up: "up", down: "down" };
  const CL = new Map(CELLS_B.map((c) => [c.key, c.label]));
  const name = (r: Row) => (r.test === "A" ? `Test A, ${r.h} sessions, ${BL[r.cell]}, ${SL[r.split]} reactions` : `Test B, ${r.h} session${r.h > 1 ? "s" : ""}, ${CL.get(r.cell)}`);
  const ruleTxt = (r: Row, same: string, opp: string) => (r.monthsSame + r.monthsOpp === 0 ? "no call" : r.monthsOpp === 0 ? same : r.monthsSame === 0 ? opp : `${same} ${r.monthsSame} / ${opp} ${r.monthsOpp} months`);
  const line = (r: Row) => `${name(r)}: rule right ${pct(r.hit)} on ${r.n} (Wilson ${pct(wilson(r.hits, r.n).lo)} to ${pct(wilson(r.hits, r.n).hi)}, block bootstrap ${pct(r.bHit?.[0])} to ${pct(r.bHit?.[1])}); base rate of the called direction ${pct(r.base)}, always up ${pct(r.ups / r.n)}; BH q ${fp(r.qHit)} vs 50%, ${fp(r.qBase)} vs base`;
  const HEAD = ["N", "Same way (raw)", "Rule (fitted on training)", "Rule right", "Wilson 95%", "Block bootstrap 95%", "Always up (same events)", "Base rate of called direction", "q vs 50%", "q vs base", "Mean drift in event direction", "Bootstrap 95%", "q mean"];
  const cols = (r: Row, same: string, opp: string): Array<string | number> =>
    r.n === 0
      ? [0, "n/a", ruleTxt(r, same, opp), "n/a", "", "", "", "", "", "", "", "", ""]
      : [r.n, pct(r.same / r.n), ruleTxt(r, same, opp), pct(r.hit), `${pct(wilson(r.hits, r.n).lo)} to ${pct(wilson(r.hits, r.n).hi)}`, r.bHit ? `${pct(r.bHit[0])} to ${pct(r.bHit[1])}` : "n/a", pct(r.ups / r.n), pct(r.base), fp(r.qHit), fp(r.qBase), pp(r.meanS), r.bMean ? `${pp(r.bMean[0])} to ${pp(r.bMean[1])}` : "n/a", fp(r.qMean)];
  const best = (rs: Row[]) => rs.filter((r) => r.n >= 200).sort((a, b) => b.hit! - a.hit!)[0];
  const bestA = best(rowsA);
  const bestB = best(rowsB);
  const bestMeanA = rowsA.filter((r) => r.n >= 200 && r.qMean !== undefined).sort((a, b) => a.qMean! - b.qMean!)[0];
  const bestMeanB = rowsB.filter((r) => r.n >= 200 && r.qMean !== undefined).sort((a, b) => a.qMean! - b.qMean!)[0];
  const oosA = evs.filter((e) => testMonthsA.includes(e.month));
  const oosPairs = pairs.filter((p) => testMonthsB.includes(p.month));

  const md: string[] = [];
  const P = (s = "") => md.push(s);
  P("# Direction after events: post-earnings drift and ripples to linked companies");
  P();
  P(`Generated ${new Date().toISOString().slice(0, 10)} by research/direction-after-events/run.ts. Every number below comes from that script, from stored data only: no language model produced any number, no paid data was pulled, nothing was downloaded, and the database was read with SELECT only inside a read-only transaction.`);
  P();
  P("## Summary");
  P();
  P(`- **Ship-worthy (a bucket whose out-of-sample rule is right at least 60% of the time on 200+ events, passing BH at 5% against 50% and against the base rate): ${ship.length ? "YES" : "NO"}.** ${ship.length ? ship.map(line).join("; ") : "No bucket of either test qualifies."}`);
  if (bestA) P(`- **Test A, best bucket with 200+ events:** ${line(bestA)}.`);
  if (bestB) P(`- **Test B, best bucket with 200+ events:** ${line(bestB)}.`);
  if (bestMeanA) P(`- **Test A, strongest mean drift (lowest q, 200+ events):** ${name(bestMeanA)}: mean abnormal drift in the reaction direction ${pp(bestMeanA.meanS)} (block bootstrap ${pp(bestMeanA.bMean?.[0])} to ${pp(bestMeanA.bMean?.[1])}), BH q ${fp(bestMeanA.qMean)}.`);
  if (bestMeanB) P(`- **Test B, strongest mean move (lowest q, 200+ observations):** ${name(bestMeanB)}: mean abnormal return in the trigger direction ${pp(bestMeanB.meanS)} (block bootstrap ${pp(bestMeanB.bMean?.[0])} to ${pp(bestMeanB.bMean?.[1])}), BH q ${fp(bestMeanB.qMean)}.`);
  P(`- **Multiple testing:** ${M} tests (${tested.length} rows with 30+ observations, three tests each). ${sig.length ? `${sig.length} pass BH at 5%: listed under "BH results".` : "None passes BH at 5%."}`);
  P();

  P("## Data coverage and counts");
  P();
  P(`- Prices: prices_daily closes from ${sessions[0]} to ${lastPrice} (${S} sessions), put on one share basis with prices_splits; a bar with zero volume counts as missing. Sector ETFs: the eleven SPDR sector ETFs (${ETFS.join(", ")}), with SPY for the few historical_events rows that fell back to it.`);
  P(`- Abnormal return = stock return minus its sector ETF's return over the same closes (simple difference, as in historical_events).`);
  P(`- **Test A events:** earnings rows of historical_events with a reaction day from ${PRICE_FROM} (the first stored price) on, one per ticker and reaction day, first filed. ${evs.length} reactions kept from ${new Set(evs.map((e) => e.ticker)).size} tickers; dropped: ${Object.entries(dropA).map(([k, v]) => `${k} ${v}`).join("; ") || "none"}. Reaction day = d0 of historical_events (the first session whose close follows the 8-K acceptance), so before-open and after-close releases are both handled. Out of sample: ${testMonthsA[0]} to ${testMonthsA.at(-1)} (${testMonthsA.length} months, ${oosA.length} reactions; ${H_A.map((h) => `${rowA.get(`${h}|all|both`)!.n} with a ${h}-session outcome`).join(", ")}). Reactions after ${sessions[S - 21]} have no 20-session outcome yet.`);
  P(`- **Test B links:** the point-in-time graph (apps/web/data/graph/_pit): ${edgeSet.size} edges, ${edgesUsed} of them supplier, customer or competitor (partners left out) over ${graphTickers.length} tickers. By category and tier: ${Object.entries(edgeCount).sort().map(([k, v]) => `${k.replace("|", " ")} ${v}`).join(", ")}. An edge from F to T with category C means T is F's C, so seen from T, F is the inverse role (a supplier's customer). A link counts for a trigger on day t only if it was first seen in a filing strictly before t and had not ended by t, so there is no look-ahead in the links. Most links were first seen in filings from February 2026 on, so most usable pairs fall in 2026.`);
  P(`- Sector ETF per graph ticker: historical_events ${etfSource.historical_events}, SEC SIC code ${etfSource.sic}, graph sector label ${etfSource.graph_sector}, none ${etfSource.none} (left out).`);
  P(`- **Test B triggers:** ${triggers.length} stock-days with an abnormal move of 5% or more (of ${triggerDays} graph stock-days with an abnormal return; prior close at least $${MIN_PRICE}; ${triggerGuard} moves over 100% dropped as likely data errors). ${triggers.filter((t) => t.earn).length} of them were on the stock's own earnings day (an earnings or preliminary-results reaction day in historical_events; the "trigger on its earnings day" cells use this). ${trigWithLink} triggers had at least one active link.`);
  P(`- **Test B pairs:** ${pairs.length} trigger and linked-stock pairs kept (one per role; the highest tier when several links give the same role). Dropped: ${Object.entries(dropB).map(([k, v]) => `${k} ${v}`).join("; ")}. The own-earnings exclusion uses historical_events (earnings and preliminary results), which covers ${[...new Set(pairs.map((p) => p.L))].filter((t) => heTickers.has(t)).length} of the ${new Set(pairs.map((p) => p.L)).size} linked tickers; for the others only the 5%+ own-move rule applies. Out of sample: ${testMonthsB[0] ?? "n/a"} to ${testMonthsB.at(-1) ?? "n/a"} (${testMonthsB.length} months, ${oosPairs.length} pairs).`);
  P();
  P("Pairs and deduplicated observations per Test B cell (whole period):");
  P();
  P(table(["Cell", "Triggers", "Pairs", "Observations after dedupe", "Linked stock and day with triggers of both signs", "Out-of-sample observations (1 / 5 / 10 sessions)"], CELLS_B.map((c) => {
    const d = cellData.get(c.key)!;
    return [c.label, d.trig, d.pairs, d.obs.length, d.conflicts, H_B.map((h) => rowB.get(`${h}|${c.key}`)!.n).join(" / ")];
  })));
  P();
  P("Out-of-sample pairs by month (all links):");
  P();
  P(table(["Month", "Pairs", "Observations after dedupe"], testMonthsB.map((m) => [m, oosPairs.filter((p) => p.month === m).length, allObs.filter((o) => o.month === m).length])));
  P();

  P("## Method");
  P();
  P(`- **Walk-forward, out of sample:** for each test month M, everything is decided on data known before the first day of M and then applied to M. Training uses only observations whose forward window had closed before M began (a 20-session drift from late in the previous month is not yet known, so it is not used). Test A tests a month once at least ${MIN_TRAIN_A} earlier reactions have a known 20-session outcome; Test B once at least ${MIN_TRAIN_B} earlier link observations have a known 10-session outcome. A cell gets a call in a month only with at least ${MIN_TRAIN_CELL} training observations in that cell. No shuffling across time.`);
  P(`- **What is fitted on training data:** (1) Test A's quintile edges of the absolute abnormal reaction, re-fitted each month on all earlier reactions; the 5%+ and 10%+ cuts are fixed. (2) The direction of the rule in each cell: "continues" (A) or "same way as the trigger" (B) when that was right at least half the time in training, else the opposite. The raw same-way share is shown next to it.`);
  P(`- **Test A:** reaction = the abnormal return on the reaction day (close before to close of d0). Drift = abnormal return from the reaction-day close to the close ${H_A.join(", ")} sessions later. "Continues" = drift has the reaction's sign. Split into up reactions, down reactions and both.`);
  P(`- **Test B:** trigger = a graph stock with an abnormal daily move of 5% or more, for any reason. Linked stocks = its suppliers, customers and competitors active on that day. Linked return = abnormal return of the linked stock from the trigger-day close to ${H_B.join(", ")} sessions later, so the trigger day itself never overlaps. Pairs are dropped when the linked stock had its own earnings that day or its own 5%+ abnormal move. Role and tier are the linked stock's role relative to the trigger and the link's tier from the filing. Extra cells split by trigger size (5% to 10%, 10%+, fixed cut) and by whether the trigger fell on its own earnings day.`);
  P(`- **Clustering and dedupe:** many triggers share a day and many share linked names. Inside each cell, pairs are collapsed to one observation per linked stock and day; its trigger sign is the sign of the summed trigger moves (the net push), and a day whose triggers net to zero is dropped. Overlap that remains (the same linked stock on nearby days, overlapping forward windows, one trigger moving many linked names) is handled by the block bootstrap.`);
  P(`- **Block bootstrap:** ${BOOT} draws resampling blocks of consecutive calendar weeks (of the reaction day or trigger day) with replacement; block length = the horizon rounded up to whole weeks (1 week for 1 and 5 sessions, 2 for 10, 4 for 20), so overlapping forward windows stay inside one block. Each draw resamples the row and the whole out-of-sample population of that test and horizon together. Intervals are the 2.5% and 97.5% points; p values come from the bootstrap standard error (normal approximation), so they account for clustering. The exact binomial p against 50% (which ignores clustering) is computed for reference in the console log only.`);
  P(`- **Base rates on the same events:** "Always up" = share of the row's events whose forward abnormal return was positive. Because a rule that calls up for up reactions is always up on those events, the main base rate is the **base rate of the called direction**: for each call, the share of all out-of-sample events of that test and horizon that moved in the called direction, averaged over the row. It answers: does knowing the event beat calling the same directions blindly?`);
  P(`- **Tests per row (rows with 30+ observations):** rule hit rate vs 50%; rule hit rate minus the base rate of the called direction vs 0; mean forward abnormal return in the event direction (continuation for A, same way for B; clipped at plus or minus ${CLIP * 100}% against bad ticks) vs 0. All two-sided. **Benjamini-Hochberg** over all ${M} tests of both studies together; q values shown.`);
  P(`- **Ship-worthy:** a row with at least 200 out-of-sample observations, rule right at least 60% of the time, q below 0.05 against 50% and against the base rate.`);
  P();

  P("## Test A: post-earnings drift (abnormal vs sector ETF, from the reaction-day close)");
  P();
  for (const h of H_A) {
    P(`### ${h} sessions after the reaction day (out-of-sample up share of all reactions: ${pct(upAllA.get(h))})`);
    P();
    P(table(["Reaction size", "Reactions", ...HEAD.slice(0, 1), "Continues (raw)", ...HEAD.slice(2)], BUCKETS_A.flatMap((b) => SPLITS_A.map((s) => {
      const r = rowA.get(`${h}|${b}|${s}`)!;
      const c = cols(r, "continue", "reverse");
      return [BL[b]!, SL[s]!, ...c];
    }))));
    P();
  }
  const lastEdges = edgesA.get(testMonthsA.at(-1)!)!;
  P(`Quintile edges of the absolute abnormal reaction in the last test month (${testMonthsA.at(-1)}, fitted on all earlier reactions): ${lastEdges.map((x) => pct(x, 2)).join(", ")}. First test month (${testMonthsA[0]}): ${edgesA.get(testMonthsA[0]!)!.map((x) => pct(x, 2)).join(", ")}.`);
  P();
  P(`Columns: "Continues (raw)" = share of reactions whose drift kept the reaction's sign. "Rule" = the direction chosen on training data each month (continue or reverse). "Rule right" = out-of-sample hit rate of that rule. "Mean drift in event direction" = mean abnormal drift times the reaction's sign (positive = continuation).`);
  P();

  P("## Test B: ripple to linked companies after a 5%+ abnormal move (from the trigger-day close)");
  P();
  for (const h of H_B) {
    P(`### ${h} session${h > 1 ? "s" : ""} after the trigger day (out-of-sample up share of all linked observations: ${pct(upAllB.get(h))})`);
    P();
    P(table(["Cell", ...HEAD], CELLS_B.map((c) => [c.label, ...cols(rowB.get(`${h}|${c.key}`)!, "same way", "opposite")])));
    P();
  }
  P(`Columns: "Same way (raw)" = share of linked observations whose abnormal return had the trigger's sign. "Rule" = same way or opposite, chosen on training data each month. "Mean drift in event direction" = mean abnormal return of the linked stock times the trigger's sign (positive = moved with the trigger).`);
  P();

  P("## BH results");
  P();
  if (sig.length) {
    P(`Tests with BH q below 0.05 (of ${M}):`);
    P();
    P(table(["Row", "Test", "N", "Estimate", "p", "q"], sig.sort((a, b) => a.p - b.p).map((t) => [name(t.r), t.kind === "hit" ? "rule right vs 50%" : t.kind === "base" ? "rule right minus base rate" : "mean drift in event direction vs 0", t.r.n, t.kind === "hit" ? pct(t.r.hit) : t.kind === "base" ? pp(t.r.hit! - t.r.base!, 1) : pp(t.r.meanS), fp(t.p), fp(t.kind === "hit" ? t.r.qHit : t.kind === "base" ? t.r.qBase : t.r.qMean)])));
  } else {
    P(`No test of the ${M} passes BH at 5%.`);
  }
  P();
  P("Ten lowest q values per test (any row size):");
  P();
  P(table(["Row", "Test", "N", "Estimate", "p", "q"], [...tests].sort((a, b) => a.p - b.p).slice(0, 10).map((t) => [name(t.r), t.kind === "hit" ? "rule right vs 50%" : t.kind === "base" ? "rule right minus base rate" : "mean drift in event direction vs 0", t.r.n, t.kind === "hit" ? pct(t.r.hit) : t.kind === "base" ? pp(t.r.hit! - t.r.base!, 1) : pp(t.r.meanS), fp(t.p), fp(t.kind === "hit" ? t.r.qHit : t.kind === "base" ? t.r.qBase : t.r.qMean)])));
  P();

  P("## Verdict");
  P();
  for (const s of VERDICT({ ship, bestA, bestB, sig, rowA, rowB, name, M })) P(s);
  P();

  P("## Caveats");
  P();
  P(`- Period: prices start ${sessions[0]}, so Test A covers about two and a half years of earnings seasons and its out-of-sample part about ${testMonthsA.length} months. Test B depends on point-in-time links, which are sparse before February 2026, so its out-of-sample part is ${testMonthsB.length} months, mostly 2026, with few independent market weeks. A pattern that holds only in some regimes could be missed or could look stronger than it is.`);
  P(`- Abnormal returns use one sector ETF per stock (no beta adjustment). A high-beta stock in a rising sector will show positive abnormal drift for reasons unrelated to the event; the always-up and base-rate columns show how far the sample leaned.`);
  P(`- Test A uses historical_events reaction days, which follow the 8-K acceptance time. When the 8-K came a day after the press release the reaction day is a day late, so part of the true reaction sits before the measured drift.`);
  P(`- Test B's own-earnings exclusion only knows earnings for tickers in historical_events; linked stocks outside it are protected only by the 5%+ own-move rule. Linked earnings inside the forward window are not excluded (flagged in oos_test_b.csv as linked_earnings_within_h).`);
  P(`- Trigger moves include data errors that pass the 100% guard (for example an unrecorded split of a small ratio). Hit rates are robust to a few such rows; means are clipped at plus or minus ${CLIP * 100}%.`);
  P(`- The link graph was read from filings by a pipeline built in 2026, and links that a filer dropped earlier than our history pass are missing, so the graph is a partial view even with point-in-time dates.`);
  P(`- ${M} tests were run. At a 5% level about ${Math.round(M * 0.05)} would look significant by chance before correction, which is why only the BH q values count.`);
  P();
  P("## How to reproduce");
  P();
  P("From the repo root (needs DATABASE_URL in apps/web/.env.local; reads only):");
  P();
  P("```bash");
  P(COMMAND);
  P("```");
  P();
  P("Inputs: Supabase tables prices_daily, prices_splits, historical_events; apps/web/data/graph/_pit/*.json, apps/web/data/graph/_all.json, packages/engine/data/company-sic.json, packages/engine/data/company-industry.json, apps/web/scripts/sic-sectors.mjs. Outputs in this folder: report.md; oos_test_a.csv (one row per out-of-sample earnings reaction: reaction, quintile, drift per horizon, the all-reactions rule's call); oos_test_b.csv (one row per out-of-sample trigger and linked-stock pair before dedupe: trigger move, role, tier, linked abnormal return per horizon, whether the linked stock reported inside the window, the role cell's call). The bootstrap is seeded, so re-runs on the same data give the same numbers.");
  P();
  fs.writeFileSync(path.join(HERE, "report.md"), md.join("\n"));
  log("wrote report.md, oos_test_a.csv, oos_test_b.csv");
  log(`tests ${M}, BH passes ${sig.length}, ship ${ship.length}`);
  for (const r of [...tested].sort((a, b) => a.pHit! - b.pHit!).slice(0, 12)) log(`${name(r)}: n ${r.n} hit ${pct(r.hit)} same ${pct(r.same / r.n)} base ${pct(r.base)} mean ${pp(r.meanS)} pHit ${fp(r.pHit)} pBinom ${fp(r.pBinom)} qHit ${fp(r.qHit)} qBase ${fp(r.qBase)} qMean ${fp(r.qMean)}`);
  for (const r of [...tested].sort((a, b) => a.pMean! - b.pMean!).slice(0, 8)) log(`MEAN ${name(r)}: n ${r.n} mean ${pp(r.meanS)} pMean ${fp(r.pMean)} qMean ${fp(r.qMean)}`);
}

/** Verdict text, built from the numbers only. */
function VERDICT(x: { ship: Row[]; bestA?: Row; bestB?: Row; sig: Array<{ r: Row; kind: string }>; rowA: Map<string, Row>; rowB: Map<string, Row>; name: (r: Row) => string; M: number }): string[] {
  const out: string[] = [];
  out.push(x.ship.length ? `Ship-worthy: YES for ${x.ship.map(x.name).join("; ")}.` : `Ship-worthy: NO. No bucket in either test is right 60% of the time on 200 or more out-of-sample events while passing BH against both 50% and the base rate.`);
  const a = x.rowA.get("20|all|both")!;
  const a5 = x.rowA.get("5|all|both")!;
  out.push("");
  out.push(`Test A (post-earnings drift): across all out-of-sample reactions the drift kept the reaction's direction ${pct(a5.same / a5.n)} of the time after 5 sessions and ${pct(a.same / a.n)} after 20, with a mean drift in the reaction direction of ${pp(a5.meanS)} and ${pp(a.meanS)}.${x.bestA ? ` The best bucket with 200+ events is ${x.name(x.bestA)} at ${pct(x.bestA.hit)} (base rate of the called direction ${pct(x.bestA.base)}, q ${fp(x.bestA.qHit)} vs 50%).` : ""}`);
  const b = x.rowB.get("1|all")!;
  const b10 = x.rowB.get("10|all")!;
  out.push("");
  out.push(`Test B (ripple to linked companies): over all links, the linked stock moved the trigger's way ${pct(b.same / b.n)} of the time the next session and ${pct(b10.same / b10.n)} over 10 sessions, mean ${pp(b.meanS)} and ${pp(b10.meanS)} in the trigger direction.${x.bestB ? ` The best cell with 200+ observations is ${x.name(x.bestB)} at ${pct(x.bestB.hit)} (base rate of the called direction ${pct(x.bestB.base)}, q ${fp(x.bestB.qHit)} vs 50%).` : ""}`);
  out.push("");
  const sa = x.sig.filter((s) => s.r.test === "A").length;
  const sb = x.sig.filter((s) => s.r.test === "B").length;
  out.push(`Tests passing BH at 5% (of ${x.M}): ${sa} in Test A, ${sb} in Test B. ${x.sig.length ? "A significant mean or a hit rate a little above 50% is a statistical effect, not a 60% call; see the BH table for which rows and in which direction." : "Nothing here is distinguishable from chance after correction."}`);
  return out;
}

/** Exact two-sided binomial test of k successes in n against p0 (copied from the earlier study). */
function binom2(k: number, n: number, p0 = 0.5): number {
  if (n === 0) return NaN;
  const logGamma = (x: number): number => {
    const c = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
    let y = x;
    const t = x + 5.5 - (x + 0.5) * Math.log(x + 5.5);
    let s = 1.000000000190015;
    for (const ci of c) s += ci / ++y;
    return -t + Math.log((2.5066282746310005 * s) / x);
  };
  const lf = (i: number) => logGamma(n + 1) - logGamma(i + 1) - logGamma(n - i + 1) + i * Math.log(p0) + (n - i) * Math.log(1 - p0);
  const obs = lf(k);
  let s = 0;
  for (let i = 0; i <= n; i++) {
    const l = lf(i);
    if (l <= obs + 1e-9) s += Math.exp(l);
  }
  return Math.min(1, s);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
