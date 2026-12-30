/**
 * When a change makes a new version, and what counts as one more version tested.
 *
 * - A version that has been on is never changed. The first change after that starts the next version, and the old one
 *   goes to the history with the results it had.
 * - A version that has never been on is only a draft: changes stay in it.
 * - Moving boxes or renaming the workflow changes nothing about what it does, so neither makes a version.
 * - Turning on starts a time that is followed (follow.ts), and so does the first result of the next version when a
 *   workflow that is on is changed. Each starts with nothing: neither the trades of the version before nor those of an
 *   earlier time on. Turning off, or a change, ends it: nothing new is opened, and what is open runs to its own end.
 * - Tested is every different valid flow whose results the user has seen: the page saves a change once nothing has been
 *   touched for a moment, not at every key. Going back to one seen before does not count again.
 * - A version whose results came from the invented prices this page began with keeps them, and they are marked. Once
 *   the same boxes have been counted on real prices they are the next version.
 */
import { markOf, missing } from "./flow";
import { openedBetween, runningOf } from "./follow";
import type { Flow, Period, Results, Workflow } from "./model";

/** Without a time in which the market never opened: nothing could happen in it. */
function ended(followed: Period[] | undefined, now: string): { followed?: Period[] } {
  const all = (followed ?? []).flatMap((p) => (p.until !== undefined ? [p] : openedBetween(p.since, now) ? [{ ...p, until: now }] : []));
  return all.length > 0 ? { followed: all } : {};
}

/** Nothing of it when the clock is behind the moment it was turned on. */
const later = (since: string | undefined, now: string) => (since !== undefined && since > now ? since : now);

export function withFlow(w: Workflow, flow: Flow, now: string): Workflow {
  if (markOf(flow) === markOf(w.flow)) return { ...w, flow };
  const on = w.on && missing(flow).length === 0;
  return w.ran ? { ...nextVersion(w, w.ran, now), flow, on } : { ...w, flow, on };
}

function nextVersion({ followed, ...w }: Workflow, results: Results, now: string): Workflow {
  const until = later(followed?.at(-1)?.since, now);
  return { ...w, version: w.version + 1, ran: null, history: [...w.history, { version: w.version, flow: w.flow, results, until, ...ended(followed, until) }] };
}

/** Results from before there was real data. */
export const invented = (r: Results) => r.through === undefined;

/** `results` are those of its present flow. */
export function withResults(w: Workflow, results: Results, now: string): Workflow {
  if (missing(w.flow).length > 0) return w;
  const mark = markOf(w.flow);
  const real = w.ran && invented(w.ran) && !invented(results) ? nextVersion(w, w.ran, now) : w;
  // A version is followed from the moment it has results of its own.
  const next = real.on && !runningOf(real) ? { ...real, ran: real.ran ?? results, followed: [...(real.followed ?? []), { since: later(real.followed?.at(-1)?.until, now) }] } : real;
  return next.tested.includes(mark) ? next : { ...next, tested: [...next.tested, mark] };
}

/** A flow with something missing stays off. */
export const turnOn = (w: Workflow, results: Results, now: string): Workflow => (missing(w.flow).length > 0 ? w : withResults({ ...w, on: true }, results, now));
export function turnOff({ followed, ...w }: Workflow, now: string): Workflow {
  return { ...w, on: false, ...ended(followed, later(followed?.at(-1)?.since, now)) };
}

/** From this many on, the page warns that luck grows with every version tried. */
export const MANY_TESTED = 5;
