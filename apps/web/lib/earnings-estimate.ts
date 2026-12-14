/**
 * The stock page's earnings card when there is no options data for the
 * report: Falcon's estimate alone, the naive model of Falcon v2 (engine
 * forecast/earnings-move.ts naiveMove: the median of the stock's last 8
 * earnings reaction moves, at least 4), with no range and no options
 * comparison. The same date rules as the full card (lib/earnings-move.ts
 * buildEarningsCard: a confirmed, undisputed report within
 * CARD_WINDOW_SESSIONS NYSE sessions whose reaction has not started).
 *
 * Also the card's plain-English copy for both kinds (one decimal, "Earnings
 * Monday, after the close"). Pure.
 */

import { naiveMove, type HistMove } from "../../../packages/engine/src/forecast/earnings-move.ts";
import type { EarningsTime } from "../../../packages/engine/src/options/earnings-straddle.ts";
import { nyDate } from "../../../packages/engine/src/study/earnings-events.ts";
import { buildEarningsCard, type CardRelease, type CardResult, type EarningsMoveCard } from "./earnings-move";

/** Falcon's estimate without options data. `expected`: a fraction of spot. */
export type EarningsEstimateCard = {
  kind: "estimate";
  ticker: string;
  date: string;
  time: EarningsTime;
  daysAway: number;
  expected: number;
  /** The reaction moves the median was taken over (absolute fractions), oldest first. */
  moves: Array<{ eventDate: string; move: number }>;
};

export type EstimateResult = { card: EarningsEstimateCard | null; reason: string | null };

/** What the stock page's earnings card draws: the full Falcon v2 card, or the estimate alone. */
export type EarningsCardView = ({ kind?: "falcon-v2" } & EarningsMoveCard) | EarningsEstimateCard;

/** Reasons of the full card (buildEarningsCard) for which the estimate alone is shown instead: no options data for this report. */
export const NO_OPTIONS_REASONS: readonly string[] = ["no straddle", "the straddle does not cover this report"];

export type EstimateInputs = {
  ticker: string;
  nowMs: number;
  release: CardRelease | null;
  /** Past earnings reaction moves (absolute), oldest first. */
  history: ReadonlyArray<Pick<HistMove, "eventDate" | "move">>;
};

/** The estimate card, or null with the reason. Shown only where the full card's date rules pass. Pure. */
export function buildEstimateCard(i: EstimateInputs): EstimateResult {
  // The full card's own date checks: with no straddle it stops at "no straddle" exactly when they all pass.
  const gate: CardResult = buildEarningsCard({ ticker: i.ticker, nowMs: i.nowMs, release: i.release, straddle: null, closes: [], skipDays: new Set(), history: [], params: null });
  if (gate.reason !== "no straddle" || !i.release) return { card: null, reason: gate.reason };
  const r = i.release;
  const today = nyDate(i.nowMs);
  const nv = naiveMove(i.history, today);
  if (nv.naive === null || !(nv.naive > 0)) return { card: null, reason: `only ${nv.n} past earnings reactions` };
  const daysAway = Math.round((Date.parse(`${r.date}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000);
  const moves = i.history.filter((h) => h.eventDate < today).slice(-nv.n).map((h) => ({ eventDate: h.eventDate, move: h.move }));
  return { card: { kind: "estimate", ticker: i.ticker, date: r.date, time: r.time, daysAway, expected: nv.naive, moves }, reason: null };
}

/* ------------------------------------------------------------------ copy */

/** A move as a percent with one decimal: "8.2%", "<0.1%" when it rounds to 0. Pure. */
export function pct1(x: number): string {
  const v = Math.round(x * 1000) / 10;
  return v === 0 ? "<0.1%" : `${v.toFixed(1)}%`;
}

const WEEKDAY = new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: "UTC" });
const MONTH_DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const TIME_TEXT: Record<EarningsTime, string> = { before_open: "before the open", after_close: "after the close", during: "during market hours", unknown: "time not announced" };

/** "Earnings Monday, after the close"; a week or more away "Earnings Dec 22, before the open". Pure. */
export function earningsWhen(date: string, time: EarningsTime, daysAway: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  return `Earnings ${daysAway < 7 ? WEEKDAY.format(d) : MONTH_DAY.format(d)}, ${TIME_TEXT[time] ?? TIME_TEXT.unknown}`;
}
