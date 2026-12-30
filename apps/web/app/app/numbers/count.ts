/**
 * Counts "The numbers" for all stocks at once. Nothing here is a second way of counting: a trade is one of the Workflows
 * page (`alone` in account.ts), its similar companies, their middle one and the judgement by weeks are those of "after
 * events like this one" (evidence.ts). Only which stocks are looked at is new.
 *
 * WHAT A CASE IS: one stock in one week. After the close of the last trading day of the week every stock has its
 * readings and its place among all others of that day. It is bought at the next open and sold at the open 20 trading days
 * later. The case is its result after costs less the middle one of its similar companies (same sector and size, same
 * days, no costs). There is none for a stock that could not be bought (under $1, under $1 million a day, no price, too
 * little history, or one share over $5,000), whose result is not known (a split nobody could confirm, or its company
 * left and nobody knows with what), that has no similar company, or whose 20 days are not over.
 *
 * Neighbouring days of one week would only repeat each other: 19 of 20 days would be the same.
 *
 * LIKE THIS: the same tenth of all stocks that had the reading on that day, the lowest tenth first. How many officers
 * sold has no tenths, for most stocks have none: there it is the same number of officers, and three or more are one group.
 */
import { alone } from "../workflows/account";
import { clearOf, comparedOf, moves, weekOf, type Compared } from "../workflows/evidence";
import { ENOUGH } from "../workflows/limits";
import type { TradeBox } from "../workflows/model";
import type { Pack } from "../workflows/pack";
import { KEYS, type Counted, type Key, type NumbersFile } from "./file";
import { officersOf, valuesOf } from "./values";

export const LATER = 20;
/** As the Workflows page sets a new box. */
const BOX: TradeBox = { kind: "action", do: "buy", size: 5, days: LATER, lossLimit: null };
const TENTHS = 10;
/** With fewer stocks than this there is no speaking of "100". */
const FEWEST = 100;
/** The most officers that are told apart. */
export const MANY = 3;

/** The last trading days of the weeks. The last day of all is none: the week may go on. */
export const weekEnds = (days: readonly string[]) => days.flatMap((day, i) => (i + 1 < days.length && weekOf(days[i + 1]) !== weekOf(day) ? [i] : []));

export type Placed = { below: number; same: number; group: number };
/** Where each stock stands on one day, null for one without the reading. With too few stocks nobody stands anywhere. */
export function placesOf(key: Key, values: readonly number[]): { stocks: number; places: (Placed | null)[] } {
  const inOrder = values.flatMap((v, i) => (Number.isNaN(v) ? [] : [i])).sort((a, b) => values[a] - values[b]);
  const places: (Placed | null)[] = values.map(() => null);
  const stocks = inOrder.length;
  if (stocks < FEWEST) return { stocks, places };
  for (let from = 0, to = 0; from < stocks; from = to) {
    const value = values[inOrder[from]];
    while (to < stocks && values[inOrder[to]] === value) to++;
    const group = key === "officers" ? Math.min(value, MANY) : Math.floor((from * TENTHS) / stocks);
    for (let i = from; i < to; i++) places[inOrder[i]] = { below: from, same: to - from - 1, group };
  }
  return { stocks, places };
}

const short = (n: number) => Number(n.toPrecision(6));

export type Case = Compared & { company: number; /** The day whose close it was chosen after. */ day: number };
/** The results of all stocks from each of these days on, once for all readings. By day and company. */
export function casesOf(pack: Pack, days: readonly number[]): (Case | null)[][] {
  const movesOf = moves(pack, pack.days.length - 1);
  return days.map((day) =>
    pack.tickers.map((_, company) => {
      if (company === pack.benchmark || day + 1 + LATER >= pack.days.length) return null;
      const trade = alone(pack, company, day + 1, BOX);
      const compared = trade && comparedOf(trade, movesOf, pack.days);
      return compared && { ...compared, company, day };
    }),
  );
}

/** `valuesFor` is for a study that puts other readings in the place of the real ones. */
export function countNumbers(pack: Pack & { built: string }, valuesFor = valuesOf): NumbersFile {
  const last = pack.days.length - 1;
  const ends = weekEnds(pack.days);
  const days = [...ends, last];
  const officers = officersOf(pack);
  /** By reading, day and company. */
  const values = Object.fromEntries(KEYS.map((k) => [k, days.map(() => new Array<number>(pack.tickers.length).fill(NaN))])) as Record<Key, number[][]>;
  pack.tickers.forEach((_, company) => {
    if (company === pack.benchmark) return;
    valuesFor(pack, company, days, officers).forEach((v, d) => KEYS.forEach((k) => (values[k][d][company] = v[k])));
  });
  const cases = casesOf(pack, ends);
  const readings = Object.fromEntries(
    KEYS.map((key): [Key, Counted] => {
      const like: Compared[][] = Array.from({ length: key === "officers" ? MANY + 1 : TENTHS }, () => []);
      ends.forEach((_, d) => placesOf(key, values[key][d]).places.forEach((p, company) => p && cases[d][company] && like[p.group].push(cases[d][company]!)));
      const now = values[key][days.length - 1];
      const { stocks, places } = placesOf(key, now);
      const by = <T>(of: (p: Placed, i: number) => T) => places.map((p, i) => (p ? of(p, i) : null));
      const groups = like.map((all) => {
        if (all.length < ENOUGH) return { cases: all.length, middle: null, clear: null };
        const { middle, clear } = clearOf(all, KEYS.length);
        return { cases: all.length, middle: short(middle), clear };
      });
      return [key, { value: by((_, i) => short(now[i])), below: by((p) => p.below), same: by((p) => p.same), stocks, group: by((p) => p.group), groups }];
    }),
  ) as Record<Key, Counted>;
  return { built: pack.built, day: pack.days[last], readings };
}
