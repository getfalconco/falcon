/** The sentences about a ready workflow. Fixed templates, for somebody who has never read a table of results: what was counted, never what will happen or what to do. */
import { RULES } from "../engine";
import { fullDate, percent } from "../portfolio";
import { plural } from "../workflows/words";
import type { Last, Look } from "./ready";

const share = (n: number) => percent(Math.abs(n), { decimals: 1 });

/** When it would have acted last. Null: never in the data. */
export const lastSaid = (last: Last | null) => (last ? `The last time this happened: ${fullDate(last.day)}, at ${last.name}.` : "This has not happened yet in the data that Falcon has.");

export const NOT_COUNTED = "What it did in the past could not be counted right now. It can lose money, and all of it is virtual.";

/** What it did in the past, the bad side first after how often. */
export function pastSaid({ times, from, through, past }: Look): string[] {
  const when = `From ${fullDate(from)} to ${fullDate(through)}`;
  // For those who may not see numbers from prices: true of each of the eight, between 49% and 65% (research/first-workflows/README.md).
  if (past === undefined) return [`${when} this happened ${plural(times, "time")}.`, "Many of its trades lost money. The Workflows page has the numbers once the workflow is on."];
  if (past === null) return [`${when} this happened ${plural(times, "time")}. That is too few trades to say what it did.`];
  const { trades, lost, average, worst, clear, left } = past;
  return [
    `${when} this happened ${plural(times, "time")}. It has room for ${RULES.maxPositions} stocks at a time, so it would have made ${plural(trades, "trade")}.`,
    worst < 0
      ? `${lost.toLocaleString("en-US")} of them lost money. The worst one lost ${share(worst)} of what was put in.${worst < -1 ? " A bet on a falling price can lose more than was put in." : ""}`
      : "None of them lost money. The next ones can.",
    `On average a trade ${average < 0 ? "lost" : "made"} ${share(average)} after costs. ${
      clear === null ? "There was no clear difference to similar companies, so chance alone could have made this." : clear === "behind" ? "That was clearly worse than similar companies." : "That was better than similar companies, and says nothing about the next trades."
    }`,
    ...(left > 0 ? [`Not in these numbers: ${plural(left, "trade")} whose company left the market.`] : []),
  ];
}
