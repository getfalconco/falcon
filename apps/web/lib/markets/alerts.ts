/**
 * The Markets page's alert card (spec: "Öncelik sırası ve öncelik motoru").
 * One card at the very top on a day that matters, none on a normal day. The
 * rules run in the order below and the first that holds wins. Thresholds
 * live in ALERT_THRESHOLDS; change them here only.
 *
 *   1. A holding moved more than 5% today
 *   2. A holding reports earnings today or tomorrow
 *   3. A rate decision or an inflation print today on the main market
 *   4. The main market is up or down more than 2% today
 *
 * Each alert's id carries the day, so closing it hides it for that day only.
 * Pure: everything it reads is in AlertInput.
 */

import type { MarketId } from "./exchanges";

export const ALERT_THRESHOLDS = {
  /** Rule 1: a holding's move today, in percent (either way). */
  holdingMovePct: 5,
  /** Rule 4: the main market's move today, in percent (either way). */
  indexMovePct: 2,
} as const;

/** Rule 3's releases: rate decisions and inflation prints. */
export const RATE_OR_INFLATION = /FOMC|rate decision|\bCPI\b|\bPCE\b|\bPPI\b|Consumer Price|Producer Price|inflation/i;

export type AlertKind = "holding-move" | "earnings" | "macro" | "index-move";

export type AlertInput = {
  /** The main market's local date today, and tomorrow's (YYYY-MM-DD). */
  today: string;
  tomorrow: string;
  main: MarketId;
  mainLabel: string;
  /**
   * The member's holdings with today's move; null `changePct` when unknown.
   * Pass none on a day their markets did not trade (a weekend's quotes are Friday's).
   */
  holdings: ReadonlyArray<{ ticker: string; changePct: number | null }>;
  /** Earnings of held tickers, by New York date; `time` "BMO", "AMC" or null. */
  earnings: ReadonlyArray<{ ticker: string; date: string; time: string | null }>;
  /** The main market's macro releases (US only today), by date. */
  macro: ReadonlyArray<{ title: string; date: string; time: string | null }>;
  /** The main market's move today in percent; null when it has not traded today. */
  indexChangePct: number | null;
};

export type MarketAlert = {
  /** Kind, subject and day: what "closed for today" remembers. */
  id: string;
  kind: AlertKind;
  title: string;
  detail: string;
  /** The holding it is about, when one. */
  ticker: string | null;
  /** For Falcon AI's "Ask for details". */
  context: { market: string; date: string; ticker: string | null; what: string };
};

const MINUS = "\u2212";
const pctText = (v: number) => `${v > 0 ? "+" : v < 0 ? MINUS : ""}${Math.abs(v).toFixed(1)}%`;
const plain = (t: string) => t.replace(/\.[A-Z]+$/, "");

type Rule = (i: AlertInput) => MarketAlert | null;

/** 1. The biggest mover among the holdings, when it passes the threshold. */
const holdingMove: Rule = (i) => {
  const top = i.holdings
    .filter((h): h is { ticker: string; changePct: number } => h.changePct !== null && Math.abs(h.changePct) > ALERT_THRESHOLDS.holdingMovePct)
    .sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct))[0];
  if (!top) return null;
  const t = plain(top.ticker);
  const dir = top.changePct > 0 ? "rose" : "fell";
  return {
    id: `holding-move:${top.ticker}:${i.today}`,
    kind: "holding-move",
    title: `${t} in your portfolio ${dir} ${Math.abs(top.changePct).toFixed(1)}% today`,
    detail: "Ask Falcon what moved it, with its sources.",
    ticker: top.ticker,
    context: { market: i.mainLabel, date: i.today, ticker: top.ticker, what: `${t} moved ${pctText(top.changePct)} today` },
  };
};

/** 2. A holding's earnings today (first) or tomorrow. */
const earnings: Rule = (i) => {
  const pick = i.earnings.find((e) => e.date === i.today) ?? i.earnings.find((e) => e.date === i.tomorrow);
  if (!pick) return null;
  const t = plain(pick.ticker);
  const day = pick.date === i.today ? "today" : "tomorrow";
  const when = pick.time === "BMO" ? " before the open" : pick.time === "AMC" ? " after the close" : "";
  return {
    id: `earnings:${pick.ticker}:${pick.date}`,
    kind: "earnings",
    title: `${t} reports earnings ${day}${when}`,
    detail: "It is in your portfolio. Ask Falcon what to watch in the report.",
    ticker: pick.ticker,
    context: { market: i.mainLabel, date: pick.date, ticker: pick.ticker, what: `${t} reports earnings ${day}${when}` },
  };
};

/** 3. A rate decision or an inflation print today. */
const macro: Rule = (i) => {
  const r = i.macro.find((m) => m.date === i.today && RATE_OR_INFLATION.test(m.title));
  if (!r) return null;
  return {
    id: `macro:${r.title}:${i.today}`,
    kind: "macro",
    title: `${r.title} today${r.time ? ` at ${r.time}` : ""}`,
    detail: `It can move the whole ${i.mainLabel}. Ask Falcon what it means for your holdings.`,
    ticker: null,
    context: { market: i.mainLabel, date: i.today, ticker: null, what: `${r.title} is out today${r.time ? ` at ${r.time}` : ""}` },
  };
};

/** 4. The main market's move today, when it passes the threshold. */
const indexMove: Rule = (i) => {
  const v = i.indexChangePct;
  if (v === null || Math.abs(v) <= ALERT_THRESHOLDS.indexMovePct) return null;
  return {
    id: `index-move:${i.main}:${i.today}`,
    kind: "index-move",
    title: `${i.mainLabel} is ${v > 0 ? "up" : "down"} ${Math.abs(v).toFixed(1)}% today`,
    detail: "A big day for your market. Ask Falcon why.",
    ticker: null,
    context: { market: i.mainLabel, date: i.today, ticker: null, what: `${i.mainLabel} moved ${pctText(v)} today` },
  };
};

/** The rules in the spec's order: the first that holds wins. */
export const ALERT_RULES: readonly Rule[] = [holdingMove, earnings, macro, indexMove];

/** Today's alert, or null on a normal day; `closed` holds the ids the member closed. */
export function pickAlert(input: AlertInput, closed: ReadonlySet<string> = new Set()): MarketAlert | null {
  for (const rule of ALERT_RULES) {
    const a = rule(input);
    if (a && !closed.has(a.id)) return a;
  }
  return null;
}
