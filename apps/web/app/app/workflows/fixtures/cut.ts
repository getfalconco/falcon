/** ONLY FOR TESTS. */
import type { Pack } from "../pack";

/**
 * A pack as it was after the close of a day: no later price, event, report, date or end of a company, and no word of a
 * later split, so that prices are in the shares of that day. `known`: events were collected up to this moment.
 */
export function packAfter(pack: Pack, day: number, known = pack.closes[day]): Pack {
  const until = <T extends { at: number }>(all: T[]) => all.filter(({ at }) => at <= known);
  const kept = pack.recorded.flatMap((r, n) => (r.at <= known ? [n] : []));
  const number = (block: ArrayLike<number>, change: (value: number, ratio: number) => number) => {
    const other = Float32Array.from(block);
    pack.splits.forEach((splits, c) => {
      const ratio = Array.from(splits).reduce((all, [d, r]) => (d > day ? all * r : all), 1);
      if (ratio !== 1) for (let row = pack.start[c]; row < pack.start[c] + pack.length[c]; row++) other[row] = change(block[row], ratio);
    });
    return other;
  };
  return {
    ...pack,
    days: pack.days.slice(0, day + 1),
    sessions: pack.sessions ?? pack.days,
    opens: Array.from(pack.opens).slice(0, day + 1),
    closes: Array.from(pack.closes).slice(0, day + 1),
    length: Array.from(pack.length, (n, c) => Math.max(0, Math.min(n, day + 1 - pack.first[c]))),
    ...{ open: number(pack.open, (v, r) => v * r), close: number(pack.close, (v, r) => v * r), volume: number(pack.volume, (v, r) => v / r) },
    splits: pack.splits.map((all) => Array.from(all).filter(([d]) => d <= day)),
    breaks: pack.breaks.map((all) => all.filter((d) => d <= day)),
    index: Array.from(pack.index).slice(0, pack.index.length - (pack.days.length - 1 - day)),
    recorded: kept.map((n) => pack.recorded[n]),
    filing: (n) => pack.filing(kept[n]),
    ...(pack.reports && { reports: Object.fromEntries(Object.entries(pack.reports).map(([c, all]) => [c, until(all)])) }),
    ...(pack.announced && { announced: until(pack.announced) }),
    ...(pack.ended && { ended: pack.ended.map((e) => (e && e.day < day ? e : null)) }),
  };
}
