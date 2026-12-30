/** The words about what came after events of one kind. Fixed templates: what was counted, never what will happen or what to do. */
import { fullDate, percent } from "../portfolio";
import { SIZES } from "../workflows/model";
import { plural } from "../workflows/words";
import { KINDS, type After } from "./kinds";

export const share = (n: number, plus = false) => percent(n, { plus, decimals: 1 });
/** The words under a number of days. */
export const verdictOf = (shown: After["rows"][number]["shown"]) => (!shown ? "Too few cases" : shown.clear === null ? "No clear difference" : shown.clear === "ahead" ? "Ahead" : "Behind");

/** What was counted, as labels and values: which filings, at which companies, and what the numbers leave out. */
export function factsOf({ kind, size, wider, times, from, through, rows }: After): [name: string, value: string][] {
  const costs = rows.flatMap((r) => (r.shown ? [r.shown.costs] : []));
  const [least, most] = [Math.min(...costs), Math.max(...costs)].map((n) => share(n));
  const { name, note } = KINDS[kind] as { name: string; note?: string };
  return [
    ["Past events", `${name}, ${plural(times, "time")} since ${fullDate(from)}`],
    ...(costs.length === 0 ? [["Cases", `${rows.find((r) => r.days === 20)!.cases}, too few`] as [string, string]] : []),
    ["Companies", size ? `Similar size, ${SIZES[size]} traded a day` : `All sizes, ${wider === "few" ? "too few of a similar size" : "its own not known"}`],
    ...(note ? [["Also in this count", note] as [string, string]] : []),
    ...(costs.length > 0 ? [["Costs taken off", least === most ? least : `${least} to ${most}`] as [string, string]] : []),
    ["Not counted", "Dividends, most companies that failed"],
    ["Newest filings", fullDate(through)],
  ];
}

export const PAST = "This is the past. It does not tell what happens next.";
