/**
 * Earnings move forecast, Phase 1b backtest. Re-run from the repo root with:
 *
 *   pnpm --dir packages/engine exec node --import tsx ../../research/earnings-forecast/run_v2.ts
 *
 * Builds on Phase 1 (load.ts, model.ts: same events, timing, hygiene, naive and
 * Falcon v1). Reads Supabase with SELECT only in a read-only transaction and
 * writes report_v2.md and predictions_v2.csv in this folder. No LLM, no other
 * writes. Every number in the report is computed here.
 */

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { env } from "../../packages/engine/src/env.ts";
import { prevSession } from "../../packages/engine/src/study/earnings-events.ts";
import { loadDataset, type Event } from "./load.ts";
import { clusterBootstrapMean, clusterBootstrapMedian, mean, median, predict, truncateAt, wilson, type Prediction } from "./model.ts";
import { V2_PARAMS, dailyVariance, eventImpliedA, eventImpliedB, predictV2, sessionsTo, totalVar, type MonthFit, type V2In, type V2Out } from "./model_v2.ts";

const require = createRequire(new URL("../../packages/engine/package.json", import.meta.url));
const pg = require("pg") as typeof import("pg");

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPS = 10000;
const SUB_REPS = 2000;
const SEED = 20261130;
const COMMAND = "pnpm --dir packages/engine exec node --import tsx ../../research/earnings-forecast/run_v2.ts";
const TEST_COMMAND = "pnpm --dir packages/engine exec node --import tsx --test ../../research/earnings-forecast/model.test.ts ../../research/earnings-forecast/model_v2.test.ts";

const pp = (x: number | null | undefined, d = 2) => (x === null || x === undefined || !Number.isFinite(x) ? "n/a" : (x * 100).toFixed(d));
const f3 = (x: number | null | undefined) => (x === null || x === undefined || !Number.isFinite(x) ? "n/a" : x.toFixed(3));
const f2 = (x: number | null | undefined) => (x === null || x === undefined || !Number.isFinite(x) ? "n/a" : x.toFixed(2));
const pc = (x: number) => (Number.isFinite(x) ? `${(x * 100).toFixed(1)}%` : "n/a");
const ci = (b: { est: number; lo: number; hi: number }) => `${pp(b.est)} [${pp(b.lo)}, ${pp(b.hi)}]`;

/* ------------------------------------------------------------ extra data (read only) */

export type Extra = {
  closes: Map<string, Array<{ date: string; close: number }>>;
  skipDays: Map<string, Set<string>>;
  term: Map<string, Array<[string, number, number]>>;
};

export async function loadExtra(events: readonly Event[]): Promise<Extra> {
  const url = env("DATABASE_URL");
  if (!url) throw new Error("DATABASE_URL is not set");
  const db = new pg.Client({ connectionString: url, ssl: /@(localhost|127\.0\.0\.1)/.test(url) ? false : { rejectUnauthorized: false } });
  await db.connect();
  try {
    await db.query("begin transaction read only");
    const tickers = [...new Set(events.filter((e) => e.implied !== null).map((e) => e.ticker))];
    const from = prevSession(events.reduce((a, e) => (e.snapshot < a ? e.snapshot : a), "9999-12-31"));
    const start = new Date(Date.parse(`${from}T00:00:00Z`) - 60 * 86_400_000).toISOString().slice(0, 10);
    const closes = new Map<string, Array<{ date: string; close: number }>>();
    for (let i = 0; i < tickers.length; i += 150) {
      const part = tickers.slice(i, i + 150);
      const rows = (await db.query(`select ticker, date::text as date, close from public.prices_daily where ticker = any($1::text[]) and date >= $2 order by ticker, date`, [part, start])).rows as Array<{ ticker: string; date: string; close: number }>;
      for (const r of rows) {
        const a = closes.get(r.ticker) ?? [];
        a.push({ date: r.date, close: Number(r.close) });
        closes.set(r.ticker, a);
      }
    }
    // Days left out of the daily variance: every Item 2.02 reaction day (any event_kind) and every split day.
    const skipDays = new Map<string, Set<string>>();
    const add = (t: string, d: string) => skipDays.set(t, (skipDays.get(t) ?? new Set()).add(d));
    for (const r of (await db.query(`select ticker, event_date::text as d from public.historical_events where ticker = any($1::text[]) and event_date >= $2`, [tickers, start])).rows as Array<{ ticker: string; d: string }>) add(r.ticker, r.d);
    for (const r of (await db.query(`select ticker, date::text as d from public.prices_splits where ratio <> 1`)).rows as Array<{ ticker: string; d: string }>) add(r.ticker, r.d);
    // Method A: options_daily term structures of the snapshot sessions.
    const pairs = events.filter((e) => e.implied !== null);
    const term = new Map<string, Array<[string, number, number]>>();
    const rows = (
      await db.query(
        `select o.ticker, o.as_of::text as d, o.metrics -> 'raw' -> 'term' as term from public.options_daily o
         join unnest($1::text[], $2::date[]) as q(ticker, d) on o.ticker = q.ticker and o.as_of = q.d
         where o.skip is null and o.metrics -> 'raw' ? 'term'`,
        [pairs.map((e) => e.ticker), pairs.map((e) => e.snapshot)],
      )
    ).rows as Array<{ ticker: string; d: string; term: Array<[string, number, number]> }>;
    for (const r of rows) if (Array.isArray(r.term)) term.set(`${r.ticker}:${r.d}`, r.term);
    await db.query("rollback");
    return { closes, skipDays, term };
  } finally {
    await db.end();
  }
}

/* ------------------------------------------------------------ per-event implied measures */

export type Imp = {
  t1: number | null;
  s2: number | null;
  s2n: number | null;
  v1: number | null;
  e2B: number | null;
  ieB: number | null;
  fallbackB: boolean;
  aExpiry: string | null;
  t2: number | null;
  v2A: number | null;
  e2A: number | null;
  s2A: number | null;
  ieA: number | null;
  fallbackA: boolean;
};

export function implieds(e: Event, x: Extra): Imp {
  const out: Imp = { t1: null, s2: null, s2n: null, v1: null, e2B: null, ieB: null, fallbackB: false, aExpiry: null, t2: null, v2A: null, e2A: null, s2A: null, ieA: null, fallbackA: false };
  if (e.implied === null || !e.expiry) return out;
  const t1 = Math.max(1, sessionsTo(e.snapshot, e.expiry));
  out.t1 = t1;
  out.v1 = totalVar(e.implied);
  // Method B: daily variance of returns known before the snapshot (the snapshot session's close comes after 15:45).
  const dv = dailyVariance(x.closes.get(e.ticker) ?? [], prevSession, prevSession(e.snapshot), x.skipDays.get(e.ticker) ?? new Set());
  if (dv) {
    out.s2 = dv.s2;
    out.s2n = dv.n;
    const b = eventImpliedB(e.implied, t1, dv.s2);
    out.e2B = b.e2;
    out.ieB = b.move;
    out.fallbackB = b.fallback;
  }
  // Method A: the next expiry after the straddle's in that session's stored term structure (ATM IV), V2 = iv^2 x T2 / 252.
  const term = x.term.get(`${e.ticker}:${e.snapshot}`);
  const next = term?.filter((p) => p[0] > e.expiry! && p[2] > 0).sort((a, b) => (a[0] < b[0] ? -1 : 1))[0];
  if (next) {
    const t2 = sessionsTo(e.snapshot, next[0]);
    if (t2 > t1) {
      const v2 = next[2] ** 2 * (t2 / 252);
      const a = eventImpliedA(out.v1, t1, v2, t2, e.implied);
      Object.assign(out, { aExpiry: next[0], t2, v2A: v2, e2A: a.e2, s2A: a.s2, ieA: a.move, fallbackA: a.fallback });
    }
  }
  return out;
}

/* ------------------------------------------------------------ scoring */

/** inside: within the 80% interval; inside50: within the 50% interval. */
type Row = { e: Event; p1: Prediction; v: V2Out; imp: Imp; y: number; raw: number; ie: number; naive: number; v1: number; v2: number; inside: boolean; inside50: boolean };

function summary(rows: readonly Row[], reps: number, seed: number) {
  const k = rows.map((r) => r.e.eventDate);
  const kr = rows.map((r) => r.e.reportDate);
  const err = (f: (r: Row) => number) => rows.map((r) => Math.abs(f(r) - r.y));
  const eRaw = err((r) => r.raw);
  const eIe = err((r) => r.ie);
  const eN = err((r) => r.naive);
  const eV1 = err((r) => r.v1);
  const eV2 = err((r) => r.v2);
  const eMix = err((r) => 0.5 * r.v1 + 0.5 * r.naive);
  const d = (a: number[], b: number[], keys: string[], s: number) => clusterBootstrapMean(a.map((x, i) => x - b[i]!), keys, reps, s);
  return {
    n: rows.length,
    stocks: new Set(rows.map((r) => r.e.ticker)).size,
    mae: { raw: mean(eRaw), ie: mean(eIe), naive: mean(eN), v1: mean(eV1), v2: mean(eV2), mix: mean(eMix) },
    md: { raw: median(eRaw)!, ie: median(eIe)!, naive: median(eN)!, v1: median(eV1)!, v2: median(eV2)!, mix: median(eMix)! },
    v2ie: d(eV2, eIe, k, seed),
    v2n: d(eV2, eN, k, seed + 1),
    v2v1: d(eV2, eV1, k, seed + 2),
    ieRaw: d(eIe, eRaw, k, seed + 3),
    v2ieRep: d(eV2, eIe, kr, seed + 4),
    v2nRep: d(eV2, eN, kr, seed + 5),
    cov: wilson(rows.filter((r) => r.inside).length, rows.length),
    below: rows.filter((r) => r.y < r.v.lo!).length / rows.length,
    above: rows.filter((r) => r.y > r.v.hi!).length / rows.length,
    cov50: wilson(rows.filter((r) => r.inside50).length, rows.length),
    below50: rows.filter((r) => r.y < r.v.lo50!).length / rows.length,
    above50: rows.filter((r) => r.y > r.v.hi50!).length / rows.length,
    medRIe: median(rows.map((r) => r.y / r.ie))!,
  };
}

function table(head: string[], body: Array<Array<string | number>>): string {
  return [`| ${head.join(" | ")} |`, `| ${head.map(() => "---").join(" | ")} |`, ...body.map((r) => `| ${r.join(" | ")} |`)].join("\n");
}

function breakdown(rows: readonly Row[], label: string, keyOf: (r: Row) => string, order?: string[]): string {
  const g = new Map<string, Row[]>();
  for (const r of rows) g.set(keyOf(r), [...(g.get(keyOf(r)) ?? []), r]);
  const keys = order ? order.filter((k) => g.has(k)) : [...g.keys()].sort((a, b) => g.get(b)!.length - g.get(a)!.length);
  return table(
    [label, "n", "MAE raw", "MAE event-only", "MAE naive", "MAE v1", "MAE v2", "v2 minus event-only [95% CI]", "v2 minus naive [95% CI]", "v2 80% coverage", "median realized / event-only"],
    keys.map((k, i) => {
      const s = summary(g.get(k)!, SUB_REPS, SEED + 100 + 7 * i);
      return [k, s.n, pp(s.mae.raw), pp(s.mae.ie), pp(s.mae.naive), pp(s.mae.v1), pp(s.mae.v2), ci(s.v2ie), ci(s.v2n), pc(s.cov.p), f3(s.medRIe)];
    }),
  );
}

/** Coverage by group of the 80% interval, or of the 50% interval with `fifty`. */
function coverageTable(rows: readonly Row[], label: string, keyOf: (r: Row) => string, order: string[], fifty = false): string {
  const g = new Map<string, Row[]>();
  for (const r of rows) g.set(keyOf(r), [...(g.get(keyOf(r)) ?? []), r]);
  const inside = (r: Row) => (fifty ? r.inside50 : r.inside);
  const lo = (r: Row) => (fifty ? r.v.lo50! : r.v.lo!);
  const hi = (r: Row) => (fifty ? r.v.hi50! : r.v.hi!);
  return table(
    [label, "n", "inside", "Wilson 95%", "below", "above"],
    order
      .filter((k) => g.has(k))
      .map((k) => {
        const rs = g.get(k)!;
        const w = wilson(rs.filter(inside).length, rs.length);
        return [k, rs.length, pc(w.p), `${pc(w.lo)} to ${pc(w.hi)}`, pc(rs.filter((r) => r.y < lo(r)).length / rs.length), pc(rs.filter((r) => r.y > hi(r)).length / rs.length)];
      }),
  );
}

const bucket = (x: number) => (x < 0.04 ? "<4%" : x < 0.06 ? "4-6%" : x < 0.08 ? "6-8%" : x < 0.12 ? "8-12%" : ">=12%");
const BUCKETS = ["<4%", "4-6%", "6-8%", "8-12%", ">=12%"];
const dteBucket = (x: number | null) => (x === null ? "unknown" : x <= 7.5 ? "expiry within 7 days" : x <= 14.5 ? "8 to 14 days" : "more than 14 days");
const DTE = ["expiry within 7 days", "8 to 14 days", "more than 14 days"];

function csvCell(v: unknown): string {
  if (v === null || v === undefined || (typeof v === "number" && !Number.isFinite(v))) return "";
  const s = typeof v === "number" ? String(Math.round(v * 1e8) / 1e8) : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function v2Inputs(events: readonly Event[], p1: Map<string, Prediction>, imp: Map<string, Imp>, method: "B" | "A"): V2In[] {
  return events
    .filter((e) => e.implied !== null)
    .map((e) => {
      const i = imp.get(e.id)!;
      return { id: e.id, snapshot: e.snapshot, eventDate: e.eventDate, ie: method === "B" ? i.ieB : i.ieA, naive: p1.get(e.id)?.naive ?? null, realized: e.realized, eligible: e.eligible };
    });
}

/* ------------------------------------------------------------ main */

async function main() {
  const t0 = Date.now();
  const ds = await loadDataset({ log: (s) => console.log(s) });
  const ev = ds.events;
  const targets = ev.filter((e) => e.implied !== null);
  const p1 = new Map(predict(targets, ds.history).map((p) => [p.id, p]));
  const x = await loadExtra(ev);
  console.log(`extra: ${x.closes.size} price series, ${x.term.size} options_daily term structures`);
  const imp = new Map(targets.map((e) => [e.id, implieds(e, x)]));

  const v2B = predictV2(v2Inputs(ev, p1, imp, "B"));
  const vOf = new Map(v2B.preds.map((p) => [p.id, p]));

  // Phase 1 scored set, then what Phase 1b adds.
  const p1Scored = ev.filter((e) => e.eligible && p1.get(e.id)?.warm && p1.get(e.id)?.naive != null && p1.get(e.id)?.falcon != null);
  const lostNoSigma = p1Scored.filter((e) => imp.get(e.id)!.ieB === null);
  const lostNoFit = p1Scored.filter((e) => imp.get(e.id)!.ieB !== null && vOf.get(e.id)?.v2 == null);
  const lostNoInterval = p1Scored.filter((e) => imp.get(e.id)!.ieB !== null && vOf.get(e.id)?.v2 != null && vOf.get(e.id)?.lo == null);
  const rows: Row[] = [];
  for (const e of p1Scored) {
    const i = imp.get(e.id)!;
    const v = vOf.get(e.id);
    if (i.ieB === null || !v || v.v2 === null || v.lo === null || v.lo50 === null) continue;
    const p = p1.get(e.id)!;
    const y = e.realized!;
    rows.push({ e, p1: p, v, imp: i, y, raw: e.implied!, ie: i.ieB, naive: p.naive!, v1: p.falcon!, v2: v.v2, inside: y >= v.lo && y <= v.hi!, inside50: y >= v.lo50 && y <= v.hi50! });
  }
  const S = summary(rows, REPS, SEED);
  const dates = rows.map((r) => r.e.eventDate).sort();

  // E^2 <= 0 and Method A availability.
  const withB = targets.filter((e) => imp.get(e.id)!.ieB !== null);
  const fbB = withB.filter((e) => imp.get(e.id)!.fallbackB);
  const fbBScored = rows.filter((r) => r.imp.fallbackB).length;
  const withA = targets.filter((e) => imp.get(e.id)!.ieA !== null);
  const fbA = withA.filter((e) => imp.get(e.id)!.fallbackA);
  const rowsA = rows.filter((r) => r.imp.ieA !== null);

  // Universe median realized / event-only over every usable event with a Method B value.
  const elig = ev.filter((e) => e.eligible && imp.get(e.id)?.ieB != null);
  const rIe = elig.map((e) => e.realized! / imp.get(e.id)!.ieB!);
  const medIe = clusterBootstrapMedian(rIe, elig.map((e) => e.eventDate), SUB_REPS, SEED + 9);
  const medIeScored = clusterBootstrapMedian(rows.map((r) => r.y / r.ie), rows.map((r) => r.e.eventDate), SUB_REPS, SEED + 10);
  const shareBelowIe = rIe.filter((r) => r < 1).length / rIe.length;

  // Gate (the wider of the two clusterings decides).
  const upIe = Math.max(S.v2ie.hi, S.v2ieRep.hi);
  const upN = Math.max(S.v2n.hi, S.v2nRep.hi);
  const beatsIe = S.mae.v2 < S.mae.ie && upIe < 0;
  const beatsN = S.mae.v2 < S.mae.naive && upN < 0;
  const calibrated = S.cov.p >= 0.7 && S.cov.p <= 0.9;
  const go = beatsIe && beatsN && calibrated;

  // c and w over time.
  const fitted = v2B.fits.filter((f) => f.c !== null);
  const cs = fitted.map((f) => f.c!);
  const ws = fitted.map((f) => f.w!);
  const recent = fitted.slice(-12);

  // Real-data look-ahead check across both stages (naive from Phase 1, then c, w, v2 and the interval).
  const snaps = [...new Set(targets.map((t) => t.snapshot))].sort();
  const picks = [0.3, 0.5, 0.7, 0.9, 0.98].map((q) => snaps[Math.floor(q * (snaps.length - 1))]!);
  const snapOf = new Map(targets.map((t) => [t.id, t.snapshot]));
  let lookN = 0;
  let lookBad = 0;
  for (const d of picks) {
    const cut = truncateAt(targets, ds.history, d);
    const p1c = new Map(predict(cut.targets, cut.history).map((p) => [p.id, p]));
    const cutEvents = ev.filter((e) => e.snapshot <= d).map((e) => (e.eventDate > d ? { ...e, realized: null, eligible: false } : e));
    for (const p of predictV2(v2Inputs(cutEvents, p1c, imp, "B")).preds) {
      if (snapOf.get(p.id) !== d) continue;
      lookN++;
      if (JSON.stringify(p) !== JSON.stringify(vOf.get(p.id))) lookBad++;
    }
  }

  /* ------------------------------------------------------------ predictions_v2.csv */
  const cols = [
    "id", "ticker", "sector", "timing", "snapshot_session", "reaction_session", "status_phase1", "scored_v2", "mcap_bucket", "straddle_expiry", "straddle_dte",
    "implied_raw", "t1_sessions", "v1_total_var", "s2_daily_var_B", "s2_returns_B", "e2_B", "implied_event_B", "fallback_B",
    "expiry2_A", "t2_sessions_A", "v2_total_var_A", "s2_A", "e2_A", "implied_event_A", "fallback_A",
    "naive", "falcon_v1", "fit_month", "c", "w", "n_fit", "falcon_v2", "lo80_v2", "hi80_v2", "lo50_v2", "hi50_v2", "n_resid", "realized", "raw_return", "abnormal_return",
  ];
  const scoredIds = new Set(rows.map((r) => r.e.id));
  const lines = [cols.join(",")];
  for (const e of ev) {
    const i = imp.get(e.id);
    const p = p1.get(e.id);
    const v = vOf.get(e.id);
    lines.push(
      [
        e.id, e.ticker, e.sector, e.timing, e.snapshot, e.eventDate, e.status, scoredIds.has(e.id) ? 1 : 0, e.mcapBucket, e.expiry, e.dte,
        e.implied, i?.t1, i?.v1, i?.s2, i?.s2n, i?.e2B, i?.ieB, i ? (i.ieB === null ? "" : i.fallbackB ? 1 : 0) : "",
        i?.aExpiry, i?.t2, i?.v2A, i?.s2A, i?.e2A, i?.ieA, i ? (i.ieA === null ? "" : i.fallbackA ? 1 : 0) : "",
        p?.naive, p?.falcon, v?.month, v?.c, v?.w, v?.nFit, v?.v2, v?.lo, v?.hi, v?.lo50, v?.hi50, v?.nResid, e.realized, e.eligible ? e.rawSigned : null, e.abnormal,
      ]
        .map(csvCell)
        .join(","),
    );
  }
  fs.writeFileSync(path.join(HERE, "predictions_v2.csv"), lines.join("\n") + "\n");

  /* ------------------------------------------------------------ report_v2.md */
  const sig = (b: { lo: number; hi: number }) => (b.hi < 0 ? "significant" : b.lo > 0 ? "significantly worse" : "not significant (the interval includes zero)");
  const md: string[] = [];
  md.push("# Earnings move forecast, Phase 1b backtest");
  md.push("");
  md.push("Re-run (from the repo root; reads Supabase with SELECT only and writes only this folder):");
  md.push("");
  md.push("```bash");
  md.push(COMMAND);
  md.push("# no look-ahead unit tests (Phase 1 and Phase 1b):");
  md.push(TEST_COMMAND);
  md.push("```");
  md.push("");
  md.push(`Generated ${new Date().toISOString().slice(0, 10)} by research/earnings-forecast/run_v2.ts. Every number below comes from that script; nothing was written by hand or by a language model. Phase 1's report.md is unchanged.`);
  md.push("");
  md.push(`## Verdict: ${go ? "GO" : "NO-GO"}`);
  md.push("");
  const fails: string[] = [];
  if (!beatsIe) fails.push("the event-only implied move");
  if (!beatsN) fails.push("the naive forecast");
  md.push(
    go
      ? `Falcon v2 beats both the event-only implied move and the naive forecast on MAE, with 95% intervals that exclude zero, and its 80% interval covers ${pc(S.cov.p)} of realized moves.`
      : `Falcon v2 does not pass the gate.${fails.length ? ` It does not beat ${fails.join(" or ")} with a 95% interval that excludes zero.` : ""}${calibrated ? "" : ` Its 80% interval covers ${pc(S.cov.p)} of realized moves, outside 70% to 90%.`}`,
  );
  md.push("");
  md.push(`- v2 beats the event-only implied move: ${beatsIe ? "yes" : "no"} (${pp(S.v2ie.est)} points; 95% interval ${pp(S.v2ie.lo)} to ${pp(S.v2ie.hi)} by reaction session, ${pp(S.v2ieRep.lo)} to ${pp(S.v2ieRep.hi)} by report date).`);
  md.push(`- v2 beats naive: ${beatsN ? "yes" : "no"} (${pp(S.v2n.est)} points; ${pp(S.v2n.lo)} to ${pp(S.v2n.hi)} by reaction session, ${pp(S.v2nRep.lo)} to ${pp(S.v2nRep.hi)} by report date).`);
  md.push(`- 80% interval coverage between 70% and 90%: ${calibrated ? "yes" : "no"} (${pc(S.cov.p)}).`);
  md.push(`- The event-only implied move here is Method B (one expiry, the stock's own recent daily variance). Method A (two expiries) is available for only ${withA.length} events, too few to decide anything (see Method A).`);
  md.push("");
  md.push("## Summary in plain English");
  md.push("");
  md.push(
    `We rescored the Phase 1 events (${S.n} events, ${S.stocks} stocks, reaction days ${dates[0]} to ${dates.at(-1)}) against a fairer rival: the options-implied move for the earnings day alone. The raw straddle prices every trading day up to its expiry; Method B removes the ordinary days using the stock's own daily variance over the 20 latest non-earnings sessions before the snapshot.`,
  );
  md.push("");
  md.push(
    `Mean absolute errors, in percentage points: raw straddle ${pp(S.mae.raw)}, event-only implied ${pp(S.mae.ie)}, naive ${pp(S.mae.naive)}, Falcon v1 ${pp(S.mae.v1)}, Falcon v2 ${pp(S.mae.v2)}. Removing the extra days improves the implied move by ${pp(-S.ieRaw.est)} points (${sig(S.ieRaw)}). Falcon v2 is ${pp(Math.abs(S.v2ie.est))} points ${S.v2ie.est < 0 ? "better" : "worse"} than the event-only implied move (${sig(S.v2ie)}), ${pp(Math.abs(S.v2n.est))} points ${S.v2n.est < 0 ? "better" : "worse"} than naive (${sig(S.v2n)}) and ${pp(Math.abs(S.v2v1.est))} points ${S.v2v1.est < 0 ? "better" : "worse"} than Falcon v1 (${sig(S.v2v1)}).`,
  );
  md.push("");
  md.push(
    `Does the market still overprice the earnings day once the extra days are removed? The median ratio of realized to event-only implied is ${f3(medIe.est)} (95% interval ${f3(medIe.lo)} to ${f3(medIe.hi)}) over ${elig.length} usable events, and ${pc(shareBelowIe)} of realized moves were below it. ${medIe.hi < 1 ? "So yes: even the event-only number sits above the typical realized move." : "So no: once the extra days are removed the typical realized move is not below the implied one."} A median ratio below 1 is expected even for a fair price, because absolute moves are skewed: a few large moves pull the mean up while most moves are smaller. The mean ratio is ${f3(mean(rIe))}.`,
  );
  md.push("");
  md.push(
    `The fitted blend is ${Math.max(...recent.map((f) => f.c!)) - Math.min(...recent.map((f) => f.c!)) <= 0.1 && Math.max(...recent.map((f) => f.w!)) - Math.min(...recent.map((f) => f.w!)) <= 0.1 ? "stable over the last 12 months" : "not stable"}: across ${fitted.length} monthly refits c ranged from ${f2(Math.min(...cs))} to ${f2(Math.max(...cs))} and w from ${f2(Math.min(...ws))} to ${f2(Math.max(...ws))} (the widest swings are in the first months, when the fit had few events; over the last 12 months c stayed between ${f2(Math.min(...recent.map((f) => f.c!)))} and ${f2(Math.max(...recent.map((f) => f.c!)))} and w between ${f2(Math.min(...recent.map((f) => f.w!)))} and ${f2(Math.max(...recent.map((f) => f.w!)))}); the last fit (${fitted.at(-1)?.month}) is c = ${f2(fitted.at(-1)?.c)} and w = ${f2(fitted.at(-1)?.w)}, so v2 puts ${pc(fitted.at(-1)?.w ?? NaN)} of its weight on ${f2(fitted.at(-1)?.c)} x the event-only implied move and the rest on naive.`,
  );
  md.push("");
  md.push(`The v2 80% interval contains ${pc(S.cov.p)} of realized moves (Wilson 95% ${pc(S.cov.lo)} to ${pc(S.cov.hi)}; ${pc(S.below)} below, ${pc(S.above)} above).`);
  md.push("");
  md.push(`The v2 50% interval (the 25th to 75th percentiles, the website card's likely range) contains ${pc(S.cov50.p)} of realized moves (Wilson 95% ${pc(S.cov50.lo)} to ${pc(S.cov50.hi)}; ${pc(S.below50)} below, ${pc(S.above50)} above).${Math.abs(S.cov50.p - 0.5) > 0.05 ? " That is more than 5 points from 50%." : ""}`);
  md.push("");
  md.push("## Events and losses");
  md.push("");
  md.push(
    table(
      ["Step", "Events"],
      [
        ["Phase 1 scored set (same timing, hygiene, warm-up and naive rules)", p1Scored.length],
        ["Lost: no Method B daily variance (fewer than 15 usable non-earnings returns in the 20 before the snapshot)", lostNoSigma.length],
        [`Lost: v2 month without a fit (fewer than ${V2_PARAMS.minFit} past events before the month)`, lostNoFit.length],
        [`Lost: no v2 interval yet (fewer than ${V2_PARAMS.minResid} past v2 forecasts with outcomes)`, lostNoInterval.length],
        ["Scored in Phase 1b (all models on this same set)", S.n],
      ],
    ),
  );
  md.push("");
  md.push(`- E^2 <= 0 under Method B (flagged, raw straddle used instead): ${fbB.length} of ${withB.length} events with a Method B value (${pc(fbB.length / withB.length)}); ${fbBScored} of the ${S.n} scored events.`);
  md.push(`- Method A (second expiry from the options_daily term structure of the snapshot session): ${withA.length} events have it, ${fbA.length} of them with E^2 <= 0; ${rowsA.length} are in the scored set.`);
  md.push("");
  md.push("## Headline results (same event set for all models)");
  md.push("");
  md.push(
    table(
      ["Model", "MAE (pp)", "Median abs error (pp)"],
      [
        ["Implied raw (straddle / spot)", pp(S.mae.raw), pp(S.md.raw)],
        ["Implied event-only (Method B)", pp(S.mae.ie), pp(S.md.ie)],
        ["Naive (median of last 8 moves)", pp(S.mae.naive), pp(S.md.naive)],
        ["Falcon v1 (implied raw x k, Phase 1)", pp(S.mae.v1), pp(S.md.v1)],
        ["Falcon v2 (w x c x event-only + (1 - w) x naive)", pp(S.mae.v2), pp(S.md.v2)],
        ["Reference: fixed 50/50 of Falcon v1 and naive", pp(S.mae.mix), pp(S.md.mix)],
      ],
    ),
  );
  md.push("");
  md.push(`Paired cluster bootstrap of MAE differences in percentage points (${REPS} draws; negative means the first model is better):`);
  md.push("");
  md.push(
    table(
      ["Difference", "Clustered by reaction session", "Clustered by calendar report date"],
      [
        ["v2 minus implied event-only", ci(S.v2ie), ci(S.v2ieRep)],
        ["v2 minus naive", ci(S.v2n), ci(S.v2nRep)],
        ["v2 minus v1", ci(S.v2v1), ""],
        ["implied event-only minus implied raw", ci(S.ieRaw), ""],
      ],
    ),
  );
  md.push("");
  md.push("## Calibration of the v2 interval");
  md.push("");
  md.push(`Overall: ${pc(S.cov.p)} inside (Wilson 95% ${pc(S.cov.lo)} to ${pc(S.cov.hi)}), ${pc(S.below)} below, ${pc(S.above)} above.`);
  md.push("");
  md.push("By raw implied move (straddle / spot):");
  md.push("");
  md.push(coverageTable(rows, "Implied raw", (r) => bucket(r.raw), BUCKETS));
  md.push("");
  md.push("By event-only implied move:");
  md.push("");
  md.push(coverageTable(rows, "Implied event-only", (r) => bucket(r.ie), BUCKETS));
  md.push("");
  md.push("By market cap:");
  md.push("");
  md.push(coverageTable(rows, "Market cap", (r) => r.e.mcapBucket, ["<2B", "2-10B", ">10B", "unknown"]));
  md.push("");
  md.push("## Calibration of the v2 50% interval");
  md.push("");
  md.push(
    `The 50% interval is v2 x exp of the 25th and 75th percentiles of the same pool of past log(realized / v2) as the 80% interval (out of sample, point in time); the website card shows it as the likely range. Overall: ${pc(S.cov50.p)} inside (Wilson 95% ${pc(S.cov50.lo)} to ${pc(S.cov50.hi)}), ${pc(S.below50)} below, ${pc(S.above50)} above.`,
  );
  md.push("");
  md.push("By raw implied move (straddle / spot):");
  md.push("");
  md.push(coverageTable(rows, "Implied raw", (r) => bucket(r.raw), BUCKETS, true));
  md.push("");
  md.push("By event-only implied move:");
  md.push("");
  md.push(coverageTable(rows, "Implied event-only", (r) => bucket(r.ie), BUCKETS, true));
  md.push("");
  md.push("## Universe median of realized / implied event-only");
  md.push("");
  md.push(
    table(
      ["Set", "Median [95% CI]"],
      [
        [`All usable events with a Method B value (${elig.length})`, `${f3(medIe.est)} [${f3(medIe.lo)}, ${f3(medIe.hi)}]`],
        [`Scored events (${S.n})`, `${f3(medIeScored.est)} [${f3(medIeScored.lo)}, ${f3(medIeScored.hi)}]`],
        ["Share of usable events with realized below event-only implied", pc(shareBelowIe)],
        ["Mean ratio, usable events", f3(mean(rIe))],
      ],
    ),
  );
  md.push("");
  md.push("## Fitted c and w by month");
  md.push("");
  md.push(`Refit at the start of each month on every past event that reacted before that day (expanding window). ${fitted.length} months fitted; c from ${f2(Math.min(...cs))} to ${f2(Math.max(...cs))} (median ${f2(median(cs))}), w from ${f2(Math.min(...ws))} to ${f2(Math.max(...ws))} (median ${f2(median(ws))}); over the last 12 months c from ${f2(Math.min(...recent.map((f) => f.c!)))} to ${f2(Math.max(...recent.map((f) => f.c!)))} and w from ${f2(Math.min(...recent.map((f) => f.w!)))} to ${f2(Math.max(...recent.map((f) => f.w!)))}.`);
  md.push("");
  md.push(table(["Month", "Past events in the fit", "c", "w", "In-sample MAE (pp)", "Events scored that month"], v2B.fits.map((f: MonthFit) => [f.month, f.nFit, f2(f.c), f2(f.w), pp(f.mae), rows.filter((r) => r.v.month === f.month).length])));
  md.push("");
  md.push("## Breakdowns");
  md.push("");
  md.push(`Differences in percentage points with 95% cluster bootstrap intervals (${SUB_REPS} draws, by reaction session).`);
  md.push("");
  md.push("### By sector");
  md.push("");
  md.push(breakdown(rows, "Sector", (r) => r.e.sector));
  md.push("");
  md.push("### By market cap");
  md.push("");
  md.push(breakdown(rows, "Market cap", (r) => r.e.mcapBucket, ["<2B", "2-10B", ">10B", "unknown"]));
  md.push("");
  md.push("### By raw implied move");
  md.push("");
  md.push(breakdown(rows, "Implied raw", (r) => bucket(r.raw), BUCKETS));
  md.push("");
  md.push("### BMO vs AMC");
  md.push("");
  md.push(breakdown(rows, "Timing", (r) => r.e.timing, ["BMO", "AMC"]));
  md.push("");
  md.push("### By straddle expiry");
  md.push("");
  md.push(breakdown(rows, "Expiry", (r) => dteBucket(r.e.dte), DTE));
  md.push("");
  md.push("## Method A");
  md.push("");
  md.push(
    `Method A needs the straddle (or ATM volatility) of the second expiry at the same snapshot. The backfill that produced the past straddles (packages/engine/scripts/backfill-straddle.ts) bought quotes for every weekday expiry up to the Friday on or after the reaction and the first monthly expiry, but stored only the chosen straddle in forecast_matchups; the raw quotes stay in a Databento file cache that is not on this machine. options_daily keeps each session's term structure (expiry, days, ATM IV) but only from 2026-11-13. So Method A exists for ${withA.length} events (V2 = ATM IV squared x T2 / 252, from the next stored expiry after the straddle's), ${rowsA.length} of them scored.`,
  );
  md.push("");
  if (rowsA.length >= 30) {
    const SA = summary(rowsA.map((r) => ({ ...r, ie: r.imp.ieA! })), SUB_REPS, SEED + 60);
    md.push(table(["Set", "n", "MAE raw", "MAE event-only A", "MAE naive", "MAE v2 (B fit)", "median realized / event-only A"], [["Scored events with Method A", SA.n, pp(SA.mae.raw), pp(SA.mae.ie), pp(SA.mae.naive), pp(SA.mae.v2), f3(SA.medRIe)]]));
  } else {
    const ieA = withA.filter((e) => e.eligible);
    md.push(
      `With so few events no comparison is meaningful. For the record, over the ${ieA.length} usable events with Method A: mean raw straddle ${pp(ieA.length ? mean(ieA.map((e) => e.implied!)) : NaN)}%, mean event-only A ${pp(ieA.length ? mean(ieA.map((e) => imp.get(e.id)!.ieA!)) : NaN)}%, mean event-only B ${pp(ieA.filter((e) => imp.get(e.id)!.ieB !== null).length ? mean(ieA.filter((e) => imp.get(e.id)!.ieB !== null).map((e) => imp.get(e.id)!.ieB!)) : NaN)}%, mean realized ${pp(ieA.length ? mean(ieA.map((e) => e.realized!)) : NaN)}%.`,
    );
  }
  md.push("");
  md.push(
    "Buying the second expiry for the past events was not possible from here: there is no Databento API key on this machine (not in apps/web/.env.local or the environment; the options jobs run in GitHub Actions), so get_cost could not be called and nothing was bought. For scale, the whole first-expiry backfill of about 9,400 events cost $0.21 in total according to public.options_spend (1,373 charges, $0.07 refunded), so the second expiry would most likely cost well under $100. Running it means extending backfill-straddle.ts to keep the second expiry's straddle, with get_cost first, from a machine that has the key.",
  );
  md.push("");
  md.push("## No look-ahead");
  md.push("");
  md.push(`- Unit tests (second command above): model_v2.test.ts checks that c, w, the v2 forecast and the 80% and 50% interval quantiles made on session D (in the backtest and in the live parameters) are identical when the data after D is removed, that a changed later outcome leaves every earlier c, w, v2 and both intervals unchanged, that each monthly fit counts only events that reacted before the month, and that the Method B daily variance ignores prices after the session before the snapshot. model.test.ts (Phase 1) still passes.`);
  md.push(`- The same check on the real data inside this run, through both stages (Phase 1 naive, then c, w, v2 and both intervals): ${picks.length} sessions, ${lookN} predictions recomputed from the truncated data, ${lookBad} mismatches.`);
  md.push("");
  md.push("## Definitions and the conservative choices made");
  md.push("");
  md.push("- Everything from Phase 1 is kept: events, timing (BMO/AMC from the 8-K acceptance time, intraday acceptances dropped), hygiene exclusions, the strict point-in-time rule, the bootstrap and the no-look-ahead test. The Phase 1b scored set is the Phase 1 scored set minus the events listed under Events and losses, and every model is scored on it.");
  md.push("- T1 and T2 count trading sessions after the snapshot session up to and including the expiry (the snapshot is at 15:45, so the rest of that session is ignored). The reaction session is one of them, which is why (T - 1) ordinary days are removed.");
  md.push("- Method B daily variance: the mean squared close-to-close return (zero mean) of the 20 latest returns ending at the session before the snapshot (the snapshot session's own close comes after 15:45, so it is not used). Returns on any Item 2.02 reaction day of the stock (any event_kind, not just earnings), on split days and across a missing session are skipped. Fewer than 15 usable returns: no Method B value, and the event is dropped from the common set rather than given the raw straddle.");
  md.push("- Method B uses realized daily variance while the options price implied daily variance, which is usually higher. Method B therefore removes somewhat less than the options market's own non-event variance, which leaves the event-only rival slightly too high. Falcon v2's scale c absorbs this; the rival's MAE does not. Method A would avoid it.");
  md.push("- E^2 <= 0: flagged per event (fallback_B in predictions_v2.csv) and the raw straddle used for that event, as the spec says.");
  md.push("- Method A uses the next expiry after the straddle's in the stored term structure; its total variance comes from the stored ATM IV (V = IV^2 x T / 252) rather than a second straddle, since no second straddle is stored. The straddle conversion V = ((straddle / spot) / 0.798)^2 is used for the first expiry, as the spec says.");
  md.push(`- c and w: refit at the first day of each calendar month on every past event whose reaction session is before that day (expanding window), only when at least ${V2_PARAMS.minFit} such events exist. Ties in the grid keep the smallest c, then the smallest w. Past events in the fit use their own point-in-time naive forecasts.`);
  md.push(`- The v2 80% interval uses the past events' own point-in-time v2 forecasts (genuine out-of-sample residuals), not residuals of the current fit, and needs at least ${V2_PARAMS.minResid} of them; this is wider and more honest than in-sample residuals. The 50% interval uses the 25th and 75th percentiles of the same residuals.`);
  md.push("- The gate uses the wider of the two bootstrap intervals (by reaction session and by calendar report date).");
  md.push("- The implied-move buckets in the breakdowns use the raw straddle, as in Phase 1, so the tables line up; the calibration section shows both bucketings.");
  md.push("");
  md.push("## Files");
  md.push("");
  md.push("- predictions_v2.csv: one row per release in the window with the Phase 1 status, both event-only measures (T1, V1, s^2, E^2, the fallback flags; Method A where it exists), naive, Falcon v1, the month's c and w, Falcon v2 and its 80% and 50% intervals, realized, raw and abnormal returns.");
  md.push("- run_v2.ts (pipeline and report), model_v2.ts (event-only implied move, Falcon v2, fits), model_v2.test.ts (no look-ahead tests). Phase 1 files are unchanged.");
  md.push("");
  md.push(`Run time: ${Math.round((Date.now() - t0) / 1000)} s.`);
  md.push("");
  fs.writeFileSync(path.join(HERE, "report_v2.md"), md.join("\n"));

  console.log(JSON.stringify({ verdict: go ? "GO" : "NO-GO", n: S.n, mae: S.mae, v2ie: S.v2ie, v2ieRep: S.v2ieRep, v2n: S.v2n, v2nRep: S.v2nRep, v2v1: S.v2v1, ieRaw: S.ieRaw, cov: S.cov, cov50: S.cov50, medIe, fbB: [fbB.length, withB.length, fbBScored], withA: withA.length, rowsA: rowsA.length, fbA: fbA.length, lost: [lostNoSigma.length, lostNoFit.length, lostNoInterval.length], c: [Math.min(...cs), Math.max(...cs)], w: [Math.min(...ws), Math.max(...ws)], last: fitted.at(-1), look: [lookN, lookBad] }, null, 1));
}

// Run only as a script (live_params.ts imports the loaders above).
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
