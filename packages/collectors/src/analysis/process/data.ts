/**
 * What news processing reads besides the web: rows the collectors already
 * returned, passed in by the caller. Everything but the universe is
 * optional; a step without its input says so in the result.
 */

import type { StoredDoc } from "../../shared/edgar.ts";
import type { PitEdge } from "./links.ts";
import type { ScoredLinkStats } from "./types.ts";

/** Tickers an affected company may have, their SEC names and CIKs. Tickers are dotted ("BRK.B"). */
export type ProcessUniverse = { tickers: Set<string>; names: Map<string, string>; cikOf: Map<string, string> };

/** A filing the filings collector returned. */
export type FilingRow = { id: number; accession: string; symbols: string[]; form: string; items: string[]; headline: string; summary: string; url: string; documents: StoredDoc[]; publishedAt: string };

/** An article the news collector returned. */
export type ArticleRow = { id: number; symbols: string[]; headline: string; summary: string; source: string; url: string; publishedAt: string };

/** One earnings date: `time` "before_open", "after_close", "during" or "unknown"; `status` "confirmed" or "estimated". */
export type EarningsDate = { ticker: string; date: string; time: string; status: string };

/** One dated event of the calendar collector (types earnings, fda, lockup, index, dividend, macro). */
export type CalendarEvent = { type: string; ticker: string | null; date: string; title: string; timeLabel: string | null; source: string };

/** A past event of a company with its two-day abnormal return, for the measured history of its links. */
export type PastEventRow = { ticker: string; kind: string; eventDate: string; filedAt: string; abnormalReturn: number };

export type ProcessData = {
  universe: ProcessUniverse;
  /** Same-day filings and earlier filings. EDGAR's index covers what is missing here. */
  filings?: readonly FilingRow[];
  /** Earlier articles, to recognize a retold event. */
  news?: readonly ArticleRow[];
  /** Earnings dates, to recognize a retold report and for "what to watch". */
  earnings?: readonly EarningsDate[];
  /** Upcoming events, for "what to watch". */
  calendar?: readonly CalendarEvent[];
  /** Without them every link is unmeasured. */
  pastEvents?: readonly PastEventRow[];
  /** Links promoted on evidence (score/link-learning.ts), read with the filing graph. */
  promotedEdges?: readonly PitEdge[];
  /** Each link's scored record by link id (score/link-learning.ts). */
  scoredLinks?: ReadonlyMap<string, ScoredLinkStats>;
};
