/** Price inputs of the scoring steps. Tickers are dotted ("BRK.B"). */

/** One unadjusted daily bar. */
export type DayBar = { date: string; open: number; close: number };
/** New shares per old share from `date` on. */
export type Split = { ticker: string; date: string; ratio: number };
/** `status` "cut": the ticker belonged to another company before `listedFrom`. */
export type Listing = { ticker: string; listedFrom: string; status: string };
