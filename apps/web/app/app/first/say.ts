/** The words about a ready workflow. Fixed templates, for somebody who has never read a table of results: what was counted, never what will happen or what to do. */
import { RULES } from "../engine";
import { fullDate, percent } from "../portfolio";
import { plural } from "../workflows/words";
import type { Look } from "./ready";

export const NOT_COUNTED = "What it did in the past could not be counted right now. It can lose money.";

/** What it did in the past, as labels and values, the bad side first after how often. */
export function pastFacts({ times, from, through, last, past }: Look): [name: string, value: string][] {
  const always: [string, string][] = [
    ["Happened", `${plural(times, "time")}, ${fullDate(from)} to ${fullDate(through)}`],
    ["Last time", last ? `${fullDate(last.day)}, ${last.name}` : "Not yet in the data"],
  ];
  // For those who may not see numbers from prices: true of each of the eight, between 49% and 65% (research/first-workflows/README.md).
  if (past === undefined) return [...always, ["Its trades", "Many lost money"]];
  if (past === null) return [...always, ["Its trades", "Too few to judge"]];
  const { trades, lost, average, worst, clear, left } = past;
  return [
    ...always,
    ["Its trades", `${trades.toLocaleString("en-US")}, at most ${RULES.maxPositions} at a time`],
    ["Lost money", worst < 0 ? `${lost.toLocaleString("en-US")} of ${trades.toLocaleString("en-US")}` : "None, the next ones can"],
    ...(worst < 0 ? [["Worst trade", `${percent(worst, { decimals: 1 })}${worst < -1 ? ", a short can lose more than was put in" : ""}`] as [string, string]] : []),
    ["Average after costs", percent(average, { plus: true, decimals: 1 })],
    ["Against similar companies", clear === null ? "No clear difference, could be chance" : clear === "behind" ? "Clearly worse" : "Better, says nothing about the next trades"],
    ...(left > 0 ? [["Not in these numbers", `${plural(left, "trade")} whose company left the market`] as [string, string]] : []),
  ];
}
