/** The price move around a filing and what is normal for the stock. Pure. */

import { lastCloseIndex, nyseSessions, addDays } from "../../shared/abnormal.ts";
import { nyToday } from "../../shared/edgar.ts";
import { round } from "../../shared/util.ts";
import { FRESH_MAX_MOVES, PRICE } from "./rules.ts";

/** A daily close, split-adjusted. */
export type Close = { date: string; close: number };

export type PriceMove = {
  /** The close five sessions before the filing's session. */
  fromDate: string;
  from: number;
  /** The last close at the time of the check. */
  toDate: string;
  to: number;
  /** to / from - 1, a fraction (0.05 = 5%). */
  move: number;
  /** Sessions between the two closes: more than 5 when the check comes later than the filing. */
  sessions: number;
  /** Median absolute 5-session move over the 60 sessions up to `fromDate`; null with too little history. */
  normalMove: number | null;
};

const median = (xs: readonly number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

/**
 * The move from the close 5 sessions before the filing's session to the last
 * close at `asOfMs`. The filing's session is its New York day, or the next
 * session after it. Null when either close is missing: a stock that did not
 * trade on the last session (halted, delisted) has no last close.
 */
export function priceMove(closes: readonly Close[], acceptedMs: number, asOfMs: number): PriceMove | null {
  const day = nyToday(acceptedMs);
  const sessions = nyseSessions(addDays(day, -30), addDays(nyToday(asOfMs), 7));
  const filed = sessions.findIndex((s) => s >= day);
  const fromDate = sessions[filed - PRICE.sessionsBefore];
  const lastAt = lastCloseIndex(sessions, asOfMs);
  if (!fromDate || lastAt === null) return null;
  const toDate = sessions[lastAt]!;
  const i = closes.findIndex((c) => c.date === fromDate);
  const j = closes.findIndex((c) => c.date === toDate);
  if (i === -1 || j <= i) return null;
  const from = closes[i]!.close;
  const to = closes[j]!.close;
  const past: number[] = [];
  for (let k = i; k > i - PRICE.normalWindow && k - PRICE.sessionsBefore >= 0; k--) past.push(Math.abs(closes[k]!.close / closes[k - PRICE.sessionsBefore]!.close - 1));
  return { fromDate, from: round(from, 4)!, toDate, to: round(to, 4)!, move: round(to / from - 1, 5)!, sessions: j - i, normalMove: past.length >= PRICE.normalMin ? round(median(past), 5) : null };
}

/** Whether the stock moved less than FRESH_MAX_MOVES normal moves; null when either number is missing. */
export function movedLittle(p: Pick<PriceMove, "move" | "normalMove"> | null): boolean | null {
  if (!p || p.normalMove === null || !Number.isFinite(p.move)) return null;
  return Math.abs(p.move) < FRESH_MAX_MOVES * p.normalMove;
}
