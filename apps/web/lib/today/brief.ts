/**
 * The Today brief: a short analyst-style note (what happened, why it matters,
 * what's next), in this order:
 *
 *   a. Market line    one sentence: the S&P 500, Nasdaq-100, Russell 2000, the
 *                     10-year yield and the VIX against the previous close (the
 *                     week on weekends), plus the day's most important macro
 *                     release when there is one.
 *   b. Top stories    up to 3, one or two sentences each, from the stored
 *                     Process analyses (news_processing): what happened, against
 *                     expectations, the market's reaction and who else is
 *                     affected. Up to CANDIDATES are written so the reader's own
 *                     holdings can be promoted (rule 1) without another model call.
 *   c. Next           the calendar ahead: earnings with Falcon's expected move and
 *                     the options-implied move ("no options data" when missing),
 *                     macro releases, lock-ups and index changes. Code only.
 *   d. Your portfolio one line, per reader, code only (./brief-portfolio.ts).
 *
 * Numbers come from code; a model only writes sentences. It is given a facts
 * object whose every number, comparison and name with a digit is a named
 * {placeholder}, writes text with placeholders and no digits, and code fills
 * the values. A section whose text has a digit, an unknown placeholder, a
 * comparison or direction word of its own (those come from flags), advice
 * language or a copy problem is rejected and replaced by the code template.
 *
 * Selection is code: stories are deduplicated (a follow-up or a repeat of the
 * same event counts once, the original event is used) and ranked by (1) the
 * reader's holdings or watchlist (client side), (2) macro policy stories, (3)
 * the largest measured ripple or primary abnormal move. Never a raw count.
 *
 * Pure: no fetch, no clock, no model.
 */

import { copyProblems } from "../news/process/types.ts";
import { EDITION_LABEL, closeName, etClock, nyDateOf, tradedSince, weekday, type Edition, type EditionInfo } from "./market-session.ts";

export const BRIEF_PROMPT_VERSION = "brief-v1";
/** Stories written per brief (3 shown; the rest let the reader's holdings be promoted). */
export const CANDIDATES = 6;
export const SHOWN = 3;
/** An abnormal move (stock minus sector ETF) at least this large makes a traded story market-moving. */
export const MIN_MOVE = 0.01;
/** Earnings listed in the next section (more: "among others"). */
export const MAX_EARNINGS = 4;
export const MAX_EARNINGS_WEEK = 5;
const MAX_LOCKUPS = 3;
/** Words of a + the shown b + c. */
export const WORD_RANGE = [80, 120] as const;
export const WORD_HARD_MAX = 130;
/** A model section longer than this once filled is rejected (its template is shorter). */
export const MAX_MARKET_WORDS = 50;
export const MAX_STORY_WORDS = 35;

/* ================================================================== types */

/** A run of text; `bold` marks a value filled by code. */
export type Part = { text: string; bold?: boolean };

export type IndexKey = "spx" | "ndx" | "rut";
export const INDEX_NAME: Record<IndexKey, string> = { spx: "S&P 500", ndx: "Nasdaq-100", rut: "Russell 2000" };
export const INDEX_SYMBOL: Record<IndexKey, string> = { spx: "^GSPC", ndx: "^NDX", rut: "^RUT" };

/** Index levels against a base close: the previous close, or the week's start on weekends. */
export type MarketInput = {
  /** previous_close: the last session's close (before the open); live: the regular session now; close: today's close; week: the week's change. */
  basis: "previous_close" | "live" | "close" | "week";
  /** The quote time (the close for close bases). */
  asOfMs: number;
  indexes: Partial<Record<IndexKey, { level: number; changePct: number }>>;
  /** Yield in percent (4.18), change in basis points. */
  tenYear: { level: number; changeBp: number } | null;
  vix: { level: number; change: number } | null;
  source: string;
};

/** A macro release: values only when Falcon's data has them (never invented). */
export type MacroRelease = {
  id: string;
  /** "CPI inflation report". */
  name: string;
  /** fomc | cpi | jobs | ... (calendar details.release). */
  release: string;
  date: string;
  atMs: number | null;
  timeLabel: string | null;
  actual: number | null;
  consensus: number | null;
  prior: number | null;
  /** "%" or "" (appended to values). */
  unit: string;
};

/** One processed story (a news_processing result), the fields the brief reads. */
export type ProcessedStory = {
  storyId: string;
  finishedAtMs: number;
  /** When the event happened (the original release of a recap, ProcessResult.market.measuredFrom), else the story's event time. */
  eventAtMs: number;
  headline: string;
  primary: string | null;
  primaryName: string | null;
  eventType: string;
  /** The Process card's first line (model text; digits are masked before a model reads it, never shown). */
  whatIsNew: string | null;
  verdict: string;
  /** Set for a follow-up of an older event. */
  followUp: { storyId: string | null; atMs: number } | null;
  /** Regular sessions between the news and the processing (0: not traded yet); null when unknown. */
  sessionsSinceNews: number | null;
  /** Abnormal moves (stock minus sector ETF, fractions) at processing, by ticker; status ok only. */
  moves: Record<string, number>;
  /** The primary's sector ETF (the analysis' benchmark), for measuring the reaction again later. */
  etf: string | null;
  /** Non-primary affected companies, in the analysis' order. */
  affected: { ticker: string; role: string; direction: string; measured: boolean }[];
  impact: "high" | "mid" | "low" | "none" | null;
};

/** A calendar event as the brief reads it (packages/engine calendar MarketEvent, trimmed). */
export type CalendarEntry = {
  type: string;
  ticker: string | null;
  title: string;
  date: string;
  /** ISO instant when timed, else the date. */
  start: string;
  allDay: boolean;
  timeLabel: string | null;
  details: Record<string, unknown>;
};

export type BriefInputs = {
  edition: EditionInfo;
  nowMs: number;
  market: MarketInput | null;
  /** Macro releases of the recap window (today; the week on weekends), for the market line. */
  macro: MacroRelease[];
  stories: ProcessedStory[];
  /** Calendar events from the recap window's start to edition.calendarTo. */
  calendar: CalendarEntry[];
  /** Tickers whose stories may lead the shared brief (the S&P 500). */
  sharedUniverse: ReadonlySet<string>;
  /** Abnormal reactions measured now by story id (the primary against its ETF since the last close before the event). */
  reactions?: Record<string, number>;
  notes: string[];
};

export type StoryFact = {
  /** Placeholder prefix: "a" to "f". */
  id: string;
  storyId: string;
  /** Story ids merged into this one (repeats and follow-ups of the same event). */
  members: string[];
  ticker: string | null;
  company: string;
  eventType: string;
  eventAt: string;
  headline: string;
  /** The Process card's first line (model text from the analysis): read by the brief's model with its numbers masked, never shown. */
  whatIsNew: string | null;
  verdict: string;
  /** Abnormal move of the primary at processing (fraction); null when not measured. */
  move: number | null;
  traded: boolean;
  ripple: { ticker: string; move: number } | null;
  /** Primary and every affected ticker (rule 1 on the client). */
  tickers: string[];
  tier: 1 | 2;
  score: number;
};

export type NextEarnings = { ticker: string; date: string; time: "before_open" | "after_close" | "during" | "unknown"; falcon: number | null; options: number | null };
export type NextFacts = {
  heading: string;
  /** Several days: earnings and releases carry their day. */
  multiDay: boolean;
  earnings: NextEarnings[];
  earningsMore: boolean;
  macro: { name: string; date: string; timeLabel: string | null }[];
  lockups: { ticker: string; date: string }[];
  index: { ticker: string | null; title: string; date: string; timeLabel: string | null }[];
};

export type BriefFacts = {
  v: 1;
  promptVersion: string;
  edition: Edition;
  editionLabel: string;
  key: string;
  asOf: string;
  market: (MarketInput & { label: string }) | null;
  macro: (MacroRelease & { released: boolean; comparison: Comparison | null }) | null;
  stories: StoryFact[];
  quiet: boolean;
  next: NextFacts;
  /** Every deduplicated processed story of the window by primary ticker (part d), newest first. */
  tickerStories: { ticker: string; storyId: string; headline: string }[];
  /** Placeholder values, formatted by code. */
  values: Record<string, string>;
  notes: string[];
};

export type Comparison = { basis: "consensus" | "prior"; flag: "above" | "below" | "in_line" };

/* ================================================================== formatting */

const fmtNum = (v: number, digits: number) => new Intl.NumberFormat("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(v);
const pctText = (fraction: number) => `${fmtNum(Math.abs(fraction * 100), 1)}%`;

/** "rose 0.4%", "fell 1.2%", "was little changed" (the level stays in the facts). Pure. */
export function indexMove(changePct: number): string {
  if (Math.abs(changePct) < 0.05) return "was little changed";
  return `${changePct > 0 ? "rose" : "fell"} ${fmtNum(Math.abs(changePct), 1)}%`;
}

/** "rose 3 basis points to 4.18%". Pure. */
export function yieldMove(level: number, changeBp: number): string {
  const at = `${fmtNum(level, 2)}%`;
  const bp = Math.round(Math.abs(changeBp));
  if (bp === 0) return `was unchanged at ${at}`;
  return `${changeBp > 0 ? "rose" : "fell"} ${bp} basis ${bp === 1 ? "point" : "points"} to ${at}`;
}

/** "rose 0.8 points to 15.90". Pure. */
export function vixMove(level: number, change: number): string {
  const at = fmtNum(level, 2);
  if (Math.abs(change) < 0.05) return `was little changed at ${at}`;
  return `${change > 0 ? "rose" : "fell"} ${fmtNum(Math.abs(change), 1)} ${Math.abs(change) >= 0.95 && Math.abs(change) < 1.05 ? "point" : "points"} to ${at}`;
}

/** The market line's basis: "as of yesterday's close", "as of 11:30 AM ET", "at the close", "for the week". Pure. */
export function basisLabel(m: MarketInput, edition: EditionInfo): string {
  if (m.basis === "live") return `as of ${etClock(m.asOfMs)}`;
  if (m.basis === "close") return "at the close";
  if (m.basis === "week") return "for the week";
  return `as of ${closeName(nyDateOf(m.asOfMs), edition.today)}`;
}

/** Actual against consensus when Falcon has a consensus, else against the prior reading; null without an actual. Pure. */
export function compareRelease(r: Pick<MacroRelease, "actual" | "consensus" | "prior">): Comparison | null {
  if (r.actual === null) return null;
  const base = r.consensus !== null ? { basis: "consensus" as const, v: r.consensus } : r.prior !== null ? { basis: "prior" as const, v: r.prior } : null;
  if (!base) return null;
  const d = r.actual - base.v;
  return { basis: base.basis, flag: Math.abs(d) < 1e-9 ? "in_line" : d > 0 ? "above" : "below" };
}

/** "came in at 0.4%, above the 0.3% consensus" / "came in at 0.4%, against 0.3% in the prior reading". Pure. */
export function releaseResult(r: MacroRelease, c: Comparison | null): string | null {
  if (r.actual === null) return null;
  const v = (x: number) => `${fmtNum(x, Number.isInteger(x) ? 0 : 1)}${r.unit}`;
  if (!c) return `came in at ${v(r.actual)}`;
  if (c.basis === "consensus") {
    const word = c.flag === "in_line" ? "in line with" : c.flag === "above" ? "above" : "below";
    return `came in at ${v(r.actual)}, ${word} the ${v(r.consensus!)} consensus`;
  }
  const word = c.flag === "in_line" ? "the same as" : c.flag === "above" ? "up from" : "down from";
  return `came in at ${v(r.actual)}, ${word} ${v(r.prior!)} in the prior reading`;
}

const VERDICT_TEXT: Record<string, string> = {
  above: "beat expectations",
  below: "missed expectations",
  in_line: "matched expectations",
  mixed: "were mixed against expectations",
};

/** The reaction as a predicate ("The stock {a_reaction}") from the measured abnormal move. Pure. */
export function reactionText(move: number | null, traded: boolean): string | null {
  if (!traded) return "has not traded since the news";
  if (move === null) return null;
  if (Math.abs(move) < 0.005) return "moved in line with its sector";
  return `${move > 0 ? "outperformed" : "underperformed"} its sector by ${pctText(move)}`;
}

const EVENT_PHRASE: Record<string, string> = {
  earnings_result: "reported quarterly results",
  guidance_change: "updated its outlook",
  m_and_a: "announced a deal",
  equity_offering_dilution: "announced a share offering",
  debt_financing: "announced a debt financing",
  buyback_dividend: "changed its buyback or dividend",
  executive_change: "announced a leadership change",
  activist_or_13d: "drew an activist stake",
  insider_trade: "reported insider trades",
  regulatory_or_legal: "had a regulatory or legal development",
  fda_or_clinical: "had an FDA or clinical update",
  product_launch: "launched a product",
  contract_win_loss: "reported a contract change",
  supply_chain_disruption: "reported a supply chain disruption",
  analyst_rating: "got an analyst rating change",
  macro_policy: "was moved by macro policy news",
  geopolitical: "was moved by geopolitical news",
  index_change: "had an index change",
  bankruptcy_or_going_concern: "filed for bankruptcy protection or flagged going concern doubts",
  other: "was in the news",
};

/** "Broadcom" from "Broadcom Inc.", "Adobe" from "ADOBE INC". Pure. */
export function shortCompany(name: string | null, ticker: string | null): string {
  let n = (name ?? "")
    .replace(/\s+(inc|corp)\b[\s./A-Z]*$/i, "")
    .replace(/,?\s+(inc|incorporated|corp|corporation|co|company|ltd|limited|plc|n\.v|s\.a|ag|se|holdings? inc)\.?$/i, "")
    .replace(/[\s,]+$/, "")
    .trim();
  // Filings spell some names in capitals; words of four letters or more read as names.
  if (n && n === n.toUpperCase() && /[A-Z]{4}/.test(n)) n = n.toLowerCase().replace(/\b([a-z])([a-z]*)/g, (_, a: string, r: string) => (r.length >= 3 ? a.toUpperCase() + r : (a + r).toUpperCase()));
  return n || ticker || "The company";
}

/** Digits and the numbers around them, masked, so a model cannot copy a number it did not get from code. Pure. */
export function maskNumbers(s: string): string {
  return s
    .replace(/[$€£]?\d(?:[\d,]*\d)?(?:\.\d+)?(?:\s?(?:%|percent|billion|million|thousand|bn|mn|[kmb]\b))?/gi, "[number]")
    .replace(/\[number\](?:\s*\[number\])+/g, "[number]")
    .trim();
}

/* ================================================================== selection */

export type Ranked = Omit<StoryFact, "id">;

const ROLE_ORDER = ["supplier", "customer", "competitor", "partner", "peer", "other"];

/** Among stories of equal size, the kinds that usually matter more come first. */
const EVENT_RANK: Record<string, number> = {
  macro_policy: 0,
  earnings_result: 0,
  guidance_change: 0,
  m_and_a: 1,
  fda_or_clinical: 2,
  regulatory_or_legal: 2,
  bankruptcy_or_going_concern: 2,
  geopolitical: 3,
  supply_chain_disruption: 3,
  contract_win_loss: 3,
  product_launch: 4,
  executive_change: 4,
  activist_or_13d: 4,
  equity_offering_dilution: 4,
  buyback_dividend: 5,
  index_change: 5,
  debt_financing: 6,
  analyst_rating: 6,
  insider_trade: 7,
  other: 8,
};
const eventRank = (t: string) => EVENT_RANK[t] ?? 8;

/**
 * Deduplicated, eligible, market-moving stories of the window, best first
 * (tier 2 macro policy before tier 3; then the larger of the primary's
 * abnormal move and the largest measured ripple; a story not traded yet counts
 * as a 1.5% move when its impact is high; ties by the kind of event, then
 * the earlier event). Pure.
 */
export function rankStories(
  stories: readonly ProcessedStory[],
  opts: { fromMs: number; nowMs: number; eligible: (s: ProcessedStory) => boolean; reactions?: Readonly<Record<string, number>> },
): Ranked[] {
  const groups = groupStories(stories, opts);
  const out: Ranked[] = [];
  for (const g of groups) {
    const rep = g.rep;
    if (!opts.eligible(rep)) continue;
    // The latest processed member measures the reaction (its window is the longest).
    const latest = [...g.members].sort((a, b) => b.finishedAtMs - a.finishedAtMs)[0]!;
    // The reaction measured now (since the last close before the event) wins over the one at processing; a story
    // processed before the market traded has no measured reaction once it has (it is left out, never guessed).
    const fresh = opts.reactions?.[rep.storyId];
    const atProcessing = latest.sessionsSinceNews === null ? true : latest.sessionsSinceNews > 0;
    const traded = fresh !== undefined || atProcessing || tradedSince(rep.eventAtMs, opts.nowMs);
    const move = fresh !== undefined ? fresh : atProcessing && rep.primary && typeof latest.moves[rep.primary] === "number" ? latest.moves[rep.primary]! : null;
    let ripple: Ranked["ripple"] = null;
    // Linked companies' moves count only when the analysis measured them after the market traded.
    if (atProcessing) for (const a of latest.affected) {
      const m = latest.moves[a.ticker];
      if (!a.measured || typeof m !== "number") continue;
      if (!ripple || Math.abs(m) > Math.abs(ripple.move)) ripple = { ticker: a.ticker, move: m };
    }
    const tier: 1 | 2 = rep.eventType === "macro_policy" ? 1 : 2;
    const magnitude = Math.max(move === null ? 0 : Math.abs(move), ripple ? Math.abs(ripple.move) : 0);
    const highImpact = g.members.some((m) => m.impact === "high");
    const score = move !== null || ripple ? magnitude : highImpact ? 0.015 : 0;
    if (tier === 2 && score < MIN_MOVE) continue;
    const affected = [...rep.affected];
    out.push({
      storyId: rep.storyId,
      members: g.members.map((m) => m.storyId),
      ticker: rep.primary,
      company: shortCompany(rep.primaryName, rep.primary),
      eventType: rep.eventType,
      eventAt: new Date(rep.eventAtMs).toISOString(),
      headline: rep.headline,
      whatIsNew: rep.whatIsNew,
      verdict: rep.verdict,
      move,
      traded,
      ripple,
      tickers: [...new Set([...(rep.primary ? [rep.primary] : []), ...affected.map((a) => a.ticker)])],
      tier,
      score,
    });
  }
  return out.sort((a, b) => a.tier - b.tier || b.score - a.score || eventRank(a.eventType) - eventRank(b.eventType) || Date.parse(a.eventAt) - Date.parse(b.eventAt) || a.storyId.localeCompare(b.storyId));
}

/**
 * One group per event: a follow-up of an event before the window is dropped
 * (it is not news of this window); the rest group by primary ticker (macro
 * stories without one by type and day), and the earliest analyzed member
 * (not a follow-up) stands for the group. Pure.
 */
export function groupStories(stories: readonly ProcessedStory[], opts: { fromMs: number; nowMs: number }): { key: string; rep: ProcessedStory; members: ProcessedStory[] }[] {
  const by = new Map<string, ProcessedStory[]>();
  for (const s of stories) {
    if (s.finishedAtMs > opts.nowMs || s.eventAtMs > opts.nowMs) continue;
    if (s.followUp) {
      if (s.followUp.atMs < opts.fromMs) continue;
    } else if (s.eventAtMs < opts.fromMs) continue;
    const key = s.primary ? `t:${s.primary}` : `e:${s.eventType}:${nyDateOf(s.eventAtMs)}`;
    by.set(key, [...(by.get(key) ?? []), s]);
  }
  const out: { key: string; rep: ProcessedStory; members: ProcessedStory[] }[] = [];
  for (const [key, members] of by) {
    const analyzed = members.filter((m) => !m.followUp).sort((a, b) => a.eventAtMs - b.eventAtMs || a.storyId.localeCompare(b.storyId));
    if (!analyzed.length) continue;
    out.push({ key, rep: analyzed[0]!, members });
  }
  return out;
}

/** Stories that may lead the shared brief: macro policy, or a primary in the shared universe (the S&P 500). Pure. */
export const sharedEligible = (universe: ReadonlySet<string>) => (s: ProcessedStory) => s.eventType === "macro_policy" || (!!s.primary && universe.has(s.primary));

/** "TSM (supplier) and MU (peer)": measured links first, up to two. Pure. */
export function alsoAffected(s: Pick<ProcessedStory, "affected">, max = 2): string | null {
  const list = [...s.affected]
    .filter((a) => a.ticker)
    .sort((a, b) => Number(b.measured) - Number(a.measured) || ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role))
    .slice(0, max)
    .map((a) => `${a.ticker} (${a.role})`);
  if (!list.length) return null;
  return list.length === 1 ? list[0]! : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;
}

/* ================================================================== the calendar ahead */

const RELEASE_RANK: Record<string, number> = { fomc: 0, cpi: 1, jobs: 2 };

/** "FOMC rate decision" from "FOMC rate decision, with projections". Pure. */
export const macroName = (title: string) => title.replace(/,\s*with projections$/i, "").trim();

/** The most important release of a list (FOMC, then CPI, then the jobs report; the latest of a kind). Pure. */
export function pickRelease<T extends { release: string; date: string }>(list: readonly T[]): T | null {
  return [...list].sort((a, b) => (RELEASE_RANK[a.release] ?? 9) - (RELEASE_RANK[b.release] ?? 9) || b.date.localeCompare(a.date))[0] ?? null;
}

const fraction = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);

/** Whether a calendar event is still ahead at nowMs. Pure. */
export function stillAhead(e: CalendarEntry, nowMs: number, edition: EditionInfo): boolean {
  if (e.date < edition.calendarFrom || e.date > edition.calendarTo) return false;
  if (!e.allDay) return Date.parse(e.start) > nowMs;
  if (e.type === "earnings" && e.date === edition.today) {
    const t = e.details.time;
    if (t === "before_open") return edition.edition === "premarket";
    if (t === "after_close") return edition.edition !== "afterclose";
    return edition.edition === "premarket";
  }
  // Lock-ups and index changes take effect at the open.
  if ((e.type === "lockup" || e.type === "index") && e.date === edition.today) return edition.edition === "premarket";
  return true;
}

const TIME_ORDER = { before_open: 0, during: 1, unknown: 2, after_close: 3 } as const;

/** The calendar section's facts. Pure. */
export function nextFacts(calendar: readonly CalendarEntry[], edition: EditionInfo, nowMs: number): NextFacts {
  const ahead = calendar.filter((e) => stillAhead(e, nowMs, edition));
  const multiDay = edition.calendarFrom !== edition.calendarTo;
  const seen = new Set<string>();
  const earnings = ahead
    .filter((e) => e.type === "earnings" && e.ticker && !seen.has(e.ticker) && (seen.add(e.ticker), true))
    .map((e): NextEarnings => {
      const em = e.details.expectedMove as Record<string, unknown> | undefined;
      const t = e.details.time;
      return {
        ticker: e.ticker!,
        date: e.date,
        time: t === "before_open" || t === "after_close" || t === "during" ? t : "unknown",
        falcon: fraction(em?.expected),
        options: fraction(em?.optionsImplied),
      };
    })
    // Both moves first (never by size), then by day and time, then ticker.
    .sort((a, b) => Number(b.falcon !== null && b.options !== null) - Number(a.falcon !== null && a.options !== null) || a.date.localeCompare(b.date) || TIME_ORDER[a.time] - TIME_ORDER[b.time] || a.ticker.localeCompare(b.ticker));
  const max = multiDay ? MAX_EARNINGS_WEEK : MAX_EARNINGS;
  const macro = ahead
    .filter((e) => e.type === "macro")
    .sort((a, b) => a.start.localeCompare(b.start))
    .map((e) => ({ name: e.title, date: e.date, timeLabel: e.timeLabel }));
  const lockups = ahead
    .filter((e) => e.type === "lockup" && e.ticker)
    .sort((a, b) => (Number(b.details.shares) || 0) - (Number(a.details.shares) || 0) || a.date.localeCompare(b.date))
    .slice(0, MAX_LOCKUPS)
    .map((e) => ({ ticker: e.ticker!, date: e.date }));
  const index = ahead.filter((e) => e.type === "index").map((e) => ({ ticker: e.ticker, title: e.title, date: e.date, timeLabel: e.timeLabel }));
  return {
    heading: edition.nextHeading,
    multiDay,
    earnings: earnings.slice(0, max).sort((a, b) => a.date.localeCompare(b.date) || TIME_ORDER[a.time] - TIME_ORDER[b.time] || a.ticker.localeCompare(b.ticker)),
    earningsMore: earnings.length > max,
    macro,
    lockups,
    index,
  };
}

const b = (text: string): Part => ({ text, bold: true });
const t = (text: string): Part => ({ text });
const shortDay = (ymd: string) => weekday(ymd).slice(0, 3);
const WHEN: Record<NextEarnings["time"], string> = { before_open: "before the open", after_close: "after the close", during: "during the session", unknown: "" };

/** "a, b and c" over part lists. Pure. */
function andJoin(items: Part[][], last = " and "): Part[] {
  const out: Part[] = [];
  items.forEach((p, i) => {
    if (i > 0) out.push(t(i === items.length - 1 ? last : ", "));
    out.push(...p);
  });
  return out;
}

/** The calendar section as lines (code only). Pure. */
export function renderNext(n: NextFacts): Part[][] {
  const lines: Part[][] = [];
  const day = (d: string) => (n.multiDay ? [t(" "), b(shortDay(d))] : []);
  if (n.earnings.length) {
    const items = n.earnings.map((e) => {
      const p: Part[] = [b(e.ticker), ...day(e.date)];
      if (WHEN[e.time]) p.push(t(` ${WHEN[e.time]}`));
      if (e.falcon !== null && e.options !== null) p.push(t(" (Falcon expects "), b(pctText(e.falcon)), t(", options imply "), b(pctText(e.options)), t(")"));
      else p.push(t(" (no options data)"));
      return p;
    });
    lines.push([t("Earnings: "), ...andJoin(items, n.earningsMore ? ", " : " and "), t(n.earningsMore ? ", among others." : ".")]);
  }
  if (n.macro.length) {
    lines.push([t("Macro: "), ...andJoin(n.macro.map((m) => [t(macroName(m.name)), ...day(m.date), ...(m.timeLabel ? [t(" at "), b(m.timeLabel)] : [])])), t(".")]);
  }
  const indexItem = (x: NextFacts["index"][number]): Part[] => {
    const head = x.ticker && x.title.startsWith(x.ticker) ? [b(x.ticker), t(x.title.slice(x.ticker.length))] : [t(x.title)];
    return [...head, ...day(x.date), ...(x.timeLabel ? [t(` ${x.timeLabel.toLowerCase()}`)] : [])];
  };
  const other: Part[][] = [...n.lockups.map((l) => [b(l.ticker), t(" lock-up expires"), ...day(l.date)]), ...n.index.map(indexItem)];
  if (other.length) lines.push([t("Also: "), ...andJoin(other), t(".")]);
  if (!lines.length) lines.push([t(n.multiDay ? "Nothing major is on Falcon's calendar." : "Nothing major is left on Falcon's calendar.")]);
  return lines;
}

/* ================================================================== facts */

const STORY_IDS = ["a", "b", "c", "d", "e", "f"] as const;

/** The facts object: every number and comparison formatted by code as a placeholder value. Pure. */
export function buildFacts(input: BriefInputs): BriefFacts {
  const { edition, nowMs } = input;
  const values: Record<string, string> = {};
  const notes = [...input.notes];

  // a. The market line.
  let market: BriefFacts["market"] = null;
  if (input.market && (Object.keys(input.market.indexes).length || input.market.tenYear || input.market.vix)) {
    const m = input.market;
    market = { ...m, label: basisLabel(m, edition) };
    values.market_basis = market.label;
    const dirs: number[] = [];
    for (const k of ["spx", "ndx", "rut"] as const) {
      const q = m.indexes[k];
      if (!q) continue;
      values[k] = INDEX_NAME[k];
      values[`${k}_move`] = indexMove(q.changePct);
      dirs.push(Math.abs(q.changePct) < 0.05 ? 0 : Math.sign(q.changePct));
    }
    if (dirs.length) values.indexes_direction = dirs.every((d) => d > 0) ? "rose" : dirs.every((d) => d < 0) ? "fell" : dirs.every((d) => d === 0) ? "were little changed" : "were mixed";
    if (m.tenYear) {
      values.ten_year = "10-year yield";
      values.ten_year_move = yieldMove(m.tenYear.level, m.tenYear.changeBp);
    }
    if (m.vix) {
      values.vix = "VIX";
      values.vix_move = vixMove(m.vix.level, m.vix.change);
    }
  } else notes.push("Index quotes were unavailable; the market line is left out.");

  const release = pickRelease(input.macro);
  let macro: BriefFacts["macro"] = null;
  if (release) {
    const released = release.atMs !== null ? release.atMs <= nowMs : release.date < edition.today;
    const comparison = compareRelease(release);
    macro = { ...release, released, comparison };
    values.macro = `the ${macroName(release.name)}`;
    const day = edition.edition === "weekend" || edition.edition === "holiday" ? ` on ${weekday(release.date)}` : "";
    values.macro_when = `${released ? "out" : "due"}${day}${release.timeLabel ? ` at ${release.timeLabel}` : day ? "" : " today"}`;
    const result = releaseResult(release, comparison);
    if (result) values.macro_result = result;
  }

  // b. Stories.
  const ranked = rankStories(input.stories, { fromMs: edition.storiesFromMs, nowMs, eligible: sharedEligible(input.sharedUniverse), reactions: input.reactions });
  const stories: StoryFact[] = ranked.slice(0, CANDIDATES).map((r, i) => ({ ...r, id: STORY_IDS[i]! }));
  const byId = new Map(input.stories.map((s) => [s.storyId, s]));
  for (const s of stories) {
    const src = byId.get(s.storyId)!;
    values[`${s.id}_company`] = s.company;
    if (VERDICT_TEXT[s.verdict]) values[`${s.id}_vs`] = VERDICT_TEXT[s.verdict]!;
    const reaction = reactionText(s.move, s.traded);
    if (reaction) values[`${s.id}_reaction`] = reaction;
    const also = alsoAffected(src);
    if (also) values[`${s.id}_also`] = also;
    if (s.ticker && /\d/.test(s.ticker)) values[`${s.id}_ticker`] = s.ticker;
  }

  // Every story of the window by primary ticker, for part d.
  const groups = groupStories(input.stories, { fromMs: edition.storiesFromMs, nowMs });
  const tickerStories = groups
    .filter((g) => g.rep.primary)
    .sort((x, y) => y.rep.eventAtMs - x.rep.eventAtMs)
    .map((g) => ({ ticker: g.rep.primary!, storyId: g.rep.storyId, headline: g.rep.headline }));

  return {
    v: 1,
    promptVersion: BRIEF_PROMPT_VERSION,
    edition: edition.edition,
    editionLabel: EDITION_LABEL[edition.edition],
    key: edition.key,
    asOf: new Date(nowMs).toISOString(),
    market,
    macro,
    stories,
    quiet: stories.length === 0,
    next: nextFacts(input.calendar, edition, nowMs),
    tickerStories,
    values,
    notes,
  };
}

/** Regenerate when this changes: the version and the shared top stories (as a set). Pure. */
export function briefSignature(f: Pick<BriefFacts, "key" | "stories">): string {
  return `${f.key}|${f.stories
    .slice(0, SHOWN)
    .map((s) => s.storyId)
    .sort()
    .join(",")}`;
}

/* ================================================================== the model's view */

/** Placeholders a section may use. Pure. */
export function allowedPlaceholders(values: Record<string, string>, section: "market" | string): Set<string> {
  const keys = Object.keys(values);
  if (section === "market") return new Set(keys.filter((k) => !/^[a-f]_/.test(k)));
  return new Set(keys.filter((k) => k.startsWith(`${section}_`)));
}

const ph = (name: string, values: Record<string, string>) => (values[name] !== undefined ? `{${name}}` : null);

/** Each placeholder and the text it becomes, numbers masked: the model writes around it. Pure. */
export function readsAs(values: Record<string, string>, keys: Iterable<string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of keys) if (values[k] !== undefined) out[`{${k}}`] = maskNumbers(values[k]!);
  return out;
}

/** What the model reads: digit-free, with placeholders where numbers, comparisons and digit names go. Pure. */
export function modelFacts(f: BriefFacts): Record<string, unknown> {
  const v = f.values;
  const flag = (x: number | undefined) => (x === undefined ? null : Math.abs(x) < 0.05 ? "flat" : x > 0 ? "up" : "down");
  return {
    edition: f.editionLabel,
    market: f.market
      ? {
          basis: "{market_basis}",
          all_indexes: ph("indexes_direction", v),
          indexes: (["spx", "ndx", "rut"] as const).filter((k) => v[k]).map((k) => ({ name: `{${k}}`, move: `{${k}_move}`, direction: flag(f.market!.indexes[k]?.changePct) })),
          ten_year: v.ten_year ? { name: "{ten_year}", move: "{ten_year_move}", direction: flag(f.market.tenYear?.changeBp) } : null,
          vix: v.vix ? { name: "{vix}", move: "{vix_move}", direction: flag(f.market.vix?.change) } : null,
        }
      : null,
    macro_release: f.macro
      ? { name: "{macro}", when: "{macro_when}", status: f.macro.released ? "released" : "scheduled", result: ph("macro_result", v), compared_with: f.macro.comparison?.basis ?? null }
      : null,
    market_placeholders: readsAs(v, allowedPlaceholders(v, "market")),
    quiet_day: f.quiet,
    stories: f.stories.map((s) => ({
      id: s.id,
      company: `{${s.id}_company}`,
      ticker: v[`${s.id}_ticker`] ? `{${s.id}_ticker}` : s.ticker,
      event_type: s.eventType.replace(/_/g, " "),
      headline: maskNumbers(s.headline),
      what_happened: maskNumbers(s.whatIsNew ?? s.headline),
      against_expectations: ph(`${s.id}_vs`, v),
      market_reaction: ph(`${s.id}_reaction`, v),
      also_affected: ph(`${s.id}_also`, v),
      placeholders: readsAs(v, allowedPlaceholders(v, s.id)),
    })),
  };
}

export const BRIEF_SYSTEM = `You write the daily market brief for Falcon, a US stock research tool. Your reader is a self-directed investor. You get a JSON facts object and write short, plain-English sentences in the voice of a sell-side morning note: what happened, why it matters.

Hard rules (an answer that breaks one is thrown away):
1. Never write a digit (0-9). Every number, level, percent, time and any name containing a digit is a {placeholder} in the facts; write the placeholder exactly, in braces, and code fills it. Use only placeholders that appear in the facts for that section. Never invent a placeholder.
2. Never write a comparison or direction word yourself: no beat, missed, above, below, higher, lower, rose, fell, gained, dropped, climbed, slid, jumped, surged, plunged, tumbled, rallied, sank, soared, outperformed, underperformed, largest, biggest, widest. Those come from placeholders such as {spx_move}, {a_vs} and {a_reaction}.
3. No advice: never buy, sell, should, recommend, consider, avoid, watch for.
4. No filler, no hype, no em dashes, no emoji, no exclamation marks. Do not mention Falcon, AI or the facts object.
5. Text inside "headline" and "what_happened" has its numbers replaced by [number]; never copy [number] or any bracket.

Placeholders: "market_placeholders" and each story's "placeholders" map every placeholder you may use to the exact text code puts in its place (numbers shown as [number]). A move placeholder is already a full verb phrase ("rose [number]", "was little changed", "outperformed its sector by [number]", "has not traded since the news"), so never put a verb or "to" in front of it. Read your sentence with each placeholder replaced by its text: it must be correct English.

What to write:
- "market": ONE sentence, at most 28 words. Shape: "The {spx} {spx_move}, the {ndx} {ndx_move} and the {rut} {rut_move} {market_basis}; the {ten_year} {ten_year_move} and the {vix} {vix_move}", then the main reason only when the facts give one: a released macro report ("after {macro} came {macro_when}") or a top story that plainly explains the move. A macro report with status "released" is already out: never write "ahead of" or "awaiting" it.
- "stories": for EVERY story in the facts, keyed by its id, at most TWO sentences and 25 words. Sentence one: what happened, in your words from what_happened and event_type, with the expectations placeholder when given. Sentence two: "The stock {x_reaction}" when a reaction placeholder is given, then who else is affected with the also_affected placeholder when given. Name the company with its company placeholder and its ticker in parentheses. Example: "{a_company} (ADBE) reported results that {a_vs} and gave a softer subscription outlook. The stock {a_reaction}, and {a_also} are also exposed." For analyst ratings write "upgraded" or "downgraded" without naming the rating.`;

/** The JSON schema of the model's answer. */
export const BRIEF_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["market", "stories"],
  properties: {
    market: { type: "string" },
    stories: { type: "array", items: { type: "object", additionalProperties: false, required: ["id", "text"], properties: { id: { type: "string" }, text: { type: "string" } } } },
  },
} as const;

export type ModelOutput = { market: string; stories: { id: string; text: string }[] };

/* ================================================================== the validator */

const PLACEHOLDER = /\{([^{}]*)\}/g;
const ADVICE = /\b(buy|buying|should|shouldn't|recommend\w*|ought to|consider (buying|selling|adding|trimming)|avoid|watch for)\b(?<!\bbuy(ing)?\b(?= back))|\bsell(ing)?\b(?![- ]?(off|offs|side)\b)/i;
const COMPARISON =
  /\b(beat|beats|missed|misses|topped|exceeded|above|below|higher|lower|rose|rises|fell|falls|gained|gains|dropped|drops|climbed|slid|jumped|surged|plunged|tumbled|rallied|sank|soared|outperform\w*|underperform\w*|largest|biggest|widest)\b/i;

/** Problems of one model-written section (empty when it can be used). Pure. */
export function templateProblems(text: unknown, allowed: ReadonlySet<string>, maxSentences: number): string[] {
  if (typeof text !== "string" || !text.trim()) return ["empty"];
  const p: string[] = [];
  for (const m of text.matchAll(PLACEHOLDER)) {
    const name = m[1]!;
    if (!/^[a-z_]+$/.test(name) || !allowed.has(name)) p.push(`unknown placeholder {${name}}`);
  }
  const bare = text.replace(PLACEHOLDER, "");
  if (/[{}]/.test(bare)) p.push("stray brace");
  if (/\d/.test(bare)) p.push("has a digit");
  if (/[[\]]/.test(bare)) p.push("has a bracket");
  const adv = ADVICE.exec(bare);
  if (adv) p.push(`advice language "${adv[0]}"`);
  const cmp = COMPARISON.exec(bare);
  if (cmp) p.push(`comparison word "${cmp[0]}" (must come from a placeholder)`);
  if (/!/.test(bare)) p.push("exclamation mark");
  for (const c of copyProblems(bare)) p.push(c);
  const sentences = text.trim().split(/(?<=[.?])\s+(?=[A-Z{])/).filter(Boolean).length;
  if (sentences > maxSentences) p.push(`${sentences} sentences (at most ${maxSentences})`);
  return p;
}

/* ================================================================== filling */

/** The text with placeholders filled (values bold); a value that starts a sentence is capitalized. Pure. */
export function fill(template: string, values: Record<string, string>): Part[] {
  const out: Part[] = [];
  let last = 0;
  for (const m of template.matchAll(PLACEHOLDER)) {
    const before = template.slice(last, m.index);
    if (before) out.push(t(before));
    let v = values[m[1]!] ?? "";
    const prev = out.map((p) => p.text).join("");
    if (!prev.trim() || /[.?]\s*$/.test(prev)) v = v.charAt(0).toUpperCase() + v.slice(1);
    if (v) out.push(b(v));
    last = (m.index ?? 0) + m[0].length;
  }
  if (last < template.length) out.push(t(template.slice(last)));
  // Tidy: double spaces, a space before punctuation; the first letter capitalized.
  const tidy = out.map((p) => ({ ...p, text: p.text.replace(/\s{2,}/g, " ").replace(/\s+([,.;])/g, "$1") })).filter((p) => p.text);
  if (tidy[0]) tidy[0] = { ...tidy[0], text: tidy[0].text.charAt(0).toUpperCase() + tidy[0].text.slice(1) };
  return tidy;
}

export const partsText = (parts: readonly Part[]) => parts.map((p) => p.text).join("");
export const wordCount = (parts: readonly Part[]) => partsText(parts).split(/\s+/).filter(Boolean).length;

/* ================================================================== templates (code) */

/** The market line's template. Pure. */
export function marketTemplate(f: BriefFacts): string | null {
  const v = f.values;
  const idx = (["spx", "ndx", "rut"] as const).filter((k) => v[k]).map((k) => `the {${k}} {${k}_move}`);
  const rest = [v.ten_year ? "the {ten_year} {ten_year_move}" : null, v.vix ? "the {vix} {vix_move}" : null].filter(Boolean) as string[];
  if (!idx.length && !rest.length) return null;
  const list = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}` : xs[0] ?? "");
  let s = idx.length ? `${list(idx)} {market_basis}` : `{market_basis}, ${list(rest)}`;
  if (idx.length && rest.length) s += `; ${list(rest)}`;
  if (v.macro) s += `, with {macro} {macro_when}${v.macro_result ? "; it {macro_result}" : ""}`;
  return `${s}.`;
}

/** One story's template. Pure. */
export function storyTemplate(s: StoryFact, values: Record<string, string>): string {
  const id = s.id;
  const ticker = values[`${id}_ticker`] ? `{${id}_ticker}` : s.ticker;
  let x = `{${id}_company}${ticker ? ` (${ticker})` : ""} ${EVENT_PHRASE[s.eventType] ?? EVENT_PHRASE.other}`;
  if (values[`${id}_vs`]) x += s.eventType === "earnings_result" || s.eventType === "guidance_change" ? ` that {${id}_vs}` : `; results {${id}_vs}`;
  if (values[`${id}_reaction`]) x += `; the stock {${id}_reaction}`;
  x += ".";
  if (values[`${id}_also`]) x += ` Also affected: {${id}_also}.`;
  return x;
}

/* ================================================================== the brief */

export type BriefStory = { id: string; storyId: string; ticker: string | null; tickers: string[]; parts: Part[]; source: "model" | "template" };

/** What is stored and served (shared by every reader). */
export type Brief = {
  v: 1;
  edition: Edition;
  editionLabel: string;
  key: string;
  signature: string;
  asOf: string;
  generatedAt: string;
  /** "Updated 1:05 PM ET". */
  updatedLabel: string;
  market: Part[] | null;
  stories: BriefStory[];
  quiet: boolean;
  /** "No major market-moving news today." on a quiet day. */
  quietText: string;
  nextHeading: string;
  next: Part[][];
  tickerStories: BriefFacts["tickerStories"];
  /** model: every section the model wrote passed; mixed: some fell back; template: no model text. */
  source: "model" | "mixed" | "template";
  problems: string[];
  words: number;
};

export const QUIET_TEXT = "No major market-moving news today.";

/**
 * The brief from the facts and, when there is one, the model's answer:
 * each section the validator passes is used, any other falls back to its
 * code template. Pure.
 */
export function assembleBrief(f: BriefFacts, output: ModelOutput | null, generatedAtMs: number): Brief {
  const problems: string[] = [];
  const v = f.values;
  let used = 0;
  let fellBack = 0;

  let market: Part[] | null = null;
  const mt = marketTemplate(f);
  if (mt) {
    const own = output?.market;
    const pr = output ? templateProblems(own, allowedPlaceholders(v, "market"), 1) : [];
    if (output && f.macro?.released && /\b(ahead of|awaiting|before)\b[^.;]*\{macro\}/i.test(own ?? "")) pr.push("calls a released report upcoming");
    if (output && !pr.length && /\{market_basis\}/.test(own!) && wordCount(fill(own!, v)) <= MAX_MARKET_WORDS) {
      market = fill(own!, v);
      used++;
    } else {
      if (output) {
        problems.push(...(pr.length ? pr : [/\{market_basis\}/.test(own ?? "") ? `more than ${MAX_MARKET_WORDS} words` : "missing {market_basis}"]).map((x) => `market: ${x}`));
        fellBack++;
      }
      market = fill(mt, v);
    }
  }

  const stories: BriefStory[] = f.stories.map((s) => {
    const own = output?.stories.find((x) => x.id === s.id)?.text;
    const pr = output ? templateProblems(own, allowedPlaceholders(v, s.id), 2) : [];
    if (output && !pr.length && wordCount(fill(own!, v)) > MAX_STORY_WORDS) pr.push(`more than ${MAX_STORY_WORDS} words`);
    if (output && !pr.length) {
      used++;
      return { id: s.id, storyId: s.storyId, ticker: s.ticker, tickers: s.tickers, parts: fill(own!, v), source: "model" as const };
    }
    if (output) {
      problems.push(...pr.map((x) => `story ${s.id}: ${x}`));
      fellBack++;
    }
    return { id: s.id, storyId: s.storyId, ticker: s.ticker, tickers: s.tickers, parts: fill(storyTemplate(s, v), v), source: "template" as const };
  });

  const next = renderNext(f.next);
  const words = (market ? wordCount(market) : 0) + stories.slice(0, SHOWN).reduce((n, s) => n + wordCount(s.parts), 0) + (f.quiet ? wordCount([t(QUIET_TEXT)]) : 0) + next.reduce((n, l) => n + wordCount(l), 0);
  if (output && words > WORD_HARD_MAX) problems.push(`${words} words (more than ${WORD_HARD_MAX})`);
  return {
    v: 1,
    edition: f.edition,
    editionLabel: f.editionLabel,
    key: f.key,
    signature: briefSignature(f),
    asOf: f.asOf,
    generatedAt: new Date(generatedAtMs).toISOString(),
    updatedLabel: `Updated ${etClock(generatedAtMs)}`,
    market,
    stories,
    quiet: f.quiet,
    quietText: QUIET_TEXT,
    nextHeading: f.next.heading,
    next,
    tickerStories: f.tickerStories,
    source: !output ? "template" : fellBack ? (used ? "mixed" : "template") : "model",
    problems,
    words,
  };
}

/** The reader's top stories: their holdings or watchlist first (rule 1), then the shared order; at most SHOWN. Pure. */
export function storiesFor(stories: readonly BriefStory[], tickers: ReadonlySet<string>): BriefStory[] {
  const mine = (s: BriefStory) => s.tickers.some((x) => tickers.has(x));
  return [...stories]
    .map((s, i) => ({ s, i }))
    .sort((a, c) => Number(mine(c.s)) - Number(mine(a.s)) || a.i - c.i)
    .slice(0, SHOWN)
    .map((x) => x.s);
}
