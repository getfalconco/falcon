/**
 * Daily candles of one company, their averages and the RSI, for the technical chart. For the browser too, so nothing here
 * reads anything. Only for those who may see prices: candles/route.ts asks before it reads one.
 */
import type { FilesPack } from "../workflows/pack-files";

/** Oldest first, one place for each day it traded, all in today's shares. */
export type Daily = { days: string[]; open: number[]; high: number[]; low: number[]; close: number[]; volume: number[] };
export type StoredDay = { day: string; open: number | null; high: number | null; low: number | null; close: number | null; volume: number | null };

/** Some companies got the ticker of another one, whose rows still stand under it: their closes are not those of the pack. */
const SAME_CLOSE = 0.005;
const short = (n: number) => Number(n.toPrecision(7));

/** The stored rows in today's shares, by the splits that the pack goes by: a row from before a split is divided by it, its volume multiplied. After a day from which prices cannot be compared only the later ones are left. */
export function dailyOf(pack: Pick<FilesPack, "days" | "first" | "length" | "start" | "close" | "splits" | "breaks">, place: number, rows: readonly StoredDay[]): Daily {
  const at = new Map(pack.days.map((day, i) => [day, i]));
  const splits = Array.from(pack.splits[place]);
  const from = Math.max(pack.first[place], ...pack.breaks[place]);
  const all: Daily = { days: [], open: [], high: [], low: [], close: [], volume: [] };
  for (const { day, open, high, low, close, volume } of rows) {
    const i = at.get(day);
    if (i === undefined || i < from || i >= pack.first[place] + pack.length[place]) continue;
    if (![open, high, low, close].every((n): n is number => typeof n === "number" && n > 0)) continue;
    const ratio = splits.reduce((n, [d, by]) => (d > i ? n * by : n), 1);
    if (!(Math.abs(close! / ratio / pack.close[pack.start[place] + i - pack.first[place]] - 1) <= SAME_CLOSE)) continue;
    all.days.push(day);
    all.open.push(short(open! / ratio));
    all.high.push(short(high! / ratio));
    all.low.push(short(low! / ratio));
    all.close.push(short(close! / ratio));
    all.volume.push(Math.round((volume ?? 0) * ratio));
  }
  return all;
}

/** The mean of the last `days` closes, null while there are fewer. */
export function averageOf(closes: readonly number[], days: number): (number | null)[] {
  let sum = 0;
  return closes.map((close, i) => {
    sum += close - (i >= days ? closes[i - days] : 0);
    return i >= days - 1 ? sum / days : null;
  });
}

/** Wilder's: the mean rise and fall of the first `days` changes, and from then on each new one counts for one part of `days`. 50 when nothing moved. */
export function rsiOf(closes: readonly number[], days = 14): (number | null)[] {
  let [up, down] = [0, 0];
  return closes.map((close, i) => {
    if (i === 0) return null;
    const change = close - closes[i - 1];
    const old = i <= days ? 1 : (days - 1) / days;
    up = up * old + Math.max(change, 0) / days;
    down = down * old + Math.max(-change, 0) / days;
    if (i < days) return null;
    return up + down === 0 ? 50 : (100 * up) / (up + down);
  });
}

export const LINES = { a50: 50, a200: 200, rsi: 15 } as const;
/** So much of the days asked for has to be left when a chart begins later for a line. */
const LEFT = { named: 0.9, all: 0.5 };
/**
 * The first day to draw, so that no average begins in the middle of the chart: the day asked for, or a little later when
 * a line begins then. "All" gives up more days for it. A line that is not known on that day is left out (`null` there).
 */
export function beginning(days: number, from: number, all: boolean): number {
  for (const need of [LINES.a200, LINES.a50, LINES.rsi]) {
    if (from >= need - 1) return from;
    if (days - (need - 1) >= (all ? LEFT.all : LEFT.named) * (days - from)) return need - 1;
  }
  return from;
}

/** What is drawn of the candles in a range that begins on the day `from`: the first of `days`, and whether a line is known on it. */
export function rangeOf(days: readonly string[], from: string, all: boolean): { first: number; isKnown: (line: keyof typeof LINES) => boolean } {
  const asked = all ? 0 : Math.max(0, days.findIndex((d) => d >= from));
  const first = Math.max(0, Math.min(beginning(days.length, asked, all), days.length - 2));
  return { first, isKnown: (line) => first >= LINES[line] - 1 };
}
