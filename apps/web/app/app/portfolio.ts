/** What the Portfolio Overview page needs, as raw numbers, and the sums and formats made from them. */

export type Direction = "long" | "short";
export type AssetType = "Stocks" | "ETFs" | "Options";

/** A view on one stock, and the reason a trade was made. */
export type Signal = {
  id: string;
  ticker: string;
  company: string;
  direction: Direction;
  /** How long to hold, in trading days from the entry: it closes at the open of the day after the last of them. */
  horizonDays: number;
  /** The UTC instant from which the view was fixed, like 2026-11-17T21:05:00Z. */
  lockedAt: string;
  /** Why, in a sentence or two. */
  reason: string;
  /** Where the reason can be checked. A sample trade has none. */
  sourceUrl?: string;
};

export type Trade = {
  date: string;
  action: "Buy" | "Sell" | "Short" | "Cover" | "Trim" | "Skipped";
  signal: Signal;
  type: AssetType;
  /** Empty when a skipped signal was on a stock nothing is known about. */
  sector: string;
  /** Why it closed, was trimmed or was skipped; empty for a new position, whose reason is the signal's. */
  note: string;
  shares: number;
  /** Null for a skipped signal. */
  price: number | null;
  amount: number | null;
  cost: number;
  /** Profit on the shares closed, after costs and borrow fees. Null while nothing was closed. */
  result: number | null;
};

/** The portfolio at one moment: value = cash + longs - shorts. Cash includes what the shorts brought in. */
export type Point = {
  /** The trading day, like 2026-11-17, the time in New York, like 13:30, and the UTC instant. */
  date: string;
  time: string;
  at: string;
  value: number;
  cash: number;
  longs: number;
  shorts: number;
};

export type Position = {
  /** Stocks, unless it says otherwise. */
  type?: AssetType;
  /** Ticker, or the whole contract for an option. */
  symbol: string;
  /** Company name; options have none. */
  name?: string;
  /** Negative for a short position. */
  quantity: number;
  /** Shares per unit: 100 for an option contract, otherwise 1. */
  multiplier?: number;
  entry: number;
  price: number;
  previousClose: number;
  sector: string;
  broker: string;
  /** The signal behind it, and the day it was opened. */
  signal?: Signal;
  opened?: string;
  /** Set when the last day has no price: the date of the last known one, which `price` then is. */
  staleSince?: string;
};

/** A position from the day it was opened, open or closed, and what it has earned. */
export type Holding = {
  signal: Signal;
  type: AssetType;
  sector: string;
  opened: string;
  closed?: string;
  /** Shares when it was opened times the price then. */
  invested: number;
  /** Costs of all its trades so far, and borrow fees. */
  costs: number;
  fees: number;
  /**
   * Profit so far in dollars, with trims, costs and fees, at every point of the portfolio from `from` on: zero at the
   * last point before it was opened, and unchanged after the last entry. All holdings together make the portfolio's own.
   */
  from: number;
  profits: number[];
  /** What its shares were worth at the same points, for a short too; `invested` at the first one. */
  worth: number[];
};

export type Portfolio = {
  /** The connected accounts. */
  accounts: { id: string; name: string }[];
  /** Shown beside the value, like "Virtual money". */
  labels: string[];
  value: number;
  /** The last day's change in dollars. */
  dayChange: number;
  cash: number;
  /** What new positions may cost: cash without the money the shorts brought in. */
  buyingPower: number;
  /** Fractions: 0.05 is 5%. */
  portfolioReturn: number;
  /** The highest close so far, against the start. */
  bestAllTime: number;
  /** The deepest fall from an earlier high, by daily closes. */
  maxDrawdown: number;
  netExposure: number;
  /** Null while there are too few days for one. */
  sharpe: number | null;
  positions: Position[];
  /** Oldest first. The last one of every trading day is its close, and the last of all is `value`. */
  points: Point[];
  /** Oldest first. */
  trades: Trade[];
  /** Everything ever held, in the order it was opened. */
  holdings: Holding[];
  /** What the chart can compare with: a level for every point, or null where there is none. `bySector` is for one stock alone. */
  benchmarks: { name: string; /** Where there is little room. */ short: string; values: (number | null)[]; bySector?: Record<string, (number | null)[]> }[];
  /** What they are made of. */
  benchmarkNote: string;
};

/** Before an account is connected. */
export const EMPTY_PORTFOLIO: Portfolio = {
  accounts: [],
  labels: [],
  value: 0,
  dayChange: 0,
  cash: 0,
  buyingPower: 0,
  portfolioReturn: 0,
  bestAllTime: 0,
  maxDrawdown: 0,
  netExposure: 0,
  sharpe: 0,
  positions: [],
  points: [],
  trades: [],
  holdings: [],
  benchmarks: [],
  benchmarkNote: "",
};

export type Row = Position & {
  marketValue: number;
  today: number;
  todayPct: number;
  unrealized: number;
  unrealizedPct: number;
  /** Share of the portfolio's value. */
  weight: number;
};

/** A share of nothing is zero. */
export const ratio = (part: number, whole: number) => (whole ? part / whole : 0);

export const dayReturn = (p: Portfolio) => ratio(p.dayChange, p.value - p.dayChange);

export const grossExposure = (positions: Position[]) => positions.reduce((sum, p) => sum + Math.abs(p.quantity * (p.multiplier ?? 1) * p.price), 0);

export const grossShare = (p: Portfolio) => ratio(grossExposure(p.positions), p.value);

export function toRows({ positions, value }: Pick<Portfolio, "positions" | "value">): Row[] {
  return positions.map((p) => {
    const units = p.quantity * (p.multiplier ?? 1);
    const marketValue = units * p.price;
    const today = units * (p.price - p.previousClose);
    const unrealized = units * (p.price - p.entry);
    return {
      ...p,
      marketValue,
      today,
      todayPct: ratio(today, Math.abs(units * p.previousClose)),
      unrealized,
      unrealizedPct: ratio(unrealized, Math.abs(units * p.entry)),
      weight: ratio(Math.abs(marketValue), value),
    };
  });
}

export type SortKey = "symbol" | "quantity" | "entry" | "price" | "marketValue" | "today" | "todayPct" | "unrealized" | "weight" | "sector" | "broker";

/** Sorted copy. Equal rows stay in symbol order, whichever way the column runs. */
export function sortRows(rows: Row[], key: SortKey, descending: boolean): Row[] {
  const compare = (a: Row, b: Row) => {
    const x = a[key];
    const y = b[key];
    return typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "en");
  };
  return [...rows].sort((a, b) => (descending ? compare(b, a) : compare(a, b)) || a.symbol.localeCompare(b.symbol, "en"));
}

const format = (n: number, decimals: number, plus: boolean, before: string, after: string) => {
  const digits = Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  // No sign on a number that rounds to zero.
  const sign = !/[1-9]/.test(digits) ? "" : n < 0 ? "-" : plus ? "+" : "";
  return `${sign}${before}${digits}${after}`;
};

/** $1,234.50, -$1,234.50; with plus, +$1,234.50. */
export const money = (n: number, { plus = false, decimals = 2 } = {}) => format(n, decimals, plus, "$", "");

/** Takes a fraction: 0.0428 is 4.28%; with plus, +4.28%. */
export const percent = (n: number, { plus = false } = {}) => format(n * 100, 2, plus, "", "%");

/** 1.25, -1.25. */
export const decimal = (n: number) => format(n, 2, false, "", "");

/** The last point of every trading day. */
export const closes = (points: Point[]) => points.filter((p, i) => p.date !== points[i + 1]?.date);

/** The color of a number, from the text it is shown as: one that reads zero is neither up nor down. */
export const direction = (shown: string) => (!/[1-9]/.test(shown) ? "flat" : shown.startsWith("-") ? "loss" : "gain");

const dateFormat = (locale: string, options: Intl.DateTimeFormatOptions) => {
  const format = new Intl.DateTimeFormat(locale, { timeZone: "UTC", ...options });
  return (date: string) => format.format(new Date(date));
};

/** Nov 17 */
export const shortDate = dateFormat("en-US", { month: "short", day: "numeric" });
/** Nov 17, 2026 */
export const fullDate = dateFormat("en-US", { month: "short", day: "numeric", year: "numeric" });

/** Every time of day on the page is New York's. */
const CLOCK = { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hourCycle: "h23" } as const;
/** Nov 17, 16:05 */
export const shortTime = dateFormat("en-US", { ...CLOCK, month: "short", day: "numeric" });
/** Nov 17, 2026, 16:05 */
export const fullTime = dateFormat("en-US", { ...CLOCK, month: "short", day: "numeric", year: "numeric" });

/** The address if it may become a link: only web pages do. */
export function webAddress(url: string): URL | null {
  try {
    const address = new URL(url);
    return /^https?:$/.test(address.protocol) ? address : null;
  } catch {
    return null;
  }
}
