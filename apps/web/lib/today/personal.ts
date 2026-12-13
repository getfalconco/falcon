/**
 * The holdings section at the top of the Today page, for a reader with a
 * portfolio: three plain sentences, every number from code.
 *
 *   change    the portfolio's move in the last session ("today" while the
 *             market is open) in dollars and percent, beside the S&P 500's
 *   movers    the holdings that moved most, each with the reason from a
 *             classified high or mid impact story about it in that session's
 *             news window when there is one, else the move alone
 *   earnings  holdings reporting in the next 7 days with the typical move in
 *             dollars on the reader's own shares (Falcon's forecast fraction
 *             times the position's value), never a direction
 *
 * The last session is the brief's (./market-session.ts resolveEdition): while
 * the market is open, today so far; before the open, the session before
 * today; after the close, today's; on a weekend or holiday, the last session
 * before it. Its news window runs from the close before it to its close (to
 * now while open): what the session's move reacted to.
 *
 * Positions' moves are the quote's change from the previous regular close
 * (lib/portfolio-holdings.ts valuePortfolio: dayChange), the same session.
 * Crypto trades around the clock, so its 24-hour move is left out of the
 * session's change (its value still counts in the base). The percent is
 * against the account's value before the move (positions plus cash, the main
 * currency), as the Dashboard's Today figure.
 *
 * Rounding: the portfolio's change to the dollar (it is measured); the
 * typical earnings move to the nearest $10 under $1,000, $100 from $1,000 and
 * $1,000 from $100,000 (it is a forecast); percents to one decimal.
 *
 * Pure: no fetch, no clock.
 */

import { addDays, isNyseSession, sessionCloseMs, sessionOpenMs } from "../../../../packages/engine/src/study/abnormal.ts";
import { resolveEdition, weekday } from "./market-session.ts";

export type Tone = "up" | "down";
/** A run of text: `bold` for a ticker, `tone` for a signed value. */
export type Seg = { text: string; bold?: boolean; tone?: Tone; title?: string };
export type PersonalRow = { id: "change" | "movers" | "earnings"; parts: Seg[] };

export type PersonalPosition = {
  ticker: string | null;
  kind: string;
  /** Current value in `currency`. */
  value: number | null;
  /** Change since the previous regular close, in `currency`. */
  dayChange: number | null;
  /** The instrument's own move in percent. */
  dayChangePct: number | null;
  currency: string;
};

/** A classified story whose primary company is `ticker`. */
export type PersonalStory = { ticker: string; impact: "high" | "mid"; eventType: string; headline: string; atMs: number };
export type PersonalEvent = { type: string; ticker: string | null; date: string; details: Record<string, unknown> };

export type PersonalInput = {
  nowMs: number;
  /** The portfolio's main currency (the change is measured in it). */
  currency: string;
  /** Sized positions (empty for a ticker-only list). */
  positions: readonly PersonalPosition[];
  /** Cash in the main currency. */
  cash: number;
  /** The reader's ticker list. */
  tickers: readonly string[];
  /** Stock quotes by ticker: the move of a listed ticker without a sized share position. */
  quotes: Readonly<Record<string, { changePct: number | null } | undefined>>;
  /** The S&P 500's move in the same session, percent; null when unknown. */
  spxChangePct: number | null;
  stories: readonly PersonalStory[];
  /** Earnings calendar events (lib/calendar: details.time, details.expectedMove.expected); null when the calendar did not answer. */
  events: readonly PersonalEvent[] | null;
};

/** Kinds whose value moves with the company's shares. */
export const SHARE_KINDS: ReadonlySet<string> = new Set(["stock", "etf", "fund", "adr"]);
export const MAX_MOVERS = 3;
export const MAX_EARNINGS = 4;
/** Days after today the earnings window reaches (today and the next six: seven days, each weekday once). */
export const EARNINGS_DAYS = 6;
/** A move that rounds to 0.0% is not a mover. */
const MIN_MOVE_PCT = 0.05;

/* ------------------------------------------------------------------ session */

export type LastSession = {
  /** The market is open: the change is today's so far. */
  open: boolean;
  /** The session the change describes (New York date). */
  session: string;
  today: string;
  /** The news window: after the close before the session, up to its close (now while open). */
  fromMs: number;
  toMs: number;
};

function sessionBefore(ymd: string): string {
  let d = addDays(ymd, -1);
  while (!isNyseSession(d)) d = addDays(d, -1);
  return d;
}

/** The last session at an instant, as the brief defines it. Pure. */
export function lastSession(nowMs: number): LastSession {
  const e = resolveEdition(nowMs);
  if (e.edition === "open") return { open: true, session: e.today, today: e.today, fromMs: sessionCloseMs(e.prevSession), toMs: nowMs };
  // Before the open the quotes still show the session before today.
  const session = e.edition === "premarket" ? e.prevSession : e.session;
  return { open: false, session, today: e.today, fromMs: sessionCloseMs(sessionBefore(session)), toMs: sessionCloseMs(session) };
}

/* ------------------------------------------------------------------ formats */

const fin = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** "$1,234" (whole units). Pure. */
export function wholeMoney(v: number, currency: string): string {
  const abs = Math.abs(v);
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: 0, minimumFractionDigits: 0 }).format(abs);
  } catch {
    return `${Math.round(abs).toLocaleString("en-US")} ${currency}`;
  }
}

/** A percent to one decimal, two when one would read 0.0. Unsigned. Pure. */
export function pctText(v: number): string {
  const abs = Math.abs(v);
  return `${abs.toFixed(abs > 0 && abs < 0.05 ? 2 : 1)}%`;
}

/** "+8.7%" / "-22.6%". Pure. */
export function signedPct(v: number): string {
  const s = Math.abs(v).toFixed(1);
  return `${v > 0 && s !== "0.0" ? "+" : v < 0 && s !== "0.0" ? "-" : ""}${s}%`;
}

/**
 * The typical earnings move rounded by size: nearest $10 under $1,000, $100
 * from $1,000, $1,000 from $100,000. Null when it rounds to nothing. Pure.
 */
export function roundMove(v: number): number | null {
  const abs = Math.abs(v);
  const step = abs >= 100_000 ? 1_000 : abs >= 1_000 ? 100 : 10;
  const r = Math.round(abs / step) * step;
  return r > 0 ? r : null;
}

const toneOf = (v: number): Tone | undefined => (v > 0 ? "up" : v < 0 ? "down" : undefined);
const t = (text: string): Seg => ({ text });
const b = (text: string, title?: string): Seg => (title ? { text, bold: true, title } : { text, bold: true });

/* ------------------------------------------------------------------ change */

/** The session's change of the sized portfolio, or null without one. Pure. */
export function sessionChange(input: Pick<PersonalInput, "positions" | "cash" | "currency">): { amount: number; pct: number | null } | null {
  const main = input.positions.filter((p) => p.currency === input.currency);
  const moved = main.filter((p) => p.kind !== "crypto" && fin(p.dayChange));
  if (!moved.length) return null;
  const amount = moved.reduce((s, p) => s + p.dayChange!, 0);
  const total = main.reduce((s, p) => s + (fin(p.value) ? p.value : 0), 0) + (fin(input.cash) ? input.cash : 0);
  const before = total - amount;
  return { amount, pct: before > 0 ? (amount / before) * 100 : null };
}

function changeRow(input: PersonalInput, s: LastSession): PersonalRow | null {
  const c = sessionChange(input);
  if (!c) return null;
  const was = s.open ? "is" : "was";
  const lead = s.open ? "So far today, your portfolio" : `In the last session (${s.session === s.today ? "today" : weekday(s.session)}), your portfolio`;
  const parts: Seg[] = [];
  const shown = Math.round(Math.abs(c.amount));
  if (shown === 0) parts.push(t(`${lead} ${was} flat.`));
  else {
    const value = `${wholeMoney(c.amount, input.currency)}${c.pct !== null ? ` (${pctText(c.pct)})` : ""}`;
    parts.push(t(`${lead} ${was} ${c.amount > 0 ? "up" : "down"} `), { text: value, tone: toneOf(c.amount) }, t("."));
  }
  const spx = input.spxChangePct;
  if (fin(spx)) {
    if (Math.abs(spx) < 0.005) parts.push(t(` The S&P 500 ${was} flat.`));
    else parts.push(t(` The S&P 500 ${was} ${spx > 0 ? "up" : "down"} `), { text: pctText(spx), tone: toneOf(spx) }, t("."));
  }
  return { id: "change", parts };
}

/* ------------------------------------------------------------------ movers */

/** What a classified event type reads as after a move. */
const REASON: Record<string, string> = {
  earnings_result: "earnings news",
  guidance_change: "guidance news",
  m_and_a: "deal news",
  equity_offering_dilution: "share offering news",
  debt_financing: "debt financing news",
  buyback_dividend: "buyback or dividend news",
  executive_change: "leadership change news",
  activist_or_13d: "activist stake news",
  insider_trade: "insider trade news",
  regulatory_or_legal: "regulatory or legal news",
  fda_or_clinical: "FDA or clinical news",
  product_launch: "product launch news",
  contract_win_loss: "contract news",
  supply_chain_disruption: "supply chain news",
  analyst_rating: "analyst rating news",
  macro_policy: "macro policy news",
  geopolitical: "geopolitical news",
  index_change: "index change news",
  bankruptcy_or_going_concern: "bankruptcy risk news",
};

/** "earnings news"; "company news" for other or unknown types. Pure. */
export function reasonText(eventType: string): string {
  return REASON[eventType] ?? "company news";
}

/** The story that explains a ticker's session: in the window, high before mid, then the first (the original event). Pure. */
export function storyFor(ticker: string, stories: readonly PersonalStory[], s: Pick<LastSession, "fromMs" | "toMs">): PersonalStory | null {
  const rank = (x: PersonalStory) => (x.impact === "high" ? 0 : 1);
  return (
    stories
      .filter((x) => x.ticker === ticker && x.atMs > s.fromMs && x.atMs <= s.toMs)
      .sort((a, c) => rank(a) - rank(c) || a.atMs - c.atMs || a.headline.localeCompare(c.headline))[0] ?? null
  );
}

export type Mover = { ticker: string; pct: number; value: number; story: PersonalStory | null };

/**
 * The holdings that moved most: each company once (shares and options count
 * as the stock), by the stock's own move; ties by the larger position, then
 * the ticker. A holding without a price is left out. Pure.
 */
export function topMovers(input: PersonalInput, s: Pick<LastSession, "fromMs" | "toMs">): Mover[] {
  const held = new Map<string, { value: number; pct: number | null }>();
  const add = (ticker: string) => held.get(ticker) ?? { value: 0, pct: null };
  for (const p of input.positions) {
    if (!p.ticker || !(SHARE_KINDS.has(p.kind) || p.kind === "option")) continue;
    const h = add(p.ticker);
    if (SHARE_KINDS.has(p.kind)) {
      if (fin(p.value)) h.value += Math.abs(p.value);
      if (h.pct === null && fin(p.dayChangePct)) h.pct = p.dayChangePct;
    }
    held.set(p.ticker, h);
  }
  for (const tk of input.tickers) held.set(tk, add(tk));
  const out: Mover[] = [];
  for (const [ticker, h] of held) {
    const q = input.quotes[ticker]?.changePct;
    const pct = fin(q) ? q : h.pct;
    if (pct === null || Math.abs(pct) < MIN_MOVE_PCT) continue;
    out.push({ ticker, pct, value: h.value, story: null });
  }
  return out
    .sort((a, c) => Math.abs(c.pct) - Math.abs(a.pct) || c.value - a.value || a.ticker.localeCompare(c.ticker))
    .slice(0, MAX_MOVERS)
    .map((m) => ({ ...m, story: storyFor(m.ticker, input.stories, s) }));
}

function moversRow(input: PersonalInput, s: LastSession): PersonalRow | null {
  const movers = topMovers(input, s);
  if (!movers.length) return null;
  const parts: Seg[] = [t(movers.length === 1 ? "Biggest mover: " : "Biggest movers: ")];
  movers.forEach((m, i) => {
    if (i > 0) parts.push(t(i === movers.length - 1 ? " and " : ", "));
    parts.push(b(m.ticker), t(" "), { text: signedPct(m.pct), tone: toneOf(m.pct) });
    if (m.story) parts.push({ text: ` (${reasonText(m.story.eventType)})`, title: m.story.headline });
  });
  parts.push(t("."));
  return { id: "movers", parts };
}

/* ------------------------------------------------------------------ earnings */

const TIME_ORDER: Record<string, number> = { before_open: 0, during: 1, after_close: 2 };
const TIME_TEXT: Record<string, string> = { before_open: " before open", during: " during the session", after_close: " after close" };
const SHORT_DAY: Record<string, string> = { Monday: "Mon", Tuesday: "Tue", Wednesday: "Wed", Thursday: "Thu", Friday: "Fri", Saturday: "Sat", Sunday: "Sun" };

export type UpcomingEarnings = { ticker: string; date: string; time: string; expected: number | null };

/**
 * Holdings reporting from today through EARNINGS_DAYS later, each once (the
 * first date), in date and time order; a report before today's open is left
 * out once the market has opened (it is out). Pure.
 */
export function upcomingEarnings(input: Pick<PersonalInput, "tickers" | "positions" | "nowMs"> & { events: readonly PersonalEvent[] }, today: string): UpcomingEarnings[] {
  const mine = new Set([...input.tickers, ...input.positions.flatMap((p) => (p.ticker && (SHARE_KINDS.has(p.kind) || p.kind === "option") ? [p.ticker] : []))]);
  const last = addDays(today, EARNINGS_DAYS);
  const opened = isNyseSession(today) && input.nowMs >= sessionOpenMs(today);
  const list = input.events
    .filter((e) => e.type === "earnings" && e.ticker && mine.has(e.ticker) && e.date >= today && e.date <= last)
    .map((e) => {
      const em = e.details.expectedMove as { expected?: unknown } | undefined;
      const expected = fin(em?.expected) && em.expected > 0 ? em.expected : null;
      return { ticker: e.ticker!, date: e.date, time: typeof e.details.time === "string" ? e.details.time : "unknown", expected };
    })
    .filter((e) => !(e.date === today && e.time === "before_open" && opened))
    .sort((a, c) => a.date.localeCompare(c.date) || (TIME_ORDER[a.time] ?? 3) - (TIME_ORDER[c.time] ?? 3) || a.ticker.localeCompare(c.ticker));
  const seen = new Set<string>();
  return list.filter((e) => !seen.has(e.ticker) && (seen.add(e.ticker), true));
}

/** The reader's shares of a company by currency, the largest currency's value. Pure. */
function heldValue(positions: readonly PersonalPosition[], ticker: string): { value: number; currency: string } | null {
  const by = new Map<string, number>();
  for (const p of positions) if (p.ticker === ticker && SHARE_KINDS.has(p.kind) && fin(p.value)) by.set(p.currency, (by.get(p.currency) ?? 0) + Math.abs(p.value));
  const top = [...by.entries()].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))[0];
  return top && top[1] > 0 ? { value: top[1], currency: top[0] } : null;
}

const ROUNDING_NOTE = "Falcon's forecast move times your position, rounded to the nearest $10 under $1,000 and $100 above.";

function earningsRow(input: PersonalInput, today: string): PersonalRow | null {
  // Without the calendar nothing is said: "none report" would be a guess.
  if (!input.events) return null;
  const list = upcomingEarnings({ ...input, events: input.events }, today);
  if (!list.length) return { id: "earnings", parts: [t("None of your holdings report earnings in the next 7 days.")] };
  const parts: Seg[] = [t("Earnings in the next 7 days: ")];
  list.slice(0, MAX_EARNINGS).forEach((e, i) => {
    if (i > 0) parts.push(t("; "));
    const day = e.date === today ? "today" : SHORT_DAY[weekday(e.date)]!;
    parts.push(b(e.ticker), t(` ${day}${TIME_TEXT[e.time] ?? ""}`));
    if (e.expected === null) {
      parts.push(t(", no forecast yet"));
      return;
    }
    const held = heldValue(input.positions, e.ticker);
    if (!held) {
      parts.push(t(", typical move about "), { text: `±${(e.expected * 100).toFixed(1)}%` });
      return;
    }
    const r = roundMove(held.value * e.expected);
    if (r === null) parts.push(t(", typical move under "), { text: wholeMoney(10, held.currency), title: ROUNDING_NOTE });
    else parts.push(t(", typical move about "), { text: `±${wholeMoney(r, held.currency)}`, title: ROUNDING_NOTE });
  });
  const more = list.length - MAX_EARNINGS;
  parts.push(t(more > 0 ? `; and ${more} more.` : "."));
  return { id: "earnings", parts };
}

/* ------------------------------------------------------------------ section */

export type PersonalSection = { session: LastSession; rows: PersonalRow[] };

/** The section's sentences, in order; rows without data are left out. Pure. */
export function personalSection(input: PersonalInput): PersonalSection {
  const s = lastSession(input.nowMs);
  const rows = [changeRow(input, s), moversRow(input, s), earningsRow(input, s.today)].filter((r): r is PersonalRow => r !== null);
  return { session: s, rows };
}

/** The plain text of a row (tests and screen readers). Pure. */
export function rowText(row: PersonalRow): string {
  return row.parts.map((p) => p.text).join("");
}
