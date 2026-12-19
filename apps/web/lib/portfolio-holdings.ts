import { MAX_STOCKS, TICKER_PATTERN, type PickedStock } from "./onboarding";
import { cleanTicker } from "./portfolio";

/**
 * The member's stored portfolio: accounts and positions from a broker import
 * (SnapTrade), a screenshot or a CSV, as kept in public.portfolio_accounts and
 * public.portfolio_positions (supabase/migrations/20261123_portfolio_holdings.sql).
 * Pure and safe on both sides: types, validation of an import, the screenshot
 * and broker mappings, live valuation, weights and the labels the UI shows.
 *
 * Rules (founder decisions, 2026-11):
 *   - Every kind is kept: stocks, ETFs, funds, ADRs, options, crypto, futures
 *     and anything else. Shorts keep a negative quantity.
 *   - A position is keyed by (account, kind, symbol). `symbol` is the
 *     instrument's own symbol (the OCC symbol for an option, "BTC" for
 *     crypto); `ticker` is the equity ticker (or an option's underlying) used
 *     to match Sightings and the graph, null for crypto, futures and others,
 *     so a coin never collides with a stock of the same letters.
 *   - Only stock-like kinds and options' underlyings feed the ticker list
 *     (`watchlist`). Crypto does not: Sightings and the graph cover listed
 *     US companies only.
 *   - No FX conversion: each position stays in its own currency. Weights use
 *     the largest currency group; positions in other currencies have no weight.
 *   - Nothing is invented: a number is kept only when the source reported it.
 */

export const POSITION_KINDS = ["stock", "etf", "fund", "adr", "option", "crypto", "future", "other"] as const;
export type PositionKind = (typeof POSITION_KINDS)[number];

/** Kinds that are a share of one listed company or fund: they feed the ticker list. */
export const STOCK_LIKE: ReadonlySet<PositionKind> = new Set(["stock", "etf", "fund", "adr"]);

export const IMPORT_SOURCES = ["broker", "screenshot", "csv"] as const;
export type ImportOrigin = (typeof IMPORT_SOURCES)[number];
/** An account's source: an import's, or "paper", the paper account the member creates with a cash balance (lib/paper-account.ts). */
export type AccountSource = ImportOrigin | "paper";

/** Positions kept per member, across accounts (was 30 tickers). */
export const MAX_POSITIONS = 200;
/** Accounts kept per member (broker accounts plus screenshot accounts and "csv"). */
export const MAX_ACCOUNTS = 20;

/**
 * A screenshot account: "screenshot" (the first one, and the one every
 * screenshot went to before 2026-12-19), or "screenshot-" + the broker's key,
 * the account's last 4 and a number when one is needed (screenshotPlacement).
 */
const SCREENSHOT_ID = /^screenshot(-[a-z0-9]{1,24}){0,3}$/;
/** A screenshot account id, "csv", "paper", or "b_" + 24 hex of sha256(user_id:snaptrade_account_id) (lib/portfolio-store.ts). */
export const ACCOUNT_ID = /^(screenshot(-[a-z0-9]{1,24}){0,3}|csv|paper|b_[0-9a-f]{24})$/;

/** Whether an account id is a screenshot account's. */
export function isScreenshotAccount(id: string): boolean {
  return SCREENSHOT_ID.test(id);
}
/** The one paper account a member can have. */
export const PAPER_ACCOUNT_ID = "paper";

export type PortfolioAccount = {
  id: string;
  source: AccountSource;
  name: string | null;
  institution: string | null;
  /** The last 4 characters of the account number, never more. */
  numberLast4: string | null;
  currency: string | null;
  totalValue: number | null;
  cash: number | null;
  buyingPower: number | null;
  /** The broker said it could not return this account's holdings. */
  holdingsUnavailable: boolean;
  asOf: string | null;
  /**
   * The account's all-time gain or loss as the source showed it (negative for a
   * loss), at `asOf`; null when it was not shown. A screenshot that shows no
   * total but a checked gain on every row stores their sum.
   */
  totalGain?: number | null;
};

export type OptionType = "call" | "put";

export type PortfolioPosition = {
  accountId: string;
  kind: PositionKind;
  symbol: string;
  /** Equity ticker, or an option's underlying; null for crypto, futures and others. */
  ticker: string | null;
  name: string;
  /** Units held; negative for a short. Null when the source did not show it. */
  quantity: number | null;
  /** Average cost per share (per share for options too). */
  avgCost: number | null;
  /** Price per share at import time. */
  price: number | null;
  /** Market value at import time. */
  marketValue: number | null;
  /** Unrealised P&L at import time, only when reported (or derived from reported price and cost). */
  unrealizedPnl: number | null;
  currency: string | null;
  optionType: OptionType | null;
  strike: number | null;
  /** YYYY-MM-DD. */
  expiry: string | null;
  multiplier: number | null;
  asOf: string | null;
  /**
   * "mismatch": the screenshot showed a gain whose percent did not agree with
   * value minus gain (costFromGain), so no cost basis or gain was kept and the
   * member is asked for what they paid. Null otherwise.
   */
  costFlag?: "mismatch" | null;
};

export type PortfolioImport = { source: ImportOrigin; accounts: PortfolioAccount[]; positions: PortfolioPosition[] };

/* ------------------------------------------------------------------ numbers and strings */

const LIMIT = { quantity: 1e12, price: 1e9, value: 1e13, strike: 1e7, multiplier: 1e4 };

/** A finite number within ±max, rounded to 8 decimals; null otherwise. Strings like "1,234.5" are read too. */
export function clampNumber(v: unknown, max: number, { min = -max }: { min?: number } = {}): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v.replace(/,/g, "")) : NaN;
  if (!Number.isFinite(n) || n > max || n < min) return null;
  return Math.round(n * 1e8) / 1e8;
}

const nonNegative = (v: unknown, max: number) => clampNumber(v, max, { min: 0 });

function shortText(v: unknown, n: number): string | null {
  if (typeof v !== "string") return null;
  const s = v.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
  return s || null;
}

export function cleanCurrency(v: unknown): string | null {
  const s = typeof v === "string" ? v.trim().toUpperCase() : "";
  return /^[A-Z]{3}$/.test(s) ? s : null;
}

/** YYYY-MM-DD for a real calendar date, else null. */
export function cleanDate(v: unknown): string | null {
  const s = typeof v === "string" ? v.trim().slice(0, 10) : "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(`${s}T00:00:00Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === s ? s : null;
}

/** An ISO timestamp no more than a day ahead of now, else null. */
export function cleanTimestamp(v: unknown, now = Date.now()): string | null {
  if (typeof v !== "string" || v.length > 40) return null;
  const t = Date.parse(v);
  if (!Number.isFinite(t) || t > now + 86_400_000 || t < Date.UTC(2000, 0, 1)) return null;
  return new Date(t).toISOString();
}

/** The last 4 letters or digits of an account number (masking characters dropped). */
export function last4(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.replace(/[^A-Za-z0-9]/g, "");
  return s ? s.slice(-4) : null;
}

/* ------------------------------------------------------------------ symbols */

const OCC = /^([A-Z][A-Z0-9.]{0,5})(\d{2})(\d{2})(\d{2})([CP])(\d{8})$/;
const CRYPTO = /^[A-Z0-9]{1,12}(-[A-Z]{3,5})?$/;
const OTHER = /^[A-Z0-9][A-Z0-9 ./_:-]{0,31}$/;

/** "AAPL  261218C00150000" or "AAPL261218C00150000" to its parts; null when it is not an OCC symbol. */
export function parseOcc(raw: string): { underlying: string; expiry: string; optionType: OptionType; strike: number } | null {
  const m = OCC.exec(raw.replace(/\s+/g, "").toUpperCase());
  if (!m) return null;
  const expiry = cleanDate(`20${m[2]}-${m[3]}-${m[4]}`);
  if (!expiry) return null;
  return { underlying: m[1]!, expiry, optionType: m[5] === "C" ? "call" : "put", strike: Number(m[6]) / 1000 };
}

/** The compact OCC symbol (no padding), e.g. NVDA261218C00150000; null when a field is missing or out of range. */
export function occSymbol(underlying: string, expiry: string, optionType: OptionType, strike: number): string | null {
  const root = underlying.toUpperCase().replace(/[^A-Z0-9.]/g, "");
  const date = cleanDate(expiry);
  if (!/^[A-Z][A-Z0-9.]{0,5}$/.test(root) || !date || !(strike > 0) || strike >= 100_000) return null;
  const k = String(Math.round(strike * 1000)).padStart(8, "0");
  return `${root}${date.slice(2, 4)}${date.slice(5, 7)}${date.slice(8, 10)}${optionType === "call" ? "C" : "P"}${k}`;
}

function cleanCrypto(raw: unknown): string | null {
  const s = typeof raw === "string" ? raw.trim().toUpperCase().replace(/^\$/, "").replace(/\//g, "-").replace(/\s+/g, "") : "";
  return CRYPTO.test(s) ? s : null;
}

function cleanOther(raw: unknown): string | null {
  const s = typeof raw === "string" ? raw.trim().toUpperCase().replace(/\s+/g, " ") : "";
  return OTHER.test(s) ? s : null;
}

/** Pure: a position's equity ticker, if any, as it is matched to Sightings. */
function tickerOf(v: unknown): string | null {
  return typeof v === "string" ? cleanTicker(v) : null;
}

/* ------------------------------------------------------------------ validation */

type Loose = Record<string, unknown>;
const obj = (v: unknown): Loose => (v && typeof v === "object" && !Array.isArray(v) ? (v as Loose) : {});

export function positionKey(p: Pick<PortfolioPosition, "accountId" | "kind" | "symbol">): string {
  return `${p.accountId}|${p.kind}|${p.symbol}`;
}

function sourceOfAccount(id: string): AccountSource {
  return isScreenshotAccount(id) ? "screenshot" : id === "csv" ? "csv" : id === PAPER_ACCOUNT_ID ? "paper" : "broker";
}

/** One account from anywhere (an import, a request body, a database row); null when its id is not ours. */
export function cleanAccount(raw: unknown, now = Date.now()): PortfolioAccount | null {
  const a = obj(raw);
  const id = typeof a.id === "string" && ACCOUNT_ID.test(a.id) ? a.id : null;
  if (!id) return null;
  return {
    id,
    source: sourceOfAccount(id),
    name: shortText(a.name, 80),
    institution: shortText(a.institution, 80),
    numberLast4: last4(a.numberLast4),
    currency: cleanCurrency(a.currency),
    totalValue: clampNumber(a.totalValue, LIMIT.value),
    cash: clampNumber(a.cash, LIMIT.value),
    buyingPower: clampNumber(a.buyingPower, LIMIT.value),
    holdingsUnavailable: a.holdingsUnavailable === true,
    asOf: cleanTimestamp(a.asOf, now),
    totalGain: clampNumber(a.totalGain, LIMIT.value),
  };
}

/** One position; null when its kind or symbol does not hold up. Options need their contract (type, strike, expiry, underlying). */
export function cleanPosition(raw: unknown, now = Date.now()): PortfolioPosition | null {
  const p = obj(raw);
  const accountId = typeof p.accountId === "string" && ACCOUNT_ID.test(p.accountId) ? p.accountId : null;
  const kind = POSITION_KINDS.includes(p.kind as PositionKind) ? (p.kind as PositionKind) : null;
  if (!accountId || !kind) return null;

  let symbol: string | null = null;
  let ticker: string | null = null;
  let optionType: OptionType | null = null;
  let strike: number | null = null;
  let expiry: string | null = null;
  let multiplier: number | null = nonNegative(p.multiplier, LIMIT.multiplier) || null;

  if (STOCK_LIKE.has(kind)) {
    symbol = tickerOf(p.symbol) ?? tickerOf(p.ticker);
    ticker = symbol;
  } else if (kind === "option") {
    const occ = typeof p.symbol === "string" ? parseOcc(p.symbol) : null;
    optionType = p.optionType === "call" || p.optionType === "put" ? p.optionType : occ?.optionType ?? null;
    strike = nonNegative(p.strike, LIMIT.strike) || occ?.strike || null;
    expiry = cleanDate(p.expiry) ?? occ?.expiry ?? null;
    ticker = tickerOf(p.ticker) ?? (occ ? tickerOf(occ.underlying) : null);
    if (!ticker || !optionType || !strike || !expiry) return null;
    symbol = occSymbol(occ?.underlying ?? ticker, expiry, optionType, strike);
  } else if (kind === "crypto") {
    symbol = cleanCrypto(p.symbol);
  } else {
    symbol = cleanOther(p.symbol);
  }
  if (!symbol) return null;
  if (kind !== "option" && kind !== "future") multiplier = null;

  return {
    accountId,
    kind,
    symbol,
    ticker,
    name: shortText(p.name, 120) ?? "",
    quantity: clampNumber(p.quantity, LIMIT.quantity),
    avgCost: nonNegative(p.avgCost, LIMIT.price),
    price: nonNegative(p.price, LIMIT.price),
    marketValue: clampNumber(p.marketValue, LIMIT.value),
    unrealizedPnl: clampNumber(p.unrealizedPnl, LIMIT.value),
    currency: cleanCurrency(p.currency),
    optionType,
    strike,
    expiry,
    multiplier,
    asOf: cleanTimestamp(p.asOf, now),
    costFlag: p.costFlag === "mismatch" ? "mismatch" : null,
  };
}

const sum = (a: number | null, b: number | null) => (a === null || b === null ? null : Math.round((a + b) * 1e8) / 1e8);

/** Two rows of the same (account, kind, symbol): quantities, values and P&L added up, cost averaged by quantity. */
function combine(a: PortfolioPosition, b: PortfolioPosition): PortfolioPosition {
  const quantity = sum(a.quantity, b.quantity);
  const avgCost =
    a.avgCost !== null && b.avgCost !== null && a.quantity !== null && b.quantity !== null && quantity
      ? Math.round(((a.avgCost * a.quantity + b.avgCost * b.quantity) / quantity) * 1e8) / 1e8
      : null;
  return {
    ...a,
    quantity,
    avgCost: avgCost !== null && avgCost >= 0 ? avgCost : null,
    marketValue: sum(a.marketValue, b.marketValue),
    unrealizedPnl: sum(a.unrealizedPnl, b.unrealizedPnl),
    costFlag: a.costFlag ?? b.costFlag ?? null,
  };
}

export type ImportCheck = { ok: true; value: PortfolioImport } | { ok: false; error: string };

/**
 * A whole import, as the client sends it to POST /api/portfolio/holdings or
 * the import routes build it: known source, accounts of that source only,
 * positions on those accounts, one row per (account, kind, symbol), at most
 * MAX_POSITIONS. Rows that do not hold up are dropped, not guessed at.
 */
export function cleanImport(raw: unknown, now = Date.now()): ImportCheck {
  const r = obj(raw);
  const source = IMPORT_SOURCES.includes(r.source as ImportOrigin) ? (r.source as ImportOrigin) : null;
  if (!source) return { ok: false, error: "Unknown import source." };
  if (!Array.isArray(r.accounts) || !Array.isArray(r.positions)) return { ok: false, error: "Send { source, accounts, positions }." };
  if (r.accounts.length > MAX_ACCOUNTS) return { ok: false, error: `At most ${MAX_ACCOUNTS} accounts.` };
  if (r.positions.length > MAX_POSITIONS * 2) return { ok: false, error: `At most ${MAX_POSITIONS} positions.` };

  const accounts = new Map<string, PortfolioAccount>();
  for (const a of r.accounts) {
    const account = cleanAccount(a, now);
    if (account && account.source === source && !accounts.has(account.id)) accounts.set(account.id, account);
  }
  const positions = new Map<string, PortfolioPosition>();
  for (const raw of r.positions) {
    const p = cleanPosition(raw, now);
    if (!p || !accounts.has(p.accountId)) continue;
    const key = positionKey(p);
    const seen = positions.get(key);
    if (seen) positions.set(key, combine(seen, p));
    else if (positions.size < MAX_POSITIONS) positions.set(key, p);
  }
  return { ok: true, value: { source, accounts: Array.from(accounts.values()), positions: Array.from(positions.values()) } };
}

/* ------------------------------------------------------------------ what feeds the ticker list */

/** Tickers an import adds to the ticker list: stock-like kinds and options' underlyings, in order, no crypto. */
export function watchTickers(positions: readonly Pick<PortfolioPosition, "kind" | "ticker">[]): string[] {
  const out = new Set<string>();
  for (const p of positions) {
    if (!p.ticker || !TICKER_PATTERN.test(p.ticker)) continue;
    if (STOCK_LIKE.has(p.kind) || p.kind === "option") out.add(p.ticker);
  }
  return Array.from(out).slice(0, MAX_STOCKS);
}

/**
 * The import routes' `holdings` (kept for the iPhone app): one row per ticker
 * that feeds the list, with shares and value from long stock-like positions
 * only.
 */
export function holdingsOf(imp: Pick<PortfolioImport, "positions">): PickedStock[] {
  const byTicker = new Map<string, PickedStock>();
  for (const ticker of watchTickers(imp.positions)) byTicker.set(ticker, { ticker, name: "" });
  for (const p of imp.positions) {
    const h = p.ticker ? byTicker.get(p.ticker) : undefined;
    if (!h) continue;
    if (STOCK_LIKE.has(p.kind)) {
      if (!h.name && p.name) h.name = p.name;
      if (p.quantity !== null && p.quantity > 0) h.shares = (h.shares ?? 0) + p.quantity;
      if (p.marketValue !== null && p.marketValue > 0) h.value = (h.value ?? 0) + p.marketValue;
    }
  }
  return Array.from(byTicker.values());
}

/* ------------------------------------------------------------------ screenshot */

/** One row of the screenshot reader's structured answer (lib/portfolio-server.ts HOLDINGS_SCHEMA; text fields come as "" when not shown). */
export type ScreenshotRow = {
  ticker: string;
  name: string;
  kind: string;
  shares: number | null;
  value: number | null;
  avg_cost: number | null;
  price: number | null;
  unrealized_pnl: number | null;
  /** The percent shown with unrealized_pnl, as read (normally without its sign). */
  unrealized_pnl_pct?: number | null;
  currency: string | null;
  option_type: string | null;
  strike: number | null;
  expiry: string | null;
  multiplier: number | null;
  underlying: string | null;
};

export type ScreenshotAnswer = {
  is_portfolio: boolean;
  account: {
    name: string | null;
    /** The broker, bank or app named on screen, as read. */
    institution?: string | null;
    /** The account number as shown (often masked); only its last 4 are kept. */
    account_number?: string | null;
    currency: string | null;
    total_value: number | null;
    cash: number | null;
    buying_power: number | null;
    total_gain?: number | null;
  };
  holdings: ScreenshotRow[];
};

const SCREENSHOT_KIND: Record<string, PositionKind> = {
  stock: "stock",
  etf: "etf",
  fund: "fund",
  mutual_fund: "fund",
  adr: "adr",
  option: "option",
  crypto: "crypto",
  future: "future",
  other: "other",
};

/** Digits after the decimal point of a figure as read (532.32 -> 2, 6.5 -> 1), at most 6. */
function decimalsOf(n: number): number {
  const s = String(Math.abs(n));
  if (s.includes("e")) return 6;
  const dot = s.indexOf(".");
  return dot === -1 ? 0 : Math.min(6, s.length - dot - 1);
}

export type CostCheck = { ok: true; cost: number } | { ok: false; reason: "missing" | "mismatch" };

/**
 * Pure: a position's cost basis from what a screenshot shows: its value, its
 * all-time gain in money (negative for a loss) and that gain's percent.
 * cost = value - gain, and gain / cost must give the shown percent within the
 * rounding of the three figures as shown: every figure is taken as rounded to
 * the decimals it was read with (532.32 is anything from 532.315 to 532.325),
 * the percent is worked out at the corners of that box and the shown percent
 * must fall in the range, widened by its own half unit. The percent is
 * compared by size (apps show "-$120.28 (24.15%)"); a percent read with a
 * minus sign must go with a loss. "missing" when a figure is not shown (or the
 * value is not positive: a short or nothing held), "mismatch" when the figures
 * do not agree or leave no positive cost.
 */
export function costFromGain(value: number | null, gain: number | null, pct: number | null): CostCheck {
  if (value === null || gain === null || pct === null || !Number.isFinite(value) || !Number.isFinite(gain) || !Number.isFinite(pct)) return { ok: false, reason: "missing" };
  if (!(value > 0)) return { ok: false, reason: "missing" };
  if (pct < 0 && gain > 0) return { ok: false, reason: "mismatch" };
  const cost = Math.round((value - gain) * 1e8) / 1e8;
  const hv = 0.5 * 10 ** -decimalsOf(value);
  const hg = 0.5 * 10 ** -decimalsOf(gain);
  const hp = 0.5 * 10 ** -decimalsOf(pct);
  if (!(value - hv - (gain + hg) > 0)) return { ok: false, reason: "mismatch" };
  const corners = [
    [gain - hg, value - hv],
    [gain - hg, value + hv],
    [gain + hg, value - hv],
    [gain + hg, value + hv],
  ].map(([g, v]) => (100 * g!) / (v! - g!));
  const lo = Math.min(...corners);
  const hi = Math.max(...corners);
  const sizeLo = lo <= 0 && hi >= 0 ? 0 : Math.min(Math.abs(lo), Math.abs(hi));
  const sizeHi = Math.max(Math.abs(lo), Math.abs(hi));
  const shown = Math.abs(pct);
  const eps = 1e-9;
  return shown >= sizeLo - hp - eps && shown <= sizeHi + hp + eps ? { ok: true, cost } : { ok: false, reason: "mismatch" };
}

/** Kinds whose value is quantity x price (no contract size), so a cost basis can be read from value and gain. */
const COST_FROM_GAIN: ReadonlySet<string> = new Set(["stock", "etf", "fund", "adr", "crypto"]);

export type ScreenshotGains = {
  /** Per reader row, in order: the check, or null for a row it does not apply to (an option, a short, no shares). */
  rows: (CostCheck | null)[];
  /** The account's all-time result to keep: the one shown, else the sum of the rows' gains when every row passed; null otherwise. */
  totalGain: number | null;
  /** A total was shown, every row passed, and their sum is off by more than the rounding: the shown total is kept. */
  totalDisagrees: boolean;
};

/**
 * Pure: the cost basis checks of a screenshot reader's answer (costFromGain
 * per long row of a kind valued without a contract size) and the account's
 * all-time result. The reader only copies figures; every number here is
 * worked out and checked in code.
 */
export function screenshotGains(answer: ScreenshotAnswer): ScreenshotGains {
  const holdings = answer.holdings ?? [];
  const rows = holdings.map((h) => {
    const kind = SCREENSHOT_KIND[String(h.kind ?? "").toLowerCase()] ?? "stock";
    const shares = clampNumber(h.shares, LIMIT.quantity);
    if (!COST_FROM_GAIN.has(kind) || shares === null || !(shares > 0)) return null;
    return costFromGain(clampNumber(h.value, LIMIT.value), clampNumber(h.unrealized_pnl, LIMIT.value), clampNumber(h.unrealized_pnl_pct, 1e6));
  });
  const shown = clampNumber(answer.account?.total_gain, LIMIT.value);
  const allPassed = rows.length > 0 && rows.every((r) => r?.ok === true);
  const sum = allPassed ? Math.round(holdings.reduce((s, h) => s + (clampNumber(h.unrealized_pnl, LIMIT.value) ?? 0), 0) * 100) / 100 : null;
  // Each gain is rounded to the cent on screen: the sum may be off by half a cent per row.
  const totalDisagrees = shown !== null && sum !== null && Math.abs(shown - sum) > 0.005 * (rows.length + 1) + 1e-9;
  return { rows, totalGain: shown ?? sum, totalDisagrees };
}

/**
 * Pure: the reader's answer as an import on one screenshot account (rows
 * without a readable symbol are dropped). Its id is the one a new account
 * from this broker would get (screenshotBaseId); screenshotPlacement moves it
 * onto a stored account when it is the same one. Where a row shows its value
 * and its all-time gain with the percent, and they agree (screenshotGains),
 * the cost basis is kept as value minus gain (average cost = that / shares)
 * with the gain; where they do not agree, neither is kept and the row is
 * flagged "mismatch"; where no gain is shown, only what was shown is kept and
 * the member is asked for what they paid later. The account keeps the
 * all-time result.
 */
export function screenshotImport(answer: ScreenshotAnswer, now = Date.now()): PortfolioImport {
  const asOf = new Date(now).toISOString();
  const a = answer.account ?? ({} as ScreenshotAnswer["account"]);
  const gains = screenshotGains(answer);
  const institution = shortText(a.institution, 80);
  const numberLast4 = last4(a.account_number);
  const id = screenshotBaseId(institution, numberLast4);
  const account: PortfolioAccount = {
    id,
    source: "screenshot",
    name: shortText(a.name, 80),
    institution,
    numberLast4,
    currency: cleanCurrency(a.currency),
    totalValue: clampNumber(a.total_value, LIMIT.value),
    cash: clampNumber(a.cash, LIMIT.value),
    buyingPower: clampNumber(a.buying_power, LIMIT.value),
    holdingsUnavailable: false,
    asOf,
    totalGain: gains.totalGain,
  };
  const rows = (answer.holdings ?? []).map((h, i) => {
    const kind = SCREENSHOT_KIND[String(h.kind ?? "").toLowerCase()] ?? "stock";
    if (/money market|cash sweep/i.test(h.name ?? "")) return null;
    const check = gains.rows[i] ?? null;
    const shares = clampNumber(h.shares, LIMIT.quantity);
    const passed = check?.ok === true && shares !== null && shares > 0 ? check.cost / shares : null;
    const mismatch = check?.ok === false && check.reason === "mismatch";
    return {
      accountId: id,
      kind,
      symbol: h.ticker,
      ticker: kind === "option" ? h.underlying || h.ticker : h.ticker,
      name: h.name,
      quantity: h.shares,
      avgCost: passed ?? (mismatch ? null : h.avg_cost),
      price: h.price,
      marketValue: h.value,
      unrealizedPnl: mismatch ? null : h.unrealized_pnl,
      currency: h.currency || account.currency,
      optionType: typeof h.option_type === "string" ? h.option_type.toLowerCase() : null,
      strike: h.strike,
      expiry: h.expiry,
      multiplier: h.multiplier,
      asOf,
      costFlag: mismatch ? "mismatch" : null,
    };
  });
  const checked = cleanImport({ source: "screenshot", accounts: [account], positions: rows.filter(Boolean) }, now);
  return checked.ok ? checked.value : { source: "screenshot", accounts: [account], positions: [] };
}

/* ------------------------------------------------------------------ which account a screenshot is */

/** Words that say nothing about which broker it is ("Wio Bank" and "Wio" are the same). */
const INSTITUTION_FILLER: ReadonlySet<string> = new Set(["the", "inc", "llc", "ltd", "plc", "corp", "co", "bank", "app"]);

/** Pure: a broker's name as a key to compare and build ids with ("Wio Bank" -> "wio"); null when nothing is left. */
export function institutionKey(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const words = v
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  const kept = words.filter((w) => !INSTITUTION_FILLER.has(w));
  return (kept.length ? kept : words).join("").slice(0, 24) || null;
}

/** Pure: the id a new screenshot account would get: "screenshot-wio-1234", "screenshot-wio", or "screenshot" when the broker was not read. */
export function screenshotBaseId(institution: string | null, numberLast4: string | null): string {
  const key = institutionKey(institution);
  if (!key) return "screenshot";
  const tail = (numberLast4 ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
  return tail ? `screenshot-${key}-${tail}` : `screenshot-${key}`;
}

type PlacedAccount = Pick<PortfolioAccount, "id" | "source" | "name" | "institution" | "numberLast4">;

export type ScreenshotPlacement =
  /** Saved on `id`: a stored account (`existing`) or a new one. */
  | { ask: false; id: string; existing: boolean }
  /** Not sure: the member picks one of `candidates` (stored ids) or a new account, `newId`. */
  | { ask: true; newId: string; candidates: string[] };

/**
 * Pure: which account a read screenshot goes to, given the stored accounts.
 * Ids never change once given, so updating an account never looks like a new
 * one (lib/today/setup-due.ts).
 *   - The broker was read: the stored screenshot account of the same broker
 *     (institutionKey) and the same last 4 when both show one (the one whose
 *     last 4 match exactly first). Else a stored screenshot account without a
 *     broker (one read before brokers were, or with none on screen) whose name
 *     is the broker's. Else, when such accounts without a broker are left,
 *     the member is asked (it may be one of them); else a new account.
 *   - The broker was not read: a new account when there is no screenshot
 *     account yet, else the member is asked.
 * A new account's id is screenshotBaseId, with "-2", "-3" when that is taken.
 */
export function screenshotPlacement(read: Pick<PortfolioAccount, "institution" | "numberLast4">, stored: readonly PlacedAccount[]): ScreenshotPlacement {
  const shots = stored.filter((a) => a.source === "screenshot");
  const taken = new Set(stored.map((a) => a.id));
  const base = screenshotBaseId(read.institution, read.numberLast4);
  let newId = base;
  for (let n = 2; taken.has(newId); n++) newId = `${base}-${n}`;
  if (!shots.length) return { ask: false, id: newId, existing: false };

  const key = institutionKey(read.institution);
  if (!key) return { ask: true, newId, candidates: shots.map((a) => a.id) };
  const last = read.numberLast4?.toLowerCase() ?? null;
  const fits = (a: PlacedAccount) => !last || !a.numberLast4 || a.numberLast4.toLowerCase() === last;
  const one = (list: PlacedAccount[]) => (list.length === 1 ? list[0]! : null);

  const same = shots.filter((a) => institutionKey(a.institution) === key && fits(a));
  const match = one(same) ?? (last ? one(same.filter((a) => a.numberLast4?.toLowerCase() === last)) : null);
  if (match) return { ask: false, id: match.id, existing: true };
  if (same.length) return { ask: true, newId, candidates: same.map((a) => a.id) };

  const unnamed = shots.filter((a) => !institutionKey(a.institution));
  const byName = one(unnamed.filter((a) => institutionKey(a.name) === key && fits(a)));
  if (byName) return { ask: false, id: byName.id, existing: true };
  if (unnamed.length) return { ask: true, newId, candidates: unnamed.map((a) => a.id) };
  return { ask: false, id: newId, existing: false };
}

/** Pure: a screenshot import moved onto account `id` (its one account and every position); unchanged for another source or an id that is not a screenshot account's. */
export function placeImport(imp: PortfolioImport, id: string): PortfolioImport {
  if (imp.source !== "screenshot" || !isScreenshotAccount(id)) return imp;
  return { ...imp, accounts: imp.accounts.slice(0, 1).map((a) => ({ ...a, id })), positions: imp.positions.map((p) => ({ ...p, accountId: id })) };
}

/** One stored account the member can pick for a screenshot: its label and what it holds (a few symbols and the count). */
export type ScreenshotOption = { id: string; label: string; symbols: string[]; positions: number };

/** When the member is asked which account a screenshot is: the stored ones that may be it, and the id a new account gets. */
export type ScreenshotChoice = { newId: string; options: ScreenshotOption[] };

/** Pure: the route's `choice` as the browser reads it; null when absent or unreadable (or with nothing to pick). */
export function cleanScreenshotChoice(raw: unknown): ScreenshotChoice | null {
  const c = obj(raw);
  const newId = typeof c.newId === "string" && isScreenshotAccount(c.newId) ? c.newId : null;
  if (!newId || !Array.isArray(c.options)) return null;
  const options = c.options.flatMap((o): ScreenshotOption[] => {
    const x = obj(o);
    if (typeof x.id !== "string" || !isScreenshotAccount(x.id) || x.id === newId) return [];
    const symbols = Array.isArray(x.symbols) ? x.symbols.map((s) => shortText(s, 32)).filter((s): s is string => s !== null).slice(0, 3) : [];
    const positions = typeof x.positions === "number" && Number.isInteger(x.positions) && x.positions >= 0 ? x.positions : symbols.length;
    return [{ id: x.id, label: shortText(x.label, 120) ?? "Screenshot import", symbols, positions }];
  });
  return options.length ? { newId, options: options.slice(0, MAX_ACCOUNTS) } : null;
}

/** "Wio, Individual ••1234", "Roth IRA", "Screenshot import". */
export function screenshotAccountLabel(a: Pick<PortfolioAccount, "name" | "institution" | "numberLast4">): string {
  const both = a.institution && a.name && institutionKey(a.institution) !== institutionKey(a.name);
  const name = both ? `${a.institution}, ${a.name}` : a.name ?? a.institution ?? "Screenshot import";
  return a.numberLast4 ? `${name} ••${a.numberLast4}` : name;
}

/**
 * Pure: a read screenshot import placed among the stored portfolio
 * (screenshotPlacement). When the member must be asked, the import is on the
 * new account's id (saving it as is never touches a stored account) and
 * `choice` lists the stored accounts it may be (each with its largest
 * positions' symbols).
 */
export function placeScreenshotImport(
  imp: PortfolioImport,
  stored: { accounts: readonly PlacedAccount[]; positions: readonly Pick<PortfolioPosition, "accountId" | "symbol" | "marketValue">[] },
): { import: PortfolioImport; choice: ScreenshotChoice | null } {
  const read = imp.accounts[0];
  if (imp.source !== "screenshot" || !read) return { import: imp, choice: null };
  const placed = screenshotPlacement(read, stored.accounts);
  if (!placed.ask) return { import: placeImport(imp, placed.id), choice: null };
  const options = placed.candidates.map((id): ScreenshotOption => {
    const a = stored.accounts.find((x) => x.id === id)!;
    const held = stored.positions.filter((p) => p.accountId === id).sort((x, y) => Math.abs(y.marketValue ?? 0) - Math.abs(x.marketValue ?? 0));
    return { id, label: screenshotAccountLabel(a), symbols: held.slice(0, 3).map((p) => p.symbol), positions: held.length };
  });
  return { import: placeImport(imp, placed.newId), choice: { newId: placed.newId, options } };
}

/* ------------------------------------------------------------------ broker (SnapTrade) */

/** SnapTrade's instrument.kind to ours; null for cash (balances carry cash). */
export function brokerKind(kind: unknown): PositionKind | null {
  switch (kind) {
    case "stock":
    case "preferred_stock":
      return "stock";
    case "etf":
      return "etf";
    case "mutualfund":
    case "cef":
      return "fund";
    case "adr":
      return "adr";
    case "option":
      return "option";
    case "crypto":
      return "crypto";
    case "future":
    case "future_option":
      return "future";
    case "cash":
      return null;
    default:
      return "other";
  }
}

/**
 * Pure: one SnapTrade AccountPosition (getAllAccountPositions, SDK 13.2.5)
 * as a position on `accountId`, before validation. Unrealised P&L comes from
 * the reported price and cost basis: (price - cost) x units (x multiplier).
 * Cash and cash equivalents are left out: the account's cash balance counts them.
 */
export function brokerPosition(raw: unknown, accountId: string, asOf: string | null): Loose | null {
  const position = obj(raw);
  if (position.cash_equivalent === true) return null;
  const instrument = obj(position.instrument);
  const kind = brokerKind(instrument.kind);
  if (!kind) return null;
  const units = clampNumber(position.units, LIMIT.quantity);
  const price = nonNegative(position.price, LIMIT.price);
  const cost = nonNegative(position.cost_basis, LIMIT.price);
  const multiplier = kind === "option" || kind === "future" ? nonNegative(instrument.multiplier, LIMIT.multiplier) || null : null;
  const m = multiplier ?? 1;
  const underlying = obj(instrument.underlying);
  const symbol = kind === "option" ? instrument.symbol : STOCK_LIKE.has(kind) ? instrument.symbol ?? instrument.raw_symbol : instrument.symbol ?? instrument.raw_symbol;
  return {
    accountId,
    kind,
    symbol,
    ticker: kind === "option" ? underlying.symbol : STOCK_LIKE.has(kind) ? symbol : null,
    name: instrument.description,
    quantity: units,
    avgCost: cost,
    price,
    marketValue: units !== null && price !== null ? units * price * m : null,
    unrealizedPnl: units !== null && price !== null && cost !== null ? (price - cost) * units * m : null,
    currency: position.currency ?? instrument.currency,
    optionType: typeof instrument.option_type === "string" ? instrument.option_type.toLowerCase() : null,
    strike: instrument.strike_price,
    expiry: instrument.expiration_date,
    multiplier,
    asOf,
  };
}

/** Pure: whether a SnapTrade account is skipped (paper trading, or closed / archived). */
export function brokerAccountSkipped(account: { is_paper?: unknown; status?: unknown }): boolean {
  return account.is_paper === true || account.status === "closed" || account.status === "archived";
}

/* ------------------------------------------------------------------ live valuation */

/** A live (or last close) quote for one position, keyed by quoteSymbol. */
export type Quote = {
  price: number;
  /** Change since the previous close, per share. */
  change: number | null;
  changePct: number | null;
  currency: string | null;
  /** Epoch ms of the quote. */
  at: number | null;
  /** "live": Yahoo Finance quote (may be delayed); "close": Falcon's stored daily close. */
  source: "live" | "close";
  /** Market value of the company (or the coin), in `currency`; only on live quotes that carry one. */
  marketCap?: number | null;
  /** Today's volume (units traded); only on live quotes that carry one. */
  volume?: number | null;
  /** The instrument's name as the quote source writes it. */
  name?: string | null;
};

/** The symbol a quote is looked up by: BRK.B as BRK-B, an option by its OCC symbol, crypto as BTC-USD; null for futures and others. */
export function quoteSymbol(p: Pick<PortfolioPosition, "kind" | "symbol" | "ticker" | "currency">): string | null {
  if (STOCK_LIKE.has(p.kind)) {
    const t = p.ticker ?? p.symbol;
    return /^[A-Z]+\.[A-Z]$/.test(t) ? t.replace(".", "-") : t;
  }
  if (p.kind === "option") return p.symbol;
  if (p.kind === "crypto") return p.symbol.includes("-") ? p.symbol : `${p.symbol}-${p.currency ?? "USD"}`;
  return null;
}

/** Contract size used to value a position: an option's multiplier (100 when the source did not give one), a future's, else 1. */
export function contractSize(p: Pick<PortfolioPosition, "kind" | "multiplier">): number {
  if (p.kind === "option") return p.multiplier ?? 100;
  if (p.kind === "future") return p.multiplier ?? 1;
  return 1;
}

export type PriceSource = "live" | "close" | "import";

export type ValuedPosition = PortfolioPosition & {
  key: string;
  /** Price per share used for value: live, else the last stored close, else the import price. */
  lastPrice: number | null;
  priceSource: PriceSource | null;
  quoteAt: number | null;
  /** Current value in the position's currency: quantity x price x contract size. */
  value: number | null;
  dayChange: number | null;
  dayChangePct: number | null;
  unrealized: number | null;
  unrealizedPct: number | null;
  /** Cost basis (absolute), when quantity and average cost are known. */
  cost: number | null;
  /** Percent of the main currency group's gross value; null outside it or without a value. */
  weight: number | null;
  /** The currency group it is weighed in. */
  group: string;
};

export type CurrencyTotal = {
  currency: string;
  value: number;
  /** Sum over positions with a day change; null when none has one. */
  dayChange: number | null;
  unrealized: number | null;
  cost: number | null;
  positions: number;
};

export type PortfolioValuation = {
  positions: ValuedPosition[];
  /** Largest group first. */
  totals: CurrencyTotal[];
  /** The currency weights are measured in; null without any value. */
  weightCurrency: string | null;
};

const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Pure: every position valued with its quote (quotes keyed by quoteSymbol).
 * value = quantity x price x contract size, in the position's own currency;
 * a position without a quantity keeps its import value. Weights are signed
 * (shorts negative) and measured against the gross value (sum of absolute
 * values) of the largest currency group; other currencies have no weight.
 * Unrealised P&L uses the average cost when known, else the reported figure.
 */
export function valuePortfolio(
  positions: readonly PortfolioPosition[],
  quotes: Readonly<Record<string, Quote | undefined>>,
  accounts: readonly Pick<PortfolioAccount, "id" | "currency">[] = [],
): PortfolioValuation {
  const accountCurrency = new Map(accounts.map((a) => [a.id, a.currency]));
  const valued: ValuedPosition[] = positions.map((p) => {
    const sym = quoteSymbol(p);
    const q = sym ? quotes[sym] : undefined;
    const size = contractSize(p);
    const lastPrice = q?.price ?? p.price;
    const priceSource: PriceSource | null = q ? q.source : p.price !== null ? "import" : null;
    const value = p.quantity !== null && lastPrice !== null ? r2(p.quantity * lastPrice * size) : p.quantity === null ? p.marketValue : null;
    const dayChange = p.quantity !== null && q?.change != null ? r2(p.quantity * q.change * size) : null;
    const cost = p.quantity !== null && p.avgCost !== null ? r2(Math.abs(p.quantity * p.avgCost * size)) : null;
    const unrealized =
      p.quantity !== null && p.avgCost !== null && lastPrice !== null ? r2((lastPrice - p.avgCost) * p.quantity * size) : p.unrealizedPnl;
    const unrealizedPct = unrealized !== null && cost ? (unrealized / cost) * 100 : null;
    const group = p.currency ?? accountCurrency.get(p.accountId) ?? q?.currency ?? "USD";
    return {
      ...p,
      key: positionKey(p),
      lastPrice,
      priceSource,
      quoteAt: q?.at ?? null,
      value,
      dayChange,
      dayChangePct: q?.changePct ?? null,
      unrealized,
      unrealizedPct,
      cost,
      weight: null,
      group,
    };
  });

  const groups = new Map<string, CurrencyTotal & { gross: number; hasDay: boolean; hasCost: boolean }>();
  for (const v of valued) {
    const g = groups.get(v.group) ?? { currency: v.group, value: 0, dayChange: 0, unrealized: 0, cost: 0, positions: 0, gross: 0, hasDay: false, hasCost: false };
    g.positions += 1;
    if (v.value !== null) {
      g.value += v.value;
      g.gross += Math.abs(v.value);
    }
    if (v.dayChange !== null) {
      g.dayChange = (g.dayChange ?? 0) + v.dayChange;
      g.hasDay = true;
    }
    if (v.unrealized !== null && v.cost !== null) {
      g.unrealized = (g.unrealized ?? 0) + v.unrealized;
      g.cost = (g.cost ?? 0) + v.cost;
      g.hasCost = true;
    }
    groups.set(v.group, g);
  }
  const ordered = Array.from(groups.values()).sort((a, b) => b.gross - a.gross || a.currency.localeCompare(b.currency));
  const main = ordered[0] && ordered[0].gross > 0 ? ordered[0] : null;
  if (main) {
    for (const v of valued) if (v.group === main.currency && v.value !== null) v.weight = (v.value / main.gross) * 100;
  }
  return {
    positions: valued,
    totals: ordered.map((g) => ({
      currency: g.currency,
      value: r2(g.value),
      dayChange: g.hasDay ? r2(g.dayChange ?? 0) : null,
      unrealized: g.hasCost ? r2(g.unrealized ?? 0) : null,
      cost: g.hasCost ? r2(g.cost ?? 0) : null,
      positions: g.positions,
    })),
    weightCurrency: main?.currency ?? null,
  };
}

/** One line per ticker (or crypto symbol) for Falcon AI: whole-percent weight and gain, never amounts. */
export type AiWeight = { ticker: string; kind: "equity" | "crypto"; weightPct: number | null; unrealisedPct: number | null };

/**
 * Pure: weights and gains per ticker, combined across accounts and kinds (a
 * stock and its options count to the ticker; crypto by its symbol), from live
 * values. Whole percents only; the main currency group gives the weights.
 * Futures and others are left out. Largest weight first.
 */
export function aiWeights(valuation: PortfolioValuation): AiWeight[] {
  const by = new Map<string, { kind: AiWeight["kind"]; weight: number | null; unrealized: number; cost: number; hasCost: boolean }>();
  for (const v of valuation.positions) {
    const key = v.kind === "crypto" ? v.symbol.split("-")[0]! : v.ticker;
    if (!key || v.kind === "future" || v.kind === "other") continue;
    const row = by.get(key) ?? { kind: v.kind === "crypto" ? "crypto" : "equity", weight: null, unrealized: 0, cost: 0, hasCost: false };
    if (v.weight !== null) row.weight = (row.weight ?? 0) + v.weight;
    if (v.unrealized !== null && v.cost) {
      row.unrealized += v.unrealized;
      row.cost += v.cost;
      row.hasCost = true;
    }
    by.set(key, row);
  }
  return Array.from(by, ([ticker, r]) => ({
    ticker,
    kind: r.kind,
    weightPct: r.weight === null ? null : Math.round(r.weight),
    unrealisedPct: r.hasCost && r.cost > 0 ? Math.round((r.unrealized / r.cost) * 100) : null,
  })).sort((a, b) => (b.weightPct ?? -Infinity) - (a.weightPct ?? -Infinity) || a.ticker.localeCompare(b.ticker));
}

/* ------------------------------------------------------------------ labels */

export const KIND_LABEL: Record<PositionKind, string> = {
  stock: "Stock",
  etf: "ETF",
  fund: "Fund",
  adr: "ADR",
  option: "Option",
  crypto: "Crypto",
  future: "Future",
  other: "Other",
};

/** "150", "152.5": a strike without trailing zeros. */
function strikeText(n: number): string {
  return String(Math.round(n * 1000) / 1000);
}

/** "NVDA 150C 2026-12-18" for an option; the symbol otherwise. */
export function contractLabel(p: Pick<PortfolioPosition, "kind" | "symbol" | "ticker" | "optionType" | "strike" | "expiry">): string {
  if (p.kind !== "option" || !p.ticker || !p.strike || !p.optionType || !p.expiry) return p.symbol;
  return `${p.ticker} ${strikeText(p.strike)}${p.optionType === "call" ? "C" : "P"} ${p.expiry}`;
}

/** What a done import says: "Added 12 positions and 2 account balances." */
export function importSummary(imp: Pick<PortfolioImport, "accounts" | "positions">): string {
  const n = imp.positions.length;
  const m = imp.accounts.filter((a) => a.totalValue !== null || a.cash !== null || a.buyingPower !== null).length;
  const positions = n === 1 ? "1 position" : `${n} positions`;
  if (!m) return `Added ${positions}.`;
  return `Added ${positions} and ${m === 1 ? "1 account balance" : `${m} account balances`}.`;
}

/* ------------------------------------------------------------------ benchmark */

/** The benchmark the POSITIONS card compares with. */
export const BENCHMARK = "SPY";

export type Benchmark = { symbol: string; from: string; changePct: number };

/**
 * Pure: when the portfolio started (the paper account's creation, else the
 * earliest import date), as YYYY-MM-DD; null without one or when it is less
 * than a day old (no comparison worth showing).
 */
export function benchmarkStart(dates: readonly (string | null)[], now = Date.now()): string | null {
  const times = dates.map((d) => (d ? Date.parse(d) : NaN)).filter((t) => Number.isFinite(t));
  if (!times.length) return null;
  const first = Math.min(...times);
  if (now - first < 86_400_000) return null;
  return new Date(first).toISOString().slice(0, 10);
}

/**
 * Pure: the benchmark's return from `from` (the first close on or after it)
 * to `end` (a live price) or, without one, the last close; null when there is
 * no close from that day on, or no later price to compare with.
 */
export function benchmarkChange(bars: readonly (readonly [string, number])[], from: string, end: number | null = null): number | null {
  const at = bars.findIndex(([d]) => d >= from);
  if (at === -1) return null;
  const base = bars[at]![1];
  const last = end ?? (at < bars.length - 1 ? bars[bars.length - 1]![1] : null);
  if (!(base > 0) || last === null || !(last > 0)) return null;
  return (last / base - 1) * 100;
}
