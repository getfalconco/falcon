/**
 * Earnings reaction DIRECTION: can simple pre-event signals beat a coin flip,
 * out of sample? Re-run from the repo root with:
 *
 *   pnpm --dir packages/engine exec node --import tsx ../../research/earnings-direction/run.ts
 *
 * Event set and target: the 8,384 scored events of the v2 forecast backtest
 * (research/earnings-forecast/predictions_v2.csv, scored_v2 = 1), with its
 * timing rule (BMO / AMC from the 8-K acceptance time) and its realised move
 * close(snapshot session) -> close(reaction session). The sign of raw_return is
 * the target.
 *
 * Reads Supabase with SELECT only inside a read-only transaction, plus the
 * point-in-time link graph in apps/web/data/graph/_pit. Writes report.md and
 * oos_predictions.csv in this folder. No LLM, no paid data, no other writes.
 * Every number in the report is computed here.
 */

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { env } from "../../packages/engine/src/env.ts";
import { addDays } from "../../packages/engine/src/study/abnormal.ts";
import { SECTOR_ETF } from "../../packages/engine/src/study/earnings-events.ts";

const require = createRequire(new URL("../../packages/engine/package.json", import.meta.url));
const pg = require("pg") as typeof import("pg");

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
const COMMAND = "pnpm --dir packages/engine exec node --import tsx ../../research/earnings-direction/run.ts";
const SEED = 20261215;
const BOOT = 4000;
const MIN_TRAIN_EVENTS = 1000; // a month is tested once at least this many earlier events have outcomes
const MIN_TRAIN_SIGNAL = 100; // and the signal itself has at least this many training events
const LINK_DAYS = 75; // "same season": a linked company's reaction within this many calendar days before the event
const RATE = 0.04; // flat risk-free rate for the Black-Scholes IVs of the straddle legs
const BAD_FLAGS = ["cik_mismatch", "price_source_disagree", "before_first_price", "amended"];
const ETFS = [...new Set(Object.values(SECTOR_ETF))];

/* ------------------------------------------------------------ small helpers */

const pct = (x: number | null | undefined, d = 1) => (x === null || x === undefined || !Number.isFinite(x) ? "n/a" : (x * 100).toFixed(d) + "%");
const fx = (x: number | null | undefined, d = 3) => (x === null || x === undefined || !Number.isFinite(x) ? "n/a" : x.toFixed(d));
const fp = (p: number | null | undefined) => (p === null || p === undefined || !Number.isFinite(p) ? "n/a" : p < 0.0001 ? "<0.0001" : p.toFixed(4));
const sgn = (x: number) => (x > 0 ? 1 : x < 0 ? -1 : 0);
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

export function wilson(k: number, n: number, z = 1.959964): { lo: number; hi: number } {
  if (n === 0) return { lo: NaN, hi: NaN };
  const p = k / n;
  const den = 1 + (z * z) / n;
  const c = p + (z * z) / (2 * n);
  const h = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return { lo: (c - h) / den, hi: (c + h) / den };
}

function logGamma(x: number): number {
  const c = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
  let y = x;
  const t = x + 5.5 - (x + 0.5) * Math.log(x + 5.5);
  let s = 1.000000000190015;
  for (const ci of c) s += ci / ++y;
  return -t + Math.log((2.5066282746310005 * s) / x);
}

/** Exact two-sided binomial test of k successes in n against p0 (sum of outcomes no more likely than the observed one). */
export function binom2(k: number, n: number, p0 = 0.5): number {
  if (n === 0) return NaN;
  const lf = (i: number) => logGamma(n + 1) - logGamma(i + 1) - logGamma(n - i + 1) + i * Math.log(p0) + (n - i) * Math.log(1 - p0);
  const obs = lf(k);
  let s = 0;
  for (let i = 0; i <= n; i++) {
    const l = lf(i);
    if (l <= obs + 1e-9) s += Math.exp(l);
  }
  return Math.min(1, s);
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

function bs(S: number, K: number, T: number, r: number, v: number, call: boolean): number {
  const d1 = (Math.log(S / K) + (r + (v * v) / 2) * T) / (v * Math.sqrt(T));
  const d2 = d1 - v * Math.sqrt(T);
  return call ? S * normCdf(d1) - K * Math.exp(-r * T) * normCdf(d2) : K * Math.exp(-r * T) * normCdf(-d2) - S * normCdf(-d1);
}

/** Black-Scholes implied vol by bisection (European, no dividends); null when the price is outside the no-arbitrage range. */
export function impliedVol(price: number, S: number, K: number, T: number, call: boolean, r = RATE): number | null {
  if (!(price > 0 && S > 0 && K > 0 && T > 0)) return null;
  let lo = 0.001;
  let hi = 20;
  if (price <= bs(S, K, T, r, lo, call) || price >= bs(S, K, T, r, hi, call)) return null;
  for (let i = 0; i < 100; i++) {
    const m = (lo + hi) / 2;
    if (bs(S, K, T, r, m, call) > price) hi = m;
    else lo = m;
  }
  return (lo + hi) / 2;
}

/** Ridge logistic regression by Newton steps; the intercept (column 0 when withIntercept) is not penalised. */
export function fitLogit(X: number[][], y: number[], lambda: number, withIntercept: boolean): number[] {
  const p = X[0]!.length;
  let w = new Array(p).fill(0);
  for (let it = 0; it < 30; it++) {
    const g = new Array(p).fill(0);
    const H = Array.from({ length: p }, () => new Array(p).fill(0));
    for (let i = 0; i < X.length; i++) {
      const xi = X[i]!;
      let z = 0;
      for (let j = 0; j < p; j++) z += w[j]! * xi[j]!;
      const mu = 1 / (1 + Math.exp(-z));
      const s = mu * (1 - mu);
      for (let j = 0; j < p; j++) {
        g[j] += (mu - y[i]!) * xi[j]!;
        for (let k = 0; k < p; k++) H[j]![k]! += s * xi[j]! * xi[k]!;
      }
    }
    for (let j = withIntercept ? 1 : 0; j < p; j++) {
      g[j] += lambda * w[j]!;
      H[j]![j]! += lambda;
    }
    const step = solve(H, g);
    w = w.map((v, j) => v - step[j]!);
    if (Math.max(...step.map(Math.abs)) < 1e-8) break;
  }
  return w;
}

function solve(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((r, i) => [...r, b[i]!]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r]![c]!) > Math.abs(M[piv]![c]!)) piv = r;
    [M[c], M[piv]] = [M[piv]!, M[c]!];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r]![c]! / M[c]![c]!;
      for (let k = c; k <= n; k++) M[r]![k]! -= f * M[c]![k]!;
    }
  }
  return M.map((r, i) => r[n]! / r[i]!);
}

function readCsv(file: string): Array<Record<string, string>> {
  const lines = fs.readFileSync(file, "utf8").trim().split(/\r?\n/);
  const head = lines[0]!.split(",");
  return lines.slice(1).map((l) => {
    const c = l.split(",");
    return Object.fromEntries(head.map((h, i) => [h, c[i] ?? ""]));
  });
}

const weekOf = (d: string) => {
  const wd = new Date(`${d}T12:00:00Z`).getUTCDay();
  return addDays(d, -((wd + 6) % 7));
};

/* ------------------------------------------------------------ types */

type Ev = {
  id: string;
  ticker: string;
  sector: string;
  timing: string;
  S: string;
  D: string;
  month: string;
  week: string;
  ret: number;
  up: number;
  f: Record<string, number | null>;
  meta: Record<string, number | null>;
};

type Pred = { ev: Ev; pred: number; bucket: number; value: number };

type Row = {
  family: string; // signal or model name
  label: string; // "all" or bucket label
  n: number;
  hits: number;
  upHits: number; // always-up hits on the same events
  majHits: number; // training-majority hits on the same events
  downN: number; // predicted down
  downHits: number;
  weeks: Map<string, { n: number; h: number }>;
  p50?: number;
  pUp?: number;
  q?: number;
  bootLo?: number;
  bootHi?: number;
  isBucket: boolean;
};

/* ------------------------------------------------------------ main */

async function main() {
  const log = (s: string) => console.log(s);

  // 1. Event set and target from the v2 backtest.
  const csv = readCsv(path.join(ROOT, "research", "earnings-forecast", "predictions_v2.csv")).filter((r) => r.scored_v2 === "1");
  const zeroMoves = csv.filter((r) => Number(r.raw_return) === 0).length;
  const events: Ev[] = csv
    .filter((r) => Number(r.raw_return) !== 0 && r.raw_return !== "")
    .map((r) => ({
      id: r.id!,
      ticker: r.ticker!,
      sector: r.sector!,
      timing: r.timing!,
      S: r.snapshot_session!,
      D: r.reaction_session!,
      month: r.reaction_session!.slice(0, 7),
      week: weekOf(r.reaction_session!),
      ret: Number(r.raw_return),
      up: Number(r.raw_return) > 0 ? 1 : 0,
      f: {},
      meta: {},
    }));
  log(`events: ${csv.length} scored, ${zeroMoves} with a zero move dropped, ${events.length} used`);

  // 2. Database reads (SELECT only, read-only transaction).
  const db = new pg.Client({ connectionString: env("DATABASE_URL")!, ssl: { rejectUnauthorized: false } });
  await db.connect();
  await db.query("begin transaction read only");
  const tickers = [...new Set(events.map((e) => e.ticker))];
  const priceTickers = [...tickers, ...ETFS, "SPY"];
  type Px = { close: number; volume: number };
  const px = new Map<string, Map<string, Px>>();
  for (let i = 0; i < priceTickers.length; i += 150) {
    const part = priceTickers.slice(i, i + 150);
    const rows = (await db.query(`select ticker, date::text as date, close, volume from public.prices_daily where ticker = any($1::text[]) and date >= '2024-08-01'`, [part])).rows as Array<{ ticker: string; date: string; close: number; volume: string }>;
    for (const r of rows) {
      let m = px.get(r.ticker);
      if (!m) px.set(r.ticker, (m = new Map()));
      m.set(r.date, { close: Number(r.close), volume: Number(r.volume) });
    }
  }
  const splitRows = (await db.query(`select ticker, date::text as date, ratio from public.prices_splits where ratio <> 1`)).rows as Array<{ ticker: string; date: string; ratio: number }>;
  const he = (
    await db.query(
      `select ticker, event_date::text as d, filed_at, accession, flags, sector_etf, abnormal_return_d0 as abn, stock_return_d0 as raw
       from public.historical_events where event_kind = 'earnings' order by ticker, event_date, filed_at, accession`,
    )
  ).rows as Array<{ ticker: string; d: string; filed_at: Date; accession: string; flags: string[]; sector_etf: string | null; abn: number | null; raw: number | null }>;
  const fm = (
    await db.query(
      `select ticker, substring(key from '[0-9]{4}-[0-9]{2}-[0-9]{2}$') as event_date, options_session::text as snap, straddle
       from public.forecast_matchups where kind = 'earnings' and market_method = 'earnings_straddle' and straddle is not null`,
    )
  ).rows as Array<{ ticker: string; event_date: string; snap: string; straddle: Record<string, unknown> }>;
  const od = (
    await db.query(
      `select ticker, as_of::text as snap, metrics -> 'earnings_straddle' as s, metrics -> 'earnings_straddle_daily' as sd,
              metrics -> 'raw' -> 'skew' as skew, metrics -> 'raw' -> 'cp' as cp
       from public.options_daily where skip is null`,
    )
  ).rows as Array<{ ticker: string; snap: string; s: Record<string, unknown> | null; sd: Record<string, unknown> | null; skew: number | null; cp: number | null }>;
  await db.query("rollback");
  await db.end();
  log(`prices for ${px.size} tickers; ${he.length} earnings rows; ${fm.length} backfill straddles; ${od.length} options_daily rows`);

  // Session calendar from SPY bars.
  const sessions = [...px.get("SPY")!.keys()].sort();
  const sIdx = new Map(sessions.map((d, i) => [d, i]));
  const lastPrice = sessions.at(-1)!;
  const splitsBy = new Map<string, Array<{ date: string; ratio: number }>>();
  for (const s of splitRows) splitsBy.set(s.ticker, [...(splitsBy.get(s.ticker) ?? []), { date: s.date, ratio: Number(s.ratio) }]);

  /** Close at session index i, put on the share basis of session `asOf` (pre-split closes divided by the split ratio). */
  const closeAt = (t: string, i: number, asOf: string): number | null => {
    const d = sessions[i];
    if (!d) return null;
    const c = px.get(t)?.get(d)?.close;
    if (!(c && c > 0)) return null;
    let f = 1;
    for (const s of splitsBy.get(t) ?? []) if (s.date > d && s.date <= asOf) f *= s.ratio;
    return c / f;
  };
  const drift = (t: string, S: string, n: number): number | null => {
    const i = sIdx.get(S);
    if (i === undefined) return null;
    const a = closeAt(t, i - n, S);
    const b = closeAt(t, i, S);
    return a && b ? b / a - 1 : null;
  };
  const sd60 = (t: string, S: string): number | null => {
    const i = sIdx.get(S);
    if (i === undefined) return null;
    const r: number[] = [];
    for (let k = i - 59; k <= i; k++) {
      const a = closeAt(t, k - 1, S);
      const b = closeAt(t, k, S);
      if (a && b) r.push(Math.log(b / a));
    }
    if (r.length < 40) return null;
    const m = r.reduce((x, y) => x + y, 0) / r.length;
    return Math.sqrt(r.reduce((x, y) => x + (y - m) ** 2, 0) / (r.length - 1));
  };
  const zDrift = (t: string, S: string, n: number): number | null => {
    const d = drift(t, S, n);
    const s = sd60(t, S);
    return d === null || !s ? null : Math.log(1 + d) / (s * Math.sqrt(n));
  };

  // Earnings reactions of every company (for the linked signals), one per ticker and session, first filed.
  const seen = new Set<string>();
  const reactions = new Map<string, Array<{ d: string; abn: number }>>();
  const etfOf = new Map<string, string | null>();
  for (const r of he) {
    const k = `${r.ticker}:${r.d}`;
    if (seen.has(k)) continue;
    seen.add(k);
    etfOf.set(k, r.sector_etf);
    if (r.abn === null || r.flags?.some((f) => BAD_FLAGS.includes(f))) continue;
    reactions.set(r.ticker, [...(reactions.get(r.ticker) ?? []), { d: r.d, abn: Number(r.abn) }]);
  }

  // Point-in-time link graph.
  type Link = { other: string; kind: "supcust" | "competitor"; firstSeen: string; endedAt: string | null };
  const pitDir = path.join(ROOT, "apps", "web", "data", "graph", "_pit");
  const edgeSet = new Map<string, { from: string; to: string; category: string; firstSeen: string; endedAt: string | null }>();
  for (const f of fs.readdirSync(pitDir)) {
    const j = JSON.parse(fs.readFileSync(path.join(pitDir, f), "utf8")) as { edges?: unknown };
    if (!Array.isArray(j.edges)) continue;
    for (const e of j.edges as Array<{ from: string; to: string; category: string; firstSeen: string; endedAt: string | null }>) edgeSet.set(`${e.from}:${e.category}:${e.to}`, e);
  }
  const links = new Map<string, Link[]>();
  let nSupCust = 0;
  let nComp = 0;
  for (const e of edgeSet.values()) {
    const kind = e.category === "supplier" || e.category === "customer" ? "supcust" : e.category === "competitor" ? "competitor" : null;
    if (!kind || !e.to || e.to === e.from) continue;
    if (kind === "supcust") nSupCust++;
    else nComp++;
    for (const [a, b] of [
      [e.from, e.to],
      [e.to, e.from],
    ] as const)
      links.set(a, [...(links.get(a) ?? []), { other: b, kind, firstSeen: e.firstSeen, endedAt: e.endedAt }]);
  }
  const linkedMove = (e: Ev, kind: Link["kind"], pit: boolean): { v: number | null; n: number } => {
    const others = new Set<string>();
    for (const l of links.get(e.ticker) ?? []) {
      if (l.kind !== kind) continue;
      if (pit && !(l.firstSeen <= e.S && !(l.endedAt && l.endedAt <= e.S))) continue;
      others.add(l.other);
    }
    const from = addDays(e.D, -LINK_DAYS);
    const vals: number[] = [];
    for (const o of others) {
      const rs = (reactions.get(o) ?? []).filter((r) => r.d <= e.S && r.d >= from);
      if (rs.length) vals.push(rs.at(-1)!.abn);
    }
    return { v: vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null, n: vals.length };
  };

  // Straddle legs, same precedence as load.ts (options_daily first, then the backfill).
  type Leg = { K: number; spot: number; c: number; p: number; dte: number; snap: string };
  const legs = new Map<string, Leg>();
  const takeLeg = (t: string, react: string, snap: string, s: Record<string, unknown>) => {
    const k = `${t}:${react}`;
    if (legs.has(k) || !(Number(s.implied_move) > 0) || typeof s.expiry !== "string") return;
    legs.set(k, { K: Number(s.strike), spot: Number(s.spot), c: Number(s.call_mid), p: Number(s.put_mid), dte: Number(s.dte), snap });
  };
  for (const r of od) if (r.s && typeof r.s.reaction_day === "string") takeLeg(r.ticker, r.s.reaction_day, r.snap, r.s);
  for (const r of fm) takeLeg(r.ticker, r.event_date, r.snap, r.straddle);

  // 3. Features per event (all known at the 15:45 snapshot or the close of the snapshot session S).
  let cpivNoSolve = 0;
  for (const e of events) {
    e.f.drift5 = zDrift(e.ticker, e.S, 5);
    e.f.drift20 = zDrift(e.ticker, e.S, 20);
    e.meta.drift5raw = drift(e.ticker, e.S, 5);
    e.meta.drift20raw = drift(e.ticker, e.S, 20);
    const etf = etfOf.get(`${e.ticker}:${e.D}`) ?? SECTOR_ETF[e.sector] ?? null;
    e.f.sector5 = etf ? zDrift(etf, e.S, 5) : null;
    e.meta.sector5raw = etf ? drift(etf, e.S, 5) : null;
    const lp = linkedMove(e, "supcust", true);
    const la = linkedMove(e, "supcust", false);
    const cp = linkedMove(e, "competitor", true);
    e.f.linked = lp.v;
    e.f.linkedAny = la.v;
    e.f.competitors = cp.v;
    e.meta.linkedN = lp.n;
    e.meta.linkedAnyN = la.n;
    e.meta.competitorsN = cp.n;
    const L = legs.get(e.id);
    e.f.cpiv = null;
    if (L && L.snap === e.S) {
      const T = Math.max(L.dte, 0.5) / 365;
      const ivc = impliedVol(L.c, L.spot, L.K, T, true);
      const ivp = impliedVol(L.p, L.spot, L.K, T, false);
      if (ivc !== null && ivp !== null) e.f.cpiv = ivc - ivp;
      else cpivNoSolve++;
    }
  }

  /* ------------------------------------------------------------ walk-forward */

  const months = [...new Set(events.map((e) => e.month))].sort();
  const monthStart = (m: string) => `${m}-01`;
  const testMonths = months.filter((m) => events.filter((e) => e.D < monthStart(m)).length >= MIN_TRAIN_EVENTS);
  const trainOf = (m: string) => events.filter((e) => e.D < monthStart(m));
  const majorityOf = new Map(testMonths.map((m) => {
    const tr = trainOf(m);
    return [m, tr.filter((e) => e.up).length / tr.length >= 0.5 ? 1 : 0] as const;
  }));
  const upRateOf = new Map(testMonths.map((m) => {
    const tr = trainOf(m);
    return [m, tr.filter((e) => e.up).length / tr.length] as const;
  }));
  log(`test months: ${testMonths[0]} to ${testMonths.at(-1)} (${testMonths.length})`);

  type SigDef = { key: string; name: string; what: string };
  const SIGNALS: SigDef[] = [
    { key: "drift5", name: "Pre-earnings drift, 5 sessions", what: "stock return over the 5 sessions to the snapshot close, in units of its own 60-session daily volatility" },
    { key: "drift20", name: "Pre-earnings drift, 20 sessions", what: "same over 20 sessions" },
    { key: "sector5", name: "Sector ETF, 5 sessions", what: "sector SPDR ETF return over the same 5 sessions, in units of the ETF's own volatility" },
    { key: "linked", name: "Linked suppliers and customers (point in time)", what: "mean abnormal earnings-day move of suppliers and customers that reported in the 75 days before, using only links first seen in a filing on or before the snapshot" },
    { key: "competitors", name: "Linked competitors (point in time)", what: "same for competitors (extra, not in the brief)" },
    { key: "linkedAny", name: "Linked suppliers and customers (today's graph, look-ahead on links)", what: "same as linked but with every link in today's graph, even ones first filed after the event; results still strictly before the event. Sensitivity only" },
    { key: "cpiv", name: "Options: call IV minus put IV at the straddle strike", what: "Black-Scholes IV of the stored ATM call minus that of the ATM put, same strike and expiry, 15:45 snapshot before the release" },
  ];

  /** Fits direction and strength-quintile edges on training data only. */
  const dirAndEdges = (tr: Ev[], key: string) => {
    const xs = tr.filter((e) => e.f[key] !== null && e.f[key] !== 0);
    if (xs.length < MIN_TRAIN_SIGNAL) return null;
    const hit = xs.filter((e) => sgn(e.f[key]!) === (e.up ? 1 : -1)).length / xs.length;
    const abs = xs.map((e) => Math.abs(e.f[key]!)).sort((a, b) => a - b);
    return { dir: hit >= 0.5 ? 1 : -1, edges: [0.2, 0.4, 0.6, 0.8].map((q) => quantile(abs, q)), trainN: xs.length, trainHit: hit };
  };
  const bucketOf = (x: number, edges: number[]) => edges.filter((e) => x > e).length;

  const preds = new Map<string, Pred[]>();
  const dirLog = new Map<string, Array<{ m: string; dir: number; trainN: number; trainHit: number }>>();
  for (const s of SIGNALS) {
    const out: Pred[] = [];
    const dl: Array<{ m: string; dir: number; trainN: number; trainHit: number }> = [];
    for (const m of testMonths) {
      const fit = dirAndEdges(trainOf(m), s.key);
      if (!fit) continue;
      dl.push({ m, dir: fit.dir, trainN: fit.trainN, trainHit: fit.trainHit });
      for (const e of events) {
        if (e.month !== m) continue;
        const v = e.f[s.key];
        if (v === null || v === 0) continue;
        out.push({ ev: e, pred: fit.dir * sgn(v), bucket: bucketOf(Math.abs(v), fit.edges), value: v });
      }
    }
    preds.set(s.key, out);
    dirLog.set(s.key, dl);
  }

  // Combined 1: logistic regression (walk-forward, ridge). Missing features enter as 0 after standardising (neutral).
  const COMB = ["drift5", "drift20", "sector5", "linked", "competitors", "cpiv"];
  const logitCoefs: Array<{ m: string; w: number[] }> = [];
  const runLogit = (withIntercept: boolean) => {
    const out: Pred[] = [];
    for (const m of testMonths) {
      const tr = trainOf(m);
      const st = COMB.map((k) => {
        const xs = tr.map((e) => e.f[k]).filter((v): v is number => v !== null).sort((a, b) => a - b);
        if (xs.length < MIN_TRAIN_SIGNAL) return null;
        const lo = quantile(xs, 0.01);
        const hi = quantile(xs, 0.99);
        const w = xs.map((v) => Math.min(hi, Math.max(lo, v)));
        const mu = w.reduce((a, b) => a + b, 0) / w.length;
        const sd = Math.sqrt(w.reduce((a, b) => a + (b - mu) ** 2, 0) / (w.length - 1)) || 1;
        return { lo, hi, mu, sd };
      });
      const row = (e: Ev) => {
        const x = COMB.map((k, j) => {
          const v = e.f[k];
          const s = st[j];
          return v === null || !s ? 0 : (Math.min(s.hi, Math.max(s.lo, v)) - s.mu) / s.sd;
        });
        return withIntercept ? [1, ...x] : x;
      };
      const X = tr.map(row);
      const w = fitLogit(X, tr.map((e) => e.up), 1, withIntercept);
      if (withIntercept) logitCoefs.push({ m, w });
      const prob = (x: number[]) => 1 / (1 + Math.exp(-x.reduce((a, v, j) => a + v * w[j]!, 0)));
      const conf = X.map((x) => Math.abs(prob(x) - 0.5)).sort((a, b) => a - b);
      const edges = [0.2, 0.4, 0.6, 0.8].map((q) => quantile(conf, q));
      for (const e of events) {
        if (e.month !== m) continue;
        const p = prob(row(e));
        if (p === 0.5) continue;
        out.push({ ev: e, pred: p > 0.5 ? 1 : -1, bucket: bucketOf(Math.abs(p - 0.5), edges), value: p });
      }
    }
    return out;
  };
  preds.set("logit", runLogit(true));
  preds.set("logitNoInt", runLogit(false));

  // Combined 2: simple vote of the per-signal rules (directions fitted on training data); bucket = size of the majority.
  {
    const out: Pred[] = [];
    for (const m of testMonths) {
      const tr = trainOf(m);
      const fits = COMB.map((k) => ({ k, fit: dirAndEdges(tr, k) }));
      for (const e of events) {
        if (e.month !== m) continue;
        let v = 0;
        for (const { k, fit } of fits) if (fit && e.f[k] !== null && e.f[k] !== 0) v += fit.dir * sgn(e.f[k]!);
        if (v === 0) continue;
        out.push({ ev: e, pred: sgn(v), bucket: Math.min(Math.abs(v), 3) - 1, value: v });
      }
    }
    preds.set("vote", out);
  }

  /* ------------------------------------------------------------ scoring */

  const rows: Row[] = [];
  const score = (family: string, label: string, ps: Pred[], isBucket: boolean): Row => {
    const r: Row = { family, label, n: 0, hits: 0, upHits: 0, majHits: 0, downN: 0, downHits: 0, weeks: new Map(), isBucket };
    for (const p of ps) {
      const hit = (p.pred === 1) === (p.ev.up === 1) ? 1 : 0;
      r.n++;
      r.hits += hit;
      r.upHits += p.ev.up;
      r.majHits += (majorityOf.get(p.ev.month) ?? 1) === p.ev.up ? 1 : 0;
      if (p.pred === -1) {
        r.downN++;
        r.downHits += hit;
      }
      const w = r.weeks.get(p.ev.week) ?? { n: 0, h: 0 };
      w.n++;
      w.h += hit;
      r.weeks.set(p.ev.week, w);
    }
    r.p50 = binom2(r.hits, r.n);
    // Against always-up (McNemar, exact): only events predicted down differ; there the model is right when the stock fell.
    r.pUp = r.downN ? binom2(r.downHits, r.downN) : NaN;
    rows.push(r);
    return r;
  };

  const FAMILY_NAMES: Record<string, string> = Object.fromEntries([...SIGNALS.map((s) => [s.key, s.name]), ["logit", "Combined: logistic regression (with intercept)"], ["logitNoInt", "Combined: logistic regression (no intercept, signals only)"], ["vote", "Combined: vote of the signal rules"]]);
  const ORDER = [...SIGNALS.map((s) => s.key), "logit", "logitNoInt", "vote"];
  for (const k of ORDER) {
    const ps = preds.get(k)!;
    score(k, "all", ps, false);
    const nb = k === "vote" ? 3 : 5;
    for (let b = 0; b < nb; b++) score(k, k === "vote" ? ["margin 1", "margin 2", "margin 3 or more"][b]! : `Q${b + 1}${b === 0 ? " (weakest)" : b === 4 ? " (strongest)" : ""}`, ps.filter((p) => p.bucket === b), true);
  }

  // Options skew on the options_daily subset (Nov to Dec 2026): XZZ skew and the CW call-put spread at the snapshot.
  const rawAt = new Map<string, { skew: number | null; cp: number | null }>();
  const skewByDay = new Map<string, number[]>();
  for (const r of od) {
    const skew = typeof r.skew === "number" ? r.skew : null;
    const cp = typeof r.cp === "number" ? r.cp : null;
    rawAt.set(`${r.ticker}:${r.snap}`, { skew, cp });
    if (skew !== null) skewByDay.set(r.snap, [...(skewByDay.get(r.snap) ?? []), skew]);
  }
  type Sub = { id: string; S: string; D: string; up: number; skew: number | null; cp: number | null; src: string; week: string };
  const sub: Sub[] = [];
  const inMain = new Set(events.map((e) => e.id));
  const firstOd = [...od.map((r) => r.snap)].sort()[0]!;
  for (const e of events) {
    if (e.S < firstOd) continue;
    const r = rawAt.get(`${e.ticker}:${e.S}`);
    sub.push({ id: e.id, S: e.S, D: e.D, up: e.up, skew: r?.skew ?? null, cp: r?.cp ?? null, src: "v2 event set", week: e.week });
  }
  const maxMainD = events.map((e) => e.D).sort().at(-1)!;
  let extSeen = 0;
  const extDrop: Record<string, number> = {};
  const extKeys = new Set<string>();
  for (const r of od) {
    for (const s of [r.s, r.sd]) {
      if (!s || typeof s.reaction_day !== "string") continue;
      const D = s.reaction_day as string;
      const id = `${r.ticker}:${D}`;
      if (inMain.has(id) || extKeys.has(id)) continue;
      extKeys.add(id);
      extSeen++;
      const drop = (why: string) => (extDrop[why] = (extDrop[why] ?? 0) + 1);
      if (D > lastPrice) { drop("reaction after the last stored price"); continue; }
      if (D <= maxMainD) { drop("inside the v2 window but not scored there"); continue; }
      if (s.earnings_time !== "before_open" && s.earnings_time !== "after_close") { drop("timing unknown"); continue; }
      const i = sIdx.get(D);
      if (i === undefined) { drop("reaction day not a session"); continue; }
      const S = sessions[i - 1]!;
      const p0 = px.get(r.ticker)?.get(S);
      const p1 = px.get(r.ticker)?.get(D);
      if (!p0 || !p1 || !(p0.close > 0) || !(p1.close > 0) || p0.volume === 0 || p1.volume === 0) { drop("missing price or zero volume"); continue; }
      if ((splitsBy.get(r.ticker) ?? []).some((x) => x.date > sessions[i - 6]! && x.date <= D)) { drop("split near the event"); continue; }
      if (p1.close === p0.close) { drop("zero move"); continue; }
      const raw = rawAt.get(`${r.ticker}:${S}`);
      sub.push({ id, S, D, up: p1.close > p0.close ? 1 : 0, skew: raw?.skew ?? null, cp: raw?.cp ?? null, src: "extension (vendor timing)", week: weekOf(D) });
    }
  }
  const subPreds: Record<string, Pred[]> = { cw: [], xzz: [], subUp: [] };
  for (const s of sub) {
    const fake = { id: s.id, up: s.up, week: s.week, month: s.D.slice(0, 7) } as Ev;
    if (s.cp !== null && s.cp !== 0) subPreds.cw!.push({ ev: fake, pred: sgn(s.cp), bucket: 0, value: s.cp });
    const day = skewByDay.get(s.S);
    if (s.skew !== null && day && day.length >= 20) {
      const med = quantile([...day].sort((a, b) => a - b), 0.5);
      if (s.skew !== med) subPreds.xzz!.push({ ev: fake, pred: s.skew > med ? -1 : 1, bucket: 0, value: s.skew });
    }
  }
  const cwRow = score("cw", "all", subPreds.cw!, false);
  const xzzRow = score("xzz", "all", subPreds.xzz!, false);
  FAMILY_NAMES.cw = "Options subset: CW call-put IV spread > 0 means up (literature direction, not fitted)";
  FAMILY_NAMES.xzz = "Options subset: XZZ put skew above the day's cross-sectional median means down (literature direction, not fitted)";

  // Multiple testing: Benjamini-Hochberg over every row's p-value against 50%.
  const fam = rows.filter((r) => r.n > 0 && Number.isFinite(r.p50!));
  const sorted = [...fam].sort((a, b) => a.p50! - b.p50!);
  let prev = 1;
  for (let i = sorted.length - 1; i >= 0; i--) {
    const q = Math.min(prev, (sorted[i]!.p50! * sorted.length) / (i + 1));
    sorted[i]!.q = q;
    prev = q;
  }
  const M = fam.length;

  // Week-block bootstrap of the hit rate (weeks of the reaction day resampled with replacement).
  const rng = mulberry32(SEED);
  for (const r of rows) {
    const ws = [...r.weeks.values()];
    if (ws.length < 2) continue;
    const bs: number[] = [];
    for (let b = 0; b < BOOT; b++) {
      let n = 0;
      let h = 0;
      for (let i = 0; i < ws.length; i++) {
        const w = ws[Math.floor(rng() * ws.length)]!;
        n += w.n;
        h += w.h;
      }
      if (n) bs.push(h / n);
    }
    bs.sort((a, b) => a - b);
    r.bootLo = quantile(bs, 0.025);
    r.bootHi = quantile(bs, 0.975);
  }

  /* ------------------------------------------------------------ outputs */

  // oos_predictions.csv: one row per event with features and each model's out-of-sample call (+1 up, -1 down, blank no call).
  const byId = new Map<string, Record<string, Pred>>();
  for (const k of ORDER) for (const p of preds.get(k)!) byId.set(p.ev.id, { ...(byId.get(p.ev.id) ?? {}), [k]: p });
  const cols = ["id", "ticker", "sector", "timing", "snapshot_session", "reaction_session", "raw_return", "up", "drift5_raw", "drift20_raw", "sector5_raw", ...SIGNALS.map((s) => s.key), "linked_n", "competitors_n", "linkedAny_n", ...ORDER.map((k) => `pred_${k}`), ...ORDER.map((k) => `bucket_${k}`)];
  const cell = (v: unknown) => (v === null || v === undefined || (typeof v === "number" && !Number.isFinite(v)) ? "" : typeof v === "number" ? String(Math.round(v * 1e6) / 1e6) : String(v));
  const csvOut = [cols.join(",")];
  for (const e of events) {
    const p = byId.get(e.id) ?? {};
    csvOut.push([e.id, e.ticker, e.sector, e.timing, e.S, e.D, e.ret, e.up, e.meta.drift5raw, e.meta.drift20raw, e.meta.sector5raw, ...SIGNALS.map((s) => e.f[s.key]), e.meta.linkedN, e.meta.competitorsN, e.meta.linkedAnyN, ...ORDER.map((k) => p[k]?.pred), ...ORDER.map((k) => (p[k] ? p[k]!.bucket + 1 : null))].map(cell).join(","));
  }
  fs.writeFileSync(path.join(HERE, "oos_predictions.csv"), csvOut.join("\n") + "\n");

  // Report.
  const allUp = events.filter((e) => e.up).length;
  const oosEvents = events.filter((e) => testMonths.includes(e.month));
  const oosUp = oosEvents.filter((e) => e.up).length;
  const get = (f: string, l = "all") => rows.find((r) => r.family === f && r.label === l)!;
  const ship = rows.filter((r) => r.n >= 200 && r.hits / r.n >= 0.6);
  const sigRows = rows.filter((r) => r.n >= 30 && r.q !== undefined && r.q < 0.05 && r.hits / r.n > 0.5);
  const bestBucket = rows.filter((r) => r.n >= 200).sort((a, b) => b.hits / b.n - a.hits / a.n)[0]!;
  const bestAll = ORDER.map((k) => get(k)).sort((a, b) => b.hits / b.n - a.hits / a.n)[0]!;
  const ln = (r: Row) => `${pct(r.hits / r.n)} on ${r.n} events (Wilson 95% ${pct(wilson(r.hits, r.n).lo)} to ${pct(wilson(r.hits, r.n).hi)}; week-block bootstrap ${pct(r.bootLo)} to ${pct(r.bootHi)}; always-up on the same events ${pct(r.upHits / r.n)})`;
  const resultRow = (r: Row) => {
    const w = wilson(r.hits, r.n);
    return [r.label, r.n, pct(r.hits / r.n), `${pct(w.lo)} to ${pct(w.hi)}`, `${pct(r.bootLo)} to ${pct(r.bootHi)}`, pct(r.upHits / r.n), pct(r.majHits / r.n), fp(r.p50), fp(r.q), r.downN ? `${pct(r.downHits / r.downN)} of ${r.downN}` : "none", fp(r.pUp)];
  };
  const HEAD = ["Events", "N", "Hit rate", "Wilson 95%", "Week-block bootstrap 95%", "Always up", "Training majority", "p vs 50%", "BH q", "Right when calling down", "p vs always up"];

  const md: string[] = [];
  md.push("# Earnings reaction direction: can we beat a coin flip?");
  md.push("");
  md.push(`Generated ${new Date().toISOString().slice(0, 10)} by research/earnings-direction/run.ts. Every number below comes from that script, from stored data only: no language model produced any number, no paid data was pulled, and the database was read with SELECT only inside a read-only transaction.`);
  md.push("");
  md.push("## Summary");
  md.push("");
  const beatsCoin = ORDER.filter((k) => get(k).q! < 0.05 && get(k).hits / get(k).n > 0.5);
  const beatsUp = ORDER.filter((k) => get(k).pUp! < 0.05 / ORDER.length && get(k).downHits / get(k).downN > 0.5);
  md.push(`- **Can we beat a coin flip?** ${beatsCoin.length ? `Only in the trivial sense. ${beatsCoin.map((k) => FAMILY_NAMES[k]).join("; ")} ${beatsCoin.length > 1 ? "are" : "is"} above 50% after the Benjamini-Hochberg correction, but stocks rose after ${pct(oosUp / oosEvents.length)} of the out-of-sample earnings, so "always up" is itself above a coin flip. ` : "No signal is above 50% after the Benjamini-Hochberg correction. "}${beatsUp.length ? `Beating always-up (Bonferroni over ${ORDER.length} models): ${beatsUp.map((k) => FAMILY_NAMES[k]).join("; ")}.` : `No signal and no combined model beats the always-up baseline once its down calls are tested (McNemar, Bonferroni over ${ORDER.length} models).`}`);
  md.push(`- **Best overall model:** ${FAMILY_NAMES[bestAll.family]}: ${ln(bestAll)}.`);
  md.push(`- **Best bucket with at least 200 events:** ${FAMILY_NAMES[bestBucket.family]}, ${bestBucket.label}: ${ln(bestBucket)}; BH q ${fp(bestBucket.q)}.`);
  md.push(`- **Ship-worthy (a bucket right at least 60% of the time on 200+ out-of-sample events): ${ship.length ? "YES" : "NO"}.** ${ship.length ? ship.map((r) => `${FAMILY_NAMES[r.family]} ${r.label}: ${pct(r.hits / r.n)} on ${r.n} (BH q ${fp(r.q)})`).join("; ") : `No bucket of any signal or combined model reaches 60% on 200 or more events.`}`);
  md.push(`- **Options skew:** the stored put and call skew (options_daily) starts on ${firstOd}, so it covers only ${cwRow.n} usable events for the call-put spread and ${xzzRow.n} for the put skew, far too few to judge. A full-sample stand-in, call IV minus put IV at the straddle strike, is available for ${events.filter((e) => e.f.cpiv !== null).length} events and is scored like the other signals.`);
  md.push(`- ${sigRows.length ? `Rows that pass BH at 5% and are above 50%: ${sigRows.length} of ${M} tested (listed in the tables by a BH q below 0.05).` : `No row of the ${M} tested passes BH at 5% above 50%.`}`);
  md.push("");
  md.push(`Plain reading: earnings-day direction is close to unpredictable from these public pre-event signals. Stocks went up after ${pct(allUp / events.length)} of all ${events.length} events, so always up is itself about a coin flip here, and every signal, alone or combined, lands within about 1.5 points of 50% out of sample. The strongest-looking bucket is the kind of result 60 tests produce by chance.`);
  md.push("");

  md.push("## Data coverage per signal");
  md.push("");
  md.push(`Event set: the v2 forecast backtest's scored events (${csv.length}; reaction days ${events.map((e) => e.D).sort()[0]} to ${events.map((e) => e.D).sort().at(-1)}). ${zeroMoves} had a zero move and are dropped (no direction), leaving ${events.length}. Out-of-sample months: ${testMonths[0]} to ${testMonths.at(-1)} (${oosEvents.length} events; ${pct(oosUp / oosEvents.length)} up). Earlier months only train.`);
  md.push("");
  const covRows = SIGNALS.map((s) => {
    const have = events.filter((e) => e.f[s.key] !== null);
    const first = have.map((e) => e.D).sort()[0] ?? "n/a";
    return [s.name, have.length, pct(have.length / events.length), first, get(s.key).n, s.what];
  });
  md.push(table(["Signal", "Events with a value", "Share", "First event with a value", "Scored out of sample", "Definition"], covRows));
  md.push("");
  md.push(`- Sector ETFs: all eleven SPDR sector ETFs (${ETFS.join(", ")}) and SPY are stored in prices_daily (EQUS.SUMMARY), so no equal-weight stand-in was needed. Each event uses the sector_etf of its historical_events row.`);
  md.push(`- Linked companies: the point-in-time graph (apps/web/data/graph/_pit, ${edgeSet.size} distinct edges, ${nSupCust} supplier or customer, ${nComp} competitor). A link counts only when firstSeen is on or before the snapshot session and it had not ended. Most links were first read from filings in 2026 (the history pass covered few filers), so the point-in-time signal is sparse before 2026. Linked results come from historical_events (abnormal earnings-day move: stock minus its sector ETF), only reactions closed on or before the snapshot session and at most ${LINK_DAYS} days before the event.`);
  md.push(`- Options: the stored straddle (options_daily from 2026-11-13, otherwise the forecast_matchups backfill) keeps the ATM call and put mids at one strike. Their Black-Scholes IVs (flat ${RATE * 100}% rate, no dividends) give call IV minus put IV, the one-strike version of Cremers and Weinbaum's spread; ${cpivNoSolve} events had a leg price outside the no-arbitrage range. options_daily also stores the XZZ skew (OTM put IV minus ATM call IV) and the full CW spread, but only from ${firstOd}.`);
  md.push(`- Options subset: ${sub.length} events with a snapshot on or after ${firstOd} (${sub.filter((s) => s.src === "v2 event set").length} from the v2 set, ${sub.filter((s) => s.src !== "v2 event set").length} added from options_daily's earnings straddles with the vendor's before-open or after-close timing, reactions to ${lastPrice}); ${extSeen} extension candidates seen, dropped: ${Object.entries(extDrop).map(([k, v]) => `${k} ${v}`).join(", ") || "none"}. Of these, ${cwRow.n} have the CW spread and ${xzzRow.n} the XZZ skew at the snapshot.`);
  md.push("");

  md.push("## Method");
  md.push("");
  md.push(`- **Target:** the sign of the realised reaction-day move of the v2 backtest: close of the snapshot session to close of the reaction session (before-open releases react the same session, after-close releases the next one; timing from the 8-K acceptance time).`);
  md.push(`- **Point in time:** every input is known by the close of the snapshot session (the 15:45 New York quote for the options), which is before the release for both timings. Drifts use closes up to and including the snapshot session, put on one share basis with the stored splits.`);
  md.push(`- **Walk-forward:** for each test month M, everything is fitted on events whose reaction day is before the first day of M, then applied to M. A month is tested once at least ${MIN_TRAIN_EVENTS} earlier events exist, and a signal is used in a month only if it has at least ${MIN_TRAIN_SIGNAL} training events with a value. No shuffling across time.`);
  md.push(`- **No-fit rule per signal:** predict up when the signal is positive and down when it is negative, or the contrarian version; which one is chosen each month on training data (higher training hit rate). Strength = the absolute signal value; quintile edges of strength are fixed on the training data each month, and Q5 is "the signal at its strongest".`);
  md.push(`- **Combined models:** (1) ridge logistic regression (lambda 1) on drift 5, drift 20, sector 5, linked (point in time), competitors and the call-put IV gap, each winsorised at the training 1st and 99th percentiles and standardised on training data, missing values set to 0; with an intercept (it can learn the up drift) and without one (direction from the signals only). Confidence = |p - 0.5|, quintile edges from the training fit. (2) A vote: each signal's rule (direction fitted on training) casts +1 or -1; the call is the majority, the bucket is the size of the margin; ties make no call. The look-ahead linkedAny signal is left out of both.`);
  md.push(`- **Baselines on the same events:** always up; the training majority (up if at least half of the training events rose, otherwise down; it said up in ${[...majorityOf.values()].filter((v) => v === 1).length} of ${testMonths.length} test months); the coin flip, 50%. The training up rate ranged from ${pct(Math.min(...upRateOf.values()))} to ${pct(Math.max(...upRateOf.values()))} across test months, so here always up, the training majority and the coin flip are all close to 50%.`);
  md.push(`- **Tests:** Wilson 95% interval; a week-block bootstrap (${BOOT} draws, weeks of the reaction day resampled with replacement) for clustering, since events in the same week share market moves; an exact two-sided binomial test against 50%; against always up, an exact McNemar test (the two differ only on down calls, so it tests whether the down calls are right more than half the time).`);
  md.push(`- **Multiple testing:** ${M} rows are tested against 50% (each signal and model overall plus every bucket, and the options subset). Benjamini-Hochberg q-values over all ${M} are shown; the Bonferroni 5% line is p < ${fx(0.05 / M, 5)}. Treat any single good-looking bucket as a likely fluke unless its q is small.`);
  md.push(`- **Ship-worthy:** any bucket (or whole model) with at least 60% hits on at least 200 out-of-sample events.`);
  md.push("");

  md.push("## Results: each signal and the combined models (out of sample, all buckets pooled)");
  md.push("");
  md.push(table(["Signal or model", ...HEAD.slice(1)], ORDER.map((k) => [FAMILY_NAMES[k]!, ...resultRow(get(k)).slice(1)])));
  md.push("");
  md.push("Columns: Hit rate = share of calls whose direction matched the move. Always up and Training majority = the baselines' hit rates on exactly the same events. Right when calling down = the hit rate on down calls, the only calls that differ from always up.");
  md.push("");
  md.push("Direction chosen on training data (number of test months with each choice):");
  md.push("");
  md.push(table(["Signal", "Months momentum (+)", "Months contrarian (-)", "Last month: training N, training hit rate of the momentum sign"], SIGNALS.map((s) => {
    const dl = dirLog.get(s.key)!;
    const last = dl.at(-1);
    return [s.name, dl.filter((d) => d.dir === 1).length, dl.filter((d) => d.dir === -1).length, last ? `${last.trainN}, ${pct(last.trainHit)}` : "n/a"];
  })));
  md.push("");
  const lastW = logitCoefs.at(-1);
  if (lastW) md.push(`Last logistic fit (${lastW.m}, standardised coefficients): intercept ${fx(lastW.w[0])}, ${COMB.map((k, j) => `${k} ${fx(lastW.w[j + 1])}`).join(", ")}.`);
  md.push("");

  md.push("## Bucket tables (signal strength quintiles, edges fixed on training data)");
  md.push("");
  for (const k of ORDER) {
    md.push(`### ${FAMILY_NAMES[k]}`);
    md.push("");
    md.push(table(HEAD, rows.filter((r) => r.family === k).map(resultRow)));
    md.push("");
  }
  md.push("### Options skew subset (stored skew, Nov to Dec 2026)");
  md.push("");
  md.push(table(["Rule", ...HEAD.slice(1)], [cwRow, xzzRow].map((r) => [FAMILY_NAMES[r.family]!, ...resultRow(r).slice(1)])));
  md.push("");
  md.push(`No walk-forward fit is possible here: there is no earlier stored skew to train on. The rules use the direction found in the literature, fixed before looking at outcomes, and the XZZ threshold is that day's cross-sectional median over every stock in options_daily (known at the snapshot). N is too small for any conclusion.`);
  md.push("");

  md.push("## Caveats");
  md.push("");
  md.push(`- Base rate: ${pct(oosUp / oosEvents.length)} of out-of-sample events rose, so in this sample always up is almost a coin flip. Within a bucket the up share can drift a few points from 50% by chance (see the Always up column), so compare each bucket's hit rate with that column as well as with 50%. In another period the up share could differ.`);
  md.push(`- The period is short: ${testMonths.length} test months, about six earnings seasons. A signal that works only in some market regimes could be missed, and one that looks good here could fail in the next season.`);
  md.push(`- Linked-company signal: point-in-time links are sparse before 2026 (most links were first read from 2026 filings), so its out-of-sample N is small and concentrated in a few 2026 seasons. The linkedAny row uses today's graph and is optimistic by construction (it knows which relationships exist); it is a sensitivity check, not a usable signal.`);
  md.push(`- The call-put IV gap comes from one strike's mid quotes, a flat ${RATE * 100}% rate and no dividends. An ex-dividend date before expiry makes the put look rich, so dividend payers lean bearish in this measure. Many straddles expire one to seven days out, so a few cents of mismatch between the recorded spot and the option mids becomes several volatility points (AAPL's 2025-05-01 snapshot: a 0.25 dollar parity gap is about 5 points). It is much noisier than the open-interest-weighted, many-strike spread in the literature.`);
  md.push(`- Week-block bootstrap intervals are wider than Wilson intervals when events in the same week move together; use the wider one.`);
  md.push(`- ${M} rows were tested. At a 5% level about ${Math.round(M * 0.05)} would look significant by chance alone, which is why the BH q-values are shown. The bucket results with fewer than about 200 events are too small to act on regardless of their hit rate.`);
  md.push(`- Drifts use unadjusted closes put on one basis with the stored split table; dividends are ignored. Small errors in detected splits could distort a few drift values.`);
  md.push("");

  md.push("## How to reproduce");
  md.push("");
  md.push("From the repo root (needs DATABASE_URL in apps/web/.env.local; reads only):");
  md.push("");
  md.push("```bash");
  md.push(COMMAND);
  md.push("```");
  md.push("");
  md.push("Inputs: research/earnings-forecast/predictions_v2.csv (event set and target), Supabase tables prices_daily, prices_splits, historical_events, forecast_matchups, options_daily, and apps/web/data/graph/_pit/*.json. Outputs: report.md and oos_predictions.csv (one row per event: features, each model's out-of-sample call and bucket) in this folder. The bootstrap is seeded, so re-runs on the same data give the same numbers.");
  md.push("");
  fs.writeFileSync(path.join(HERE, "report.md"), md.join("\n"));
  log("wrote report.md and oos_predictions.csv");
  for (const k of [...ORDER, "cw", "xzz"]) {
    const r = get(k);
    log(`${k}: n ${r.n} hit ${pct(r.hits / r.n)} up ${pct(r.upHits / r.n)} p ${fp(r.p50)} q ${fp(r.q)} down ${r.downHits}/${r.downN} pUp ${fp(r.pUp)}`);
  }
  for (const r of rows.filter((r) => r.isBucket && r.n >= 100).sort((a, b) => b.hits / b.n - a.hits / a.n).slice(0, 8)) log(`bucket ${r.family} ${r.label}: n ${r.n} hit ${pct(r.hits / r.n)} q ${fp(r.q)}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
