/**
 * "The numbers" of one company, as the page shows them. Only for the server and only for those who may see what is
 * worked out from prices (lib/auth/price-views.ts); the caller asks that. Nothing is counted here.
 */
import { percent } from "../portfolio";
import type { FilesPack } from "../workflows/pack-files";
import { KEYS, type Counted, type Group, type Key } from "./file";
import type { Reading } from "./types";

type About = { name: string; /** For a high value and for a low one. */ words: [high: string, low: string]; say: (value: number) => string };
const share = (value: number) => percent(value, { plus: true, decimals: 1 });
const ABOUT: Record<Key, About> = {
  average200: { name: "Against its 200-day average", words: ["higher", "lower"], say: share },
  average50: { name: "Against its 50-day average", words: ["higher", "lower"], say: share },
  trend: { name: "12-month trend, last month left out", words: ["higher", "lower"], say: share },
  rsi: { name: "RSI, 14 days", words: ["higher", "lower"], say: (v) => v.toFixed(0) },
  volatility: { name: "Yearly volatility", words: ["wilder", "calmer"], say: (v) => percent(v, { decimals: 0 }) },
  volume: { name: "Volume, 5 days against 60", words: ["louder", "quieter"], say: (v) => `${v.toFixed(2)}x` },
  // The deepest fall is the lowest number.
  fall: { name: "Deepest fall in a year", words: ["milder", "deeper"], say: (v) => percent(v, { decimals: 1 }) },
  officers: { name: "Officers selling, 60 days, unplanned", words: ["more", "fewer"], say: String },
};
const CLEAR = { ahead: "ahead of the others", behind: "behind the others" } as const;

/** Of 100 others. A stock is never above all of 100, for it is one of them. */
const ofHundred = (part: number) => Math.min(99, Math.round(part * 100));
function amongOf([high, low]: About["words"], below: number, same: number, stocks: number): Reading["among"] {
  const others = stocks - 1;
  const [under, equal] = [below / others, same / others];
  // Most stocks have no officer who sold: such a crowd has no place among itself.
  if (equal > 0.5) return { at: under, words: `same as ${ofHundred(equal)} of 100` };
  const over = 1 - under - equal;
  return { at: under, words: under >= over ? `${high} than ${ofHundred(under)} of 100` : `${low} than ${ofHundred(over)} of 100` };
}

/** To a tenth of a percent, and never a zero with a minus. */
const laterOf = ({ middle, clear }: Group): Reading["later"] => (middle === null ? null : { percent: Math.round(middle * 1000) / 10 || 0, words: clear ? CLEAR[clear] : "could be chance" });

function readingOf(key: Key, { value, below, same, stocks, group, groups }: Counted, place: number): Reading {
  const { name, words, say } = ABOUT[key];
  const now = value[place];
  if (now === null) return { name, now: null, among: null, later: null, cases: 0 };
  const like = groups[group[place]!];
  return { name, now: say(now), among: amongOf(words, below[place]!, same[place]!, stocks), later: laterOf(like), cases: like.cases };
}

/**
 * Null until one of the eight is clear for this stock (`clearOf`), and when nothing was counted. Then all eight are there and
 * not the clear ones alone: that one is clear after a correction for eight looks, and the seven that found nothing are part of
 * what was found.
 */
export function numbersOf({ numbers }: Pick<FilesPack, "numbers">, place: number): Reading[] | null {
  if (!numbers || place < 0 || place >= numbers.readings[KEYS[0]].value.length) return null;
  const isClear = ({ value, group, groups }: Counted) => value[place] !== null && groups[group[place]!].clear !== null;
  return KEYS.some((key) => isClear(numbers.readings[key])) ? KEYS.map((key) => readingOf(key, numbers.readings[key], place)) : null;
}
