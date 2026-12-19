/**
 * The Today page's Daily summary for one member: their own portfolio, in
 * this order (the member's spec):
 *
 *   1. perf      how the portfolio did (the last session, or the week on
 *                weekends and holidays) against the member's benchmark, in
 *                percent and in money, in their currency
 *   2. holdings  every priced holding is considered; those with a notable
 *                move (for that holding's own usual move, see moveCheck),
 *                a notable single day inside the week, most of the
 *                portfolio's move, or material news get a line, biggest
 *                impact on the portfolio first (|weight x move|), at most
 *                MAX_HOLDINGS: what happened, in percent and money, and what
 *                the news was when it plausibly explains the move ("no clear
 *                reason" when nothing does). The weight is said only when it
 *                is notable (weightNote). The rest share one line ("Nothing
 *                notable in MP and XAR.")
 *   3. next      what is scheduled for the holdings in the next 7 days
 *                (earnings with the move traders are pricing, lock-ups,
 *                index changes); one line when nothing is
 *   4. context   the whole market's move, only when it explains holdings
 *                that moved without company news; one line at most
 *
 * When no holding moved or had news, one plain line says so. The Today
 * page's portfolio chips come from the same facts (summaryChips).
 *
 * Numbers come from code; a model only writes words. Every number, and every
 * comparison or direction ("rose", "while similar companies fell", "profit
 * beat what analysts expected"), is a {placeholder} whose text code writes in
 * the member's language with its source and time. The model gets those texts
 * with numbers masked (amounts too: no account value reaches it), writes
 * sentences with the placeholders, and code fills them. A section whose text
 * has a digit, a number word, an unknown or a missing placeholder, a
 * direction word of its own, advice, jargon (unless "Explain finance terms"
 * is on), a copy problem, or that leaves out what the news was, is replaced
 * by its code template. So the model can never put a number on the page.
 *
 * The model's wording is kept (./portfolio-summary-server.ts) and filled with
 * fresh numbers on every load while each section's shape (its placeholders
 * and their words with digits stripped) is unchanged: one paid build per
 * trading day, another only when the shape or the holdings change.
 *
 * Pure: no fetch, no clock, no model.
 */

import { sessionCloseMs } from "../../../../packages/engine/src/study/abnormal.ts";
import { cleanCopy, copyProblems } from "../news/process/types.ts";
import { maskNumbers, templateProblems, type ProcessedStory } from "./brief.ts";
import { epsPair, moveReason, revenuePair } from "./brief-events.ts";
import { resolveEdition, weekday, type Edition } from "./market-session.ts";

/** psum-v2: money next to percents, the news itself, notable moves by each holding's own volatility, weight only when notable, the rest in one line. */
export const SUMMARY_PROMPT_VERSION = "psum-v2";
export const MAX_HOLDINGS = 4;
export const MAX_NEXT = 4;
/** Days after today the "what's coming" window reaches. */
export const NEXT_DAYS = 7;
/** Without a usual move (no price history), a holding's move is notable from this size (fractions), per period. */
export const MOVE_MIN = { day: 0.02, week: 0.04 } as const;
/** The portfolio's move must be at least this for one holding to "carry" it (fractions), per period. */
export const PULL_MIN = { day: 0.003, week: 0.005 } as const;
/**
 * A move is notable for its own holding when it is at least NOTABLE_Z of its
 * usual moves over the period (daily volatility before the period times the
 * square root of the sessions in it) and at least NOTABLE_FLOOR; or at least
 * BIG_MOVE whatever its usual move.
 */
export const NOTABLE_Z = 1.25;
export const NOTABLE_FLOOR = { day: 0.01, week: 0.02 } as const;
export const BIG_MOVE = { day: 0.05, week: 0.1 } as const;
/** One session inside a week is notable on its own from BIG_DAY, or from DAY_FLOOR when it is at least DAY_Z daily moves. */
export const BIG_DAY = 0.05;
export const DAY_FLOOR = 0.02;
export const DAY_Z = 2;
/** The weight is worth saying when the largest holding is at least this share, or this many times the next one. */
export const BIG_WEIGHT = 0.35;
export const BIG_WEIGHT_RATIO = 1.5;
/** A holding under this share that carried the portfolio's move is called a small part of it. */
export const SMALL_WEIGHT = 0.05;
/** A story's measured reaction must be at least this (fraction, against its sector fund) and the same way as the move to explain it. */
export const REACTION_MIN = 0.005;
/** The market's move that can explain holdings without news (fractions). */
export const MARKET_MIN = { day: 0.01, week: 0.02 } as const;
/** Portfolio against benchmark closer than this (fraction) reads as level. */
export const LEVEL_GAP = 0.001;
/** The share of the portfolio that must be priced for the portfolio line. */
export const MIN_COVERAGE = 0.5;

/* ================================================================== setup */

export type Lang = "en" | "tr";
export type Currency = "USD" | "TRY";
export type BenchmarkKey = "sp500" | "bist100" | "gold" | "try_inflation" | "usd_cash";
export type SummarySetup = { benchmark: BenchmarkKey; currency: Currency; explainTerms: boolean; language: Lang };

export const DEFAULT_SETUP: SummarySetup = { benchmark: "sp500", currency: "USD", explainTerms: false, language: "en" };
const BENCHMARKS: readonly BenchmarkKey[] = ["sp500", "bist100", "gold", "try_inflation", "usd_cash"];

/** The member's settings from user_metadata.analyst_setup_v1 (AnalystSetupV1), defaults for what is missing. Pure. */
export function setupOf(raw: unknown): { setup: SummarySetup; saved: boolean } {
  const s = raw && typeof raw === "object" ? (raw as { investing?: Record<string, unknown>; watching?: Record<string, unknown>; notes?: Record<string, unknown> }) : null;
  if (!s) return { setup: DEFAULT_SETUP, saved: false };
  const b = s.investing?.benchmark;
  const c = s.investing?.currency;
  const l = s.notes?.language;
  return {
    setup: {
      benchmark: BENCHMARKS.includes(b as BenchmarkKey) ? (b as BenchmarkKey) : DEFAULT_SETUP.benchmark,
      currency: c === "TRY" ? "TRY" : "USD",
      explainTerms: s.watching?.explainTerms === true,
      language: l === "tr" ? "tr" : "en",
    },
    saved: true,
  };
}

/* ================================================================== symbols */

/** Each benchmark's Yahoo symbol and quote currency; none for inflation (no series) and USD cash (no price move in dollars). */
export const BENCH: Record<BenchmarkKey, { symbol: string | null; currency: Currency }> = {
  sp500: { symbol: "^GSPC", currency: "USD" },
  bist100: { symbol: "XU100.IS", currency: "TRY" },
  gold: { symbol: "GC=F", currency: "USD" },
  usd_cash: { symbol: null, currency: "USD" },
  try_inflation: { symbol: null, currency: "TRY" },
};
/** USD/TRY: lira per dollar. */
export const FX_SYMBOL = "TRY=X";
export const MARKET_SYMBOL = "^GSPC";

/** The Yahoo symbol of a ticker: BRK-B for BRK.B. Pure. */
export const ySym = (ticker: string) => ticker.toUpperCase().replace(/\./g, "-");

/* ================================================================== period */

export type Period = {
  kind: "day" | "week";
  edition: Edition;
  /** The market is open: the day so far. */
  open: boolean;
  /** The session the move ends at, and the session whose close it starts from (New York dates). */
  session: string;
  base: string;
  today: string;
  /** Changes once per trading day (weekends and holidays: once per break). */
  dayKey: string;
  /** News of the period: after the base session's close. */
  fromMs: number;
};

/** The period at an instant (the shared brief's editions). Pure. */
export function periodOf(nowMs: number): Period {
  const e = resolveEdition(nowMs);
  if (e.edition === "weekend" || e.edition === "holiday") return { kind: "week", edition: e.edition, open: false, session: e.session, base: e.prevSession, today: e.today, dayKey: e.key, fromMs: sessionCloseMs(e.prevSession) };
  if (e.edition === "premarket") {
    // Before the open the last session is yesterday's: its move from the close before it.
    const prior = resolveEdition(sessionCloseMs(e.prevSession) - 60_000).prevSession;
    return { kind: "day", edition: e.edition, open: false, session: e.prevSession, base: prior, today: e.today, dayKey: `day:${e.today}`, fromMs: sessionCloseMs(prior) };
  }
  return { kind: "day", edition: e.edition, open: e.edition === "open", session: e.today, base: e.prevSession, today: e.today, dayKey: `day:${e.today}`, fromMs: sessionCloseMs(e.prevSession) };
}

/* ================================================================== inputs */

export type SummaryHolding = { ticker: string; name: string | null; kind: string; value: number; currency: string };
/**
 * A symbol's move over the period: the close it starts from, the price it
 * ends at, and where that came from. For holdings also its usual daily move
 * (the standard deviation of daily returns over the sessions before the
 * period) and, from daily closes, each session's move inside the period.
 */
export type PriceMove = { start: number; end: number; endMs: number; source: string; vol?: number | null; days?: { date: string; r: number }[] };
export type CalendarRow = { type: string; ticker: string | null; title: string; date: string; details: Record<string, unknown> };

/** A processed story with its analysis' summary (the first sentence stands in for the brief's line when an older analysis has none). */
export type HoldingStory = ProcessedStory & { summary?: string | null };

export type SummaryInputs = {
  nowMs: number;
  period: Period;
  setup: SummarySetup;
  holdings: readonly SummaryHolding[];
  /** By Yahoo symbol: holdings, their sector funds, the benchmark, USD/TRY and the S&P 500. */
  moves: Readonly<Record<string, PriceMove | undefined>>;
  /** Sector fund per ticker (the analyses' own benchmark, lib/news/process/sector-etf.ts). */
  etfOf: Readonly<Record<string, string>>;
  /** Processed stories (news_processing) whose primary company is a holding, from the period's start. */
  stories: readonly HoldingStory[];
  /** Calendar rows for the holdings from today to NEXT_DAYS ahead. */
  calendar: readonly CalendarRow[] | null;
  /** The member's reasons for holding a name (user_metadata.analyst_theses_v1), by ticker. */
  theses?: Readonly<Record<string, string>>;
};

/* ================================================================== formats */

const DAYS_TR: Record<string, string> = { Monday: "Pazartesi", Tuesday: "Salı", Wednesday: "Çarşamba", Thursday: "Perşembe", Friday: "Cuma", Saturday: "Cumartesi", Sunday: "Pazar" };
const fin = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** "2.1%" / "%2,1" (unsigned, a fraction in). Pure. */
export function pct(fraction: number, lang: Lang, decimals = 1): string {
  const s = Math.abs(fraction * 100).toFixed(decimals);
  return lang === "tr" ? `%${s.replace(".", ",")}` : `${s}%`;
}

/** An amount of money, unsigned (the verb carries the direction): "$27", "$4.50", "₺1.150", "TRY 1,150". Pure. */
export function money(amount: number, currency: Currency, lang: Lang): string {
  const a = Math.abs(amount);
  const d = a < 10 ? 2 : 0;
  return new Intl.NumberFormat(lang === "tr" ? "tr-TR" : "en-US", { style: "currency", currency, minimumFractionDigits: d, maximumFractionDigits: d }).format(a);
}

/**
 * A move as a verb phrase, with the money it made or lost when given:
 * "rose 2.1% ($27)", "fell 0.4%", "was flat" / "%2,1 ($27) yükseldi",
 * "yatay kaldı". Pure.
 */
export function moveText(fraction: number, lang: Lang, amount?: { value: number; currency: Currency }): string {
  if (Math.abs(fraction) < 0.0005) return lang === "tr" ? "yatay kaldı" : "was flat";
  const m = amount && Math.abs(amount.value) >= 0.005 ? ` (${money(amount.value, amount.currency, lang)})` : "";
  if (lang === "tr") return `${pct(fraction, lang)}${m} ${fraction > 0 ? "yükseldi" : "düştü"}`;
  return `${fraction > 0 ? "rose" : "fell"} ${pct(fraction, lang)}${m}`;
}

/** "around 8%" style: whole percents from 3%, one decimal below. Pure. */
export const roughPct = (fraction: number, lang: Lang) => pct(fraction, lang, Math.abs(fraction) >= 0.03 ? 0 : 1);

const toneOf = (v: number): "up" | "down" | undefined => (Math.abs(v) < 0.0005 ? undefined : v > 0 ? "up" : "down");

const monthDay = (ymd: string, lang: Lang) => new Intl.DateTimeFormat(lang === "tr" ? "tr-TR" : "en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${ymd}T12:00:00Z`));
const clock = (ms: number) => `${new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(ms)} ET`;

/** The period in words: "so far today", "today", "yesterday", "on Friday", "this week". Pure. */
export function periodWords(p: Period, lang: Lang): string {
  if (p.kind === "week") return lang === "tr" ? "bu hafta" : "this week";
  if (p.open) return lang === "tr" ? "bugün şu ana kadar" : "so far today";
  if (p.session === p.today) return lang === "tr" ? "bugün" : "today";
  const day = weekday(p.session);
  const yesterday = new Date(Date.parse(`${p.today}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10) === p.session;
  if (lang === "tr") return yesterday ? "dün" : `${DAYS_TR[day]} günü`;
  return yesterday ? "yesterday" : `on ${day}`;
}

/** A source line for a move: "Yahoo Finance daily closes for NVDA, Dec 11 to Dec 18". Pure. */
export function moveSource(symbol: string, m: PriceMove, p: Period, lang: Lang): string {
  const what = m.source.startsWith("quote") ? `Yahoo Finance quote for ${symbol} at ${clock(m.endMs)} against the previous close` : `Yahoo Finance daily closes for ${symbol}, ${monthDay(p.base, lang)} to ${monthDay(p.session, lang)}`;
  return what;
}

/* ================================================================== computations */

/** A return in one currency moved into another, given USD/TRY's change over the same time; null when it cannot be. Pure. */
export function inCurrency(r: number, from: string, to: Currency, fx: number | null): number | null {
  if (from === to) return r;
  if (fx === null) return null;
  if (from === "USD" && to === "TRY") return (1 + r) * (1 + fx) - 1;
  if (from === "TRY" && to === "USD") return (1 + r) / (1 + fx) - 1;
  return null;
}

const ret = (m: PriceMove | undefined) => (m && m.start > 0 && m.end > 0 ? m.end / m.start - 1 : null);

export type PricedHolding = {
  ticker: string;
  name: string | null;
  kind: string;
  /** Current value in the member's currency. */
  value: number;
  /** Share of the priced portfolio's current value. */
  weight: number;
  /** The stock's own move in its own currency. */
  move: number;
  /** Its move in the member's currency. */
  moveCcy: number;
  /** Its pull on the portfolio's move (start weight x move in the member's currency). */
  pull: number;
  /** Money it made or lost over the period in the member's currency (current value minus its value at the start). */
  gain: number;
  symbol: string;
};

/** The portfolio's move; `gain` is the money made or lost by the priced stocks and funds, in the member's currency. */
export type PortfolioMove = { r: number; gain: number; covered: number; priced: PricedHolding[]; endMs: number; fx: number | null };

/**
 * The stocks and funds' move over the period in the member's currency,
 * weighted by their value at the period's start (current value over one plus
 * the move); the share of current value that could be priced. Options,
 * crypto and cash are left out. Null when nothing is priced. Pure.
 */
export function portfolioMove(inputs: Pick<SummaryInputs, "holdings" | "moves" | "setup">): PortfolioMove | null {
  const cur = inputs.setup.currency;
  const fxMove = inputs.moves[FX_SYMBOL];
  const fx = ret(fxMove);
  const rate = (from: string): number | null => (from === cur ? 1 : !fxMove ? null : from === "USD" && cur === "TRY" ? fxMove.end : from === "TRY" && cur === "USD" ? 1 / fxMove.end : null);
  const by = new Map<string, { ticker: string; name: string | null; kind: string; value: number; currency: string }>();
  for (const h of inputs.holdings) {
    if (!(h.value > 0) || !["stock", "etf", "fund", "adr"].includes(h.kind)) continue;
    const k = `${h.ticker}|${h.currency}`;
    const row = by.get(k) ?? { ticker: h.ticker, name: h.name, kind: h.kind, value: 0, currency: h.currency };
    row.value += h.value;
    by.set(k, row);
  }
  let total = 0;
  const rows: (Omit<PricedHolding, "weight" | "pull" | "gain"> & { start: number })[] = [];
  let endMs = 0;
  for (const h of by.values()) {
    const r8 = rate(h.currency);
    if (r8 === null) continue;
    const value = h.value * r8;
    total += value;
    const sym = ySym(h.ticker);
    const m = inputs.moves[sym];
    const move = ret(m);
    if (move === null) continue;
    const moveCcy = inCurrency(move, h.currency, cur, fx);
    if (moveCcy === null) continue;
    endMs = Math.max(endMs, m!.endMs);
    rows.push({ ticker: h.ticker, name: h.name, kind: h.kind, value, move, moveCcy, symbol: sym, start: value / (1 + moveCcy) });
  }
  if (!rows.length || total <= 0) return null;
  const startTotal = rows.reduce((s, x) => s + x.start, 0);
  const pricedValue = rows.reduce((s, x) => s + x.value, 0);
  const priced = rows
    .map(({ start, ...x }) => ({ ...x, weight: x.value / pricedValue, pull: (start / startTotal) * x.moveCcy, gain: x.value - start }))
    .sort((a, b) => b.value - a.value || a.ticker.localeCompare(b.ticker));
  return { r: priced.reduce((s, x) => s + x.pull, 0), gain: pricedValue - startTotal, covered: pricedValue / total, priced, endMs, fx };
}

/** The benchmark's move in the member's currency; null without a series (inflation in TRY) or without USD/TRY. Pure. */
export function benchmarkMove(inputs: Pick<SummaryInputs, "moves" | "setup">): { r: number; symbol: string | null } | null {
  const { benchmark, currency } = inputs.setup;
  const fx = ret(inputs.moves[FX_SYMBOL]);
  if (benchmark === "usd_cash") return currency === "USD" ? { r: 0, symbol: null } : fx === null ? null : { r: fx, symbol: FX_SYMBOL };
  const b = BENCH[benchmark];
  if (!b.symbol) return null;
  const r = ret(inputs.moves[b.symbol]);
  if (r === null) return null;
  const inCcy = inCurrency(r, b.currency, currency, fx);
  return inCcy === null ? null : { r: inCcy, symbol: b.symbol };
}

/* ---- stories */

export type StoryNote = {
  storyId: string;
  eventType: string;
  headline: string;
  /** The analysis' first line (model text; masked before a model reads it, never shown). */
  note: string | null;
  impact: string | null;
  profit: "above" | "below" | "in_line" | null;
  sales: "above" | "below" | "in_line" | null;
  /** A forecast against what analysts expected, when the verified facts give one. */
  outlook: "above" | "below" | null;
  /** The stock's measured reaction to the story (its move against its sector fund at processing); null when not measured. */
  reaction: number | null;
  /** What the news was, in the analysis' own words: one sentence, no end stop (the brief's line, else the summary's first sentence); null when none fits. */
  news: string | null;
};

/** A line that reports the stock's own price move (its numbers would clash with the period's move) or the analysis' market timing. */
const PRICE_TALK = /\b(?:shares|stock)\b[^.]*\b(?:rose|fell|slid|slipped|jumped|dropped|gained|climbed|surged|plunged|tumbled|rallied|sank|soared|sold off)\b|\b(?:investors|traders)\s+(?:sold|bought)\b|\bafter (?:hours|the bell)\b|\bpre-?market\b/i;
/** Finance shorthand a reader may not know; such a line is not shown (the summary never defines terms inside the analysis' words). */
const NEWS_JARGON = /\b(?:EPS|EBITDA|consensus|GAAP|non-GAAP|guid(?:ance|ed|es|ing)|implied|straddle|basis points?|bps|ETFs?|volatility|YoY|year-over-year)\b/i;

/**
 * The analysis' own one-line account of the news, cleaned (no end stop, copy
 * rules met): the brief's line, else the summary's first sentence. Null when
 * neither fits: too short or long, finance shorthand, or a line about the
 * stock's own price move. Pure.
 */
export function newsSentence(whatIsNew: string | null | undefined, summary: string | null | undefined): string | null {
  const firstOf = (t: string) => t.replace(/\s+/g, " ").trim().split(/(?<=[a-z0-9)"'][.!?])\s+(?=[A-Z"])/)[0] ?? "";
  for (const raw of [whatIsNew, summary]) {
    if (!raw || !raw.trim()) continue;
    let t = cleanCopy(firstOf(raw)).replace(/[.!?\s]+$/, "");
    t = t.replace(/^(?:This item|This article|This story|The article)\b.*$/i, "");
    const words = t.split(/\s+/).filter(Boolean).length;
    if (words < 4 || words > 40 || copyProblems(t).length || /[{}[\]]/.test(t) || PRICE_TALK.test(t) || NEWS_JARGON.test(t)) continue;
    return t;
  }
  return null;
}

/** Kinds kept even without a high or mid impact classification. */
const ALWAYS_KINDS = new Set(["earnings_result", "guidance_change", "m_and_a", "bankruptcy_or_going_concern", "fda_or_clinical"]);

/**
 * A holding's story of the period: its earliest analyzed event (repeats and
 * follow-ups merged, their verified facts read together), with what the
 * facts say against expectations. Null when nothing material. Pure.
 */
export function storyNote(ticker: string, stories: readonly HoldingStory[], fromMs: number, nowMs: number, move?: number): StoryNote | null {
  const mine = stories.filter((s) => s.primary === ticker && s.finishedAtMs <= nowMs && (s.followUp ? s.followUp.atMs >= fromMs : s.eventAtMs >= fromMs));
  const material = mine.filter((s) => s.impact === "high" || s.impact === "mid" || ALWAYS_KINDS.has(s.eventType));
  // High impact first; then, given the holding's move, a story whose measured reaction went the same way; then the earliest.
  const fits = (s: ProcessedStory) => (move === undefined || !fin(s.moves[ticker]) ? 0 : Math.sign(s.moves[ticker]!) === Math.sign(move) && Math.abs(s.moves[ticker]!) >= REACTION_MIN ? 1 : 0);
  const analyzed = material
    .filter((s) => !s.followUp)
    .sort((a, b) => Number(b.impact === "high") - Number(a.impact === "high") || fits(b) - fits(a) || a.eventAtMs - b.eventAtMs || a.storyId.localeCompare(b.storyId));
  const rep = analyzed[0];
  if (!rep) return null;
  const same = mine.filter((s) => s.eventType === rep.eventType);
  const seen = new Set<string>();
  const facts = [rep, ...same.filter((s) => s !== rep)]
    .flatMap((s) => s.facts ?? [])
    .filter((f) => {
      const k = `${f.label}|${f.value}`;
      return !seen.has(k) && (seen.add(k), true);
    });
  const consensus = rep.consensus ?? same.find((s) => s.consensus)?.consensus ?? null;
  let profit: StoryNote["profit"] = null;
  let sales: StoryNote["sales"] = null;
  if (rep.eventType === "earnings_result") {
    const eps = epsPair({ facts, consensus });
    if (eps) profit = eps.actual.n > eps.estimate.n ? "above" : eps.actual.n < eps.estimate.n ? "below" : "in_line";
    const rev = revenuePair({ facts });
    if (rev) sales = rev.actual.n > rev.estimate.n ? "above" : rev.actual.n < rev.estimate.n ? "below" : "in_line";
  }
  const guideBelow = moveReason({ facts }, "below");
  const guideAbove = moveReason({ facts }, "above");
  const isOutlook = (s: string | null) => !!s && /\b(?:outlook|guidance|forecast)\b/i.test(s) && /estimate/.test(s);
  const outlook = isOutlook(guideBelow) ? "below" : isOutlook(guideAbove) ? "above" : null;
  const reaction = fin(rep.moves[ticker]) ? rep.moves[ticker]! : null;
  return { storyId: rep.storyId, eventType: rep.eventType, headline: rep.headline, note: rep.whatIsNew, impact: rep.impact ?? null, profit, sales, outlook, reaction, news: newsSentence(rep.whatIsNew, (rep as HoldingStory).summary) };
}

/**
 * Whether a story plausibly explains a move: its measured reaction went the
 * same way and was not tiny; unmeasured, only the kinds that usually move a
 * stock (results, forecasts, deals, bankruptcy, drug trials) or a high impact
 * story. Pure.
 */
export function explainsMove(story: Pick<StoryNote, "reaction" | "eventType" | "impact">, move: number): boolean {
  if (story.reaction !== null) return Math.sign(story.reaction) === Math.sign(move) && Math.abs(story.reaction) >= REACTION_MIN;
  return ALWAYS_KINDS.has(story.eventType) || story.impact === "high";
}

/* ---- selection */

/** A holding's move against its own usual move: notable or not, and the single session inside a week that stood out (when the week hides it). */
export type MoveCheck = { notable: boolean; typical: number | null; z: number | null; day: { date: string; r: number } | null };

/**
 * Whether a move is notable for this holding: at least NOTABLE_Z of its usual
 * move over the period's sessions (daily volatility x square root of the
 * sessions) and NOTABLE_FLOOR, or BIG_MOVE whatever its usual move; MOVE_MIN
 * when there is no price history. In a week, the session that moved it more
 * than the whole week did, when that session was big on its own (BIG_DAY, or
 * DAY_FLOOR and DAY_Z daily moves). Pure.
 */
export function moveCheck(move: number, m: PriceMove | undefined, kind: Period["kind"]): MoveCheck {
  const vol = m && fin(m.vol) && m.vol > 0 ? m.vol : null;
  const sessions = kind === "day" ? 1 : Math.max(1, m?.days?.length || 5);
  const typical = vol === null ? null : vol * Math.sqrt(sessions);
  const a = Math.abs(move);
  const notable = typical === null ? a >= MOVE_MIN[kind] : a >= BIG_MOVE[kind] || (a >= NOTABLE_FLOOR[kind] && a >= NOTABLE_Z * typical);
  let day: MoveCheck["day"] = null;
  if (kind === "week") {
    for (const d of m?.days ?? []) {
      const x = Math.abs(d.r);
      const big = x >= BIG_DAY || (vol !== null && x >= DAY_FLOOR && x >= DAY_Z * vol);
      if (big && x > a && (!day || x > Math.abs(day.r))) day = d;
    }
  }
  return { notable, typical, z: typical ? a / typical : null, day };
}

/** A holding carried the portfolio: it pulled the same way as the portfolio's move and for at least half of it, and that move was not tiny. Pure. */
export function carriedMove(h: Pick<PricedHolding, "pull">, pm: Pick<PortfolioMove, "r"> | null, kind: Period["kind"]): boolean {
  return !!pm && pm.r !== 0 && Math.sign(h.pull) === Math.sign(pm.r) && Math.abs(h.pull) >= 0.5 * Math.abs(pm.r) && Math.abs(pm.r) >= PULL_MIN[kind];
}

/**
 * The holding's weight, only when it is worth saying: the largest holding
 * when it clearly is (BIG_WEIGHT of the portfolio, or BIG_WEIGHT_RATIO times
 * the next one), or a small one (under SMALL_WEIGHT) that carried the
 * portfolio's move. Null otherwise: four holdings of 20 to 28% get no weight
 * line at all. Pure.
 */
export function weightNote(h: PricedHolding, priced: readonly PricedHolding[], carried: boolean): "largest" | "small" | null {
  const byValue = [...priced].sort((a, b) => b.value - a.value || a.ticker.localeCompare(b.ticker));
  if (byValue.length > 1 && byValue[0]!.ticker === h.ticker && (h.weight >= BIG_WEIGHT || h.weight >= BIG_WEIGHT_RATIO * byValue[1]!.weight)) return "largest";
  if (h.weight < SMALL_WEIGHT && carried) return "small";
  return null;
}

/**
 * How a holding's line treats the news: "explains" (a notable move the story
 * plausibly explains), "small_move" (material news, a move that is not
 * notable: the news is told, no cause claimed), "no_clear_reason" (a notable
 * move no usable story explains), "none" (a fund, or nothing to say).
 */
export type NewsCase = "explains" | "small_move" | "no_clear_reason" | "none";

export type HoldingItem = PricedHolding & {
  rank: number;
  /** The story the line tells (explains and small_move only). */
  story: StoryNote | null;
  etf: { symbol: string; move: number } | null;
  check: MoveCheck;
  carried: boolean;
  weightNote: "largest" | "small" | null;
  newsCase: NewsCase;
};

/** Kinds whose own name says what the news was when the analysis has no line for it. */
const NAMED_KINDS = new Set(["earnings_result", "guidance_change"]);

/**
 * Every priced holding considered: those with a notable move, a notable day
 * inside the week, most of the portfolio's move, or usable material news get
 * a line, biggest pull on the portfolio first, at most MAX_HOLDINGS (`cut`
 * names the notable ones past it); `rest` names the others, for one "nothing
 * notable" line. Pure.
 */
export function pickHoldings(inputs: SummaryInputs, pm: PortfolioMove | null): { items: HoldingItem[]; rest: string[]; cut: string[] } {
  if (!pm) return { items: [], rest: [], cut: [] };
  const p = inputs.period;
  const byValue = [...pm.priced].sort((a, b) => b.value - a.value);
  const out: HoldingItem[] = [];
  const rest: string[] = [];
  for (const h of pm.priced) {
    const fund = h.kind === "etf" || h.kind === "fund";
    const check = moveCheck(h.move, inputs.moves[h.symbol], p.kind);
    const carried = carriedMove(h, pm, p.kind);
    const found = fund ? null : storyNote(h.ticker, inputs.stories, p.fromMs, inputs.nowMs, h.move);
    const usable = found && (found.news || NAMED_KINDS.has(found.eventType)) ? found : null;
    const newsCase: NewsCase = fund ? "none" : check.notable ? (usable && explainsMove(usable, h.move) ? "explains" : "no_clear_reason") : usable ? "small_move" : "none";
    if (!check.notable && !carried && !check.day && !usable) {
      rest.push(h.ticker);
      continue;
    }
    const etfSym = inputs.etfOf[h.ticker];
    const etfMove = etfSym && etfSym !== h.symbol ? ret(inputs.moves[etfSym]) : null;
    out.push({
      ...h,
      rank: byValue.indexOf(h),
      story: newsCase === "explains" || newsCase === "small_move" ? usable : null,
      etf: etfSym && etfMove !== null ? { symbol: etfSym, move: etfMove } : null,
      check,
      carried,
      weightNote: weightNote(h, pm.priced, carried),
      newsCase,
    });
  }
  const sorted = out.sort((a, b) => Math.abs(b.pull) - Math.abs(a.pull) || Number(!!b.story) - Number(!!a.story) || a.ticker.localeCompare(b.ticker));
  return { items: sorted.slice(0, MAX_HOLDINGS), rest, cut: sorted.slice(MAX_HOLDINGS).map((h) => h.ticker) };
}

/* ---- upcoming */

export type UpcomingItem = { ticker: string; type: "earnings" | "lockup" | "index"; date: string; time: string; options: number | null; falcon: number | null; optionsAsOf: string | null };

const TIME_ORDER: Record<string, number> = { before_open: 0, during: 1, unknown: 2, after_close: 3 };
const frac = (v: unknown) => (fin(v) && v > 0 ? v : null);
const addDay = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Held names' earnings, lock-ups and index changes still ahead in the next NEXT_DAYS days, by date. Pure. */
export function upcoming(inputs: Pick<SummaryInputs, "calendar" | "period" | "holdings">): UpcomingItem[] | null {
  if (!inputs.calendar) return null;
  const p = inputs.period;
  const held = new Set(inputs.holdings.map((h) => h.ticker));
  const last = addDay(p.today, NEXT_DAYS);
  const ahead = (e: CalendarRow) => {
    if (e.date < p.today || e.date > last) return false;
    if (e.date > p.today) return true;
    const t = e.details.time;
    if (e.type !== "earnings") return p.edition === "premarket";
    if (t === "after_close") return p.edition !== "afterclose";
    return p.edition === "premarket";
  };
  const seen = new Set<string>();
  return inputs.calendar
    .filter((e) => (e.type === "earnings" || e.type === "lockup" || e.type === "index") && e.ticker && held.has(e.ticker) && ahead(e))
    .map((e): UpcomingItem => {
      const em = e.details.expectedMove as Record<string, unknown> | undefined;
      const snap = typeof em?.optionsSnapshot === "string" ? em.optionsSnapshot : null;
      const t = typeof e.details.time === "string" ? e.details.time : "unknown";
      return { ticker: e.ticker!, type: e.type as UpcomingItem["type"], date: e.date, time: t, options: frac(em?.straddleImplied) ?? frac(em?.optionsImplied), falcon: frac(em?.expected), optionsAsOf: snap };
    })
    .sort((a, b) => a.date.localeCompare(b.date) || (TIME_ORDER[a.time] ?? 2) - (TIME_ORDER[b.time] ?? 2) || a.ticker.localeCompare(b.ticker))
    .filter((e) => {
      const k = `${e.type}|${e.ticker}`;
      return !seen.has(k) && (seen.add(k), true);
    })
    .slice(0, MAX_NEXT);
}

/* ================================================================== facts */

/** A placeholder's text, written by code, with its source and tone. */
export type Val = { text: string; source?: string; tone?: "up" | "down" };

export type SectionKind = "perf" | "holding" | "next" | "context";
export type Section = {
  /** "perf", "next", "context", or the holding's ticker. */
  key: string;
  kind: SectionKind;
  ticker?: string;
  storyId?: string;
  /** The story's headline, for the analysis card the line opens. */
  headline?: string;
  /** Placeholders this section may use, and those its text must contain. */
  allowed: string[];
  required: string[];
  /** Words the text must contain (the holding's or events' tickers). */
  mustName: string[];
  /** A story's placeholder, and the names a text that does not use it must keep (any one): what the news was must be said. */
  newsKey?: string;
  mentionAny?: string[];
  maxSentences: number;
  maxWords: number;
  /** The code's own text (placeholders), used when the model's is missing or rejected. */
  template: string;
  /** The example the model reads when it differs from the template (Turkish: the news in its own words, not the English quote). */
  example?: string;
  /** Changes when the section's shape changes: its placeholders and their words with digits stripped. */
  sig: string;
  /** What the model reads besides the placeholders (masked). */
  context: Record<string, unknown>;
};

export type SummaryFacts = {
  v: 1;
  promptVersion: string;
  lang: Lang;
  setup: SummarySetup;
  period: Period;
  periodLabel: string;
  asOf: string;
  values: Record<string, Val>;
  sections: Section[];
  /** Code-only lines (no model): the quiet line, the holdings with nothing notable, and the empty calendar. */
  quietLine: string | null;
  restLines: string[];
  nextEmpty: string | null;
  /** The Today page's portfolio chips (summaryChips). */
  chips: SummaryChip[];
  notes: string[];
};

const BENCH_NAME: Record<Lang, Record<BenchmarkKey, string>> = {
  en: { sp500: "the S&P 500", bist100: "the BIST 100", gold: "gold", usd_cash: "cash held in US dollars", try_inflation: "inflation in lira" },
  tr: { sp500: "S&P 500", bist100: "BIST 100", gold: "altın", usd_cash: "dolar olarak tutulan nakit", try_inflation: "TL enflasyonu" },
};

const WHAT: Record<Lang, Record<string, string>> = {
  en: {
    earnings_result: "its quarterly results",
    guidance_change: "an update to its forecast",
    m_and_a: "deal news",
    analyst_rating: "an analyst changing its view on the stock",
    executive_change: "a change in its leadership",
    product_launch: "product news",
    regulatory_or_legal: "legal or regulatory news",
    fda_or_clinical: "news from a drug trial or the FDA",
    contract_win_loss: "contract news",
    buyback_dividend: "news on its buyback or dividend",
    equity_offering_dilution: "a share sale",
    debt_financing: "news on its borrowing",
    supply_chain_disruption: "supply chain news",
    index_change: "an index change",
    insider_trade: "share trades by its insiders",
    activist_or_13d: "an activist investor's stake",
    bankruptcy_or_going_concern: "news on its finances",
  },
  tr: {
    earnings_result: "çeyrek sonuçları",
    guidance_change: "beklenti güncellemesi",
    m_and_a: "birleşme ya da satın alma haberi",
    analyst_rating: "bir analistin hisseye bakışını değiştirmesi",
    executive_change: "yönetim değişikliği",
    product_launch: "ürün haberi",
    regulatory_or_legal: "hukuki ya da düzenleyici haber",
    fda_or_clinical: "ilaç denemesi ya da FDA haberi",
    contract_win_loss: "sözleşme haberi",
    buyback_dividend: "hisse geri alımı ya da temettü haberi",
    equity_offering_dilution: "hisse satışı",
    debt_financing: "borçlanma haberi",
    supply_chain_disruption: "tedarik zinciri haberi",
    index_change: "endeks değişikliği",
    insider_trade: "şirket içinden hisse işlemleri",
    activist_or_13d: "aktivist yatırımcı payı",
    bankruptcy_or_going_concern: "şirketin mali durumuyla ilgili haber",
  },
};
const whatOf = (eventType: string, lang: Lang) => WHAT[lang][eventType] ?? (lang === "tr" ? "şirket haberi" : "company news");

/** "profit beat what analysts expected" / "kâr analistlerin beklentisini aştı". Pure. */
export function resultWords(profit: StoryNote["profit"], sales: StoryNote["sales"], lang: Lang): string | null {
  const en = { above: "beat what analysts expected", below: "came in under what analysts expected", in_line: "matched what analysts expected" };
  const tr = { above: "analistlerin beklentisini aştı", below: "analistlerin beklentisinin altında kaldı", in_line: "analistlerin beklentisiyle aynı geldi" };
  const w = lang === "tr" ? tr : en;
  const profitWord = lang === "tr" ? "kâr" : "profit";
  const salesWord = lang === "tr" ? "satışlar" : "sales";
  if (profit && sales && profit === sales) return lang === "tr" ? `kâr da satışlar da ${w[profit]}` : `profit and sales both ${w[profit]}`;
  if (profit && sales) return lang === "tr" ? `kâr ${w[profit]}, satışlar ise ${w[sales]}` : `profit ${w[profit]}, while sales ${w[sales]}`;
  if (profit) return `${profitWord} ${w[profit]}`;
  if (sales) return `${salesWord} ${w[sales]}`;
  return null;
}

/** Why a stock moved against its result (a beat that fell, a miss that rose), in plain words. Pure. */
export function reasonWords(story: StoryNote, move: number, period: Period["kind"], lang: Lang): string | null {
  const min = MOVE_MIN[period] / 2;
  const beat = story.profit === "above" || (story.profit === null && story.sales === "above");
  const miss = story.profit === "below" || (story.profit === null && story.sales === "below");
  if (beat && move <= -min) {
    if (story.outlook === "below") return lang === "tr" ? "düşüş, şirketin önümüzdeki dönem için verdiği tahminin analistlerin beklentisinin altında kalmasından geldi" : "the drop came from the company's forecast for the months ahead, which came in under what analysts expected";
    return lang === "tr" ? "iyi sonuca rağmen gelen düşüş genelde görünümün hayal kırıklığı yarattığı anlamına gelir" : "a fall after a beat usually means the outlook disappointed";
  }
  if (miss && move >= min) {
    if (story.outlook === "above") return lang === "tr" ? "yükseliş, şirketin önümüzdeki dönem için verdiği tahminin analistlerin beklentisini aşmasından geldi" : "the rise came from the company's forecast for the months ahead, which beat what analysts expected";
    return lang === "tr" ? "zayıf sonuca rağmen gelen yükseliş genelde görünümün yatıştırdığı anlamına gelir" : "a rise after a miss usually means the outlook reassured investors";
  }
  return null;
}

/** How the stock moved against similar companies (its sector fund), as a sentence; null when the fund is not priced. Pure. */
export function peersWords(move: number, etf: number | null, period: Period["kind"], lang: Lang): string | null {
  if (etf === null) return null;
  const flat = Math.abs(etf) < (period === "day" ? 0.003 : 0.005);
  const near = Math.abs(move - etf) < (period === "day" ? 0.01 : 0.02);
  if (near) return lang === "tr" ? "benzer şirketler de aşağı yukarı aynı hareket etti" : "similar companies moved about the same";
  if (flat) return lang === "tr" ? "benzer şirketler yatay kaldı" : "similar companies were flat";
  if (Math.sign(move) !== Math.sign(etf)) return lang === "tr" ? `benzer şirketler ise ${etf > 0 ? "yükseldi" : "düştü"}` : `similar companies ${etf > 0 ? "rose" : "fell"} over the same days`;
  return lang === "tr" ? `benzer şirketler de ${etf > 0 ? "yükseldi" : "düştü"}, ama daha az` : `similar companies also ${etf > 0 ? "rose" : "fell"}, but by less`;
}

/** A notable weight in words (weightNote; the share is in the source). Pure. */
export function weightWords(note: "largest" | "small", lang: Lang): string {
  if (lang === "tr") return note === "largest" ? "portföyündeki en büyük pozisyon" : "portföyünün küçük bir parçası";
  return note === "largest" ? "your largest holding" : "a small part of your portfolio";
}

/** "A, B and C" / "A, B ve C". Pure. */
export function listWords(items: readonly string[], lang: Lang): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} ${lang === "tr" ? "ve" : "and"} ${items.at(-1)}`;
}

/** Words that open a sentence in lower case after "news that" (a name stays as written). */
const COMMON_OPENERS = /^(?:The|A|An|Its|It|Investors|Analysts|Reports|This|That|Some|New|Two|Three|Four|Five|Six|Several|Police|Regulators|Lawmakers|Officials|Senators|Judges?|Courts?|States)\b/;

/** The news as a clause after "after": "news that Apple is halting new Vision Pro hardware work". Pure. */
export const newsClause = (sentence: string) => `news that ${COMMON_OPENERS.test(sentence) ? sentence.charAt(0).toLowerCase() + sentence.slice(1) : sentence}`;

/**
 * Names in the news a paraphrase must keep (any one of them): capitalized
 * words after the first, without digits, not the company's own name or
 * ticker. "Apple is reportedly halting new Vision Pro hardware work" gives
 * Vision, Pro. Pure.
 */
export function keyTerms(sentence: string, own: readonly (string | null | undefined)[]): string[] {
  const mine = new Set(own.flatMap((x) => (x ?? "").split(/[^A-Za-z]+/)).filter((w) => w.length > 1).map((w) => w.toLowerCase()));
  const skip = new Set(["the", "a", "an", "it", "its", "this", "that", "inc", "corp", "co", "ltd", "plc", "company", "i"]);
  const words = sentence.split(/\s+/).slice(1).map((w) => w.replace(/^[^A-Za-z]+|[^A-Za-z]+$/g, ""));
  return [...new Set(words.filter((w) => /^[A-Z][A-Za-z&-]*$/.test(w) && w.length >= 2 && !mine.has(w.toLowerCase()) && !skip.has(w.toLowerCase())))].slice(0, 6);
}

/** The holdings with nothing notable, in one line: "Nothing notable in MP and XAR." (code only). Pure. */
export function restLine(rest: readonly string[], lang: Lang): string | null {
  if (!rest.length) return null;
  if (rest.length > 4) return lang === "tr" ? `Diğer ${rest.length} pozisyonunda kayda değer bir şey yok.` : `Nothing notable in your other ${rest.length} holdings.`;
  return lang === "tr" ? `${listWords(rest, lang)} tarafında kayda değer bir şey yok.` : `Nothing notable in ${listWords(rest, lang)}.`;
}

/** Notable holdings past MAX_HOLDINGS, named so they are not mistaken for quiet ones (code only). Pure. */
export function cutLine(cut: readonly string[], lang: Lang): string | null {
  if (!cut.length) return null;
  const names = cut.length > 6 ? `${cut.slice(0, 6).join(", ")} +${cut.length - 6}` : listWords(cut, lang);
  return lang === "tr" ? `Kayda değer hareket eden diğerleri: ${names}.` : `Also notable: ${names}.`;
}

/* ---- chips */

/** A suggestion chip from the member's own portfolio (the Today page shows these first; lib/workspace/today-suggestions.ts). */
export type SummaryChip = { id: string; kind: "earnings" | "mover" | "benchmark" | "portfolio"; label: string; prompt: string };

const DAY_SHORT = (ymd: string, lang: Lang) => new Intl.DateTimeFormat(lang === "tr" ? "tr-TR" : "en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${ymd}T12:00:00Z`)).replace(",", "");

/**
 * The portfolio's chips, in order: earnings of a holding in the next
 * NEXT_DAYS days (the summary's own calendar), what moved the holding with
 * the biggest pull among the notable ones, how the portfolio did against the
 * benchmark; "What moved my portfolio" when neither of the last two can be
 * said. Only held tickers are ever named. Pure.
 */
export function summaryChips(x: { lang: Lang; period: Period; items: readonly HoldingItem[]; next: readonly UpcomingItem[] | null; perf: { r: number; bench: number; benchName: string } | null; tickers: readonly string[] }): SummaryChip[] {
  const { lang } = x;
  const tr = lang === "tr";
  const words = periodWords(x.period, lang);
  const out: SummaryChip[] = [];
  const earnings = (x.next ?? []).filter((e) => e.type === "earnings");
  if (earnings.length) {
    const named = earnings.map((e) => `${e.ticker} (${e.date === x.period.today ? (tr ? "bugün" : "today") : DAY_SHORT(e.date, lang)})`).join(", ");
    const list = listWords(earnings.slice(0, 3).map((e) => e.ticker), lang) + (earnings.length > 3 ? ` +${earnings.length - 3}` : "");
    out.push({
      id: "earnings",
      kind: "earnings",
      label: tr ? `Yaklaşan bilanço: ${list}` : `Earnings ahead: ${list}`,
      prompt: tr
        ? `Önümüzdeki ${NEXT_DAYS} günde bilanço açıklayacak pozisyonlarım: ${named}. Fiyatlara ne yansımış durumda, geçmiş raporlardan sonra nasıl hareket ettiler?`
        : `Holdings of mine reporting earnings in the next ${NEXT_DAYS} days: ${named}. What is priced in, and how have they moved after past reports?`,
    });
  }
  const mover = x.items.find((h) => h.check.notable || h.carried || h.check.day);
  if (mover) {
    const verb = tr ? (mover.move >= 0 ? "yükseldi" : "düştü") : mover.move >= 0 ? "rise" : "fall";
    out.push({
      id: `mover-${mover.ticker}`,
      kind: "mover",
      label: tr ? `${mover.ticker} neden hareket etti` : `What moved ${mover.ticker}`,
      prompt: tr
        ? `${mover.ticker} ${words} neden ${pct(mover.move, lang)} ${verb}? Bunu neyin sürüklediğini ve portföyüm için ne anlama geldiğini açıkla.`
        : `Why did ${mover.ticker} ${verb} ${pct(mover.move, lang)} ${words}? Explain what drove it and what it means for my portfolio.`,
    });
  }
  if (x.perf) {
    const { r, bench, benchName } = x.perf;
    out.push({
      id: "benchmark",
      kind: "benchmark",
      label: tr ? `${benchName} karşısında nasıl gittim` : `How did I do vs ${benchName}`,
      prompt: tr
        ? `Portföyüm ${words} ${moveText(r, lang)}, ${benchName} ise ${moveText(bench, lang)}. Aradaki farkı pozisyon pozisyon açıkla.`
        : `My portfolio ${moveText(r, lang)} ${words}, while ${benchName} ${moveText(bench, lang)}. What explains the gap, holding by holding?`,
    });
  }
  if (!mover && !x.perf && x.tickers.length) {
    out.push({
      id: "portfolio",
      kind: "portfolio",
      label: tr ? "Portföyümü ne hareket ettirdi" : "What moved my portfolio",
      prompt: tr
        ? `Portföyümde ${words} neler hareket etti? Pozisyonlarımı (${x.tickers.slice(0, 40).join(", ")}) hareketlerine göre sırala ve en büyüklerini açıkla.`
        : `What moved in my portfolio ${words}? Rank my holdings (${x.tickers.slice(0, 40).join(", ")}) by their move and explain the biggest ones.`,
    });
  }
  return out;
}

/** A placeholder id from a ticker: "h_brkxb" for BRK.B. Pure. */
export const tickerId = (prefix: string, ticker: string) => `${prefix}_${ticker.toLowerCase().replace(/[^a-z]/g, "x")}`;

const strip = (s: string) => s.replace(/\d+(?:[.,]\d+)?/g, "#");

/** Every fact, placeholder and code template of one summary. Pure. */
export function buildSummaryFacts(inputs: SummaryInputs): SummaryFacts {
  const { setup, period: p } = inputs;
  const lang = setup.language;
  const values: Record<string, Val> = {};
  const sections: Section[] = [];
  const notes: string[] = [];
  const periodText = periodWords(p, lang);
  values.period = { text: periodText };
  const sig = (keys: string[]) => keys.map((k) => `${k}=${values[k] ? strip(values[k]!.text) : ""}`).join("|");

  // 1. The portfolio against the benchmark.
  const pm = portfolioMove(inputs);
  let perf: { r: number; bench: number; benchName: string } | null = null;
  if (pm && pm.covered >= MIN_COVERAGE) {
    const fxNote = setup.currency === "TRY" && pm.fx !== null ? `; dollar returns moved into lira with USD/TRY (TRY=X), which ${moveText(pm.fx, "en")}` : "";
    values.port_move = {
      text: moveText(pm.r, lang, { value: pm.gain, currency: setup.currency }),
      tone: toneOf(pm.r),
      source: `Your stocks and funds (${pct(pm.covered, "en", 0)} of your portfolio's value; options, crypto and cash left out), each weighted by its value at the start, from Yahoo Finance ${p.open ? "quotes against the previous close" : `daily closes, ${monthDay(p.base, "en")} to ${monthDay(p.session, "en")}`}${fxNote}; the amount is their value now minus their value at the start (computed from your holdings)`,
    };
    if (setup.currency === "TRY") values.ccy_note = { text: lang === "tr" ? "TL bazında" : "in lira terms" };
    const bm = benchmarkMove(inputs);
    values.bench = { text: BENCH_NAME[lang][setup.benchmark] };
    const keys = ["port_move", "period", "bench"];
    if (values.ccy_note) keys.push("ccy_note");
    if (bm) {
      const gap = pm.r - bm.r;
      values.bench_move = {
        text: moveText(bm.r, lang),
        tone: toneOf(bm.r),
        source: bm.symbol
          ? `${bm.symbol === FX_SYMBOL ? "USD/TRY" : bm.symbol}, ${inputs.moves[bm.symbol] ? moveSource(bm.symbol, inputs.moves[bm.symbol]!, p, "en") : "Yahoo Finance"}${setup.currency !== BENCH[setup.benchmark].currency && bm.symbol !== FX_SYMBOL ? `, in ${setup.currency} with USD/TRY (TRY=X)` : ""}`
          : "Cash in dollars does not change in price in dollars",
      };
      values.verdict = {
        text:
          Math.abs(gap) < LEVEL_GAP
            ? lang === "tr" ? "yani onunla hemen hemen aynı gittin" : "so you were about level with it"
            : gap > 0
              ? lang === "tr" ? "yani ondan iyi gittin" : "so you did better than it"
              : lang === "tr" ? "yani onun gerisinde kaldın" : "so you trailed it",
        source: `Your move minus the benchmark's: ${(gap * 100).toFixed(2)} percentage points (computed)`,
      };
      keys.push("bench_move", "verdict");
      perf = { r: pm.r, bench: bm.r, benchName: BENCH_NAME[lang][setup.benchmark] };
    } else {
      values.bench_missing = {
        text:
          setup.benchmark === "try_inflation"
            ? lang === "tr" ? "Falcon'da henüz günlük bir TL enflasyonu verisi yok, bu yüzden karşılaştırma yapılamadı" : "Falcon has no inflation figure for the lira yet, so there is no comparison"
            : lang === "tr" ? "Karşılaştırma ölçütünün fiyatı şu an alınamadı" : "The benchmark's price could not be read right now",
      };
      keys.push("bench_missing");
    }
    const c = values.ccy_note ? " {ccy_note}" : "";
    const template =
      lang === "tr"
        ? `Portföyün${c} {period} {port_move}. ${bm ? "{bench} aynı dönemde {bench_move}, {verdict}." : "{bench_missing}."}`
        : `${c ? "{ccy_note}, your" : "Your"} portfolio {port_move} {period}. ${bm ? "{bench} {bench_move}, {verdict}." : "{bench_missing}."}`;
    sections.push({ key: "perf", kind: "perf", allowed: keys, required: keys.filter((k) => k !== "period" && k !== "ccy_note"), mustName: [], maxSentences: 3, maxWords: 45, template, sig: `perf|${sig(keys)}`, context: { currency: setup.currency === "TRY" ? "Turkish lira" : "US dollars" } });
  } else notes.push(pm ? `Only ${pct(pm.covered, "en", 0)} of the portfolio could be priced; the portfolio line is left out.` : "No holding could be priced; the portfolio line is left out.");

  // 2. Holdings: every priced one considered; notable ones get a line, the rest share one.
  const { items, rest, cut } = pickHoldings(inputs, pm);
  const ccy = setup.currency;
  const tr = lang === "tr";
  for (const h of items) {
    const id = tickerId("h", h.ticker);
    const k = (s: string) => `${id}_${s}`;
    const T = h.ticker;
    const src = inputs.moves[h.symbol];
    // A fund is a basket: no company news, no sector to set it against, no "no clear reason".
    const fund = h.kind === "etf" || h.kind === "fund";
    const st = h.story;
    const usual = h.check.typical !== null ? `; its usual move over this many sessions is about ${pct(h.check.typical, "en")} (daily moves of the three months before)` : "";
    values[k("move")] = {
      text: moveText(h.move, lang, { value: h.gain, currency: ccy }),
      tone: toneOf(h.move),
      source: `${src ? moveSource(h.symbol, src, p, "en") : "Yahoo Finance"}${usual}; the amount is its value now minus its value at the start, in ${ccy}${Math.abs(h.move - h.moveCcy) > 1e-12 ? " with USD/TRY (TRY=X)" : ""} (computed from your holdings)`,
    };
    const keys = [k("move")];
    const required = [k("move")];
    const peers = fund || h.newsCase === "none" ? null : peersWords(h.move, h.etf?.move ?? null, p.kind, lang);
    if (peers && h.etf) {
      values[k("peers")] = { text: peers, source: `Its sector fund ${h.etf.symbol} ${moveText(h.etf.move, "en")} over the same period (${inputs.moves[h.etf.symbol] ? moveSource(h.etf.symbol, inputs.moves[h.etf.symbol]!, p, "en") : "Yahoo Finance"})` };
      keys.push(k("peers"));
    }
    if (h.carried && pm) {
      values[k("carried")] = {
        text: pm.r > 0 ? (tr ? "portföyündeki kazancın çoğu" : "most of your portfolio's gain") : tr ? "portföyündeki kaybın çoğu" : "most of your portfolio's loss",
        source: `Its pull of ${(h.pull * 100).toFixed(2)} points against your portfolio's ${(pm.r * 100).toFixed(2)}% (computed)`,
      };
      keys.push(k("carried"));
    }
    const noReason = !fund && (h.newsCase === "no_clear_reason" || (h.check.day !== null && !st));
    if (noReason) {
      values[k("noreason")] = { text: tr ? "haberlerde bunu açıklayan net bir neden yok" : "with no clear reason in the news", source: st ? `Falcon's analyses since ${monthDay(p.base, "en")} have no story that explains this move` : `No analyzed story on ${T} since ${monthDay(p.base, "en")} (Falcon news analyses)` };
      keys.push(k("noreason"));
      required.push(k("noreason"));
    }
    if (h.check.day) {
      const d = h.check.day;
      const wd = weekday(d.date);
      values[k("day")] = {
        text: tr ? `${DAYS_TR[wd]} günü tek başına ${moveText(d.r, lang)}` : `on ${wd} alone it ${moveText(d.r, lang)}`,
        tone: toneOf(d.r),
        source: `Yahoo Finance daily closes for ${h.symbol}, ${monthDay(d.date, "en")} against the session before${src?.vol ? `; its usual daily move is about ${pct(src.vol, "en")}` : ""}`,
      };
      keys.push(k("day"));
      required.push(k("day"));
    }
    let mentionAny: string[] = [];
    let newsKey: string | undefined;
    if (st) {
      const storySource = `Falcon's analysis of "${st.headline.slice(0, 120)}"`;
      const sentence = st.news;
      newsKey = k("news");
      values[newsKey] = {
        text:
          h.newsCase === "explains"
            ? sentence ? (tr ? `"${sentence}" haberi` : newsClause(sentence)) : whatOf(st.eventType, lang)
            : sentence ? (tr ? `"${sentence}"` : sentence) : whatOf(st.eventType, lang),
        source: `${storySource}, in its own words`,
      };
      keys.push(newsKey);
      mentionAny = sentence ? keyTerms(sentence, [T, h.name, inputs.stories.find((x) => x.storyId === st.storyId)?.primaryName]) : [];
      const res = h.newsCase === "explains" ? resultWords(st.profit, st.sales, lang) : null;
      if (res) {
        values[k("result")] = { text: res, source: `${storySource}: earnings against the analyst estimate, from the verified figures` };
        keys.push(k("result"));
        required.push(k("result"));
      }
      const why = h.newsCase === "explains" ? reasonWords(st, h.move, p.kind, lang) : null;
      if (why) {
        values[k("reason")] = { text: why, source: st.outlook ? `${storySource}: the forecast against the analyst estimate, from the verified figures` : "A pattern, not a measured cause: the company's own explanation was not in the verified figures" };
        keys.push(k("reason"));
        required.push(k("reason"));
      }
    }
    if (h.weightNote) {
      values[k("weight")] = { text: weightWords(h.weightNote, lang), source: `${pct(h.weight, "en", 0)} of your priced stocks and funds by today's value${h.weightNote === "largest" ? "" : `; its pull on your portfolio's move: ${(h.pull * 100).toFixed(2)} percentage points`} (computed from your holdings)` };
      keys.push(k("weight"));
      required.push(k("weight"));
    }

    // The template: one shape per case, so lines do not all end the same way.
    const P = (key: string) => (values[k(key)] ? key : null);
    const ph = (key: string) => `{${k(key)}}`;
    let t: string;
    const dayClause = P("day") ? `; ${ph("day")}${P("noreason") && !st ? `, ${ph("noreason")}` : ""}` : "";
    const carriedSentence = P("carried") ? (tr ? ` ${ph("carried")} bu ${fund ? "fondan" : "hisseden"} geldi.` : ` That was ${ph("carried")}.`) : "";
    if (h.newsCase === "explains") {
      t = tr ? `${T}, ${ph("news")} sonrasında ${ph("move")}.` : `${T} ${ph("move")} after ${ph("news")}.`;
      if (P("result")) t += ` ${ph("result")}.`;
      if (P("reason")) t += ` ${ph("reason")}.`;
      if (P("peers")) t += ` ${ph("peers")}.`;
      if (P("day")) t += ` ${ph("day")}.`;
      t += carriedSentence;
    } else if (h.newsCase === "no_clear_reason") {
      t = tr ? `${T} ${ph("move")}; ${ph("noreason")}${P("peers") ? `, ${ph("peers")}` : ""}.` : `${T} ${ph("move")} ${ph("noreason")}${P("peers") ? `; ${ph("peers")}` : ""}.`;
      if (P("day")) t += ` ${ph("day")}.`;
      t += carriedSentence;
    } else if (h.newsCase === "small_move") {
      t = `${T} ${ph("move")}${P("peers") ? `; ${ph("peers")}` : ""}.`;
      if (P("day")) t += ` ${ph("day")}.`;
      t += tr ? ` Hakkındaki haber: ${ph("news")}.` : ` The news on it: ${ph("news")}.`;
      t += carriedSentence;
    } else if (P("day")) {
      t = tr ? `${T} {period} ${ph("move")}${dayClause}.${carriedSentence}` : `${T} ${ph("move")} {period}${dayClause}.${carriedSentence}`;
      keys.push("period");
    } else {
      // Carried the portfolio without a notable move of its own, or a notable move of a fund: one sentence.
      t = P("carried") ? (tr ? `${T} ${ph("move")}; ${ph("carried")} buradan geldi.` : `${T} ${ph("move")}, ${ph("carried")}.`) : `${T} ${ph("move")}.`;
    }
    if (h.weightNote) t += tr ? ` Bu ${fund ? "fon" : "hisse"} ${ph("weight")}.` : h.weightNote === "small" ? ` It is only ${ph("weight")}.` : ` It is ${ph("weight")}.`;

    sections.push({
      key: T,
      kind: "holding",
      ticker: T,
      ...(st ? { storyId: st.storyId, headline: st.headline } : {}),
      // In Turkish the news placeholder is the analysis' English line in quotes, for the code template only: the model says it in Turkish.
      allowed: tr && newsKey ? keys.filter((x) => x !== newsKey) : keys,
      required,
      mustName: [T],
      ...(newsKey ? { newsKey, mentionAny } : {}),
      maxSentences: 5,
      maxWords: st ? 80 : 60,
      template: t,
      ...(tr && newsKey ? { example: t.replace(`{${newsKey}}`, "<haberin ne olduğu, kendi Türkçe sözlerinle>") } : {}),
      sig: `h|${T}|${h.newsCase}|${sig(keys)}`,
      context: {
        ticker: T,
        company: h.name,
        kind: fund ? "fund" : "stock",
        news_case: h.newsCase,
        event: st ? { type: st.eventType.replace(/_/g, " "), headline: maskNumbers(st.headline), what_happened: st.news ? maskNumbers(st.news) : null, names_to_keep: mentionAny } : null,
        reason_for_holding: inputs.theses?.[T] ? maskNumbers(inputs.theses[T]!).slice(0, 240) : null,
      },
    });
  }
  const quietLine =
    pm && !items.length
      ? lang === "tr"
        ? `${cap(periodText, lang)} yatırımlarında kayda değer bir şey olmadı: büyük bir hareket de şirket haberi de yok.`
        : `Nothing notable happened to your holdings ${periodText}: no big moves and no company news.`
      : null;
  const restLines = items.length ? [cutLine(cut, lang), restLine(rest, lang)].filter((x): x is string => !!x) : [];

  // 3. What's coming.
  const next = upcoming(inputs);
  let nextEmpty: string | null = null;
  if (next === null) notes.push("The calendar did not answer; the coming section is left out.");
  else if (!next.length) {
    nextEmpty = p.kind === "week"
      ? lang === "tr" ? "Önümüzdeki hafta pozisyonların için planlanmış bir şey yok." : "Nothing is scheduled for your holdings next week."
      : lang === "tr" ? `Önümüzdeki ${NEXT_DAYS} günde pozisyonların için planlanmış bir şey yok.` : `Nothing is scheduled for your holdings in the next ${NEXT_DAYS} days.`;
  } else {
    const keys: string[] = [];
    const parts: string[] = [];
    for (const e of next) {
      const id = tickerId(`n_${e.type.slice(0, 1)}`, e.ticker);
      const day = e.date === p.today ? (lang === "tr" ? "bugün" : "today") : lang === "tr" ? `${DAYS_TR[weekday(e.date)]} günü` : `on ${weekday(e.date)}`;
      const when =
        e.type === "earnings"
          ? lang === "tr"
            ? `${day}${e.time === "before_open" ? " açılıştan önce" : e.time === "after_close" ? " kapanıştan sonra" : ""} sonuçlarını açıklıyor`
            : `reports results ${day}${e.time === "before_open" ? " before the market opens" : e.time === "after_close" ? " after the market closes" : ""}`
          : e.type === "lockup"
            ? lang === "tr" ? `${day} erken yatırımcıların hisse satma yasağı bitiyor` : `has early investors free to sell their shares ${day}`
            : lang === "tr" ? `${day} bir endeks değişikliği yaşıyor` : `has an index change ${day}`;
      values[`${id}_when`] = { text: when, source: `Falcon market calendar, ${e.date}` };
      keys.push(`${id}_when`);
      let move = "";
      if (e.type === "earnings" && (e.options !== null || e.falcon !== null)) {
        const opt = e.options !== null;
        const x = (opt ? e.options : e.falcon)!;
        values[`${id}_move`] = {
          text: opt
            ? lang === "tr" ? `yatırımcılar ${roughPct(x, lang)} civarında bir hareket bekliyor` : `traders are betting on a move of around ${roughPct(x, lang)}, up or down`
            : lang === "tr" ? `geçmiş raporlara göre tipik hareket ${roughPct(x, lang)} civarında` : `its usual move after a report is around ${roughPct(x, lang)}, up or down`,
          source: opt ? `Options prices: the straddle to the first expiry after the report${e.optionsAsOf ? `, as of ${e.optionsAsOf}` : ""} (Falcon earnings card)` : "Falcon's expected move from its past reports (Falcon earnings card)",
        };
        keys.push(`${id}_move`);
        move = `; {${id}_move}`;
      }
      parts.push(`${e.ticker} {${id}_when}${move}.`);
    }
    sections.push({ key: "next", kind: "next", allowed: keys, required: keys, mustName: next.map((e) => e.ticker), maxSentences: next.length + 1, maxWords: 25 * next.length, template: parts.join(" "), sig: `next|${sig(keys)}`, context: { events: next.map((e) => ({ ticker: e.ticker, type: e.type })) } });
  }

  // 4. Market context, only when it explains a holding that moved without company news.
  const mkt = ret(inputs.moves[MARKET_SYMBOL]);
  const plain = items.filter((h) => !h.story && mkt !== null && Math.sign(h.move) === Math.sign(mkt) && Math.abs(h.move) >= MOVE_MIN[p.kind] / 2);
  if (mkt !== null && Math.abs(mkt) >= MARKET_MIN[p.kind] && plain.length && setup.benchmark !== "sp500") {
    values.mkt_move = { text: moveText(mkt, lang), tone: toneOf(mkt), source: `S&P 500, ${moveSource(MARKET_SYMBOL, inputs.moves[MARKET_SYMBOL]!, p, "en")}` };
    const keys = ["mkt_move", "period"];
    const template = lang === "tr" ? "Genel piyasa {period} {mkt_move}; şirket haberi olmayan hareketlerin çoğunu bu açıklıyor." : "The whole US market {mkt_move} {period}, which explains most of the moves that came without company news.";
    sections.push({ key: "context", kind: "context", allowed: keys, required: ["mkt_move"], mustName: [], maxSentences: 1, maxWords: 30, template, sig: `ctx|${sig(keys)}|${plain.map((h) => h.ticker).join(",")}`, context: { tickers_without_news: plain.map((h) => h.ticker) } });
  }

  return {
    v: 1,
    promptVersion: SUMMARY_PROMPT_VERSION,
    lang,
    setup,
    period: p,
    periodLabel: cap(periodText, lang),
    asOf: new Date(inputs.nowMs).toISOString(),
    values,
    sections,
    quietLine,
    restLines,
    nextEmpty,
    chips: summaryChips({ lang, period: p, items, next, perf, tickers: [...new Set(inputs.holdings.map((h) => h.ticker))] }),
    notes,
  };
}

const cap = (s: string, lang: Lang) => (s ? s.charAt(0).toLocaleUpperCase(lang === "tr" ? "tr-TR" : "en-US") + s.slice(1) : s);

/* ================================================================== the model's view */

/** Each placeholder and the text it becomes, numbers masked. Pure. */
export function readsAs(values: Record<string, Val>, keys: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of keys) if (values[k]) out[`{${k}}`] = maskNumbers(values[k]!.text);
  return out;
}

/** What the model reads: digit-free, every number and direction behind a placeholder. Pure. */
export function modelView(f: SummaryFacts): Record<string, unknown> {
  return {
    language: f.lang === "tr" ? "Turkish" : "English",
    explain_terms: f.setup.explainTerms,
    period: f.values.period?.text,
    sections: f.sections.map((s) => ({
      key: s.key,
      kind: s.kind,
      ...s.context,
      placeholders: readsAs(f.values, s.allowed),
      must_use: s.required.map((k) => `{${k}}`),
      max_sentences: s.maxSentences,
      max_words: s.maxWords,
      example: s.example ?? s.template,
    })),
  };
}

export const SUMMARY_SYSTEM = `You write the Daily summary of one person's own stock portfolio for Falcon, a US stock research app. Write like a smart friend who works at a bank and is texting them: plain words, short sentences, warm but not chatty. Not like a terminal.

You get a JSON object with sections. Write each section's text in the given language ("English" or "Turkish"; in Turkish use the informal "sen" and natural Turkish word order and suffixes, e.g. "NVDA'nın").

Hard rules (a section that breaks one is thrown away and replaced):
1. Never write a digit (0-9) or a number word (two, half, double, dozen, iki, üç, yüzde, yarı...). Every number is inside a {placeholder}. Write placeholders exactly as given, in braces, and code fills them. Use only the placeholders listed for that section; use every one in "must_use", each once.
2. Never write a direction or comparison word yourself: no rose, fell, gained, dropped, jumped, slid, beat, missed, above, below, higher, lower, outperformed, trailed, biggest, largest (Turkish: yükseldi, düştü, arttı, azaldı, kazandı, kaybetti, aştı, geride, geriledi, en büyük...). Those come only from the placeholders, which are already worded. This holds for every word you write, the news in your own words too, even when it is not about a price: in Turkish never use the stems yüksel, düş, art, azal, kazan, kaybet, geri (write "kaydırıyor", "durduruyor", "ara veriyor", "küçültüyor" instead of "azaltıyor").
3. No advice and no prediction: never buy, sell, hold, should, consider, recommend, expect the stock to, will rise, will fall (Turkish: al, sat, tut, almalı, satmalı, öneririm, tavsiye).
4. No jargon. Never write EPS, consensus, GAAP, guidance, options imply, implied move, basis points, ETF, sector fund, volatility. If "explain_terms" is true you may use one such term per section, defined once in plain words in parentheses right after it.
5. No em dashes, no emoji, no exclamation marks, no middle dots, no square brackets. Do not mention Falcon, AI, data or the facts.
6. Each placeholder's text is shown in "placeholders" with numbers as [number]: it shows you the exact words code will put there, so your grammar fits. A move placeholder is a full verb phrase ("rose [number]", "[number] yükseldi"): never put a verb or "by" in front of it. Read your sentence with each placeholder replaced by its text: it must be correct and natural.

What to write, per section kind:
- perf: how the portfolio did over the period against the benchmark. Two short sentences, like "Your portfolio {port_move} {period}. {bench} {bench_move}, {verdict}." The move placeholder already carries the money amount in parentheses.
- holding: what happened to that holding. Name the ticker. Follow "news_case":
  - "explains": the move came after the news. Say what the news was: use the news placeholder, or say it in your own words from "what_happened" keeping at least one of "names_to_keep" (never its numbers, never direction words). Then the result and reason placeholders when given.
  - "small_move": the move was small; tell what the news was the same way, but never say or hint that the news caused the move.
  - "no_clear_reason": nothing in the news explains the move; say so with the no-reason placeholder and never suggest a cause.
  - "none": just the move, and the other placeholders given.
  In Turkish there is no news placeholder: write the news in your own Turkish words from "what_happened" (names_to_keep stay as written; the example marks the spot with angle brackets, never write those). Say the weight only if a weight placeholder is given. A placeholder for most of the portfolio's gain or loss, or for one day of the week, must read naturally in your sentence. Vary the sentence shapes; do not end every holding the same way. If "reason_for_holding" is given you may tie the news to it in a few words, without judging it.
- next: one short sentence per event, naming the ticker, with its placeholders.
- context: one sentence on the whole market, only with its placeholders.
The "example" shows a correct text for each section; improve its flow, keep its facts, add no new facts. Keep within max_sentences and max_words.`;

export const SUMMARY_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["sections"],
  properties: {
    sections: { type: "array", items: { type: "object", additionalProperties: false, required: ["key", "text"], properties: { key: { type: "string" }, text: { type: "string" } } } },
  },
} as const;

export type SummaryOutput = { sections: { key: string; text: string }[] };

/** The model's answer, or null when it is not the schema. Pure. */
export function parseSummaryOutput(raw: string): SummaryOutput | null {
  try {
    const j = JSON.parse(raw) as { sections?: unknown };
    if (!Array.isArray(j.sections)) return null;
    return { sections: j.sections.filter((s): s is { key: string; text: string } => !!s && typeof (s as { key?: unknown }).key === "string" && typeof (s as { text?: unknown }).text === "string") };
  } catch {
    return null;
  }
}

/* ================================================================== the check */

const PLACEHOLDER = /\{([^{}]*)\}/g;
const TR_DIRECTION = /(?:yüksel|düş(?:tü|üş|en|er)|art(?:tı|ış)|azal|kazandı|kaybetti|aştı|aşarak|geride|gerisinde|geriledi|önde|en büyük|en çok|rekor|sıçra|çakıl|tırman)/iu;
const TR_ADVICE = /(?:^|[^\p{L}])(?:al(?:ın|malı\w*)?|sat(?:ın|malı\w*)?|tut(?:malı\w*)?|öneri\w*|tavsiye\w*)(?=$|[^\p{L}])/iu;
const NUMBER_WORDS_EN = /\b(?:two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|forty|fifty|hundred|thousand|million|billion|trillion|percent|half|halved|double[sd]?|doubling|triple[sd]?|dozens?|quarter of)\b/i;
const NUMBER_WORDS_TR = /(?:^|[^\p{L}])(?:iki|üç|dört|beş|yedi|sekiz|dokuz|yirmi|otuz|kırk|elli|yüz(?:de)?|bin|milyon|milyar|yarı(?:sı)?|katı)(?=$|[^\p{L}])/iu;
const JARGON_EN = /\b(?:EPS|consensus|GAAP|non-GAAP|guidance|implied|straddle|basis points?|bps|ETFs?|volatility|year-over-year|YoY)\b|options imply/i;
const JARGON_TR = /(?:HBK|konsensüs|ima edilen|baz puan|volatilite|oynaklık|\bETF\b)/iu;
const PREDICTION = /\b(?:will (?:rise|fall|climb|drop|go up|go down)|is (?:likely|set) to|expect(?:s|ed)? (?:it|the stock|shares) to)\b/i;

/**
 * Problems of one model-written section (empty when it can be shown): the
 * shared brief's checks (placeholders, digits, brackets, advice, English
 * direction words, copy problems, length) plus number words, Turkish
 * direction and advice words, predictions, jargon (allowed only with a
 * definition in parentheses when the member asked for terms), a required
 * placeholder or ticker missing, a middle dot, too many words. Pure.
 */
export function sectionProblems(text: unknown, s: Pick<Section, "allowed" | "required" | "mustName" | "maxSentences" | "maxWords" | "newsKey" | "mentionAny">, lang: Lang, explainTerms: boolean): string[] {
  const p = templateProblems(text, new Set(s.allowed), s.maxSentences);
  if (typeof text !== "string" || !text.trim()) return p;
  const bare = text.replace(PLACEHOLDER, " ");
  const used = [...text.matchAll(PLACEHOLDER)].map((m) => m[1]!);
  for (const r of s.required) if (!used.includes(r)) p.push(`missing {${r}}`);
  for (const k of new Set(used)) if (used.filter((u) => u === k).length > 1) p.push(`{${k}} used twice`);
  for (const n of s.mustName) if (!bare.toUpperCase().includes(n.toUpperCase())) p.push(`does not name ${n}`);
  // What the news was must be said: its placeholder, or the news in the model's own words keeping one of its names.
  if (s.newsKey && !used.includes(s.newsKey)) {
    const terms = s.mentionAny ?? [];
    const kept = terms.some((t) => new RegExp(`(?:^|[^\\p{L}])${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=$|[^\\p{L}])`, "iu").test(bare));
    if (terms.length ? !kept : lang !== "tr") p.push("does not say what the news was");
  }
  if (/·/.test(bare)) p.push("middle dot");
  if (/[<>]/.test(bare)) p.push("angle bracket");
  const nw = (lang === "tr" ? NUMBER_WORDS_TR : NUMBER_WORDS_EN).exec(bare) ?? NUMBER_WORDS_EN.exec(bare);
  if (nw) p.push(`number word "${nw[0].trim()}"`);
  if (lang === "tr") {
    const d = TR_DIRECTION.exec(bare);
    if (d) p.push(`direction word "${d[0]}" (must come from a placeholder)`);
    const a = TR_ADVICE.exec(bare);
    if (a) p.push(`advice language "${a[0].trim()}"`);
  }
  const pr = PREDICTION.exec(bare);
  if (pr) p.push(`prediction "${pr[0]}"`);
  const j = (lang === "tr" ? JARGON_TR : JARGON_EN).exec(bare) ?? JARGON_EN.exec(bare);
  if (j) {
    const defined = explainTerms && /^\s*\(/.test(bare.slice((j.index ?? 0) + j[0].length));
    if (!defined) p.push(`jargon "${j[0]}"`);
  }
  const words = bare.split(/\s+/).filter(Boolean).length + used.length;
  if (words > s.maxWords + 15) p.push(`${words} words (at most ${s.maxWords})`);
  for (const c of copyProblems(bare)) if (!p.includes(c)) p.push(c);
  return p;
}

/* ================================================================== filling */

export type SummaryPart = { text: string; bold?: boolean; tone?: "up" | "down"; source?: string };

/** The text with placeholders filled (values bold, with their tone and source); a value that starts a sentence is capitalized. Pure. */
export function fillParts(template: string, values: Record<string, Val>, lang: Lang): SummaryPart[] {
  const out: SummaryPart[] = [];
  let last = 0;
  const upper = (s: string) => cap(s, lang);
  for (const m of template.matchAll(PLACEHOLDER)) {
    const before = template.slice(last, m.index);
    if (before) out.push({ text: before });
    const v = values[m[1]!];
    const prev = out.map((x) => x.text).join("");
    if (v) {
      const text = !prev.trim() || /[.?;:]\s*$/.test(prev) ? (/[;:]\s*$/.test(prev) ? v.text : upper(v.text)) : v.text;
      const bold = /%/.test(v.text);
      out.push({ text, ...(bold ? { bold: true } : {}), ...(v.tone ? { tone: v.tone } : {}), ...(v.source ? { source: v.source } : {}) });
    }
    last = (m.index ?? 0) + m[0].length;
  }
  if (last < template.length) out.push({ text: template.slice(last) });
  const tidy = out.map((x) => ({ ...x, text: x.text.replace(/\s{2,}/g, " ").replace(/\s+([,.;:])/g, "$1") })).filter((x) => x.text);
  if (tidy[0]) tidy[0] = { ...tidy[0], text: upper(tidy[0].text.replace(/^\s+/, "")) };
  return tidy;
}

export const partsText = (parts: readonly SummaryPart[]) => parts.map((x) => x.text).join("");

/* ================================================================== assembly */

export type SummaryLine = { key: string; kind: SectionKind | "quiet" | "rest" | "next_empty"; parts: SummaryPart[]; written: "model" | "template" | "code"; ticker?: string; storyId?: string; headline?: string };

export type PortfolioSummary = {
  v: 1;
  state: "ok" | "no_portfolio";
  lang: Lang;
  heading: string;
  periodLabel: string;
  nextHeading: string;
  asOf: string;
  lines: SummaryLine[];
  /** How the words were written: the model's (kept wording), code templates, or a mix. */
  written: "model" | "template" | "mixed";
  model: string | null;
  /** The settings it used, and whether the member saved them (defaults otherwise). */
  setup: SummarySetup;
  setupSaved: boolean;
  /** Suggestion chips from this portfolio (only held tickers named); empty without one. */
  chips: SummaryChip[];
  problems: string[];
  notes: string[];
};

/** Kept wording per section key: the model's text and the shape it was written for. */
export type Wording = Record<string, { sig: string; text: string }>;

/** Sections whose kept wording no longer fits (shape changed, or none kept). Pure. */
export function staleSections(f: SummaryFacts, wording: Wording | null): Section[] {
  return f.sections.filter((s) => !wording?.[s.key] || wording[s.key]!.sig !== s.sig);
}

/** The model's answer as wording for this summary's sections (problems listed; a rejected section is left out). Pure. */
export function wordingOf(f: SummaryFacts, output: SummaryOutput | null): { wording: Wording; problems: string[] } {
  const wording: Wording = {};
  const problems: string[] = [];
  if (!output) return { wording, problems: f.sections.length ? ["no model answer"] : [] };
  for (const s of f.sections) {
    const text = output.sections.find((x) => x.key === s.key)?.text;
    const p = sectionProblems(text, s, f.lang, f.setup.explainTerms);
    if (p.length) problems.push(`${s.key}: ${p.join("; ")}`);
    else wording[s.key] = { sig: s.sig, text: text!.trim() };
  }
  return { wording, problems };
}

const HEADINGS = { en: { heading: "Daily summary", next: "Coming up" }, tr: { heading: "Günlük özet", next: "Önümüzdeki günler" } } as const;

/**
 * The summary: each section in the kept wording when its shape still fits
 * (checked again here), else its code template; the code-only lines in their
 * places. Pure.
 */
export function assembleSummary(f: SummaryFacts, wording: Wording | null, meta: { model: string | null; setupSaved: boolean; problems?: string[] }): PortfolioSummary {
  const lines: SummaryLine[] = [];
  const problems = [...(meta.problems ?? [])];
  let model = 0;
  let template = 0;
  const line = (s: Section): SummaryLine => {
    const kept = wording?.[s.key];
    let text = s.template;
    let written: SummaryLine["written"] = "template";
    if (kept && kept.sig === s.sig) {
      const p = sectionProblems(kept.text, s, f.lang, f.setup.explainTerms);
      if (p.length) problems.push(`${s.key} (kept): ${p.join("; ")}`);
      else {
        text = kept.text;
        written = "model";
      }
    }
    if (written === "model") model++;
    else template++;
    return { key: s.key, kind: s.kind, parts: fillParts(text, f.values, f.lang), written, ...(s.ticker ? { ticker: s.ticker } : {}), ...(s.storyId ? { storyId: s.storyId, headline: s.headline ?? "" } : {}) };
  };
  for (const s of f.sections.filter((x) => x.kind === "perf")) lines.push(line(s));
  for (const s of f.sections.filter((x) => x.kind === "holding")) lines.push(line(s));
  f.restLines.forEach((text, i) => lines.push({ key: `rest${i}`, kind: "rest", parts: [{ text }], written: "code" }));
  if (f.quietLine) lines.push({ key: "quiet", kind: "quiet", parts: [{ text: f.quietLine }], written: "code" });
  for (const s of f.sections.filter((x) => x.kind === "context")) lines.push(line(s));
  for (const s of f.sections.filter((x) => x.kind === "next")) lines.push(line(s));
  if (f.nextEmpty) lines.push({ key: "next_empty", kind: "next_empty", parts: [{ text: f.nextEmpty }], written: "code" });
  return {
    v: 1,
    state: "ok",
    lang: f.lang,
    heading: HEADINGS[f.lang].heading,
    periodLabel: f.periodLabel,
    nextHeading: HEADINGS[f.lang].next,
    asOf: f.asOf,
    lines,
    written: model && !template ? "model" : model ? "mixed" : "template",
    model: model ? meta.model : null,
    setup: f.setup,
    setupSaved: meta.setupSaved,
    chips: f.chips,
    problems,
    notes: f.notes,
  };
}

/** The summary for a member without a stored portfolio: one line pointing to the connect card. Pure. */
export function noPortfolioSummary(setup: SummarySetup, saved: boolean, nowMs: number): PortfolioSummary {
  const lang = setup.language;
  const text = lang === "tr" ? "Bir portföy bağladığında burası her gün kendi yatırımlarının özeti olacak." : "Connect a portfolio and this becomes a daily summary of your own holdings.";
  return { v: 1, state: "no_portfolio", lang, heading: HEADINGS[lang].heading, periodLabel: "", nextHeading: HEADINGS[lang].next, asOf: new Date(nowMs).toISOString(), lines: [{ key: "empty", kind: "quiet", parts: [{ text }], written: "code" }], written: "template", model: null, setup, setupSaved: saved, chips: [], problems: [], notes: [] };
}

/** The holdings' signature: a change (a name added or gone, a weight moving past a rounding step) asks for new wording. Pure. */
export function holdingsSignature(holdings: readonly SummaryHolding[]): string {
  const total = holdings.reduce((s, h) => s + Math.max(0, h.value), 0) || 1;
  return [...holdings]
    .filter((h) => h.value > 0)
    .map((h) => `${h.ticker}:${Math.round((h.value / total) * 20)}`)
    .sort()
    .join(",");
}

/* ================================================================== the kept wording */

/** Paid builds per member and trading day for the same holdings (a second one only when a section's shape changed). */
export const MAX_BUILDS_PER_DAY = 2;
/** Paid builds per member and trading day, holdings changes included. */
export const HARD_BUILDS_PER_DAY = 4;


/** What a member keeps (user_metadata.today_summary_v1): words with placeholders, no numbers or amounts. */
export type SummaryRecord = {
  v: 1;
  prompt: string;
  /** Trading day (Period.dayKey), language and holdings the wording was written for. */
  day: string;
  lang: string;
  holdings: string;
  /** Paid builds on `day`, and their dollars. */
  builds: number;
  costUsd: number;
  model: string | null;
  at: string;
  wording: Wording;
};

/** A stored record, or null when it is not one. Pure. */
export function recordOf(raw: unknown): SummaryRecord | null {
  const r = raw && typeof raw === "object" ? (raw as Partial<SummaryRecord>) : null;
  if (!r || r.v !== 1 || typeof r.day !== "string" || typeof r.holdings !== "string" || !r.wording || typeof r.wording !== "object") return null;
  return { v: 1, prompt: String(r.prompt ?? ""), day: r.day, lang: String(r.lang ?? ""), holdings: r.holdings, builds: Number(r.builds) || 0, costUsd: Number(r.costUsd) || 0, model: typeof r.model === "string" ? r.model : null, at: String(r.at ?? ""), wording: r.wording as Wording };
}

/**
 * Whether to pay for new wording: never without a writer or a stale section;
 * on a new day, language or prompt, always; for the same holdings, while
 * fewer than MAX_BUILDS_PER_DAY were made today; after a holdings change,
 * while fewer than HARD_BUILDS_PER_DAY were. Pure.
 */
export function shouldBuild(rec: SummaryRecord | null, ctx: { day: string; lang: string; holdings: string; stale: number; writer: boolean }): boolean {
  if (!ctx.writer || ctx.stale === 0) return false;
  if (!rec || rec.day !== ctx.day || rec.lang !== ctx.lang || rec.prompt !== SUMMARY_PROMPT_VERSION) return true;
  if (rec.holdings === ctx.holdings) return rec.builds < MAX_BUILDS_PER_DAY;
  return rec.builds < HARD_BUILDS_PER_DAY;
}
