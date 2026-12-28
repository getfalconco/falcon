/**
 * What the Portfolio page sends to the browser. The licence of the prices allows nobody to pass them on, so of a stock
 * there is only what a position or a trade was worth: no price and no number of shares, from which one could be worked
 * out. The small line of a stock is a finished drawing, and only the owner gets it (lib/auth/owner.ts).
 */
import type { DailyPrices } from "@/lib/prices/read";
import { lineOf } from "./chart-line";
import type { DayValue } from "./chart-range";
import { computePortfolio, tickersOf } from "./compute";
import type { DemoPortfolio } from "./demo-portfolio";
import { closes, toRows, type Portfolio, type Trade } from "./portfolio";

/** Where a position was opened. */
export type Opening = { id: string; name: string; short: boolean; opened: string; /** Still held. */ open: boolean };

export type Held = {
  id: string;
  ticker: string;
  name: string;
  short: boolean;
  opened: string;
  /** Whole dollars, and the profit also as a share of what was paid, to a tenth of a percent: as they are shown. */
  value: number;
  profit: number;
  share: number;
  /** The day of its last known price, when that is not the last day. */
  staleSince?: string;
  /** An SVG path in LINE_BOX (chart-line.ts). */
  line?: string;
};

export type Logged = Omit<Trade, "price" | "shares" | "type" | "sector">;

export type Overview = {
  value: number;
  lastDay: number;
  cash: number;
  /** Every trading day at its close, oldest first. */
  days: DayValue[];
  openings: Opening[];
  /** The biggest gain first. */
  positions: Held[];
  /** For the owner alone: whether the positions have their small lines. */
  lines: boolean;
  /** The newest first. */
  trades: Logged[];
};

const LINE_DAYS = 90;

const cents = (n: number) => Math.round(n * 100) / 100;
/** By ticker; without any the page has no column for them. */
type Lines = Record<string, string | undefined>;

export function overviewOf(p: Portfolio, lines?: Lines): Overview {
  return {
    value: cents(p.value),
    lastDay: cents(p.dayChange),
    cash: Math.round(p.cash),
    days: closes(p.points).map(({ date, value }) => ({ date, value: cents(value) })),
    openings: p.holdings.map(({ signal, opened, closed }) => ({ id: signal.id, name: signal.company, short: signal.direction === "short", opened, open: closed === undefined })),
    positions: toRows(p)
      .sort((a, b) => b.unrealized - a.unrealized || a.symbol.localeCompare(b.symbol, "en"))
      .map((r) => ({
        id: r.signal!.id,
        ticker: r.symbol,
        name: r.signal!.company,
        short: r.quantity < 0,
        opened: r.opened!,
        value: Math.round(Math.abs(r.marketValue)),
        profit: Math.round(r.unrealized),
        share: Math.round(r.unrealizedPct * 1000) / 1000,
        ...(r.staleSince && { staleSince: r.staleSince }),
        ...(lines?.[r.symbol] && { line: lines[r.symbol] }),
      })),
    lines: lines !== undefined,
    trades: p.trades.map(({ date, action, signal, note, amount, cost, result }) => ({ date, action, signal, note, amount, cost, result })).reverse(),
  };
}

type Read = (tickers: string[], from: string) => Promise<DailyPrices>;

/** `owner`: for nobody else the closes behind the small lines are even read. The page does without them when they do not come. */
export async function loadOverview(demo: DemoPortfolio, read: Read, owner: boolean): Promise<Overview> {
  const portfolio = computePortfolio(demo, await read(tickersOf(demo), demo.startDate));
  const { positions, points } = portfolio;
  if (!owner || positions.length === 0) return overviewOf(portfolio);
  const from = new Date(points[points.length - 1].date);
  from.setUTCDate(from.getUTCDate() - LINE_DAYS);
  const found = await read(positions.map((p) => p.symbol), from.toISOString().slice(0, 10)).catch(() => null);
  // After the last price that counts there may be others, on another scale.
  return overviewOf(portfolio, found ? Object.fromEntries(positions.map((p) => [p.symbol, lineOf((found.prices[p.symbol] ?? []).filter((d) => !p.staleSince || d.date <= p.staleSince).map((d) => d.close))])) : undefined);
}
