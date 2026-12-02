/**
 * News classification v1, step 4 (no model): does each label mean
 * something? Read from stored classifications and outcomes only.
 *
 *   - By impact: median |abnormal return| for primary tickers and for linked
 *     tickers (every other role), with a bootstrap 95% CI of the median.
 *   - Direction hit rate: labels positive or negative against the sign of
 *     the abnormal return (a zero return is a miss), with the Wilson 95%
 *     lower bound.
 *   - The same by event_type and by role.
 *   - Gate for "high" to mean something: on primary tickers, median |AR| of
 *     high > mid > low with non-overlapping bootstrap CIs (high's lower bound
 *     above mid's upper bound, mid's lower above low's upper).
 *
 * Observations are deduplicated before any statistic: one per (ticker,
 * entry session, window, impact) per group, because many stories about one
 * event measure the same price move and would otherwise count it many times.
 *
 * Pure.
 */

import { median, seededRandom } from "../study/stats.ts";
import { wilson } from "../study/scoreboard.ts";
import type { Classification } from "./classify.ts";
import { IMPACTS } from "./classify.ts";
import type { OutcomeRow, Window } from "./measure.ts";

export type Observation = {
  storyId: string;
  ticker: string;
  role: string;
  direction: string;
  impact: string;
  eventType: string;
  window: Window;
  entryDate: string;
  ar: number;
};

/** Joins ok outcomes with their labels. Pure. */
export function observations(outcomes: readonly OutcomeRow[], labels: ReadonlyMap<number, Pick<Classification, "impact" | "event_type">>): Observation[] {
  const out: Observation[] = [];
  for (const o of outcomes) {
    if (o.status !== "ok" || o.abnormalReturn === null || !o.entryDate) continue;
    const l = labels.get(o.classificationId);
    if (!l) continue;
    out.push({ storyId: o.storyId, ticker: o.ticker, role: o.role, direction: o.direction, impact: l.impact, eventType: l.event_type, window: o.window, entryDate: o.entryDate, ar: o.abnormalReturn });
  }
  return out;
}

/** One observation per (ticker, entry session, window, impact): the first seen. Pure. */
export function dedupe(obs: readonly Observation[]): Observation[] {
  const seen = new Set<string>();
  return obs.filter((o) => {
    const k = `${o.ticker}|${o.entryDate}|${o.window}|${o.impact}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** Percentile bootstrap CI of the median (fixed seed). Null with fewer than 2 values. Pure. */
export function bootstrapMedianCi(xs: readonly number[], reps = 2000, seed = 20261202): { lo: number; hi: number } | null {
  if (xs.length < 2) return null;
  const rnd = seededRandom(seed);
  const meds: number[] = [];
  const buf = new Array<number>(xs.length);
  for (let r = 0; r < reps; r++) {
    for (let i = 0; i < xs.length; i++) buf[i] = xs[Math.floor(rnd() * xs.length)]!;
    meds.push(median(buf));
  }
  meds.sort((a, b) => a - b);
  return { lo: meds[Math.floor(0.025 * (reps - 1))]!, hi: meds[Math.ceil(0.975 * (reps - 1))]! };
}

export type MagnitudeCell = { n: number; median: number | null; ci: { lo: number; hi: number } | null };

export function magnitude(obs: readonly Observation[]): MagnitudeCell {
  const xs = obs.map((o) => Math.abs(o.ar));
  return { n: xs.length, median: xs.length ? median(xs) : null, ci: bootstrapMedianCi(xs) };
}

export type HitCell = { n: number; hits: number; rate: number | null; wilsonLo: number | null };

/** Hit rate of positive and negative labels against the sign of AR. Pure. */
export function hitRate(obs: readonly Observation[]): HitCell {
  const directed = obs.filter((o) => o.direction === "positive" || o.direction === "negative");
  const hits = directed.filter((o) => (o.direction === "positive" ? o.ar > 0 : o.ar < 0)).length;
  const w = wilson(hits, directed.length);
  return { n: directed.length, hits, rate: directed.length ? hits / directed.length : null, wilsonLo: w ? w.lo : null };
}

export type Gate = { pass: boolean; reason: string; cells: Record<string, MagnitudeCell> };

/** The "high means something" gate on one set of primary observations. Pure. */
export function gate(primary: readonly Observation[]): Gate {
  const cells: Record<string, MagnitudeCell> = {};
  for (const lvl of ["high", "mid", "low"]) cells[lvl] = magnitude(primary.filter((o) => o.impact === lvl));
  const [h, m, l] = [cells.high!, cells.mid!, cells.low!];
  if (!h.ci || !m.ci || !l.ci || h.median === null || m.median === null || l.median === null) return { pass: false, reason: "not enough observations in every level for a CI", cells };
  if (!(h.median > m.median && m.median > l.median)) return { pass: false, reason: "medians are not ordered high > mid > low", cells };
  if (!(h.ci.lo > m.ci.hi && m.ci.lo > l.ci.hi)) return { pass: false, reason: "medians are ordered but the bootstrap CIs overlap", cells };
  return { pass: true, reason: "medians ordered high > mid > low with non-overlapping CIs", cells };
}

const pct = (x: number | null | undefined, d = 2) => (x === null || x === undefined || !Number.isFinite(x) ? "n/a" : `${(x * 100).toFixed(d)}%`);
const ciText = (c: MagnitudeCell) => (c.ci ? `${pct(c.ci.lo)} to ${pct(c.ci.hi)}` : "n/a");

function magRow(label: string, c: MagnitudeCell, h: HitCell): string {
  return `| ${label} | ${c.n} | ${pct(c.median)} | ${ciText(c)} | ${h.n ? `${h.hits}/${h.n} (${pct(h.rate, 0)})` : "n/a"} | ${pct(h.wilsonLo, 0)} |`;
}

const HEAD = "| group | n | median abs AR | 95% CI (bootstrap) | direction hits | Wilson 95% low |\n|---|---:|---:|---|---:|---:|";

/** The measurement section of the report, as Markdown. Pure. */
export function measurementMarkdown(all: readonly Observation[]): string {
  const lines: string[] = [];
  const obs = dedupe(all);
  lines.push(`Observations: ${all.length} ticker-window outcomes with prices, ${obs.length} after keeping one per ticker, entry session, window and impact level.`);
  for (const w of [1, 5] as const) {
    const ow = obs.filter((o) => o.window === w);
    const primary = ow.filter((o) => o.role === "primary");
    const linked = ow.filter((o) => o.role !== "primary");
    lines.push("", `### Window ${w} session${w > 1 ? "s" : ""} (t open to the close of session t+${w - 1})`, "", "By impact, primary tickers:", "", HEAD);
    for (const lvl of IMPACTS) lines.push(magRow(lvl, magnitude(primary.filter((o) => o.impact === lvl)), hitRate(primary.filter((o) => o.impact === lvl))));
    lines.push("", "By impact, linked tickers (every role but primary):", "", HEAD);
    for (const lvl of IMPACTS) lines.push(magRow(lvl, magnitude(linked.filter((o) => o.impact === lvl)), hitRate(linked.filter((o) => o.impact === lvl))));
    const types = [...new Set(ow.map((o) => o.eventType))].sort();
    lines.push("", "By event type, all roles:", "", HEAD);
    for (const t of types) lines.push(magRow(t, magnitude(ow.filter((o) => o.eventType === t)), hitRate(ow.filter((o) => o.eventType === t))));
    const roles = [...new Set(ow.map((o) => o.role))].sort();
    lines.push("", "By role, all impact levels:", "", HEAD);
    for (const r of roles) lines.push(magRow(r, magnitude(ow.filter((o) => o.role === r)), hitRate(ow.filter((o) => o.role === r))));
    const g = gate(primary);
    lines.push("", `Gate (primary tickers, ${w}-session window): ${g.pass ? "PASS" : "FAIL"}, ${g.reason}.`);
  }
  return lines.join("\n");
}
