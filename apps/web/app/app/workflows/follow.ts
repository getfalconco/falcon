/**
 * What a workflow does once it is on. From that moment it follows new days: only events that become known later count,
 * and trades open at the next open after them, with money of its own that starts anew. The Portfolio page counts all
 * workflows of an account together instead (together.ts).
 *
 * Nothing runs in between. The server counts it anew from the saved moment whenever the page is opened (Part in
 * evidence.ts), so it makes no difference how often that is. What the account keeps is what was shown last. When the
 * same days come out differently later, the data was corrected, and the page says what it had shown before.
 */
import { openAt, tradingDays } from "../market";
import type { Run } from "./evidence";
import { MOST } from "./limits";
import type { Correction, Period, Seen, SeenTrade, Workflow } from "./model";

/** A fraction as exact as the pages show it: 0.0428 is 4.28%. */
export const asShown = <N extends number | null>(n: N) => (n === null ? null : Math.round(n * 1e4) / 1e4) as N;
/** What leaves the server and is kept: nothing more exact than what was on the page (`sent` in run/answer.ts). */
export const seenAsShown = (seen: Seen): Seen => ({ ...seen, result: asShown(seen.result), against: asShown(seen.against), trades: seen.trades.map(([ticker, opened, closed, result]) => [ticker, opened, closed, asShown(result)]) });

/** A result that moved less than this has only been rounded in another way: half of the last place, and a little. */
const SAME = 6e-5;
const alike = (a: number | null, b: number | null) => (a === null || b === null ? a === b : Math.abs(a - b) < SAME);
const alikeTrade = (a: SeenTrade, b: SeenTrade) => a[1] === b[1] && a[2] === b[2] && alike(a[3], b[3]);
/** Corrections that are kept for one time on, the newest ones. */
const KEPT = 10;

/** The trades that differ between two looks at the same days, each as it was and as it is. */
export function changed(was: SeenTrade[], is: SeenTrade[]): Correction["trades"] {
  const left = was.filter((a) => !is.some((b) => a[0] === b[0] && alikeTrade(a, b)));
  const come = is.filter((b) => !was.some((a) => a[0] === b[0] && alikeTrade(a, b)));
  // The same trade under another name: the company has a new ticker.
  for (const a of [...left]) {
    const same = come.findIndex((b) => alikeTrade(a, b) && !left.some((l) => l[0] === b[0]));
    if (same < 0) continue;
    come.splice(same, 1);
    left.splice(left.indexOf(a), 1);
  }
  const now = (a: SeenTrade) => come.find((b) => a[0] === b[0] && a[1] === b[1]) ?? null;
  return [...left.map((a): [SeenTrade, SeenTrade | null] => [a, now(a)]), ...come.filter((b) => !left.some((a) => now(a) === b)).map((b): [null, SeenTrade] => [null, b])];
}

const sums = ({ signals, closed, open, result, against }: Seen): Correction["was"] => ({ signals, closed, open, result, against });

/**
 * Only the newest trades are kept one by one (MOST), and a correction can move where they begin. So those opened after
 * the later of the two beginnings are compared one by one, and all before them by what the sums leave for them. That is
 * only as exact as the average was, times all trades.
 */
function sinceSame(was: Seen, is: Seen) {
  const begins = [was, is].flatMap(({ trades }) => (trades.length >= MOST.trades ? [trades[0][1]] : [])).sort().at(-1) ?? "";
  return [was, is].map(({ trades, closed, open, result }) => {
    const compared = trades.filter((t) => t[1] > begins);
    const ended = compared.flatMap((t) => (t[2] !== null && t[3] !== null ? [t[3]] : []));
    return { compared, older: { closed: closed - ended.length, open: open - compared.filter((t) => t[2] === null).length, sum: closed * (result ?? 0) - ended.reduce((a, b) => a + b, 0) } };
  });
}

/** What is different now about days that were shown before, or null. */
export function correctionOf(was: Seen, is: Seen, at: string): Correction | null {
  const [a, b] = sinceSame(was, is);
  const trades = changed(a.compared, b.compared);
  const older = a.older.closed !== b.older.closed || a.older.open !== b.older.open || Math.abs(a.older.sum - b.older.sum) > 2 * SAME * was.closed;
  const same = trades.length === 0 && !older && was.signals === is.signals && was.closed === is.closed && was.open === is.open && alike(was.result, is.result) && alike(was.against, is.against);
  return same ? null : { at, through: was.through, was: sums(was), is: sums(is), trades, ...(older && { older }) };
}

/** A time on, after its days have been shown once more. The same object when nothing about it is new. */
export function shown(p: Period, run: Pick<Run, "seen" | "then" | "done">, now: string): Period {
  const { seen, then, done } = run;
  if (!seen) return p;
  // The data goes less far than what was shown: there is nothing to compare, and nothing better to keep.
  if (p.seen && p.seen.through > seen.through) return p;
  const correction = p.seen && then ? correctionOf(p.seen, then, now) : null;
  if (!correction && p.seen?.through === seen.through && p.seen.coming === seen.coming && p.done === done) return p;
  return {
    ...p,
    seen,
    ...(correction && { corrected: [...(p.corrected ?? []), correction].slice(-KEPT) }),
    ...(done && { done }),
  };
}

/** The same for one of a workflow's times on, of its present version or an earlier one. */
export function withShown(w: Workflow, since: string, run: Pick<Run, "seen" | "then" | "done">, now: string): Workflow {
  const update = <T extends { followed?: Period[] }>(of: T): T => {
    const followed = of.followed?.map((p) => (p.since === since ? shown(p, run, now) : p));
    return followed?.some((p, i) => p !== of.followed![i]) ? { ...of, followed } : of;
  };
  const history = w.history.map(update);
  const next = update(w);
  return history.some((h, i) => h !== w.history[i]) ? { ...next, history } : next;
}

/** The time that runs now, or null. */
export const runningOf = (w: Workflow) => (w.on ? (w.followed?.find((p) => p.until === undefined) ?? null) : null);

/** Every time on that can still change, with its flow, and the last one of the present version, which is on the page. */
export const unfinished = (w: Workflow) => [...w.history, w].flatMap((of) => (of.followed ?? []).filter((p, i, all) => !p.done || (of === w && i === all.length - 1)).map((period) => ({ flow: of.flow, period })));

const DAY = 86_400_000;
/** The market days around and after a moment, or none when the holidays of that year are not listed. */
function daysFrom(moment: string): string[] {
  const date = (at: number) => new Date(at).toISOString().slice(0, 10);
  try {
    return tradingDays(date(Date.parse(moment) - DAY), date(Date.parse(moment) + 10 * DAY));
  } catch {
    return [];
  }
}

/** The first day a trade could open after this moment, or null when the calendar does not reach that far. */
export const firstNewDay = (since: string) => daysFrom(since).find((d) => openAt(d) > Date.parse(since)) ?? null;

/** Whether the market opened in between. Without that a workflow could not have done anything. When in doubt it did. */
export function openedBetween(since: string, until: string): boolean {
  const next = firstNewDay(since);
  return next === null || openAt(next) <= Date.parse(until);
}

/**
 * The past test of a version ends where it was first turned on, so that no day counts in both parts. As long as the data
 * has no day after that, it is the same as all of it.
 */
export const pastOf = ({ followed }: Workflow, last: string) => (followed && followed.length > 0 && followed[0].since.slice(0, 10) <= last ? { before: followed[0].since } : undefined);

/** What to ask the server about a time on. */
export const questionOf = ({ since, until, seen }: Period) => ({ since, ...(until !== undefined && { until }), ...(seen && { shown: seen.through }) });
