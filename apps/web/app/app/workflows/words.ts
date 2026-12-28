/** Words and dates in the workflows, without any styles. */
import { fullDate, fullTime, percent } from "../portfolio";
import { firstNewDay } from "./follow";
import { judged } from "./limits";
import type { Correction, Period, Results, Seen, SeenTrade, Workflow } from "./model";

export const TOO_FEW = "Too few cases to judge";
export const DISCLAIMER = "Real end-of-day prices, dividends not included. Past results do not show what happens next.";
export const NO_DATA = "No real data yet";

/** One plain sentence on what came out, by the average after costs as it is shown, and only when enough trades stand behind it. */
export function verdictOf(r: Results): string {
  if (!judged(r)) return "Too few trades to judge.";
  const shown = Number(r.result!.toFixed(4));
  return shown === 0 ? "This idea broke even." : `This idea ${shown > 0 ? "made" : "lost"} money.`;
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
export const period = (run: { first: string; last: string }) => `${fullDate(run.first)} to ${fullDate(run.last)}`;

/** The day of a moment in New York, where a filing of the evening is still from that day. */
export const dayOf = (moment: string) => fullTime(moment).replace(/, [\d:]+$/, "");

const enough = ({ closed, result, against }: Correction["was"]) => judged({ trades: closed, result, against });
const signed = (n: number | null) => percent(n!, { plus: true });

/** A trade that was shown differently, like "AAA: +1.20%, now -3.00%". The rest of it is only said when that changed. */
function changedTrade([was, is]: Correction["trades"][number]): string {
  const [ticker, opened] = (was ?? is)!;
  const other = !was || !is || was[2] !== is[2];
  const state = ([, , closed, result]: SeenTrade) => (result === null ? "result not known" : signed(result)) + (other ? (closed ? ` and closed on ${fullDate(closed)}` : " and open") : "");
  return `${ticker} opened on ${fullDate(opened)}: ${was ? state(was) : "not there"}, now ${is ? state(is) : "not there"}`;
}

/** What was shown before, and what the same days say now. Names at most so many trades. */
export function corrected({ at, through, was, is, trades, older }: Correction, most = 20): string {
  const counts = ([["signals", "signal"], ["closed", "closed trade"], ["open", "open trade"]] as const).filter(([key]) => was[key] !== is[key]).map(([key, one]) => `${plural(was[key], one)}, now ${is[key].toLocaleString("en-US")}`);
  const average = enough(was) && enough(is) && signed(was.result) !== signed(is.result) ? [`${signed(was.result)} on average, now ${signed(is.result)}`] : [];
  const against = enough(was) && enough(is) && was.against !== null && is.against !== null && signed(was.against) !== signed(is.against) ? [`${signed(was.against)} against similar companies, now ${signed(is.against)}`] : [];
  const shown = [...counts, ...average, ...against];
  const only = shown.length === 0 && trades.length === 0 && !older;
  const named = trades.slice(0, most).map(changedTrade).join("; ") + (trades.length > most ? `; and ${plural(trades.length - most, "more trade")}` : "");
  return [`The data was corrected, noticed on ${dayOf(at)}.`, ...(shown.length > 0 ? [`Up to ${fullDate(through)} this showed ${shown.join("; ")}.`] : []), ...(trades.length > 0 ? [`${named}.`] : []), ...(older ? ["A trade older than those listed was corrected."] : []), ...(only ? ["Only the comparison with similar companies changed."] : [])].join(" ");
}

/** Said next to a result when companies failed, for without this it would look better than it was. `portfolio`: its return is shown as well. */
export const leftOut = (n: number, portfolio: boolean) => `Loss not counted: ${plural(n, "trade")} whose company left the market, and what remained is not known.${portfolio ? ` The portfolio return has ${n === 1 ? "it" : "them"} at the last price.` : ""}`;

/** Every event that came to an action, also for the next open. */
export const signalsOf = ({ signals, coming }: Seen) => signals + coming;

/** One time on, in a few words. */
export function saidOf({ since, until, seen, corrected: all = [] }: Period): string {
  const when = until === undefined ? `On since ${dayOf(since)}` : `On from ${dayOf(since)} to ${dayOf(until)}`;
  if (!seen) return `${when}: no new day yet.`;
  const { closed, open } = seen;
  const parts = [plural(signalsOf(seen), "signal"), plural(closed, "closed trade"), ...(open > 0 ? [`${open} still open`] : []), ...(enough(seen) ? [`${signed(seen.result)} average after costs`] : closed > 0 ? [TOO_FEW.toLowerCase()] : [])];
  return [`${when}: ${parts.join(", ")}.`, ...all.map((c) => corrected(c))].join(" ");
}

/** For the list: what it has done since it was turned on, or that trades of it still run. */
export function sinceOf(w: Workflow): string | null {
  const last = w.followed?.at(-1);
  if (!last) return null;
  const { since, until, seen } = last;
  if (until !== undefined) return seen && seen.open > 0 && !last.done ? `Off, ${plural(seen.open, "trade")} still open` : null;
  if (seen) return `Since ${dayOf(since)}: ${plural(signalsOf(seen), "signal")}, ${seen.open} open, ${seen.closed} closed`;
  const day = firstNewDay(since);
  return `On since ${dayOf(since)}${day ? `, first new day ${fullDate(day)}` : ""}`;
}
