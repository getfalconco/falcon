/** The markers over the chart: which of a company's events get one, and where their labels fit. */
import { RANGES, daysIn, type DayValue, type Range } from "./chart-range";

/** Something that happened at a company on a day it was held. */
export type Note = { date: string; text: string };

export const MOST_NOTES = 4;

/** The newest one, then each time the one that is furthest in time from those chosen, so that they are spread. One for a day. */
function spread(notes: Note[]): Note[] {
  const at = (n: Note) => Date.parse(n.date);
  const left = [...notes].sort((a, b) => b.date.localeCompare(a.date));
  const chosen = left.splice(0, 1);
  while (chosen.length < MOST_NOTES && left.length > 0) {
    const gap = (n: Note) => Math.min(...chosen.map((c) => Math.abs(at(c) - at(n))));
    const best = left.reduce((a, b) => (gap(b) > gap(a) ? b : a));
    if (gap(best) === 0) break;
    chosen.push(...left.splice(left.indexOf(best), 1));
  }
  return chosen.sort((a, b) => a.date.localeCompare(b.date));
}

/** For each range those on its own days. */
export const notesFor = (notes: Note[], days: DayValue[]) =>
  Object.fromEntries(
    RANGES.map((range) => {
      const shown = new Set(daysIn(range, days).map((d) => d.date));
      return [range, spread(notes.filter((n) => shown.has(n.date)))];
    }),
  ) as Record<Range, Note[]>;

export type Side = "right" | "left";
/** Between two labels. */
const GAP = 4;

/**
 * On which side of its line each label stands, or null for one without room, in pixels. A label may touch neither
 * another one nor its line, and stays inside. Of all ways the one that shows the most, then the one with most to the right.
 */
export function placeNotes(labels: { x: number; width: number }[], room: number): (Side | null)[] {
  let best: { sides: (Side | null)[]; worth: number } = { sides: labels.map(() => null), worth: 0 };
  const go = (i: number, sides: (Side | null)[], taken: [number, number][], worth: number) => {
    if (worth > best.worth) best = { sides: [...sides, ...labels.slice(i).map(() => null)], worth };
    if (i === labels.length) return;
    const { x, width } = labels[i];
    for (const side of ["right", "left"] as const) {
      const [from, to] = side === "right" ? [x, x + width] : [x - width, x];
      if (from < 0 || to > room || taken.some(([a, b]) => from < b + GAP && a < to + GAP)) continue;
      go(i + 1, [...sides, side], [...taken, [from, to]], worth + (side === "right" ? 101 : 100));
    }
    go(i + 1, [...sides, null], taken, worth);
  };
  go(0, [], [], 0);
  return best.sides;
}
