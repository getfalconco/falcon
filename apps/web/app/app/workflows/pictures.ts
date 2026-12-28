/** What the small pictures in a box show, all of it read from a run. What the run does not say has no picture. */
import type { BoxCount, Entry, Run, Way } from "./evidence";
import { MOST } from "./limits";
import type { Output } from "./model";

/** Never more of them in one box. */
export const SQUARES = 120;
const ROUND = [1, 2, 5];

/** Of how many events one square stands for: the smallest round number with which all groups fit in together. */
export function perSquare(...groups: number[]): number {
  for (let ten = 1; ; ten *= 10) for (const n of ROUND) if (groups.reduce((sum, g) => sum + Math.ceil(g / (n * ten)), 0) <= SQUARES) return n * ten;
}

const time = (way: Way) => Date.parse(way.event.lockedAt);
const acted = (way: Way) => way.steps.some((s) => s.entry);

/**
 * The newest event that came to a box, or null when the run cannot say for certain: it has the ways of the newest events
 * only, so a box where little happens may have had a newer one that is not among them.
 */
export function newestAt(run: Run, id: string): Way | null {
  const here = run.ways.filter((w) => w.steps.some((s) => s.box === id));
  const last = here.at(-1);
  if (!last || here.length === run.boxes[id]?.arrived) return last ?? null;
  const listed = run.ways.filter(acted);
  const stopped = run.ways.filter((w) => !acted(w));
  const from = [...(run.entries.length < run.listed.trades + run.listed.others ? listed.slice(0, 1) : []), ...(stopped.length >= MOST.stopped ? stopped.slice(0, 1) : [])].map(time);
  return from.every((t) => time(last) >= t) ? last : null;
}

/** The way out the newest event took at a split. */
export const wentAt = (way: Way | null, id: string): Output | null => way?.steps.find((s) => s.box === id)?.output ?? null;

export const BARS = 24;
/** A bar is not longer than one of this result, so that one trade does not flatten the rest. */
export const CLIP = 0.25;
export type Bar = { result: number; open: boolean };

/** The results of the newest trades of a buy or short, oldest first. None when the run does not list all of those. */
export function barsOf(run: Run, id: string, { trades, open }: Pick<BoxCount, "trades" | "open">): Bar[] {
  const made = run.entries.filter((e): e is Entry & Required<Pick<Entry, "trade">> => e.box === id && e.trade !== undefined && (e.status === "closed" || e.status === "open"));
  if (made.length < Math.min(BARS, trades + open)) return [];
  return made.slice(-BARS).map((e) => ({ result: e.trade.result, open: e.status === "open" }));
}
