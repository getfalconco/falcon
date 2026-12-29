/** The sentences about what came after events of one kind. Fixed templates: what was counted, never what will happen or what to do. */
import { RULES } from "../engine";
import { fullDate, percent } from "../portfolio";
import { ENOUGH } from "../workflows/limits";
import { SIZES } from "../workflows/model";
import { KINDS, type After } from "./kinds";

export const share = (n: number, plus = false) => percent(n, { plus, decimals: 1 });
const count = (n: number, one: string, many: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/** How often, and since when. */
export const howOften = ({ kind, size, times, from }: After) => `${KINDS[kind].said(size ? "Companies of a similar size" : "Companies of any size")} ${count(times, "time", "times")} since ${fullDate(from)}.`;

/** Why these are not only companies of its own size. */
export const whyWider = ({ wider }: After) =>
  wider === "few" ? `Fewer than ${ENOUGH} cases could be counted at companies of a similar size, so these are companies of every size.` : wider === "unknown" ? "The size of this company is not known yet, so these are companies of every size." : null;

/** Of the 20 trading days. */
export function whatCame({ rows }: After): string {
  const { days, cases, shown } = rows.find((r) => r.days === 20)!;
  if (!shown) return `Only ${count(cases, "case", "cases")} could be counted. That is too few to say what came after them.`;
  if (shown.clear === null) return `No clear difference to similar companies after ${days} trading days.`;
  return `After ${days} trading days the middle one was ${share(Math.abs(shown.middle))} ${shown.clear} ${shown.clear === "ahead" ? "of" : ""} similar companies, after costs.`.replace("  ", " ");
}

/** The words under a number of days. */
export const verdictOf = (shown: After["rows"][number]["shown"]) => (!shown ? "Too few cases" : shown.clear === null ? "No clear difference" : shown.clear === "ahead" ? "Ahead" : "Behind");

export function howCounted({ kind, size, times, from, through, rows }: After): string[] {
  const costs = rows.flatMap((r) => (r.shown ? [r.shown.costs] : []));
  const [least, most] = [Math.min(...costs), Math.max(...costs)].map((n) => share(n));
  const { note } = KINDS[kind] as { note?: string };
  return [
    ...(note ? [note] : []),
    `Counted like a workflow on the Workflows page: it buys at the next open and has room for ${RULES.maxPositions} stocks at a time. So not all of the ${times.toLocaleString("en-US")} are among the cases.`,
    ...(size ? [`A similar size means ${SIZES[size]} of shares traded a day.`] : []),
    "Similar companies are those of the same sector and size, over the same days. The middle case is compared with the middle one of them.",
    ...(costs.length > 0 ? [`Costs of buying and selling, about ${least === most ? least : `${least} to ${most}`}, are taken off. Dividends are not included.`] : []),
    "Many companies file in the same weeks, so chance is judged by weeks and not by single cases. No clear difference means that chance or the costs alone could have made it.",
    `Events and prices from ${fullDate(from)} to ${fullDate(through)}. Most companies that failed since are missing, so this looks better than it was.`,
  ];
}

export const PAST = "This is the past. It does not tell what happens next.";
