/**
 * Budget, freshness and the Overview's banners, computed in code from the
 * stored records. Pure.
 */

import { addDays, isNyseSession, lastReadableSession, nyClock } from "./clock";
import { ARM_LABEL, BANNER_WINDOW_DAYS, BUDGET_BANNER, BUDGET_THRESHOLDS, JOB_LABEL, SOURCES } from "./config";
import type { FreezeResult } from "./freeze";
import type { CostRecord, FreshnessReading, Level, RunRow } from "./types";

// ------------------------------------------------------------------ budget

export type BudgetStatus = { spent: number; budget: number; share: number; crossed: number[]; level: Level };

export function budgetStatus(spent: number, budget: number): BudgetStatus {
  const share = budget > 0 ? spent / budget : 0;
  const crossed = BUDGET_THRESHOLDS.filter((t) => share >= t).map((t) => Math.round(t * 100));
  const level: Level = share >= BUDGET_BANNER ? "red" : share >= BUDGET_THRESHOLDS[0] ? "warn" : "ok";
  return { spent, budget, share, crossed, level };
}

export function totalCost(costs: readonly CostRecord[]): number {
  return costs.reduce((n, c) => n + c.costUsd, 0);
}

// ------------------------------------------------------------------ freshness

export type FreshnessStatus = FreshnessReading & { level: Level | "no_reader" | "no_data"; lag: string; reason: string };

/** The last session whose bar is readable at an instant (18:00 New York rule, clock.ts). */
export { lastReadableSession };

/** Sessions after `day` up to and including `last`. */
function sessionsBehind(day: string, last: string): number {
  let n = 0;
  for (let d = addDays(day, 1); d <= last; d = addDays(d, 1)) if (isNyseSession(d)) n++;
  return n;
}

/** Hours between two instants, Saturdays and Sundays (New York) left out. */
export function weekdayHours(fromMs: number, toMs: number): number {
  if (toMs <= fromMs) return 0;
  let ms = 0;
  const step = 3_600_000;
  for (let t = fromMs; t < toMs; t += step) {
    const w = nyClock(t).weekday;
    if (w !== 0 && w !== 6) ms += Math.min(step, toMs - t);
  }
  return ms / step;
}

function fmtHours(h: number): string {
  if (h < 1) return `${Math.max(0, Math.round(h * 60))} min`;
  if (h < 48) return `${Math.round(h)} h`;
  return `${Math.round(h / 24)} days`;
}

export function freshnessStatus(r: FreshnessReading, nowMs: number): FreshnessStatus {
  if (!r.reader) return { ...r, level: "no_reader", lag: "", reason: "The asOf layer has no reader for this source yet" };
  const c = r.cadence;
  if (c.kind === "session") {
    if (!r.lastDay) return { ...r, level: "no_data", lag: "", reason: "No record readable at asOf" };
    const behind = sessionsBehind(r.lastDay, lastReadableSession(nowMs));
    const level: Level = behind === 0 ? "ok" : behind === 1 ? "warn" : "red";
    return { ...r, level, lag: behind === 0 ? "current" : `${behind} session${behind === 1 ? "" : "s"}`, reason: behind === 0 ? "Latest session present" : `Newest bar is ${behind} session${behind === 1 ? "" : "s"} behind` };
  }
  if (!r.lastAt) return { ...r, level: "no_data", lag: "", reason: "No record readable at asOf" };
  const t = Date.parse(r.lastAt);
  if (c.kind === "hours") {
    const h = weekdayHours(t, nowMs);
    const level: Level = h <= c.okHours ? "ok" : h <= c.redHours ? "warn" : "red";
    return { ...r, level, lag: fmtHours(h), reason: `${fmtHours(h)} of weekday time since the newest record (ok up to ${c.okHours} h, stale after ${c.redHours} h)` };
  }
  const days = (nowMs - t) / 86_400_000;
  const level: Level = days <= c.okDays ? "ok" : days <= c.redDays ? "warn" : "red";
  return { ...r, level, lag: fmtHours(days * 24), reason: `${Math.floor(days)} days since the newest record (ok up to ${c.okDays}, stale after ${c.redDays})` };
}

export function sourceLabel(id: string): string {
  return SOURCES.find((s) => s.id === id)?.label ?? id;
}

// ------------------------------------------------------------------ banners

export type Banner = { key: string; level: "red" | "warn"; text: string; href?: string };

export function recentProblemRows(rows: readonly RunRow[], nowMs: number): RunRow[] {
  const since = nowMs - BANNER_WINDOW_DAYS * 86_400_000;
  return rows.filter((r) => Date.parse(r.scheduledFor) >= since && (r.status === "failed" || r.status === "missed" || r.status === "partial"));
}

/** The Overview's red and amber banners, in order of weight. */
export function banners(input: {
  rows: readonly RunRow[];
  freeze: FreezeResult | null;
  budget: BudgetStatus | null;
  freshness: readonly FreshnessStatus[];
  paused: { since: string | null; reason: string | null } | null;
  webhookConfigured: boolean;
  nowMs: number;
}): Banner[] {
  const out: Banner[] = [];
  const recent = recentProblemRows(input.rows, input.nowMs);
  const runText = (r: RunRow) => `${JOB_LABEL[r.job]}, ${ARM_LABEL[r.arm]}`;
  const failed = recent.filter((r) => r.status === "failed");
  const missed = recent.filter((r) => r.status === "missed");
  const partial = recent.filter((r) => r.status === "partial");
  if (failed.length) out.push({ key: "failed", level: "red", href: "runs?status=failed", text: `${failed.length} failed run${failed.length === 1 ? "" : "s"} in the last ${BANNER_WINDOW_DAYS} days. Latest: ${runText(failed[0]!)}.` });
  if (missed.length) out.push({ key: "missed", level: "red", href: "runs?status=missed", text: `${missed.length} missed run${missed.length === 1 ? "" : "s"} in the last ${BANNER_WINDOW_DAYS} days. Latest: ${runText(missed[0]!)}.` });
  if (input.freeze && !input.freeze.ok) out.push({ key: "freeze", level: "red", href: "freeze", text: `Freeze check mismatch: ${input.freeze.mismatches.map((m) => m.label).join(", ")}.` });
  if (input.budget && input.budget.share >= BUDGET_BANNER) out.push({ key: "budget", level: "red", href: "costs", text: `Budget ${Math.round(input.budget.share * 100)}% used ($${input.budget.spent.toFixed(2)} of $${input.budget.budget.toFixed(2)}).` });
  const stale = input.freshness.filter((f) => f.level === "red");
  if (stale.length) out.push({ key: "stale", level: "red", href: "freshness", text: `Stale data source${stale.length === 1 ? "" : "s"}: ${stale.map((s) => `${s.label} (${s.lag})`).join(", ")}.` });
  if (partial.length) out.push({ key: "partial", level: "warn", href: "runs?status=partial", text: `${partial.length} partial run${partial.length === 1 ? "" : "s"} in the last ${BANNER_WINDOW_DAYS} days. Latest: ${runText(partial[0]!)}.` });
  const noReader = input.freshness.filter((f) => f.level === "no_reader");
  if (noReader.length) out.push({ key: "no_reader", level: "warn", href: "freshness", text: `No asOf reader for: ${noReader.map((s) => s.label).join(", ")}.` });
  if (input.paused) out.push({ key: "paused", level: "warn", text: `The experiment is paused${input.paused.reason ? `: ${input.paused.reason}` : "."}` });
  if (!input.webhookConfigured) out.push({ key: "webhook", level: "warn", text: "KESTREL_ALERT_WEBHOOK_URL is not set, so alerts are shown here only and not sent." });
  return out;
}
