/**
 * The day a company's next earnings release can be expected, from its own earlier releases alone. Nobody announced
 * it: a company's own date is not on record for the past, so this is a guess that could have been made at the time.
 *
 * After each release: find the one a year before it, take the release that followed that one, and add 52 weeks. A
 * third of what this release came earlier or later than its own match moves the guess the same way. No day is given
 * without a match, or when the guess before was more than five sessions off. The rule was chosen on releases before
 * July 2024 and then measured on the later ones.
 */

import { addDays, newYork, sessions } from "./calendar.ts";
import type { Release } from "./sec-list.ts";

const DAY_MS = 86_400_000;
const YEAR = 364;
/** A year ago may be this many days off and still be the same quarter. */
const SAME_QUARTER = 21;
/** The next quarter's release is at most this far from the one before. */
const FOLLOWS = 200;
const FOLLOW_SHIFT = 0.3;
const MISSED_BY = 5;

const apart = (a: string, b: string) => Math.round((Date.parse(a) - Date.parse(b)) / DAY_MS);

/** Sessions with the place of a day: the first session on or after it. */
export function sessionPlaces(all: readonly string[]): (day: string) => number {
  return (day) => {
    let [low, high] = [0, all.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (all[middle]! < day) low = middle + 1;
      else high = middle;
    }
    return low;
  };
}

/** After the release at `i` of `days` (one entry per day, in order): the date the next one can be expected. Looks at nothing after `i`. Pure. */
export function guess(days: readonly string[], i: number): string | null {
  const last = days[i]!;
  let [match, off] = [-1, SAME_QUARTER + 1];
  for (let j = 0; j < i; j++) {
    const d = Math.abs(apart(last, days[j]!) - YEAR);
    if (d < off) [match, off] = [j, d];
  }
  if (match < 0 || apart(days[match + 1]!, days[match]!) > FOLLOWS) return null;
  const shift = Math.round(FOLLOW_SHIFT * (apart(last, days[match]!) - YEAR));
  const day = addDays(days[match + 1]!, YEAR + shift);
  return day > last ? day : null;
}

/** For each release the day expected after it, as a date, or null. Pure. */
export function expectations(releases: readonly Release[], place: (day: string) => number): Array<Release & { day: string | null }> {
  const sorted = [...releases].sort((a, b) => a.at.localeCompare(b.at));
  const dayOf = (r: Release) => newYork(Date.parse(r.at)).date;
  const days = [...new Set(sorted.map(dayOf))];
  return sorted.map((r) => {
    const i = days.indexOf(dayOf(r));
    const day = guess(days, i);
    const before = i > 0 ? guess(days, i - 1) : null;
    const missed = before !== null && Math.abs(place(before) - place(days[i]!)) > MISSED_BY;
    return { ...r, day: missed ? null : day };
  });
}

/** The pack's sessions and the ones that follow, far enough for every expectation. */
export const withComing = (days: readonly string[]): string[] => [...days, ...sessions(addDays(days.at(-1)!, 1), addDays(days.at(-1)!, YEAR + FOLLOWS))];
