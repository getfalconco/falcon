/** The numbers that results depend on, in one place: the counting uses them and the page explains them. */
import type { Results } from "./model";

/** Fewer closed trades than this say nothing either way: no result is shown for them. */
export const ENOUGH = 30;
export const judged = (r: Results) => r.trades >= ENOUGH && r.result !== null;

/** A company counts as "mid" from so many dollars traded a day on, and as "small" below. */
export const MID_FROM = 25e6;

/**
 * What buying and selling cost together, as a share of the amount, by the dollars usually traded a day before the trade.
 * The first two are those of the demo portfolio; the third is for stocks that portfolio does not have.
 */
export const COSTS = [
  { from: MID_FROM, share: 0.005 },
  { from: 5e6, share: 0.01 },
  { from: 1e6, share: 0.02 },
] as const;
/** Below the last of them nothing is traded, and neither is a share that costs less than this. */
export const TOO_THIN = COSTS[2].from;
export const TOO_CHEAP = 1;

/** How many of each go to the browser. Everything is counted; these are only what is listed. */
export const MOST = { trades: 300, others: 100, stopped: 60 };

/** Prices older than this many days are called old. Over the longest holidays there are four without a close. */
export const OLD_AFTER = 6;
