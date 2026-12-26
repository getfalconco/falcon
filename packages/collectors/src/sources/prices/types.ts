/** The rows of the prices collector: unadjusted daily OHLCV per ticker and session, and detected share splits. */

export type PriceRow = { ticker: string; date: string; open: number; high: number; low: number; close: number; volume: number; source: string };

export type DayBar = { date: string; open: number; high: number; low: number; close: number; volume: number };

export type Split = { ticker: string; date: string; ratio: number; detail: string };

const barOf = (r: PriceRow): DayBar => ({ date: r.date, open: r.open, high: r.high, low: r.low, close: r.close, volume: r.volume });

/** The bars of a run in memory: what earlier runs bought (`previous`) and what this one adds. */
export class PriceBook {
  private byTicker = new Map<string, Map<string, PriceRow>>();

  constructor(previous: Iterable<PriceRow> = []) {
    this.add(previous);
  }

  /** Adds rows (a ticker and session already there is replaced). */
  add(rows: Iterable<PriceRow>): void {
    for (const r of rows) {
      const days = this.byTicker.get(r.ticker) ?? new Map<string, PriceRow>();
      days.set(r.date, r);
      this.byTicker.set(r.ticker, days);
    }
  }

  /** Rows per session date in [from, to] (inclusive), for `tickers`. */
  countByDate(from: string, to: string, tickers: readonly string[]): Map<string, number> {
    const out = new Map<string, number>();
    for (const t of new Set(tickers)) for (const d of this.byTicker.get(t)?.keys() ?? []) if (d >= from && d <= to) out.set(d, (out.get(d) ?? 0) + 1);
    return out;
  }

  /** Bars per ticker in [from, to], oldest first (only `tickers` when given). */
  bars(from: string, to: string, tickers?: readonly string[]): Map<string, DayBar[]> {
    const out = new Map<string, DayBar[]>();
    for (const t of tickers ?? this.byTicker.keys()) {
      const list = [...(this.byTicker.get(t)?.values() ?? [])].filter((r) => r.date >= from && r.date <= to).sort((a, b) => (a.date < b.date ? -1 : 1));
      if (list.length) out.set(t, list.map(barOf));
    }
    return out;
  }

  /** The ticker's newest bar dated before `date`. */
  lastBarBefore(ticker: string, date: string): DayBar | undefined {
    let best: PriceRow | undefined;
    for (const r of this.byTicker.get(ticker)?.values() ?? []) if (r.date < date && (!best || r.date > best.date)) best = r;
    return best && barOf(best);
  }
}
