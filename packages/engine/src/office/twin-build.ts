/**
 * Falcon's own portfolio: the Twin's candidates and its build round, in code
 * (README "Twin book lifecycle", "Build round"). Pure.
 *
 *   - Candidates: US-listed stocks and funds with stored prices (the largest
 *     companies by market value from data/company-industry.json, a short list
 *     of broad, bond, gold and sector funds, and whatever the book holds),
 *     each with figures code computed: returns over 1, 3, 6 and 12 months,
 *     volatility, the fall from its 52-week high (prices_daily), and market
 *     value, P/E, forward P/E and dividend yield (Yahoo's quote). Every figure
 *     is a fact with an id; the model may cite one in a reason as {F12} and
 *     never writes a digit itself.
 *   - The build: the model picks 5 to 20 names, each with a weight word
 *     (small, standard, core), and a cash word; code turns the words into
 *     target weights, caps one name at 25% and one sector at 40% of the book
 *     (what a cap cuts goes to the other names, else to cash), and sizes the
 *     orders: sells first (names that do not fit, then trims), then buys,
 *     never more than the cash after the sells (no leverage).
 */

import { FactBook } from "../fund/facts.ts";
import type { Bar } from "../fund/data.ts";
import type { Fact } from "../fund/types.ts";
import { TWIN_LIMITS } from "./twin.ts";
import { cleanReason, minTradeNotional, valueTwin, type TwinDropped, type TwinOrder, type TwinSize } from "./twin-plan.ts";
import type { TwinPosition } from "./types.ts";

/* ------------------------------------------------------------------ candidates */

/** Funds every candidate list offers (when they have data): broad markets, bonds, gold, the SPDR sectors and a few themes. */
export const CORE_FUNDS: readonly string[] = [
  "SPY", "QQQ", "IWM", "VTI", "RSP", "VXUS", "EFA", "EEM",
  "TLT", "IEF", "SHY", "BND", "SGOV", "GLD",
  "XLK", "XLF", "XLV", "XLY", "XLP", "XLE", "XLI", "XLB", "XLU", "XLRE", "XLC",
  "SMH", "XBI", "ITA", "SCHD",
];

/** Second share classes left out of the candidates (the other class stays). */
export const SKIP_CLASSES: ReadonlySet<string> = new Set(["GOOG", "BRK-A", "FOX", "NWS", "LEN-B", "HEI-A", "BF-A", "UHAL-B"]);

export type BarMetrics = { r1m: number | null; r3m: number | null; r6m: number | null; r12m: number | null; vol: number | null; fromHigh: number | null; lastDate: string | null; lastClose: number | null };

/**
 * Returns over 21, 63, 126 and 252 sessions (fractions), volatility (the
 * daily returns' standard deviation over the last 63 sessions, annualized),
 * the fall from the highest close of the last 252 sessions. Null where the
 * history is too short. Pure.
 */
export function barMetrics(bars: readonly Bar[]): BarMetrics {
  const closes = bars.map((b) => b.close).filter((c) => c > 0);
  const n = closes.length;
  const last = n ? closes[n - 1]! : null;
  const ret = (k: number) => (n > k && last !== null ? last / closes[n - 1 - k]! - 1 : null);
  let vol: number | null = null;
  if (n > 63) {
    const rs: number[] = [];
    for (let i = n - 63; i < n; i++) rs.push(Math.log(closes[i]! / closes[i - 1]!));
    const m = rs.reduce((s, x) => s + x, 0) / rs.length;
    vol = Math.sqrt(rs.reduce((s, x) => s + (x - m) ** 2, 0) / (rs.length - 1)) * Math.sqrt(252);
  }
  const high = n ? Math.max(...closes.slice(-252)) : null;
  return { r1m: ret(21), r3m: ret(63), r6m: ret(126), r12m: ret(252), vol, fromHigh: high && last ? last / high - 1 : null, lastDate: bars.length ? bars[bars.length - 1]!.date : null, lastClose: last };
}

export type TwinCandidate = {
  ticker: string;
  name: string | null;
  kind: "stock" | "fund";
  sector: string | null;
  capBn: number | null;
  metrics: BarMetrics;
  /** When the bar figures were readable (ISO). */
  barsAsOf: string | null;
  trailingPe: number | null;
  forwardPe: number | null;
  dividendYield: number | null;
  /** Yahoo's 52-week change, only when there are no stored bars for the year. */
  change52w: number | null;
  /** When Yahoo's figures were read (ISO). */
  quoteAsOf: string | null;
  held: boolean;
};

/**
 * The candidates the model reads, each a line with its figures as facts
 * (`F12 12m +35.20%`), added to `facts`. Held names first, then funds and
 * stocks as given. Pure apart from the fact book it fills.
 */
export function candidateLines(cands: readonly TwinCandidate[], facts: FactBook): string[] {
  return cands.map((c) => {
    const parts: string[] = [];
    const add = (what: string, label: string, v: number | null, unit: Fact["unit"], source: string, asOf: string | null) => {
      if (v === null || !Number.isFinite(v) || !asOf) return;
      const id = facts.add(`${c.ticker} ${label}`, v, unit, source, asOf);
      const f = facts.get(id)!;
      parts.push(`${what} ${id}=${fmt(f)}`);
    };
    const bars = "Falcon's daily prices";
    const y = "Yahoo Finance quote";
    add("cap", "market value", c.capBn !== null ? c.capBn * 1e9 : null, "usd", y, c.quoteAsOf);
    add("1m", "one month return", c.metrics.r1m, "ret", bars, c.barsAsOf);
    add("3m", "three month return", c.metrics.r3m, "ret", bars, c.barsAsOf);
    add("6m", "six month return", c.metrics.r6m, "ret", bars, c.barsAsOf);
    add("12m", "twelve month return", c.metrics.r12m, "ret", bars, c.barsAsOf);
    add("52w", "change over 52 weeks", c.change52w, "ret", y, c.quoteAsOf);
    add("vol", "volatility over three months, annualized", c.metrics.vol, "pct", bars, c.barsAsOf);
    add("off high", "distance from its 52 week high", c.metrics.fromHigh, "ret", bars, c.barsAsOf);
    add("P/E", "price to earnings", c.trailingPe, "x", y, c.quoteAsOf);
    add("fwd P/E", "forward price to earnings", c.forwardPe, "x", y, c.quoteAsOf);
    add("yield", "dividend yield", c.dividendYield, "pct", y, c.quoteAsOf);
    const head = `${c.ticker}${c.name ? ` (${c.name})` : ""}, ${c.kind === "fund" ? "fund" : "stock"}, ${c.sector ?? (c.kind === "fund" ? "no single sector" : "sector unknown")}${c.held ? ", held" : ""}`;
    return `- ${head}: ${parts.join(", ") || "no figures"}`;
  });
}

const fmt = (f: Fact) => {
  const v = f.value as number;
  switch (f.unit) {
    case "usd":
      return `${Math.round(v / 1e9)}bn`;
    case "ret":
      return `${v >= 0 ? "+" : ""}${(v * 100).toFixed(1)}%`;
    case "pct":
      return `${(v * 100).toFixed(1)}%`;
    case "x":
      return v.toFixed(1);
    default:
      return String(v);
  }
};

/* ------------------------------------------------------------------ the build's answer */

export const BUILD_WEIGHTS = ["small", "standard", "core"] as const;
export type BuildWeight = (typeof BUILD_WEIGHTS)[number];
export const CASH_WORDS = ["low", "medium", "high"] as const;
export type CashWord = (typeof CASH_WORDS)[number];

/** Units each weight word gets before the caps (core three times a small name). */
export const BUILD_UNITS: Record<BuildWeight, number> = { small: 1, standard: 2, core: 3 };
/** Share of the book each cash word keeps in cash. */
export const CASH_SHARE: Record<CashWord, number> = { low: 0.02, medium: 0.08, high: 0.2 };
/** The size word a build order carries (for the document). */
export const BUILD_SIZE: Record<BuildWeight, TwinSize> = { small: "small", standard: "medium", core: "large" };

export type BuildPick = { ticker: string; weight: BuildWeight; reason: string };
export type BuildAnswer = { view: string | null; cash: CashWord; picks: BuildPick[] };

/** The model's build answer: unknown words dropped (a weight defaults to standard, cash to low), tickers upper case, one pick a ticker. Pure. */
export function parseBuild(json: unknown): BuildAnswer {
  const o = (json ?? {}) as Record<string, unknown>;
  const seen = new Set<string>();
  const picks = (Array.isArray(o.picks) ? o.picks : []).flatMap((x): BuildPick[] => {
    const p = (x ?? {}) as Record<string, unknown>;
    const ticker = typeof p.ticker === "string" ? p.ticker.trim().toUpperCase().replace(/\./g, "-") : "";
    if (!ticker || seen.has(ticker)) return [];
    seen.add(ticker);
    const weight = BUILD_WEIGHTS.find((w) => w === p.weight) ?? "standard";
    return [{ ticker, weight, reason: typeof p.reason === "string" ? p.reason : "" }];
  });
  return { view: typeof o.view === "string" ? o.view.slice(0, 600) : null, cash: CASH_WORDS.find((c) => c === o.cash) ?? "low", picks };
}

export type BuildTarget = { ticker: string; weight: number; word: BuildWeight; reason: string };

/** The caps the build aims under, a little below the limits so a fill's slippage never crosses them. */
const POSITION_AIM = TWIN_LIMITS.maxPositionPct - 0.005;
const SECTOR_AIM = TWIN_LIMITS.maxSectorPct - 0.005;

/**
 * Target weights from the picks: units by word, scaled to the invested share
 * (one minus the cash word's share), then capped (25% a name, 40% a sector,
 * aimed half a point under), what a cap cuts spread over the names still
 * under both caps, and what none can take left in cash. Picks outside
 * `allowed`, with a bad reason, or past the 20th are dropped. Pure.
 */
export function buildTargets(a: BuildAnswer, o: { allowed: ReadonlySet<string>; sectorOf: (t: string) => string | null; facts?: ReadonlySet<string> }): { targets: BuildTarget[]; cash: number; dropped: TwinDropped[] } {
  const dropped: TwinDropped[] = [];
  const kept: (BuildPick & { reason: string })[] = [];
  for (const p of a.picks) {
    const drop = (why: string) => dropped.push({ ticker: p.ticker, action: "build", why });
    if (!o.allowed.has(p.ticker)) drop("not a candidate");
    else if (kept.length >= TWIN_LIMITS.buildMaxNames) drop(`more than ${TWIN_LIMITS.buildMaxNames} names`);
    else {
      const reason = cleanReason(p.reason, o.facts);
      if (!reason) drop("the reason is empty, too long or carries figures that are not facts");
      else kept.push({ ...p, reason });
    }
  }
  const invested = 1 - CASH_SHARE[a.cash];
  const units = kept.reduce((s, p) => s + BUILD_UNITS[p.weight], 0);
  const w = new Map(kept.map((p) => [p.ticker, units > 0 ? (BUILD_UNITS[p.weight] / units) * invested : 0]));
  for (let pass = 0; pass < 50; pass++) {
    let excess = 0;
    const capped = new Set<string>();
    for (const [t, x] of w) {
      if (x > POSITION_AIM) {
        excess += x - POSITION_AIM;
        w.set(t, POSITION_AIM);
      }
      if (w.get(t)! >= POSITION_AIM - 1e-12) capped.add(t);
    }
    const bySector = new Map<string, string[]>();
    for (const t of w.keys()) {
      const s = o.sectorOf(t);
      if (s) bySector.set(s, [...(bySector.get(s) ?? []), t]);
    }
    for (const names of bySector.values()) {
      const sum = names.reduce((s, t) => s + w.get(t)!, 0);
      if (sum > SECTOR_AIM + 1e-12) {
        const k = SECTOR_AIM / sum;
        for (const t of names) {
          excess += w.get(t)! * (1 - k);
          w.set(t, w.get(t)! * k);
        }
      }
      if (names.reduce((s, t) => s + w.get(t)!, 0) >= SECTOR_AIM - 1e-9) for (const t of names) capped.add(t);
    }
    if (excess < 1e-9) break;
    const open = [...w.keys()].filter((t) => !capped.has(t));
    const base = open.reduce((s, t) => s + w.get(t)!, 0);
    if (!open.length || !(base > 0)) break;
    for (const t of open) w.set(t, w.get(t)! + (excess * w.get(t)!) / base);
  }
  const targets = kept.map((p) => ({ ticker: p.ticker, weight: w.get(p.ticker) ?? 0, word: p.weight, reason: p.reason })).filter((t) => t.weight > 0);
  return { targets, cash: Math.max(0, 1 - targets.reduce((s, t) => s + t.weight, 0)), dropped };
}

/** The reason a build gives for selling a name it held that is not in its new portfolio (code's words). */
export const BUILD_EXIT_REASON = "It does not fit the portfolio I built.";

const floor4 = (x: number) => Math.floor(x * 1e4 + 1e-9) / 1e4;

/**
 * The build's orders, from what the book holds to the targets at `prices`:
 * names not in the targets sold in full, names above their target trimmed,
 * then buys toward each target, largest first, scaled down together when the
 * cash after the sells (less a 0.5% margin for the fills) is short. Orders
 * under the smallest trade are left out. Not limited by the daily or weekly
 * trade counts (the build is exempt). Pure.
 */
export function buildOrders(x: { positions: readonly TwinPosition[]; cash: number; prices: ReadonlyMap<string, number>; targets: readonly BuildTarget[] }): { orders: TwinOrder[]; dropped: TwinDropped[] } {
  const dropped: TwinDropped[] = [];
  const val = valueTwin(x.positions, x.cash, x.prices);
  if (val.value === null || !(val.value > 0)) return { orders: [], dropped: [{ ticker: "-", action: "build", why: val.value === null ? `no price for ${val.missing.join(", ")}` : "the book is empty" }] };
  const value = val.value;
  const min = minTradeNotional(value);
  const held = new Map(x.positions.filter((p) => p.shares > 0).map((p) => [p.ticker, p.shares]));
  const target = new Map(x.targets.map((t) => [t.ticker, t]));
  const order = (ticker: string, side: "buy" | "sell", action: TwinOrder["action"], size: TwinSize, n: number, reason: string): TwinOrder => {
    const price = x.prices.get(ticker)!;
    const h = held.get(ticker) ?? 0;
    const after = side === "buy" ? h + n : h - n;
    return { ticker, side, action, size, shares: n, refPrice: price, weightBefore: (h * price) / value, weightAfter: (Math.max(0, after) * price) / value, heldBefore: h > 0, reason, clippedBy: [] };
  };
  const sells: TwinOrder[] = [];
  let cash = x.cash;
  for (const [ticker, n] of [...held].sort(([a], [b]) => a.localeCompare(b))) {
    const price = x.prices.get(ticker)!;
    const t = target.get(ticker);
    if (!t) {
      sells.push(order(ticker, "sell", "exit", "large", n, BUILD_EXIT_REASON));
      cash += n * price;
      continue;
    }
    const over = n * price - t.weight * value;
    if (over >= min) {
      const k = Math.min(n, floor4(over / price));
      if (k > 0) {
        sells.push(order(ticker, "sell", k >= n ? "exit" : "trim", BUILD_SIZE[t.word], k, t.reason));
        cash += k * price;
      }
    }
  }
  const wants = x.targets
    .map((t) => ({ t, price: x.prices.get(t.ticker) ?? 0, want: t.weight * value - (held.get(t.ticker) ?? 0) * (x.prices.get(t.ticker) ?? 0) }))
    .filter((w) => {
      if (!(w.price > 0)) {
        dropped.push({ ticker: w.t.ticker, action: "build", why: "no price" });
        return false;
      }
      return w.want >= min;
    })
    .sort((a, b) => b.t.weight - a.t.weight || a.t.ticker.localeCompare(b.t.ticker));
  const total = wants.reduce((s, w) => s + w.want, 0);
  const budget = Math.max(0, cash * 0.995);
  const k = total > budget ? budget / total : 1;
  const buys: TwinOrder[] = [];
  for (const w of wants) {
    const n = floor4((w.want * k) / w.price);
    if (n * w.price < min) {
      dropped.push({ ticker: w.t.ticker, action: "build", why: k < 1 ? "cut to nothing by the cash" : "smaller than the smallest trade" });
      continue;
    }
    const o = order(w.t.ticker, "buy", "add", BUILD_SIZE[w.t.word], n, w.t.reason);
    if (k < 1) o.clippedBy.push("cash");
    buys.push(o);
  }
  return { orders: [...sells, ...buys], dropped };
}

/** The candidates allowed in a round: every candidate and every held name, with a price. Pure. */
export function tradableSet(cands: readonly Pick<TwinCandidate, "ticker">[], held: readonly string[], prices: ReadonlyMap<string, number>): Set<string> {
  return new Set([...cands.map((c) => c.ticker), ...held].filter((t) => (prices.get(t) ?? 0) > 0));
}

/** Facts a set of reasons cites, from the round's fact book. Pure. */
export function citedFromReasons(reasons: readonly string[], facts: readonly Fact[]): Fact[] {
  const ids = new Set(reasons.flatMap((r) => [...r.matchAll(/\{(F\d+)\}/g)].map((m) => m[1]!)));
  return facts.filter((f) => ids.has(f.id));
}

/**
 * A reason's fact tokens moved to another fact book (the trade document's
 * own): each cited fact is added there and the token takes its new id. Pure
 * apart from the book it fills.
 */
export function remapReason(reason: string, from: readonly Fact[], to: FactBook): string {
  const byId = new Map(from.map((f) => [f.id, f]));
  return reason.replace(/\{(F\d+)\}/g, (m, id: string) => {
    const f = byId.get(id);
    return f ? `{${to.add(f.label, f.value, f.unit, f.source, f.asOf)}}` : m;
  });
}
