/**
 * The Today brief: a short analyst-style note (what happened, why it matters,
 * what's next), in this order:
 *
 *   a. Market line    the S&P 500, Nasdaq-100, Russell 2000, the 10-year yield
 *                     and the VIX against the previous close (the week on
 *                     weekends), plus the day's most important macro release
 *                     when there is one: with its result once out (a report out
 *                     without a result in Falcon's data is left out), as
 *                     scheduled before. When the S&P 500 moves DRIVER_MIN_MOVE or
 *                     more and no released report explains it, a second sentence
 *                     names the main driver: the processed story whose company
 *                     the day's market wrap headlines cite most (marketDriver),
 *                     else "The main driver is not clear yet".
 *   b. Top stories    up to 3, from the stored Process analyses
 *                     (news_processing): what happened against expectations
 *                     (EPS against the estimate on one basis, revenue when the
 *                     data has it), the stock's own move then its sector's
 *                     ("LEN −4.9% (sector +1.2%)"), why it moved against the
 *                     result when it did (a beat that fell, a miss that rose:
 *                     guidance or margins against estimates from the verified
 *                     facts, else "reason not clear yet"), and related companies
 *                     (industry peers, suppliers and graph links, related.ts)
 *                     that moved at least MIN_MOVE more than their sector, with
 *                     their moves. Up to CANDIDATES are written so the reader's
 *                     own holdings can be promoted (rule 1) without another model
 *                     call. Each names the actual change from the analysis'
 *                     verified facts (./brief-events.ts), merged over the
 *                     event's repeats; a story whose stored data does not say is
 *                     left out, never written vaguely.
 *   c. Next           the calendar ahead: earnings with Falcon's expected move
 *                     ("Expected move: 3.7% either direction") and the options
 *                     straddle's implied move to the first expiry after the
 *                     report, with the snapshot day when it is older than the
 *                     last session ("no options data" when missing), macro
 *                     releases, lock-ups and index changes. Code only.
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
import { moveReason, storyEvent, type StoredConsensus, type StoredFact } from "./brief-events.ts";
import { EDITION_LABEL, closeName, etClock, nyDateOf, tradedSince, weekday, type Edition, type EditionInfo } from "./market-session.ts";

export const BRIEF_PROMPT_VERSION = "brief-v5";
/** Stories written per brief (3 shown; the rest let the reader's holdings be promoted). */
export const CANDIDATES = 6;
export const SHOWN = 3;
/** An abnormal move (stock minus sector ETF) at least this large makes a traded story market-moving. */
export const MIN_MOVE = 0.01;
/** Earnings listed in the next section (more: "among others"). */
export const MAX_EARNINGS = 4;
export const MAX_EARNINGS_WEEK = 3;
/** Lock-ups kept in the facts; a reader sees at most MAX_HELD_LOCKUPS, and only of stocks they hold. */
const MAX_LOCKUPS = 10;
export const MAX_HELD_LOCKUPS = 2;
/** Words of a + the shown b + c: past the top, related companies are trimmed (never a story's figures, move or reason); the bounds are noted. */
export const WORD_RANGE = [80, 220] as const;
/** A model section longer than this once filled is rejected (its template is shorter). */
export const MAX_MARKET_WORDS = 60;
export const MAX_STORY_WORDS = 90;
/** An S&P 500 move (percent) at least this large needs its main driver named. */
export const DRIVER_MIN_MOVE = 1;
/** Market wrap headlines that must cite a story's company for it to be named the driver. */
export const DRIVER_MIN_CITES = 2;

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
  /** "%" or "" (appended to values). The jobs report's actual, consensus and prior are payroll changes in thousands. */
  unit: string;
  /** The jobs report's unemployment rate (percent), when the data has it. */
  unemployment?: number | null;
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
  /** The stock's own return and its sector ETF's (fractions) at processing, by ticker; status ok only. */
  returns?: Record<string, Returns>;
  /** The primary's sector ETF (the analysis' benchmark), for measuring the reaction again later. */
  etf: string | null;
  /** Non-primary affected companies, in the analysis' order; link "candidate" when only the text names them. */
  affected: { ticker: string; role: string; direction: string; measured: boolean; name?: string | null; link?: string }[];
  impact: "high" | "mid" | "low" | "none" | null;
  /** The analysis' verified facts (label, value as the source writes it): what the brief says happened comes from these. */
  facts?: StoredFact[];
  /** Yahoo's EPS estimate and actual matched to an earnings report. */
  consensus?: StoredConsensus | null;
};

/** A stock's own return and its sector ETF's over the same window (fractions). */
export type Returns = { stock: number; etf: number };

/** A related company of a story (related.ts) with its move since the last close before the event. */
export type RelatedMove = { ticker: string; role: string; stock: number; etf: number };

/** A market wrap headline (news_items) of the recap window. */
export type WrapHeadline = { headline: string; atMs: number };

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
  /** The same reactions as the stock's own return and its ETF's, by story id. */
  reactionReturns?: Record<string, Returns>;
  /** Related companies' moves by story id (the group's representative), measured now; without it, the analyses' stored moves. */
  related?: Record<string, RelatedMove[]>;
  /** Market wrap headlines since the last close, for naming a large move's driver. */
  wraps?: WrapHeadline[];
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
  /** The primary's own return and its sector ETF's over the same window; null when not measured. */
  own: Returns | null;
  traded: boolean;
  ripple: { ticker: string; move: number } | null;
  /** Primary and every affected ticker (rule 1 on the client). */
  tickers: string[];
  tier: 1 | 2;
  score: number;
};

/** options: the straddle's implied move to the first expiry after the report; optionsAsOf: its snapshot session when older than the last one. */
export type NextEarnings = { ticker: string; date: string; time: "before_open" | "after_close" | "during" | "unknown"; falcon: number | null; options: number | null; optionsAsOf?: string | null };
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
  /** The large move's main driver (marketDriver), when one was looked for and found. */
  driver?: MarketDriver | null;
  stories: StoryFact[];
  quiet: boolean;
  next: NextFacts;
  /** Every deduplicated processed story of the window by primary ticker (part d), newest first. */
  tickerStories: { ticker: string; storyId: string; headline: string }[];
  /** Placeholder values, formatted by code. A value with placeholders of its own ("{a_event}") is a clause, expanded when filled. */
  values: Record<string, string>;
  /** Market-moving stories left out because the stored data does not say what happened (scanned while filling CANDIDATES). */
  dropped: { storyId: string; ticker: string | null; eventType: string }[];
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

/**
 * A released report's result as a clause, with its day when given (" on
 * Wednesday"): "the Fed held rates at 3.75%", "the Fed cut rates by 0.25
 * points to 3.50%", "the CPI inflation report came in at 0.3% on Wednesday,
 * above the 0.2% consensus", "the jobs report showed 150,000 jobs added, with
 * unemployment at 4.2%". Null without an actual (a past report without one is
 * left out of the brief, never described). Pure.
 */
export function macroResultClause(r: MacroRelease, c: Comparison | null, day = ""): string | null {
  if (r.actual === null) return null;
  const pct = (x: number) => `${fmtNum(x, Number.isInteger(x * 4) && !Number.isInteger(x) ? 2 : Number.isInteger(x) ? 0 : 2)}%`;
  if (r.release === "fomc") {
    const at = pct(r.actual);
    if (r.prior === null) return `the Fed set rates at ${at}${day}`;
    const d = Math.round((r.actual - r.prior) * 100) / 100;
    if (d === 0) return `the Fed held rates at ${at}${day}`;
    return `the Fed ${d < 0 ? "cut" : "raised"} rates by ${fmtNum(Math.abs(d), 2)} ${Math.abs(d) === 1 ? "point" : "points"} to ${at}${day}`;
  }
  if (r.release === "jobs") {
    const jobs = (k: number) => new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(Math.abs(k * 1000));
    let s = `the jobs report showed ${jobs(r.actual)} jobs ${r.actual < 0 ? "lost" : "added"}${day}`;
    if (r.consensus !== null) s += ` against ${jobs(r.consensus)} ${r.consensus < 0 ? "lost" : "added"} expected`;
    if (typeof r.unemployment === "number" && Number.isFinite(r.unemployment)) s += `, with unemployment at ${fmtNum(r.unemployment, 1)}%`;
    return s;
  }
  const res = releaseResult(r, c);
  if (!res) return null;
  // The day goes after the reading: "came in at 0.3% on Wednesday, above the 0.2% consensus".
  const i = res.indexOf(", ");
  const withDay = i < 0 ? `${res}${day}` : `${res.slice(0, i)}${day}${res.slice(i)}`;
  return `the ${macroName(r.name)} ${withDay}`;
}

/** "+1.8%", "−4.2%" (a fraction). Pure. */
export const pctSigned = (fraction: number) => signed(fraction * 100, 1, "%");

/**
 * The stock's move, its own first, then its sector's: "LEN −4.2% (sector
 * +1.8%)"; "LEN −4.2% against its sector" when only the difference was
 * stored; "LEN has not traded since the news". Pure.
 */
export function reactionText(ticker: string, own: Returns | null, move: number | null, traded: boolean): string | null {
  if (!traded) return `${ticker} has not traded since the news`;
  if (own) return `${ticker} ${pctSigned(own.stock)} (sector ${pctSigned(own.etf)})`;
  if (move === null) return null;
  return `${ticker} ${pctSigned(move)} against its sector`;
}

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
  opts: { fromMs: number; nowMs: number; eligible: (s: ProcessedStory) => boolean; reactions?: Readonly<Record<string, number>>; reactionReturns?: Readonly<Record<string, Returns>> },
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
    const own = fresh !== undefined ? (opts.reactionReturns?.[rep.storyId] ?? null) : atProcessing && rep.primary ? (latest.returns?.[rep.primary] ?? null) : null;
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
      own,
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

/**
 * "DHI (peer) −2.3% (sector +1.2%) and IBP (supplier) −3.1% (sector +1.2%)":
 * related companies that moved at least MIN_MOVE more (or less) than their
 * sector, largest first, up to `max`; null when none did. Pure.
 */
export function alsoAffected(related: readonly RelatedMove[], max = 2): string | null {
  const list = related
    .filter((a) => a.ticker && Math.abs(a.stock - a.etf) >= MIN_MOVE)
    .sort((a, b) => Math.abs(b.stock - b.etf) - Math.abs(a.stock - a.etf) || ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role) || a.ticker.localeCompare(b.ticker))
    .slice(0, max)
    .map((a) => `${a.ticker} (${a.role}) ${pctSigned(a.stock)} (sector ${pctSigned(a.etf)})`);
  if (!list.length) return null;
  return list.length === 1 ? list[0]! : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;
}

/** A story's related companies with the moves its analysis stored (measured links only), when none were measured now. Pure. */
export function storedRelated(s: Pick<ProcessedStory, "affected" | "returns">): RelatedMove[] {
  return s.affected.flatMap((a) => {
    const r = s.returns?.[a.ticker];
    return a.measured && r ? [{ ticker: a.ticker, role: a.role, stock: r.stock, etf: r.etf }] : [];
  });
}

/* ================================================================== the market's driver */

/** The day's driver: a processed story and how many market wrap headlines cite its company. */
export type MarketDriver = { storyId: string; ticker: string; company: string; headline: string; cites: number };

const WRAP_RE =
  /\b(?:stock futures|(?:dow(?: jones)?|s&p 500|nasdaq)(?:,? [a-z&0-9 ,]+)? futures|futures (?:rise|fall|climb|slip|gain|jump|edge|point|rally|drop|surge|advance|higher|lower)|wall street (?:extends|rall|falls|rises|climbs|slides|gains|drops|opens|closes|ends|off)|stock market today|stocks? (?:rise|rally|rallies|climb|jump|gain|fall|slide|drop|surge|rebound|open|set|head|extend)|markets? (?:rally|rise|gain|bounce|rebound|fall|slide)|market (?:bounce|rally|rebound|selloff|sell-off)|closing bell|pull wall street)/i;
/** A single stock's note against the market ("Delta Air Lines (DAL) Stock Declines While Market Improves"), not a wrap. */
const ONE_STOCK_RE = /\([A-Z.]{1,6}\) (?:stock|outpaces|laps|beats|rises|falls|sinks|dips|slides|declines|moves)|\bwhy \S+ (?:\([A-Z.]+\) )?(?:outpaced|stock)/i;

/** Whether a headline reports on the whole market (a wrap, a futures or a closing-bell note). Pure. */
export const isMarketWrap = (headline: string) => WRAP_RE.test(headline) && !ONE_STOCK_RE.test(headline);

/** Words too common to name a company in a headline by themselves. */
const COMMON_FIRST = /^(?:general|american|united|first|national|international|global|advanced|applied|royal|western|eastern|southern|northern|new|great|digital|first|the)$/i;

/** Whether a headline cites a company: its name, its first word when distinctive, or its ticker in capitals. Pure. */
export function citesCompany(headline: string, ticker: string, company: string): boolean {
  const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (company && new RegExp(`\\b${esc(company)}\\b`, "i").test(headline)) return true;
  const first = company.split(/\s+/)[0] ?? "";
  if (first.length >= 4 && !COMMON_FIRST.test(first) && new RegExp(`\\b${esc(first)}(?:'s|’s)?\\b`, "i").test(headline)) return true;
  return ticker.length >= 2 && new RegExp(`(?<![A-Za-z$])${esc(ticker)}(?![A-Za-z])`).test(headline);
}

/**
 * The processed story whose company the market wrap headlines of the window
 * cite most (at least DRIVER_MIN_CITES), among high-impact stories processed
 * by now (one per company: the latest). Null when none is cited enough. Pure.
 */
export function marketDriver(stories: readonly ProcessedStory[], wraps: readonly WrapHeadline[], opts: { fromMs: number; nowMs: number }): MarketDriver | null {
  const heads = wraps.filter((w) => w.atMs >= opts.fromMs && w.atMs <= opts.nowMs && isMarketWrap(w.headline)).map((w) => w.headline);
  if (!heads.length) return null;
  const latest = new Map<string, ProcessedStory>();
  for (const s of stories) {
    if (!s.primary || s.impact !== "high" || s.finishedAtMs > opts.nowMs) continue;
    const prev = latest.get(s.primary);
    if (!prev || s.finishedAtMs > prev.finishedAtMs) latest.set(s.primary, s);
  }
  let best: MarketDriver | null = null;
  for (const s of latest.values()) {
    const company = shortCompany(s.primaryName, s.primary);
    const cites = heads.filter((h) => citesCompany(h, s.primary!, company)).length;
    if (cites >= DRIVER_MIN_CITES && (!best || cites > best.cites)) best = { storyId: s.storyId, ticker: s.primary!, company, headline: s.headline, cites };
  }
  return best;
}

/** A headline as quoted text: dashes and double quotes normalized, no final period. Pure. */
export const quotedHeadline = (h: string) =>
  h
    .replace(/\s*[—–]\s*/g, ", ")
    .replace(/["“”]/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.!]+$/, "");

/** A typical day's move, for picking the market line's second mover: percent for indexes, basis points for the yield, percent of its level for the VIX. */
export const TYPICAL_MOVE = { ndx: 1.1, rut: 1.3, ten_year: 5, vix: 6 } as const;
/** The second mover must be at least this share of its typical day to be named. */
export const NOTABLE_RATIO = 0.75;

/** The market line's second mover besides the S&P 500 (none when nothing moved much). Pure. */
export function notableMover(m: Pick<MarketInput, "indexes" | "tenYear" | "vix">): "ndx" | "rut" | "ten_year" | "vix" | null {
  const cands: ["ndx" | "rut" | "ten_year" | "vix", number][] = [];
  if (m.indexes.ndx) cands.push(["ndx", Math.abs(m.indexes.ndx.changePct) / TYPICAL_MOVE.ndx]);
  if (m.indexes.rut) cands.push(["rut", Math.abs(m.indexes.rut.changePct) / TYPICAL_MOVE.rut]);
  if (m.tenYear) cands.push(["ten_year", Math.abs(m.tenYear.changeBp) / TYPICAL_MOVE.ten_year]);
  if (m.vix && m.vix.level - m.vix.change > 0) cands.push(["vix", (Math.abs(m.vix.change) / (m.vix.level - m.vix.change)) * 100 / TYPICAL_MOVE.vix]);
  const top = cands.sort((a, b) => b[1] - a[1])[0];
  return top && top[1] >= NOTABLE_RATIO ? top[0] : null;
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
      // The straddle's own implied move (to the first expiry after the report); the event-only figure only when a
      // calendar stored before the straddle field is read. Its snapshot day shows when it is older than the last session.
      const snap = typeof em?.optionsSnapshot === "string" ? em.optionsSnapshot : null;
      return {
        ticker: e.ticker!,
        date: e.date,
        time: t === "before_open" || t === "after_close" || t === "during" ? t : "unknown",
        falcon: fraction(em?.expected),
        options: fraction(em?.straddleImplied) ?? fraction(em?.optionsImplied),
        optionsAsOf: snap && snap < edition.prevSession ? snap : null,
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
/** "Dec 15". Pure. */
const monthDay = (ymd: string) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${ymd}T12:00:00Z`));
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

/** The calendar section's pieces: the earnings and macro lines, index changes (shown to everyone) and lock-ups (shown to holders). */
export type NextParts = { lines: Part[][]; index: Part[][]; lockups: { ticker: string; parts: Part[] }[]; empty: string };

/** The calendar section's pieces (code only). Pure. */
export function nextParts(n: NextFacts): NextParts {
  const lines: Part[][] = [];
  const day = (d: string) => (n.multiDay ? [t(" "), b(shortDay(d))] : []);
  if (n.earnings.length) {
    const items = n.earnings.map((e) => {
      const p: Part[] = [b(e.ticker), ...day(e.date)];
      if (WHEN[e.time]) p.push(t(` ${WHEN[e.time]}`));
      if (e.falcon !== null && e.options !== null) {
        p.push(t(" (Expected move: "), b(pctText(e.falcon)), t(" either direction; options imply "), b(pctText(e.options)));
        if (e.optionsAsOf) p.push(t(", priced "), b(monthDay(e.optionsAsOf)));
        p.push(t(")"));
      } else p.push(t(" (no options data)"));
      return p;
    });
    lines.push([t("Earnings: "), ...andJoin(items, n.earningsMore ? ", " : " and "), t(n.earningsMore ? ", among others." : ".")]);
  }
  if (n.macro.length) {
    lines.push([t("Macro: "), ...andJoin(n.macro.map((m) => [t(macroName(m.name)), ...day(m.date), ...(m.timeLabel ? [t(" at "), b(m.timeLabel)] : [])])), t(".")]);
  }
  const indexItem = (x: NextFacts["index"][number]): Part[] => {
    // "OGN leaves S&P SmallCap 600" reads "leaves the S&P SmallCap 600".
    const title = x.title.replace(/\b(joins|leaves|enters|exits) (?!the )/, "$1 the ");
    const head = x.ticker && title.startsWith(x.ticker) ? [b(x.ticker), t(title.slice(x.ticker.length))] : [t(title)];
    // Over several days the day is enough (index changes take effect at the open).
    return [...head, ...day(x.date), ...(x.timeLabel && !n.multiDay ? [t(` ${x.timeLabel.toLowerCase()}`)] : [])];
  };
  return {
    lines,
    index: n.index.map(indexItem),
    lockups: n.lockups.map((l) => ({ ticker: l.ticker, parts: [b(l.ticker), t(" lock-up expires"), ...day(l.date)] })),
    empty: n.multiDay ? "Nothing major is on Falcon's calendar." : "Nothing major is left on Falcon's calendar.",
  };
}

/** The calendar section for one reader: lock-ups only of stocks they hold (at most MAX_HELD_LOCKUPS), index changes for everyone. Pure. */
export function composeNext(p: NextParts, tickers: ReadonlySet<string> = new Set()): Part[][] {
  const held = p.lockups.filter((l) => tickers.has(l.ticker)).slice(0, MAX_HELD_LOCKUPS);
  const also = [...held.map((l) => l.parts), ...p.index];
  const lines = [...p.lines];
  if (also.length) lines.push([t("Also: "), ...andJoin(also), t(".")]);
  return lines.length ? lines : [[t(p.empty)]];
}

/** The shared calendar section (no lock-ups). Pure. */
export const renderNext = (n: NextFacts): Part[][] => composeNext(nextParts(n));

/** The brief's calendar section for a reader; a brief stored before the pieces existed keeps its own lines. Pure. */
export function nextFor(brief: Pick<Brief, "next" | "nextParts">, tickers: ReadonlySet<string>): Part[][] {
  return brief.nextParts ? composeNext(brief.nextParts, tickers) : brief.next;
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
    // The line names the S&P 500 and at most one other mover: the largest against its typical day.
    const other = notableMover(m);
    if (other) {
      values.other = values[other]!;
      values.other_move = values[`${other}_move`]!;
    }
    if (!values.spx) notes.push("No S&P 500 quote; the market line leads with the other mover only.");
  } else notes.push("Index quotes were unavailable; the market line is left out.");

  const release = pickRelease(input.macro);
  let macro: BriefFacts["macro"] = null;
  if (release) {
    const released = release.atMs !== null ? release.atMs <= nowMs : release.date < edition.today;
    const comparison = compareRelease(release);
    const day = edition.edition === "weekend" || edition.edition === "holiday" || release.date !== edition.today ? ` on ${weekday(release.date)}` : "";
    if (released) {
      // A released report is named only with its result; without one in Falcon's data it is left out.
      const result = macroResultClause(release, comparison, day);
      if (result) {
        macro = { ...release, released, comparison };
        values.macro_result = result;
      } else notes.push(`${macroName(release.name)} is out but Falcon has no result for it; the market line leaves it out.`);
    } else {
      macro = { ...release, released, comparison };
      values.macro = `the ${macroName(release.name)}`;
      values.macro_when = `due${day || " today"}${release.timeLabel ? ` at ${release.timeLabel}` : ""}`;
    }
  }

  // The main driver of a large move today (open, after the close), when no released report explains it: the story
  // the market wraps since the last close cite most.
  let driver: MarketDriver | null = null;
  const spxMove = input.market?.indexes.spx?.changePct;
  if ((edition.edition === "open" || edition.edition === "afterclose") && typeof spxMove === "number" && Math.abs(spxMove) >= DRIVER_MIN_MOVE && !values.macro_result) {
    driver = marketDriver(input.stories, input.wraps ?? [], { fromMs: edition.storiesFromMs, nowMs });
    values.market_driver = driver
      ? `the main driver named in market wrap headlines is ${driver.company} (${driver.ticker}): "${quotedHeadline(driver.headline)}"`
      : "the main driver is not clear yet";
  }

  // b. Stories.
  const ranked = rankStories(input.stories, { fromMs: edition.storiesFromMs, nowMs, eligible: sharedEligible(input.sharedUniverse), reactions: input.reactions, reactionReturns: input.reactionReturns });
  // Each story says what happened (brief-events.ts) or is left out: never a vague line.
  const byId = new Map(input.stories.map((s) => [s.storyId, s]));
  const stories: StoryFact[] = [];
  const dropped: BriefFacts["dropped"] = [];
  for (const r of ranked) {
    if (stories.length >= CANDIDATES) break;
    const id = STORY_IDS[stories.length]!;
    const src = byId.get(r.storyId)!;
    // The event's repeats (the release, the wire stories) each verified some figures: read them together, the representative's first.
    const members = r.members.map((m) => byId.get(m)).filter((m): m is ProcessedStory => !!m);
    const seen = new Set<string>();
    const facts = [src, ...members.filter((m) => m !== src)]
      .flatMap((m) => m.facts ?? [])
      .filter((f) => {
        const k = `${f.label}|${f.value}`;
        return !seen.has(k) && (seen.add(k), true);
      });
    const consensus = src.consensus ?? members.find((m) => m.consensus)?.consensus ?? null;
    const event = storyEvent({ id, eventType: r.eventType, ticker: r.ticker, company: r.company, headline: r.headline, whatIsNew: r.whatIsNew, verdict: r.verdict, facts, consensus, affected: src.affected });
    if (!event) {
      dropped.push({ storyId: r.storyId, ticker: r.ticker, eventType: r.eventType });
      continue;
    }
    stories.push({ ...r, id });
    values[`${id}_company`] = r.company;
    if (r.ticker && /\d/.test(r.ticker)) values[`${id}_ticker`] = r.ticker;
    Object.assign(values, event.values);
    values[`${id}_event`] = event.template;
    const reaction = r.ticker ? reactionText(r.ticker, r.own, r.move, r.traded) : null;
    if (reaction) values[`${id}_reaction`] = reaction;
    // A beat that fell or a miss that rose: why, from the verified figures, else said to be unclear.
    const moved = r.own ? r.own.stock : r.move;
    if (r.traded && moved !== null && event.surprise) {
      const fell = moved <= -MIN_MOVE;
      const rose = moved >= MIN_MOVE;
      if ((event.surprise === "above" && fell) || (event.surprise === "below" && rose)) {
        const why = moveReason({ facts }, fell ? "below" : "above");
        const lead = fell ? "the stock fell despite the beat" : "the stock rose despite the miss";
        values[`${id}_reason`] = why ? `${lead}: ${why}` : `${lead}; reason not clear yet`;
      }
    }
    const also = alsoAffected(input.related ? (input.related[r.storyId] ?? []) : storedRelated(src));
    if (also) values[`${id}_also`] = also;
  }
  if (dropped.length) notes.push(`Left out for lack of specifics: ${dropped.map((d) => `${d.ticker ?? d.storyId} (${d.eventType})`).join(", ")}.`);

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
    driver,
    stories,
    quiet: stories.length === 0,
    next: nextFacts(input.calendar, edition, nowMs),
    tickerStories,
    values,
    dropped,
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

/** The market line's placeholders: the S&P 500, one other mover and the release (the rest stay in the facts). */
const MARKET_KEYS = new Set(["market_basis", "spx", "spx_move", "other", "other_move", "macro", "macro_when", "macro_result", "market_driver"]);

/** A story's placeholders the model may use: the clause saying what happened, the reaction, why it moved against the result and who else moved (the clause's own parts stay inside it). */
const STORY_KEYS = ["event", "reaction", "reason", "also"];
/** Placeholders a story's text must keep, each once, when the facts have them. */
const STORY_REQUIRED = ["event", "reaction", "reason"];

/** Placeholders a section may use. Pure. */
export function allowedPlaceholders(values: Record<string, string>, section: "market" | string): Set<string> {
  const keys = Object.keys(values);
  if (section === "market") return new Set(keys.filter((k) => MARKET_KEYS.has(k)));
  return new Set(STORY_KEYS.map((k) => `${section}_${k}`).filter((k) => values[k] !== undefined));
}

const ph = (name: string, values: Record<string, string>) => (values[name] !== undefined ? `{${name}}` : null);

/** Each placeholder and the text it becomes, numbers masked: the model writes around it. Pure. */
export function readsAs(values: Record<string, string>, keys: Iterable<string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of keys) if (values[k] !== undefined) out[`{${k}}`] = maskNumbers(partsText(fill(`{${k}}`, values)));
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
          sp500: v.spx ? { name: "{spx}", move: "{spx_move}", direction: flag(f.market.indexes.spx?.changePct) } : null,
          other_mover: v.other ? { name: "{other}", move: "{other_move}" } : null,
          main_driver: ph("market_driver", v),
        }
      : null,
    macro_release: f.macro ? (f.macro.released ? { status: "released", result: ph("macro_result", v) } : { status: "scheduled", name: "{macro}", when: "{macro_when}" }) : null,
    market_placeholders: readsAs(v, allowedPlaceholders(v, "market")),
    quiet_day: f.quiet,
    stories: f.stories.map((s) => ({
      id: s.id,
      event_type: s.eventType.replace(/_/g, " "),
      what_happened: `{${s.id}_event}`,
      market_reaction: ph(`${s.id}_reaction`, v),
      move_against_result: ph(`${s.id}_reason`, v),
      also_affected: ph(`${s.id}_also`, v),
      placeholders: readsAs(v, allowedPlaceholders(v, s.id)),
    })),
  };
}

export const BRIEF_SYSTEM = `You write the daily market brief for Falcon, a US stock research tool. Your reader is a self-directed investor. You get a JSON facts object and write short, plain-English sentences in the voice of a sell-side morning note: what happened, why it matters.

Hard rules (an answer that breaks one is thrown away):
1. Never write a digit (0-9). Every number, level, percent, time and any name containing a digit is a {placeholder} in the facts; write the placeholder exactly, in braces, and code fills it. Use only placeholders that appear in the facts for that section. Never invent a placeholder.
2. Never write a comparison or direction word yourself: no beat, missed, above, below, higher, lower, rose, fell, gained, dropped, climbed, slid, jumped, surged, plunged, tumbled, rallied, sank, soared, outperformed, underperformed, largest, biggest, widest. Those come from placeholders such as {spx_move}, {a_event} and {a_reaction}.
3. No advice: never buy, sell, should, recommend, consider, avoid, watch for.
4. No filler, no hype, no em dashes, no emoji, no exclamation marks. Do not mention Falcon, AI or the facts object.
5. Placeholder texts show numbers as [number]; never copy [number] or any bracket.

Placeholders: "market_placeholders" and each story's "placeholders" map every placeholder you may use to the exact text code puts in its place (numbers shown as [number]). A move placeholder is already a full verb phrase ("rose [number]", "was little changed"), so never put a verb or "to" in front of it; a story's {x_reaction} is a ticker with its move and its sector's ("LEN [number] (sector [number])") and stands as a sentence of its own. Read your sentence with each placeholder replaced by its text: it must be correct English. Your answer must contain the placeholders themselves, in braces ("{spx_move}", "{a_event}"), never the text they stand for: that text is shown only so your grammar fits. An answer that writes "[number]" or a move in words instead of its placeholder is thrown away.

What to write:
- "market": at most TWO sentences, 55 words in all. Sentence one: "The {spx} {spx_move} {market_basis}", then ", and the {other} {other_move}" only when other_mover is given, then a released macro report with its result (", after {macro_result}") or a scheduled one (", with {macro} {macro_when}") when given. Never write "ahead of" or "awaiting" a released report. Name no other index, yield or volatility gauge. When main_driver is given, sentence two is "{market_driver}." exactly, and give no other reason for the move.
- "stories": for EVERY story in the facts, keyed by its id, at most FOUR sentences and 85 words in all, in this order: "{x_event}." (a full clause naming the company, its ticker and the figures: add nothing before it and no other company name, rating or figure), then "{x_reaction}." when given, then "{x_reason}." when given, then "Also affected: {x_also}." when given (it names one or two companies with their moves; name no others). Example: "{a_event}. {a_reaction}. {a_reason}. Also affected: {a_also}." A story whose text lacks its {x_event}, or a given {x_reaction} or {x_reason}, is thrown away.`;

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

/**
 * The text with placeholders filled (values bold); a value that starts a
 * sentence is capitalized. A value with placeholders of its own (a story's
 * clause) is expanded first, so only its parts are bold. Pure.
 */
export function fill(template: string, values: Record<string, string>): Part[] {
  for (let depth = 0; depth < 3; depth++) template = template.replace(PLACEHOLDER, (m, k: string) => (values[k]?.includes("{") ? values[k]! : m));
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
  if (!v.spx && !v.other) return null;
  let s = v.spx ? `the {spx} {spx_move} {market_basis}` : `{market_basis}, the {other} {other_move}`;
  if (v.spx && v.other) s += `, and the {other} {other_move}`;
  if (v.macro_result) s += `, after {macro_result}`;
  else if (v.macro) s += `, with {macro} {macro_when}`;
  return v.market_driver ? `${s}. {market_driver}.` : `${s}.`;
}

/** One story's template: what happened, the stock's move, why it moved against the result, who else moved. Pure. */
export function storyTemplate(s: StoryFact, values: Record<string, string>): string {
  const id = s.id;
  let x = `{${id}_event}.`;
  if (values[`${id}_reaction`]) x += ` {${id}_reaction}.`;
  if (values[`${id}_reason`]) x += ` {${id}_reason}.`;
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
  /** The shared calendar section (index changes, no lock-ups); nextFor adds a reader's held lock-ups from nextParts. */
  next: Part[][];
  nextParts?: NextParts;
  tickerStories: BriefFacts["tickerStories"];
  /** model: every section the model wrote passed; mixed: some fell back; template: no model text. */
  source: "model" | "mixed" | "template";
  problems: string[];
  words: number;
  /** The key numbers of this brief, in its order (market line, stories, the next day); code only. */
  metrics: Metric[];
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
    const pr = output ? templateProblems(own, allowedPlaceholders(v, "market"), v.market_driver ? 2 : 1) : [];
    if (output && f.macro?.released && /\b(ahead of|awaiting|before)\b[^.;]*\{macro\}/i.test(own ?? "")) pr.push("calls a released report upcoming");
    if (output && v.market_driver && ((own ?? "").match(/\{market_driver\}/g) ?? []).length !== 1) pr.push("must use {market_driver} once");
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

  // Each story's text: the model's when it passes, else the template; `own` is kept for trimming.
  const base = f.stories.map((s) => {
    const own = output?.stories.find((x) => x.id === s.id)?.text;
    const pr = output ? templateProblems(own, allowedPlaceholders(v, s.id), 4) : [];
    for (const k of STORY_REQUIRED) {
      const name = `${s.id}_${k}`;
      if (output && !pr.length && v[name] !== undefined && (own!.match(new RegExp(`\\{${name}\\}`, "g")) ?? []).length !== 1) pr.push(`must use {${name}} once`);
    }
    // The move ("LEN −4.2% (sector +1.8%)") is a sentence of its own, never the object of a verb.
    if (output && !pr.length && v[`${s.id}_reaction`] !== undefined && !new RegExp(`(?:^|[.?]\\s+)\\{${s.id}_reaction\\}`).test(own!)) pr.push(`{${s.id}_reaction} must start a sentence`);
    if (output && !pr.length && wordCount(fill(own!, v)) > MAX_STORY_WORDS) pr.push(`more than ${MAX_STORY_WORDS} words`);
    if (output && !pr.length) {
      used++;
      return { s, text: own!, source: "model" as const };
    }
    if (output) {
      problems.push(...pr.map((x) => `story ${s.id}: ${x}`));
      fellBack++;
    }
    return { s, text: storyTemplate(s, v), source: "template" as const };
  });

  // Past the word range's top, trim every story alike (the reader may see promoted ones): 1. one related company,
  // 2. none. A story's figures, its move and the reason for it are never cut.
  const parts = nextParts(f.next);
  const next = composeNext(parts);
  const fixed = (market ? wordCount(market) : 0) + (f.quiet ? wordCount([t(QUIET_TEXT)]) : 0) + next.reduce((n, l) => n + wordCount(l), 0);
  let stories: BriefStory[] = [];
  let words = 0;
  let level = 0;
  for (; level <= 2; level++) {
    stories = base.map(({ s, text, source }) => {
      const tx = trimStory(text, s, v, level, source);
      return { id: s.id, storyId: s.storyId, ticker: s.ticker, tickers: s.tickers, parts: fill(tx.text, tx.values), source: tx.source };
    });
    words = fixed + stories.slice(0, SHOWN).reduce((n, x) => n + wordCount(x.parts), 0);
    if (words <= WORD_RANGE[1]) break;
  }
  if (level > 0) problems.push(`trimmed to fit ${WORD_RANGE[1]} words (step ${Math.min(level, 2)})`);
  if (words > WORD_RANGE[1]) problems.push(`${words} words after trimming (more than ${WORD_RANGE[1]})`);
  if (!f.quiet && words < WORD_RANGE[0]) problems.push(`${words} words (fewer than ${WORD_RANGE[0]})`);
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
    nextParts: parts,
    tickerStories: f.tickerStories,
    source: !output ? "template" : fellBack ? (used ? "mixed" : "template") : "model",
    problems,
    words,
    metrics: buildMetrics(f),
  };
}

const sentencesOf = (text: string) => text.trim().split(/(?<=[.?])\s+(?=[A-Z{])/).filter(Boolean);

/**
 * One story at a trim level: 0 as written; 1 one related company; 2 none
 * (the template drops its "Also affected" sentence, the model's text the
 * sentence naming them, or falls back to the template when that is its
 * first). Pure.
 */
export function trimStory(text: string, s: StoryFact, values: Record<string, string>, level: number, source: "model" | "template"): { text: string; values: Record<string, string>; source: "model" | "template" } {
  const key = `${s.id}_also`;
  if (level === 0 || values[key] === undefined) return { text, values, source };
  const one = values[key]?.split(/, | and /)[0];
  const vals = level === 1 && one ? { ...values, [key]: one } : values;
  // One company now: "{a_also} are also exposed" becomes "is".
  if (level === 1) return { text: text.replace(new RegExp(`\\{${key}\\} are\\b`), `{${key}} is`), values: vals, source };
  const tag = `{${key}}`;
  if (source === "template") {
    return { text: storyTemplate(s, values).replace(/ Also affected: \{[a-f]_also\}\.$/, ""), values, source };
  }
  const ss = sentencesOf(text);
  if (ss.some((x) => x.includes(tag) && STORY_REQUIRED.some((k) => x.includes(`{${s.id}_${k}}`)))) return trimStory(storyTemplate(s, values), s, values, level, "template");
  return { text: ss.filter((x) => !x.includes(tag)).join(" "), values, source };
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

/* ================================================================== the metrics row */

/** One number under the summary: a change (green or red by sign) or a level (plain). */
export type Metric = {
  id: string;
  /** "+1.8%", "-7 bp", "±9.8%"; formatted by code. */
  value: string;
  /** One plain-English line: what the number is and as of when. */
  label: string;
  tone: "up" | "down" | "level";
  /** Where it leads: the story (its analysis, /app?story=), a stock page, the calendar, or nowhere. */
  link: { kind: "story"; storyId: string; ticker: string } | { kind: "ticker"; ticker: string } | { kind: "calendar" } | null;
};

export const METRICS_MAX = 5;

const MINUS = "\u2212";
const signed = (x: number, digits: number, unit: string) => {
  const r = Number(x.toFixed(digits));
  return `${r > 0 ? "+" : r < 0 ? MINUS : ""}${fmtNum(Math.abs(r), digits)}${unit}`;
};
const toneOf = (x: number, digits: number): Metric["tone"] => (Number(x.toFixed(digits)) > 0 ? "up" : Number(x.toFixed(digits)) < 0 ? "down" : "level");

/** "today", "at the close", "as of yesterday's close", "this week": when a market number is from. Pure. */
function marketWhen(m: NonNullable<BriefFacts["market"]>): string {
  if (m.basis === "live") return "today";
  if (m.basis === "close") return "at the close";
  if (m.basis === "week") return "this week";
  return "prior close"; // the market line says "as of yesterday's close"
}

/** "S&P 500 today", "S&P 500, as of yesterday's close". Pure. */
const withWhen = (name: string, when: string) => (when === "prior close" ? `${name}, ${when}` : `${name} ${when}`);

const RELEASE_SHORT: Record<string, string> = { cpi: "CPI", jobs: "Payrolls", fomc: "Fed funds rate" };
const EVENT_SHORT: Record<string, string> = { earnings_result: "earnings", guidance_change: "guidance" };

/**
 * The row under the summary: the numbers the summary names, from the same
 * facts, in its order: the market line (a released macro reading with an
 * actual, the S&P 500, the other mover), the shared top stories (the
 * primary's move against its sector, else the measured ripple), then the
 * next day's earnings (Falcon's expected move). Two to five; fewer on a quiet
 * day. Never a count. Pure.
 */
export function buildMetrics(f: BriefFacts): Metric[] {
  const market: Metric[] = [];
  const m = f.market;
  if (m) {
    const when = marketWhen(m);
    const spx = m.indexes.spx;
    if (spx) market.push({ id: "spx", value: signed(spx.changePct, 1, "%"), label: withWhen("S&P 500", when), tone: toneOf(spx.changePct, 1), link: null });
    const other = notableMover(m);
    if (other === "ndx" || other === "rut") {
      const q = m.indexes[other]!;
      market.push({ id: other, value: signed(q.changePct, 1, "%"), label: withWhen(INDEX_NAME[other], when), tone: toneOf(q.changePct, 1), link: null });
    } else if (other === "ten_year" && m.tenYear) {
      market.push({ id: "ten_year", value: signed(m.tenYear.changeBp, 0, " bp"), label: withWhen("10-year yield", when), tone: toneOf(m.tenYear.changeBp, 0), link: null });
    } else if (other === "vix" && m.vix) {
      market.push({ id: "vix", value: signed(m.vix.change, 1, ""), label: withWhen("VIX points", when), tone: toneOf(m.vix.change, 1), link: null });
    }
  }
  const r = f.macro;
  if (r && r.released && r.actual !== null) {
    const name = RELEASE_SHORT[r.release] ?? macroName(r.name);
    const pct = r.unit === "%";
    const val = (x: number) => (pct ? signed(x, 1, "%") : `${fmtNum(x, Number.isInteger(x) ? 0 : 1)}${r.unit}`);
    const c = r.comparison;
    const label = c?.basis === "consensus" ? `${name}, expected ${val(r.consensus!)}` : c?.basis === "prior" ? `${name}, prior ${val(r.prior!)}` : name;
    // A released reading with a number leads: it is the day's main reason when there is one.
    market.unshift({ id: "macro", value: val(r.actual), label, tone: "level", link: { kind: "calendar" } });
  }

  const stories: Metric[] = [];
  for (const s of f.stories.slice(0, SHOWN)) {
    if (!s.ticker) continue;
    if (s.own) {
      // The stock's own move first, its sector's beside it.
      stories.push({ id: `story:${s.id}`, value: pctSigned(s.own.stock), label: `${s.ticker} ${EVENT_SHORT[s.eventType] ?? "news"}, sector ${pctSigned(s.own.etf)}`, tone: toneOf(s.own.stock * 100, 1), link: { kind: "story", storyId: s.storyId, ticker: s.ticker } });
    } else if (s.move !== null) {
      stories.push({ id: `story:${s.id}`, value: signed(s.move * 100, 1, "%"), label: `${s.ticker} vs sector, ${EVENT_SHORT[s.eventType] ?? "news"}`, tone: toneOf(s.move * 100, 1), link: { kind: "story", storyId: s.storyId, ticker: s.ticker } });
    } else if (s.ripple) {
      stories.push({ id: `story:${s.id}`, value: signed(s.ripple.move * 100, 1, "%"), label: `${s.ripple.ticker} after ${s.company}'s news`, tone: toneOf(s.ripple.move * 100, 1), link: { kind: "story", storyId: s.storyId, ticker: s.ripple.ticker } });
    }
  }

  const next: Metric[] = [];
  for (const e of f.next.earnings) {
    if (e.falcon === null) continue;
    const when = f.next.multiDay ? weekday(e.date) : f.edition === "afterclose" ? (f.next.heading === "Tomorrow" ? "tomorrow" : weekday(e.date)) : "today";
    next.push({ id: `earnings:${e.ticker}`, value: `\u00b1${fmtNum(e.falcon * 100, 1)}%`, label: `${e.ticker} expected move, ${when}`, tone: "level", link: { kind: "ticker", ticker: e.ticker } });
  }

  // Each part gets a share (market two, stories two, the next day one); spare places go to stories, then the rest.
  const take = [market.slice(0, 2), stories.slice(0, 2), next.slice(0, 1)];
  let n = take.reduce((k, x) => k + x.length, 0);
  const spare: [number, Metric[]][] = [
    [1, stories.slice(2)],
    [0, market.slice(2)],
    [2, next.slice(1)],
  ];
  for (const [i, rest] of spare) for (const x of rest) if (n < METRICS_MAX) (take[i]!.push(x), n++);
  return take.flat();
}
