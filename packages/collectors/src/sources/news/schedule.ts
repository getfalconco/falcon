import { UNIVERSE_LISTS } from "../../shared/universe-lists.ts";

/**
 * Which Finnhub calls one news batch makes (collect.ts collectNews).
 *
 * A single alphabetical walk over the ~5,500-symbol US universe at ~40 calls
 * a minute came back to a ticker only every ~2.3 hours, so a new Apple story
 * could wait that long. Each run now splits its calls into tiers:
 *
 *   market  Finnhub /news?category=general or merger (market-wide feeds, no
 *           tickers; market.ts tags them), one call every
 *           `marketEvery` runs, the two categories in turn.
 *   hot     the tickers the caller watches, recent IPOs, earnings reporters from
 *           yesterday to tomorrow and the names with the most stories in the
 *           last 3 days, capped at hot * hotMinutes symbols so the whole tier
 *           is checked every `hotMinutes` minutes.
 *   warm    the rest of the S&P 500, the hot tier's overflow, earnings two to
 *           four days out and the next busiest names.
 *   tail    the whole universe in alphabetical order from the cursor, with whatever
 *           calls are left.
 *
 * Hot and warm need no cursor of their own: run `tick` takes the next
 * slice of each tier's sorted list, so consecutive runs walk around it.
 * A skipped run leaves its slice for the next lap.
 *
 * Pure.
 */

export type Split = {
  /** Calls per run for the hot tier. */
  hot: number;
  /** Calls per run for the warm tier. */
  warm: number;
  /** One market-feed call every this many runs (0: never). Its call comes out of the tail's share. */
  marketEvery: number;
  /** The hot tier holds at most hot * hotMinutes symbols, so a lap takes at most this many minutes. */
  hotMinutes: number;
  /** How many of the busiest names (by stories in the last 3 days) go hot; the next ones up to busyWarm go warm. */
  busyHot: number;
  busyWarm: number;
};

export const DEFAULT_SPLIT: Split = { hot: 16, warm: 14, marketEvery: 3, hotMinutes: 6, busyHot: 30, busyWarm: 150 };

/**
 * The default split for runs of `perRun` calls: hot and warm together leave
 * at least two calls (the market feed and one tail symbol). Pure.
 */
export function splitFor(perRun: number): Split {
  const room = Math.max(0, perRun - 2);
  const hot = Math.min(room, DEFAULT_SPLIT.hot);
  return { ...DEFAULT_SPLIT, hot, warm: Math.min(room - hot, DEFAULT_SPLIT.warm) };
}

/** Finnhub spelling ("BRK.B") of a ticker written "brk-b" or "BRK.B". */
export function normTicker(t: string): string {
  return t.trim().toUpperCase().replace(/-/g, ".");
}

let sp: Set<string> | null = null;

/** Today's S&P 500 members (the sp500_today list), in Finnhub spelling. */
export function sp500(): ReadonlySet<string> {
  sp ??= new Set(UNIVERSE_LISTS.sp500_today.tickers.split(" ").filter(Boolean).map(normTicker));
  return sp;
}

export type PriorityInputs = {
  /** Watched tickers. */
  members: string[];
  /** Earnings dates: `day` is the report date minus today (New York), -1 to 4. */
  earnings: Array<{ ticker: string; day: number }>;
  /** Listed in the last 30 days. */
  ipos: string[];
  /** Most stories in the last 3 days first. */
  busiest: string[];
};

export const NO_INPUTS: PriorityInputs = { members: [], earnings: [], ipos: [], busiest: [] };

/**
 * The hot and warm tiers, each sorted. Hot takes, in this order until it
 * holds `hotMax`: watched tickers (`members`), recent IPOs, today's reporters, the
 * busiest names, yesterday's and tomorrow's reporters. Warm takes what did not
 * fit, the S&P 500, reporters two to four days out and the next busiest
 * names. Only universe symbols count. Pure.
 */
export function priorityTiers(universe: readonly string[], spx: ReadonlySet<string>, inp: PriorityInputs, split: Split): { hot: string[]; warm: string[] } {
  const inUniverse = new Set(universe);
  const earn = (days: number[]) => inp.earnings.filter((e) => days.includes(e.day)).map((e) => e.ticker);
  const hotWanted = [
    ...inp.members,
    ...inp.ipos,
    ...earn([0]),
    ...inp.busiest.slice(0, split.busyHot),
    ...earn([-1, 1]),
  ];
  const hotMax = split.hot * split.hotMinutes;
  const hot = new Set<string>();
  const overflow: string[] = [];
  for (const raw of hotWanted) {
    const t = normTicker(raw);
    if (!inUniverse.has(t) || hot.has(t)) continue;
    if (hot.size < hotMax) hot.add(t);
    else overflow.push(t);
  }
  const warm = new Set<string>();
  for (const raw of [...overflow, ...spx, ...earn([2, 3, 4]), ...inp.busiest.slice(split.busyHot, split.busyWarm)]) {
    const t = normTicker(raw);
    if (inUniverse.has(t) && !hot.has(t)) warm.add(t);
  }
  return { hot: [...hot].sort(), warm: [...warm].sort() };
}

/**
 * The `per` items of `list` that run `tick` checks: consecutive ticks take
 * consecutive slices, wrapping, so every item comes up once every
 * ceil(list.length / per) ticks. Pure.
 */
export function rotate<T>(list: readonly T[], tick: number, per: number): T[] {
  const n = list.length;
  if (!n || per <= 0) return [];
  const take = Math.min(per, n);
  const start = (((tick % n) * (per % n)) % n + n) % n;
  return Array.from({ length: take }, (_, i) => list[(start + i) % n]!);
}

export type MarketCategory = "general" | "merger";

/** The market feed run `tick` reads, or null: every `every` ticks, general and merger in turn. Pure. */
export function marketCategory(tick: number, every: number): MarketCategory | null {
  if (every <= 0 || tick % every !== 0) return null;
  return Math.floor(tick / every) % 2 === 0 ? "general" : "merger";
}

export type RunPlan = {
  market: MarketCategory | null;
  hot: string[];
  warm: string[];
  /** Calls left for the tail walk. */
  tail: number;
  /** Tier sizes and the minutes a lap of each takes. */
  sizes: { hot: number; warm: number; hotLap: number; warmLap: number };
};

/** One run's calls: `perRun` in all, the market call first, then hot, warm and the tail. Pure. */
export function planRun(tiers: { hot: string[]; warm: string[] }, split: Split, tick: number, perRun: number): RunPlan {
  const market = marketCategory(tick, split.marketEvery);
  const hot = rotate(tiers.hot, tick, split.hot);
  const warm = rotate(tiers.warm, tick, split.warm);
  const lap = (n: number, per: number) => (per > 0 && n > 0 ? Math.ceil(n / per) : 0);
  return {
    market,
    hot,
    warm,
    tail: Math.max(0, perRun - (market ? 1 : 0) - hot.length - warm.length),
    sizes: { hot: tiers.hot.length, warm: tiers.warm.length, hotLap: lap(tiers.hot.length, split.hot), warmLap: lap(tiers.warm.length, split.warm) },
  };
}
