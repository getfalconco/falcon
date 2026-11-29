/**
 * Earnings move forecast, Phase 1 backtest. Re-run from the repo root with:
 *
 *   pnpm --dir packages/engine exec node --import tsx ../../research/earnings-forecast/run.ts
 *
 * Reads Supabase (SELECT only, read-only transaction) and SEC share counts,
 * writes research/earnings-forecast/report.md and predictions.csv. No LLM, no
 * writes anywhere else. Every number in the report is computed here.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadDataset, type Dataset, type Event } from "./load.ts";
import { PARAMS, clusterBootstrapMean, clusterBootstrapMedian, mean, median, predict, truncateAt, wilson, type Prediction } from "./model.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPS = 10000;
const SUB_REPS = 2000;
const SEED = 20261129;
const COMMAND = "pnpm --dir packages/engine exec node --import tsx ../../research/earnings-forecast/run.ts";
const TEST_COMMAND = "pnpm --dir packages/engine exec node --import tsx --test ../../research/earnings-forecast/model.test.ts";

type Row = { e: Event; p: Prediction; errI: number; errN: number; errF: number; inside: boolean; r: number };

const pp = (x: number | null | undefined, d = 2) => (x === null || x === undefined || !Number.isFinite(x) ? "n/a" : (x * 100).toFixed(d));
const f3 = (x: number | null | undefined) => (x === null || x === undefined || !Number.isFinite(x) ? "n/a" : x.toFixed(3));
const pc = (x: number) => (Number.isFinite(x) ? `${(x * 100).toFixed(1)}%` : "n/a");
const ci = (b: { est: number; lo: number; hi: number }, f = pp) => `${f(b.est)} [${f(b.lo)}, ${f(b.hi)}]`;

function score(ds: Dataset): { preds: Map<string, Prediction>; rows: Row[] } {
  const targets = ds.events.filter((e) => e.implied !== null);
  const preds = new Map(predict(targets, ds.history).map((p) => [p.id, p]));
  const rows: Row[] = [];
  for (const e of ds.events) {
    const p = preds.get(e.id);
    if (!e.eligible || !p || !p.warm || p.naive === null || p.falcon === null) continue;
    const y = e.realized!;
    rows.push({ e, p, errI: Math.abs(p.implied! - y), errN: Math.abs(p.naive - y), errF: Math.abs(p.falcon - y), inside: y >= p.lo! && y <= p.hi!, r: y / p.implied! });
  }
  return { preds, rows };
}

function summary(rows: readonly Row[], reps: number, seed: number) {
  const keys = rows.map((r) => r.e.eventDate);
  const rkeys = rows.map((r) => r.e.reportDate);
  return {
    n: rows.length,
    stocks: new Set(rows.map((r) => r.e.ticker)).size,
    maeI: mean(rows.map((r) => r.errI)),
    maeN: mean(rows.map((r) => r.errN)),
    maeF: mean(rows.map((r) => r.errF)),
    mdI: median(rows.map((r) => r.errI))!,
    mdN: median(rows.map((r) => r.errN))!,
    mdF: median(rows.map((r) => r.errF))!,
    dFI: clusterBootstrapMean(rows.map((r) => r.errF - r.errI), keys, reps, seed),
    dFN: clusterBootstrapMean(rows.map((r) => r.errF - r.errN), keys, reps, seed + 1),
    dNI: clusterBootstrapMean(rows.map((r) => r.errN - r.errI), keys, reps, seed + 2),
    dFIrep: clusterBootstrapMean(rows.map((r) => r.errF - r.errI), rkeys, reps, seed + 3),
    dFNrep: clusterBootstrapMean(rows.map((r) => r.errF - r.errN), rkeys, reps, seed + 4),
    coverage: wilson(rows.filter((r) => r.inside).length, rows.length),
    below: rows.filter((r) => r.e.realized! < r.p.lo!).length / rows.length,
    above: rows.filter((r) => r.e.realized! > r.p.hi!).length / rows.length,
    medR: median(rows.map((r) => r.r))!,
  };
}

function table(head: string[], body: Array<Array<string | number>>): string {
  return [`| ${head.join(" | ")} |`, `| ${head.map(() => "---").join(" | ")} |`, ...body.map((r) => `| ${r.join(" | ")} |`)].join("\n");
}

function breakdown(rows: readonly Row[], label: string, keyOf: (r: Row) => string, order?: string[]): string {
  const groups = new Map<string, Row[]>();
  for (const r of rows) groups.set(keyOf(r), [...(groups.get(keyOf(r)) ?? []), r]);
  const keys = order ? order.filter((k) => groups.has(k)) : [...groups.keys()].sort((a, b) => groups.get(b)!.length - groups.get(a)!.length);
  const body = keys.map((k, i) => {
    const g = groups.get(k)!;
    const s = summary(g, SUB_REPS, SEED + 100 + i * 7);
    return [k, s.n, pp(s.maeI), pp(s.maeN), pp(s.maeF), ci(s.dFI), ci(s.dFN), pc(s.coverage.p), f3(s.medR)];
  });
  return table([label, "n", "MAE implied", "MAE naive", "MAE Falcon", "Falcon minus implied [95% CI]", "Falcon minus naive [95% CI]", "80% coverage", "median r"], body);
}

function impliedBucket(x: number): string {
  return x < 0.04 ? "<4%" : x < 0.06 ? "4-6%" : x < 0.08 ? "6-8%" : x < 0.12 ? "8-12%" : ">=12%";
}
function dteBucket(x: number | null): string {
  return x === null ? "unknown" : x <= 7.5 ? "expiry within 7 days" : x <= 14.5 ? "8 to 14 days" : "more than 14 days";
}

function csvCell(v: unknown): string {
  if (v === null || v === undefined || (typeof v === "number" && !Number.isFinite(v))) return "";
  const s = typeof v === "number" ? String(Math.round(v * 1e8) / 1e8) : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Real-data look-ahead check: predictions made on sampled sessions, recomputed from data cut at that session. */
function lookAheadCheck(ds: Dataset, preds: Map<string, Prediction>): { sessions: number; predictions: number; mismatches: number } {
  const targets = ds.events.filter((e) => e.implied !== null);
  const snaps = [...new Set(targets.map((t) => t.snapshot))].sort();
  const picks = [0.2, 0.4, 0.6, 0.8, 0.95].map((q) => snaps[Math.floor(q * (snaps.length - 1))]!);
  const snapOf = new Map(targets.map((t) => [t.id, t.snapshot]));
  let n = 0;
  let bad = 0;
  for (const d of picks) {
    const cut = truncateAt(targets, ds.history, d);
    for (const p of predict(cut.targets, cut.history)) {
      if (snapOf.get(p.id) !== d) continue;
      n++;
      if (JSON.stringify(p) !== JSON.stringify(preds.get(p.id))) bad++;
    }
  }
  return { sessions: picks.length, predictions: n, mismatches: bad };
}

async function main() {
  const t0 = Date.now();
  const ds = await loadDataset({ log: (s) => console.log(s) });
  const { preds, rows } = score(ds);
  const S = summary(rows, REPS, SEED);
  const ev = ds.events;

  // Counts.
  const statusCount = new Map<string, number>();
  for (const e of ev) statusCount.set(e.status, (statusCount.get(e.status) ?? 0) + 1);
  const eligible = ev.filter((e) => e.eligible);
  const lostWarm = eligible.filter((e) => !preds.get(e.id)?.warm).length;
  const lostNaive = eligible.filter((e) => preds.get(e.id)?.warm && preds.get(e.id)?.naive === null).length;
  const scoredIds = new Set(rows.map((r) => r.e.id));
  const dates = rows.map((r) => r.e.eventDate).sort();

  // Universe median r over every eligible event (warm-up included) and over the scored set.
  const allR = eligible.map((e) => e.realized! / e.implied!);
  const medAll = clusterBootstrapMedian(allR, eligible.map((e) => e.eventDate), SUB_REPS, SEED + 9);
  const medScored = clusterBootstrapMedian(rows.map((r) => r.r), rows.map((r) => r.e.eventDate), SUB_REPS, SEED + 10);
  const meanRatioAll = mean(allR);
  const shareBelow = allR.filter((r) => r < 1).length / allR.length;

  // Over / under calls.
  const callUnder = rows.filter((r) => r.p.k! < 1);
  const callOver = rows.filter((r) => r.p.k! > 1);
  const hitUnder = wilson(callUnder.filter((r) => r.e.realized! < r.p.implied!).length, callUnder.length);
  const hitOver = wilson(callOver.filter((r) => r.e.realized! > r.p.implied!).length, callOver.length);
  const baseUnder = rows.filter((r) => r.e.realized! < r.p.implied!).length / rows.length;

  const dteRows = { week: summary(rows.filter((r) => (r.e.dte ?? 99) <= 7.5), SUB_REPS, SEED + 50) };

  // Gate: CI of Falcon minus implied must exclude 0 under both clusterings (the wider one decides).
  const upper = Math.max(S.dFI.hi, S.dFIrep.hi);
  const beatsImplied = S.maeF < S.maeI && upper < 0;
  const calibrated = S.coverage.p >= 0.7 && S.coverage.p <= 0.9;
  const go = beatsImplied && calibrated;

  // Sensitivities.
  const last12 = rows.filter((r) => r.e.eventDate > "2025-11-29");
  const S12 = summary(last12, SUB_REPS, SEED + 20);
  const dsI = await loadDataset({ includeIntraday: true });
  const SI = summary(score(dsI).rows, SUB_REPS, SEED + 30);
  const look = lookAheadCheck(ds, preds);

  // Falcon's k: how far it moves from 1, and how often the stock's own history drives it.
  const ks = rows.map((r) => r.p.k!);
  const kq = [0.1, 0.5, 0.9].map((q) => [...ks].sort((a, b) => a - b)[Math.floor(q * (ks.length - 1))]!);
  const nStockMed = median(rows.map((r) => r.p.nStock))!;
  const usedUniverse = rows.filter((r) => r.p.pool === "universe").length;

  // Improvement of Falcon over implied that comes from a constant scale alone: implied x median r of past events (k_all only).
  const scaleOnly = rows.map((r) => Math.abs(r.p.implied! * r.p.kAll! - r.e.realized!));
  const dScale = clusterBootstrapMean(rows.map((r, i) => r.errF - scaleOnly[i]!), rows.map((r) => r.e.eventDate), SUB_REPS, SEED + 40);

  /* ------------------------------------------------------------ predictions.csv */
  const cols = [
    "id", "ticker", "sector", "sector_etf", "timing", "report_date", "filed_at_utc", "snapshot_session", "reaction_session", "status", "scored",
    "implied_method", "implied_source", "straddle_expiry", "straddle_dte", "straddle_strike", "spot", "mcap_usd", "mcap_bucket",
    "implied", "naive", "naive_n", "falcon", "k", "k_stock", "n_stock", "k_sector", "sector_n", "k_all", "universe_n", "k_pool", "warm",
    "lo80", "hi80", "realized", "raw_return", "abnormal_return", "ratio_r",
  ];
  const lines = [cols.join(",")];
  for (const e of ev) {
    const p = preds.get(e.id);
    const eligibleR = e.eligible && e.implied ? e.realized! / e.implied : null;
    const vals = [
      e.id, e.ticker, e.sector, e.sectorEtf, e.timing, e.reportDate, e.filedAt, e.snapshot, e.eventDate,
      e.eligible ? (scoredIds.has(e.id) ? "scored" : !p?.warm ? "warm-up" : "no naive history") : e.status, scoredIds.has(e.id) ? 1 : 0,
      e.implied !== null ? e.method : "", e.implied !== null ? e.implySource : "", e.expiry, e.dte, e.strike, e.spot, e.mcap, e.mcapBucket,
      p?.implied, p?.naive, p?.naiveN, p?.falcon, p?.k, p?.kStock, p?.nStock, p?.kSector, p?.sectorN, p?.kAll, p?.universeN, p?.pool, p ? (p.warm ? 1 : 0) : "",
      p?.lo, p?.hi, e.realized, e.eligible ? e.rawSigned : null, e.abnormal, eligibleR,
    ];
    lines.push(vals.map(csvCell).join(","));
  }
  fs.writeFileSync(path.join(HERE, "predictions.csv"), lines.join("\n") + "\n");

  /* ------------------------------------------------------------ report.md */
  const exclRows = [...statusCount.entries()].filter(([k]) => k !== "ok").sort((a, b) => b[1] - a[1]);
  const sig = (b: { lo: number; hi: number }) => (b.hi < 0 ? "significant (the whole 95% interval is below zero)" : b.lo > 0 ? "significantly worse (the whole 95% interval is above zero)" : "not significant (the 95% interval includes zero)");
  const relI = (S.maeI - S.maeF) / S.maeI;
  const relN = (S.maeN - S.maeF) / S.maeN;

  const changes: string[] = [];
  if (!beatsImplied) {
    changes.push(
      S.maeF < S.maeI
        ? `Falcon v1's MAE is lower than the implied move's, but the 95% interval of the difference reaches ${pp(upper)} points, so it does not exclude zero. A larger sample or a larger edge is needed.`
        : `Falcon v1 would need a lower MAE than the implied move; it is ${pp(S.maeF - S.maeI)} points higher.`,
    );
  }
  if (!calibrated) {
    changes.push(
      S.coverage.p < 0.7
        ? `The 80% interval holds only ${pc(S.coverage.p)} of realized moves (target 70% to 90%). ${pc(S.below)} fall below it and ${pc(S.above)} above it, so the interval needs to be wider, for example from the stock's own past ratios or a per-sector width with more spread.`
        : `The 80% interval holds ${pc(S.coverage.p)} of realized moves, above 90%, so it is too wide and needs narrowing.`,
    );
  }

  const md: string[] = [];
  md.push("# Earnings move forecast, Phase 1 backtest");
  md.push("");
  md.push("Re-run (from the repo root, reads Supabase with SELECT only and writes only this folder):");
  md.push("");
  md.push("```bash");
  md.push(COMMAND);
  md.push("# no look-ahead unit test:");
  md.push(TEST_COMMAND);
  md.push("```");
  md.push("");
  md.push(`Generated ${new Date().toISOString().slice(0, 10)} by research/earnings-forecast/run.ts. Every number below comes from that script; nothing was written by hand or by a language model.`);
  md.push("");
  md.push(`## Verdict: ${go ? "GO" : "NO-GO"}`);
  md.push("");
  md.push(`- Falcon v1 beats the implied move on MAE with a 95% interval that excludes zero: ${beatsImplied ? "yes" : "no"} (difference ${pp(S.dFI.est)} points, interval ${pp(S.dFI.lo)} to ${pp(S.dFI.hi)} clustered by reaction session, ${pp(S.dFIrep.lo)} to ${pp(S.dFIrep.hi)} clustered by calendar report date).`);
  md.push(`- The 80% interval covers between 70% and 90% of realized moves: ${calibrated ? "yes" : "no"} (${pc(S.coverage.p)}).`);
  if (!go) {
    md.push("");
    md.push("What would have to change for a GO:");
    md.push("");
    for (const c of changes) md.push(`- ${c}`);
  }
  md.push("");
  if (go) {
    md.push("Read the GO with these limits in mind:");
    md.push("");
    md.push(`- The gain over the implied move is mostly a correction of a known bias of the implied measure: the straddle's expiry is more than a week after the reaction for ${pc(ev.filter((e) => e.implied !== null && (e.dte ?? 0) > 7.5).length / ev.filter((e) => e.implied !== null).length)} of events, so it prices more than the earnings day. On straddles expiring within 7 days the gain shrinks to ${pp(dteRows.week.dFI.est)} points (interval ${pp(dteRows.week.dFI.lo)} to ${pp(dteRows.week.dFI.hi)}).`);
    md.push(`- Against the naive forecast the edge is small: ${pp(S.dFN.est)} points (interval ${pp(S.dFN.lo)} to ${pp(S.dFN.hi)}), ${pc(relN)} of naive's MAE.`);
    md.push(`- The direction of k carries no information beyond the base rate: when k < 1 the realized move is below implied ${pc(hitUnder.p)} of the time, against ${pc(baseUnder)} for every scored event; the ${callOver.length} calls of k > 1 were right ${callOver.length ? pc(hitOver.p) : "n/a"} of the time.`);
  }
  md.push("");
  md.push("## Summary in plain English");
  md.push("");
  md.push(
    `We scored ${S.n} earnings reactions of ${S.stocks} US stocks, with reaction days from ${dates[0]} to ${dates.at(-1)}. For each one we compared three forecasts of the absolute one-day move with what actually happened: the options market's implied move (the pre-earnings at-the-money straddle divided by spot), a naive forecast (the median of the stock's previous 8 earnings moves), and Falcon v1 (the implied move times a shrunken historical ratio of realized to implied).`,
  );
  md.push("");
  md.push(
    `Falcon v1's mean absolute error is ${pp(S.maeF)} percentage points, against ${pp(S.maeI)} for the implied move and ${pp(S.maeN)} for the naive forecast. That is ${pc(relI)} lower than the implied move and ${pc(relN)} lower than naive. The gap to the implied move is ${pp(S.dFI.est)} points with a 95% interval of ${pp(S.dFI.lo)} to ${pp(S.dFI.hi)}, which is ${sig(S.dFI)}. The gap to naive is ${pp(S.dFN.est)} points (${pp(S.dFN.lo)} to ${pp(S.dFN.hi)}), ${sig(S.dFN)}.`,
  );
  md.push("");
  md.push(
    `On average the options market overprices the one-day earnings move: across all ${eligible.length} usable events the median ratio of realized to implied is ${f3(medAll.est)} (95% interval ${f3(medAll.lo)} to ${f3(medAll.hi)}), and ${pc(shareBelow)} of realized moves were smaller than the implied move. Part of this is mechanical: the straddle is priced to the first listed expiry on or after the reaction day, which for ${pc(ev.filter((e) => e.implied !== null && (e.dte ?? 0) > 7.5).length / ev.filter((e) => e.implied !== null).length)} of events is more than a week out, so it also prices the ordinary days after the release. Most of Falcon v1's gain comes from scaling that down. A single universe-wide scale (implied times the universe median ratio, no stock or sector detail) does about as well: Falcon v1's MAE minus that scale's is ${pp(dScale.est)} points (interval ${pp(dScale.lo)} to ${pp(dScale.hi)}), so the stock and sector shrinkage ${dScale.hi < 0 ? "adds a small but significant gain" : "adds nothing measurable"}.`,
  );
  md.push("");
  md.push(
    `The 80% interval is ${calibrated ? "well calibrated" : "not calibrated"}: it contains ${pc(S.coverage.p)} of realized moves (target 80%; ${pc(S.below)} fall below it, ${pc(S.above)} above it). When Falcon says the move will be smaller than implied (k below 1, ${callUnder.length} events), it is right ${pc(hitUnder.p)} of the time (Wilson 95% lower bound ${pc(hitUnder.lo)}; the base rate of realized below implied in this set is ${pc(baseUnder)}). When it says larger (k above 1, ${callOver.length} events), it is right ${pc(hitOver.p)} of the time${callOver.length ? ` (lower bound ${pc(hitOver.lo)})` : ""}.`,
  );
  md.push("");
  md.push("## Data");
  md.push("");
  md.push(`- Source of events: public.historical_events, event_kind 'earnings' (8-K item 2.02 results releases), one per ticker and reaction session (${ds.dedupedSameDay} same-session duplicates dropped, the first filed kept).`);
  md.push(`- Options window: ${ds.windowStart} to ${ds.windowEnd}. options_daily itself only holds sessions from 2026-11-13 (about 90 days are kept and the job started recently), so the implied moves come from the same 15:45 New York straddle stored per release in forecast_matchups (bought for past releases by packages/engine/scripts/backfill-straddle.ts, same strike and expiry rule as the daily job), with options_daily.metrics.earnings_straddle used first where it exists. The window starts at the first month in which at least half the releases have a snapshot; ${ds.straddlesOutsideWindow} older or later straddles are left out.`);
  md.push(`- Releases in the window: ${ev.length} (${new Set(ev.map((e) => e.ticker)).size} stocks). Usable (timing known, snapshot present, all hygiene checks passed): ${eligible.length} (${new Set(eligible.map((e) => e.ticker)).size} stocks).`);
  md.push(`- Lost to warm-up (fewer than ${PARAMS.warmup} past usable events in the universe): ${lostWarm}. Lost because the naive model had fewer than ${PARAMS.naiveMin} past moves: ${lostNaive}. Scored: ${S.n} events, ${S.stocks} stocks, reaction days ${dates[0]} to ${dates.at(-1)}, ${S.dFI.clusters} reaction sessions.`);
  md.push(`- Implied method: pre_earnings_implied_move does not exist anywhere in the schema or the code, so every implied move is the ATM straddle method ((call mid + put mid) / spot, strike nearest spot, first expiry on or after the reaction session). Sources among scored events: ${rows.filter((r) => r.e.implySource === "backfill").length} from the backfill, ${rows.filter((r) => r.e.implySource === "options_daily").length} from options_daily.`);
  md.push(`- Prices: Databento EQUS.SUMMARY unadjusted closes from public.prices_daily (latest ${ds.lastPrice}). Naive history: historical_events.stock_return_d0 since 2016 (Databento, or Yahoo adjusted before 2024-07).`);
  md.push("");
  md.push("Events by outcome (each event counted once, under the first reason that applies):");
  md.push("");
  md.push(table(["Outcome", "Events"], [["usable", statusCount.get("ok") ?? 0], ...exclRows.map(([k, v]) => [k, v])]));
  md.push("");
  md.push("## Headline results (same event set for all three models)");
  md.push("");
  md.push(
    table(
      ["Model", "MAE (pp)", "Median abs error (pp)"],
      [
        ["Implied (straddle / spot)", pp(S.maeI), pp(S.mdI)],
        ["Naive (median of last 8 moves)", pp(S.maeN), pp(S.mdN)],
        ["Falcon v1 (implied x k)", pp(S.maeF), pp(S.mdF)],
      ],
    ),
  );
  md.push("");
  md.push("Paired cluster bootstrap of MAE differences, in percentage points (" + REPS + " draws; negative means Falcon v1 is better):");
  md.push("");
  md.push(
    table(
      ["Difference", "Clustered by reaction session", "Clustered by calendar report date"],
      [
        ["Falcon minus implied", ci(S.dFI), ci(S.dFIrep)],
        ["Falcon minus naive", ci(S.dFN), ci(S.dFNrep)],
        ["Naive minus implied", ci(S.dNI), ""],
        ["Falcon minus a constant scale (implied x k_all)", ci(dScale), ""],
      ],
    ),
  );
  md.push("");
  md.push("## Calibration and directional calls");
  md.push("");
  md.push(
    table(
      ["Measure", "Value"],
      [
        ["Share of realized moves inside the 80% interval", `${pc(S.coverage.p)} (Wilson 95%: ${pc(S.coverage.lo)} to ${pc(S.coverage.hi)})`],
        ["Below the interval / above the interval", `${pc(S.below)} / ${pc(S.above)}`],
        ["Falcon calls realized < implied (k < 1)", `${callUnder.length} events, hit rate ${pc(hitUnder.p)}, Wilson lower bound ${pc(hitUnder.lo)}`],
        ["Falcon calls realized > implied (k > 1)", `${callOver.length} events, hit rate ${callOver.length ? pc(hitOver.p) : "n/a"}, Wilson lower bound ${callOver.length ? pc(hitOver.lo) : "n/a"}`],
        ["Base rate realized < implied (scored set)", pc(baseUnder)],
        ["Universe median r = realized / implied, all usable events", `${f3(medAll.est)} [${f3(medAll.lo)}, ${f3(medAll.hi)}]`],
        ["Universe median r, scored events", `${f3(medScored.est)} [${f3(medScored.lo)}, ${f3(medScored.hi)}]`],
        ["Mean r, all usable events", f3(meanRatioAll)],
        ["Falcon k: 10th / 50th / 90th percentile", `${f3(kq[0])} / ${f3(kq[1])} / ${f3(kq[2])}`],
        ["Median past events of the stock behind k_stock (n)", String(nStockMed)],
        ["Scored events whose shrink target was the universe (sector had < 20 past events)", String(usedUniverse)],
      ],
    ),
  );
  md.push("");
  md.push("## Breakdowns");
  md.push("");
  md.push("Differences in percentage points with 95% cluster bootstrap intervals (" + SUB_REPS + " draws, clustered by reaction session).");
  md.push("");
  md.push("### By sector (SPDR sector ETF of historical_events)");
  md.push("");
  md.push(breakdown(rows, "Sector", (r) => r.e.sector));
  md.push("");
  md.push("### By market cap (SEC shares outstanding known before the snapshot x snapshot spot)");
  md.push("");
  md.push(breakdown(rows, "Market cap", (r) => r.e.mcapBucket, ["<2B", "2-10B", ">10B", "unknown"]));
  md.push("");
  md.push("### By implied move");
  md.push("");
  md.push(breakdown(rows, "Implied move", (r) => impliedBucket(r.p.implied!), ["<4%", "4-6%", "6-8%", "8-12%", ">=12%"]));
  md.push("");
  md.push("### BMO vs AMC");
  md.push("");
  md.push(breakdown(rows, "Timing", (r) => r.e.timing, ["BMO", "AMC"]));
  md.push("");
  md.push("### By straddle expiry (calendar days from the snapshot)");
  md.push("");
  md.push(breakdown(rows, "Expiry", (r) => dteBucket(r.e.dte), ["expiry within 7 days", "8 to 14 days", "more than 14 days"]));
  md.push("");
  md.push("## Sensitivity checks");
  md.push("");
  md.push(
    table(
      ["Variant", "n", "MAE implied", "MAE naive", "MAE Falcon", "Falcon minus implied [95% CI]", "80% coverage"],
      [
        ["Main run", S.n, pp(S.maeI), pp(S.maeN), pp(S.maeF), ci(S.dFI), pc(S.coverage.p)],
        ["Reaction days in the last 12 months only (after 2025-11-29)", S12.n, pp(S12.maeI), pp(S12.maeN), pp(S12.maeF), ci(S12.dFI), pc(S12.coverage.p)],
        ["8-Ks accepted during market hours kept (window as BMO)", SI.n, pp(SI.maeI), pp(SI.maeN), pp(SI.maeF), ci(SI.dFI), pc(SI.coverage.p)],
      ],
    ),
  );
  md.push("");
  md.push("## No look-ahead");
  md.push("");
  md.push(`- Unit test (research/earnings-forecast/model.test.ts, run with the second command above): on a synthetic universe, every prediction made on session D is identical when all data dated after D is removed (events whose snapshot is after D dropped, outcomes after D blanked, history after D dropped); changing a future outcome leaves every earlier prediction unchanged.`);
  md.push(`- The same check on the real data inside this run: ${look.sessions} sessions spread over the window, ${look.predictions} predictions recomputed from the truncated data, ${look.mismatches} mismatches.`);
  md.push(`- Every parameter for an event uses only events whose reaction session is strictly before its snapshot session. An event that reacts on the snapshot session itself closes at 16:00, after the 15:45 snapshot, so it is not used.`);
  md.push("");
  md.push("## Definitions and the conservative choices made");
  md.push("");
  md.push("- Timing comes from the 8-K acceptance time (filed_at) in New York time: before 09:30 on a trading day is BMO (window: prior close to that day's close), at or after the close (16:00, or 13:00 on early-close days) is AMC (window: that day's close to the next close). Acceptances during market hours and on weekends or holidays are treated as timing unknown and dropped (counted above), although the window would be the same as BMO for most of them; the sensitivity table shows the result with the intraday ones kept. Events whose computed reaction session differs from historical_events.event_date are dropped too.");
  md.push("- The 8-K can be filed after the press release. A release before the open filed after the close the same day would be read as AMC and measured on the wrong day. filed_at cannot detect this; it would bias realized moves down for those events.");
  md.push("- Implied move: the snapshot is the 15:45 New York straddle of the last session before the reaction window (for both BMO and AMC that is the session before the reaction session). pre_earnings_implied_move does not exist, so the straddle method is used for every event and recorded per row. The straddle's expiry is the first listed one on or after the reaction session, often a week or more later; the straddle then also prices those extra days, which raises the implied move against a one-day realized move. The spec's definition was kept as written, and the expiry breakdown shows the effect.");
  md.push("- The spec says the window covered by options_daily (about 12 months). options_daily only reaches back to 2026-11-13, so the window is that of the stored straddles of the same method, which is longer (see Data); the last-12-months row in the sensitivity table follows the spec's window literally.");
  md.push("- Point in time is strict: past events must have closed before the snapshot (reaction session before the snapshot session), not just be dated before the predicted event.");
  md.push("- k_stock uses all of the stock's past usable ratios (n in the shrink formula is their count); with n = 0, k is the sector (or universe) median. The sector is the SPDR sector ETF from historical_events; stocks without one form an 'Unknown' sector. The 80% interval uses the sector's past log ratios (universe when the sector has fewer than 20), as the spec says, without the stock's own history.");
  md.push("- The naive model uses the stock's previous 8 earnings reaction-day moves from historical_events.stock_return_d0 (since 2016), whether or not they had options, skipping rows with data quality flags. Those moves follow the same event-day rule as the scored windows.");
  md.push("- Report date clusters: the bootstrap is run twice, by reaction session (events sharing the same close-to-close window share a market shock) and by calendar report date; the gate uses the wider interval.");
  md.push("- Hygiene: a split detected or entered in prices_splits within 5 sessions of the window excludes the event (wider than the window itself). There is no halt feed; a halt is taken to be a zero-volume day at either end of the window, and a missing daily bar counts as missing price. Intraday halts that end before the close do not change a close-to-close return and are kept. Rows flagged cik_mismatch, price_source_disagree, before_first_price or amended are dropped, as are events whose straddle spot is more than 10% from the snapshot close, or whose prices_daily return differs from historical_events.stock_return_d0 by more than 0.5 points. Large moves flagged suspicious_move are kept when both price sources agree, since they are real reactions.");
  md.push("- Realized move is the raw close-to-close return from unadjusted prices (splits are excluded, so no adjustment is needed). The abnormal return (stock minus its sector ETF on the reaction day, historical_events.abnormal_return_d0) is stored in predictions.csv for reference only.");
  md.push("- Market cap is approximate: SEC XBRL dei EntityCommonStockSharesOutstanding (latest filing before the snapshot, share classes summed when one filing lists several; diluted weighted shares when the cover-page count is missing) times the snapshot spot. Multi-class companies whose classes are only reported with dimensions may be understated or land in 'unknown'.");
  md.push("");
  md.push("## Files");
  md.push("");
  md.push("- predictions.csv: one row per release in the window, with its status (scored, warm-up, no naive history, no options, or the exclusion reason), the implied method and source, all three forecasts, k and its parts, the 80% interval, the realized move, the raw and abnormal returns.");
  md.push("- run.ts (pipeline and report), load.ts (read-only data loading), model.ts (models and statistics), model.test.ts (no look-ahead test).");
  md.push("");
  md.push(`Run time: ${Math.round((Date.now() - t0) / 1000)} s.`);
  md.push("");
  fs.writeFileSync(path.join(HERE, "report.md"), md.join("\n"));

  console.log(JSON.stringify({ verdict: go ? "GO" : "NO-GO", n: S.n, stocks: S.stocks, range: [dates[0], dates.at(-1)], maeI: S.maeI, maeN: S.maeN, maeF: S.maeF, dFI: S.dFI, dFIrep: S.dFIrep, dFN: S.dFN, coverage: S.coverage, medAll, statuses: Object.fromEntries(statusCount), lostWarm, lostNaive, look }, null, 1));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
