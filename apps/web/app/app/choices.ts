/** What the four buttons above the chart choose, and what follows from it. No drawing here. */
import { grossExposure, ratio, type AssetType, type Direction, type Holding, type Point, type Portfolio, type Trade } from "./portfolio";

export const TRADE_KINDS = ["Buys", "Sells", "Shorts", "Covers", "Trims"] as const;
export type TradeKind = (typeof TRADE_KINDS)[number];

/** Nothing chosen in a list means everything, or for trades and comparisons nothing extra. */
export type Choices = {
  types: AssetType[];
  directions: Direction[];
  sectors: string[];
  trades: TradeKind[];
  /** Names of benchmarks. */
  compare: string[];
};

export const NO_CHOICES: Choices = { types: [], directions: [], sectors: [], trades: [], compare: [] };
export const NO_FILTERS = { types: [], directions: [], sectors: [] };
export const MOST_COMPARED = 2;

type Asset = { type: AssetType; sector: string; direction: Direction };
type Filters = Pick<Choices, "types" | "directions" | "sectors">;

const allows = <T>(chosen: T[], value: T) => chosen.length === 0 || chosen.includes(value);

export const filtered = ({ types, directions, sectors }: Filters) => types.length + directions.length + sectors.length > 0;

/** Within a list any of the chosen will do; the lists must all agree. */
export const matches = ({ types, directions, sectors }: Filters, { type, sector, direction }: Asset) => allows(types, type) && allows(directions, direction) && allows(sectors, sector);

export const assetOf = ({ type, sector, signal }: Holding | Trade): Asset => ({ type, sector, direction: signal.direction });

const TYPES: AssetType[] = ["Stocks", "ETFs", "Options"];

/** What there is to filter by: types and directions with their open positions, and sectors by weight. Those of closed positions count too. */
export function filterOptions({ holdings, positions, value }: Portfolio) {
  const count = (is: (asset: Asset) => boolean) => ({ exists: holdings.some((h) => is(assetOf(h))), open: holdings.filter((h) => !h.closed && is(assetOf(h))).length });
  const existing = <T extends string>(names: T[], is: (name: T) => (asset: Asset) => boolean) =>
    names.flatMap((name) => {
      const { exists, open } = count(is(name));
      return exists ? [{ name, open }] : [];
    });
  return {
    types: existing(TYPES, (name) => (a) => a.type === name),
    directions: existing<Direction>(["long", "short"], (name) => (a) => a.direction === name),
    sectors: [...new Set(holdings.map((h) => h.sector))]
      .map((name) => ({ name, weight: ratio(grossExposure(positions.filter((p) => p.sector === name)), value) }))
      .sort((a, b) => b.weight - a.weight || a.name.localeCompare(b.name, "en")),
  };
}

/** The choices that newer data still offers. */
export function keepExisting(choices: Choices, portfolio: Portfolio): Choices {
  const { types, directions, sectors } = filterOptions(portfolio);
  const among = <T>(chosen: T[], options: { name: T }[]) => chosen.filter((c) => options.some((o) => o.name === c));
  return {
    ...choices,
    types: among(choices.types, types),
    directions: among(choices.directions, directions),
    sectors: among(choices.sectors, sectors),
    compare: among(choices.compare, portfolio.benchmarks),
  };
}

/** Held at some time between two dates; one closed on the first day had its last trade before that day's close, where a period begins. */
export const heldWithin = ({ opened, closed }: Holding, first: Point, last: Point) => opened <= last.date && (!closed || closed > first.date || (closed === first.date && first.time === "09:30"));

const KINDS: Partial<Record<Trade["action"], TradeKind>> = { Buy: "Buys", Sell: "Sells", Short: "Shorts", Cover: "Covers", Trim: "Trims" };

/** Selling brings money in, also when it opens a short; buying costs it, also when it buys a short back. */
export const bringsMoney = ({ action, signal }: Trade) => action === "Sell" || action === "Short" || (action === "Trim" && signal.direction === "long");

export type Marked = { trade: Trade; index: number };

/** The trades of the chosen kinds at their points on the line. Trades are made at the open: without a point there, at the day's next one. */
export function markedTrades(trades: Trade[], kinds: TradeKind[], points: { date: string; time: string }[]): Marked[] {
  const first = new Map<string, number>();
  // A period begins at a close, after that day's trades.
  points.forEach(({ date, time }, i) => !first.has(date) && (i > 0 || time === "09:30") && first.set(date, i));
  return trades.flatMap((trade) => {
    const index = first.get(trade.date);
    const kind = KINDS[trade.action];
    return index !== undefined && kind && kinds.includes(kind) ? [{ trade, index }] : [];
  });
}

/** Neighbors closer than `room` to the first of their group become one group. `places` run from left to right. */
export function groupNear<T>(items: T[], place: (item: T) => number, room: number): T[][] {
  const groups: T[][] = [];
  for (const item of items) {
    const group = groups[groups.length - 1];
    if (group && place(item) - place(group[0]) < room) group.push(item);
    else groups.push([item]);
  }
  return groups;
}

/** A benchmark's change since the first point, at every point; null where it has no price. Null altogether without a price there or later. */
export function changesOf(values: (number | null)[]): (number | null)[] | null {
  const [start, ...rest] = values;
  return start && rest.some((v) => v !== null) ? values.map((v) => (v === null ? null : v / start - 1)) : null;
}

type Span = { y: number; height: number };

/** Heights for labels as near as possible to the wanted ones, without touching each other, the `taken` ones or the edges. */
export function placeLabels(wanted: Span[], taken: Span[], top: number, bottom: number): number[] {
  const placed = [...taken];
  return wanted.map(({ y, height }) => {
    const free = (at: number) => at - height / 2 >= top && at + height / 2 <= bottom && placed.every((p) => Math.abs(p.y - at) >= (p.height + height) / 2);
    const edges = placed.flatMap((p) => [-1, 1].map((way) => p.y + way * ((p.height + height) / 2 + 1)));
    const at = [y, top + height / 2, bottom - height / 2, ...edges].filter(free).sort((a, b) => Math.abs(a - y) - Math.abs(b - y))[0] ?? y;
    placed.push({ y: at, height });
    return at;
  });
}
