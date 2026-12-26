/**
 * Which tickers the calendar keeps per type by default:
 *
 *   macro, opex, index   always, every event
 *   lockup               every recent IPO (most calendars leave them out)
 *   fda                  every company (about nine PDUFA dates a month, most
 *                        of them small biotechs)
 *   earnings, dividend   the S&P 500 (today's membership, the
 *                        sp500_today list) plus the tickers the caller asks
 *                        for
 *
 * Pure.
 */

import { UNIVERSE_LISTS } from "../../shared/universe-lists.ts";
import type { CalendarType } from "./events.ts";

/** Types filtered to the S&P 500 plus the asked tickers. */
export const SCOPED_TYPES: ReadonlySet<CalendarType> = new Set(["earnings", "dividend"]);

let sp: Set<string> | null = null;

/** Today's S&P 500 members (repo spelling: BRK-B). */
export function sp500(): ReadonlySet<string> {
  sp ??= new Set(UNIVERSE_LISTS.sp500_today.tickers.split(" ").filter(Boolean).map((t) => t.toUpperCase().replace(/\./g, "-")));
  return sp;
}

/** Whether an event of `type` for `ticker` is kept under the default scope with `extra` tickers. Pure. */
export function inScope(type: CalendarType, ticker: string | null, extra: ReadonlySet<string>): boolean {
  if (!SCOPED_TYPES.has(type)) return true;
  if (!ticker) return false;
  return sp500().has(ticker) || extra.has(ticker);
}
