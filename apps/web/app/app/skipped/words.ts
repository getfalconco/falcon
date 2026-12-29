/** "Why did it not buy?" in words: what the page gets, and the name of each reason. Fixed templates, for the page and the server. */
import { ENOUGH, TOO_CHEAP, TOO_THIN } from "../workflows/limits";
import { plural } from "../workflows/words";
import type { Why } from "../workflows/stops";

/** One signal that led to no trade. `by`: its workflow, where there are several. */
export type Row = { id: string; ticker: string; company: string; day: string; event: string; url?: string; text: string; by?: string };
/** `at`: a box stopped them, and no rule of the account. `by`: the workflow of the box, where there are several. */
export type ReasonOf = { key: string; name: string; at: boolean; by?: string; count: number };
/** The first page, and with `rows` alone every later one. `total`: how many can be listed. */
export type Skips = { signals: number; trades: number; again: number; waiting: number; reasons: ReasonOf[]; total: number; rows: Row[]; /** Whether the comparison may be asked for. */ compare?: true };
/** By the key of a reason. `ahead`: of the trades, a fraction to a tenth of a percent; null when there is no clear difference, missing when there are too few on one side. */
export type Comparison = Record<string, { cases: number; trades: number; ahead?: number | null }>;

export const FIRST = 20;
export const MORE = 100;

/** What stopped a signal, for all that a rule of a box did not. */
export const NAMES: Record<Exclude<Why, "rule" | "data">, string> = {
  price: "No opening price",
  cheap: `Share under $${TOO_CHEAP}`,
  history: "Too little trading history",
  thin: `Less than $${TOO_THIN / 1e6} million a day traded`,
  held: "Already held",
  places: "No free place",
  share: "One share costs too much",
  shorts: "No room for another short",
  cash: "Not enough cash",
  "same-event": "Another box took the same event",
  "later-signal": "A later signal came before the open",
  off: "Turned off before the open",
  "first-day": "Before the first day",
  top: "Only the best signals",
  once: "One signal per company",
  both: "Two signals at one company",
  notice: "Only notify me",
  close: "Close the position",
  end: "Nothing comes after it",
};

/** "38 signals, 6 trades." */
export const sumOf = ({ signals, trades }: Pick<Skips, "signals" | "trades">) => `${plural(signals, "signal")}, ${plural(trades, "trade")}.`;

/** "21 stopped at Debt and cash.", and what the numbers alone would leave open. */
export function saidOf({ signals, again, waiting, reasons }: Skips): string {
  const [first] = reasons;
  const n = (count: number) => count.toLocaleString("en-US");
  return [
    ...(first ? [first.at ? `${n(first.count)} stopped at ${first.name}.` : `${n(first.count)} stopped: ${first.name.charAt(0).toLowerCase()}${first.name.slice(1)}.`] : signals > 0 ? ["None was skipped."] : []),
    ...(again > 0 ? [`Some signals led to more than one trade, ${n(again)} more in all.`] : []),
    ...(waiting > 0 ? [`${n(waiting)} ${signals > 0 ? "more " : ""}${waiting === 1 ? "waits" : "wait"} for an open to come.`] : []),
  ].join(" ");
}

/** Whether those did better or worse than the trades. */
export function comparedOf({ cases, trades, ahead }: Comparison[string]): string {
  if (cases === 0) return "No case to follow";
  const n = plural(cases, "case");
  if (cases < ENOUGH) return `${n}, too few`;
  if (ahead === undefined) return `${n}, but only ${plural(trades, "trade")}`;
  return ahead === null ? `${n}, no clear difference` : `${n}, ${(Math.abs(ahead) * 100).toFixed(1)} points ${ahead > 0 ? "better" : "worse"}`;
}

export const HOW = [
  "A signal is every event the workflow starts from while it is on. Each one led to a trade, or one box or rule stopped it. The reason is written down by the count itself.",
  "Where an event goes several ways, the last thing that stopped it is named.",
];
export const HOW_COMPARED = [
  "Better or worse than the trades: both are followed in the same way, from the open they were for and as many trading days as the box says, without loss limits, after costs and against the middle one of the similar companies.",
  "Many companies file in the same weeks, so chance is judged by weeks. No clear difference means that chance could have made it. Stocks that could not be bought then are no cases.",
  "This is the past. It does not tell what happens next.",
];
