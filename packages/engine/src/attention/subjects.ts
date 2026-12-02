/**
 * The Attention page's subjects: S&P 500 companies mapped to their English
 * Wikipedia articles through Wikidata (the SEC CIK, P5531, first; else the
 * ticker, P249, as a qualifier of a NYSE, Nasdaq or Cboe listing), and the
 * hand-picked topics of curated.ts with their titles resolved. Both are
 * written to subjects.generated.ts by
 *
 *   pnpm --filter @falcon/engine run attention-subjects
 *
 * Pure apart from the generated data.
 */

import { GROUPS, type GroupId } from "./curated.ts";
import { SUBJECTS_GENERATED, SUBJECTS_AS_OF } from "./subjects.generated.ts";

export type Subject = {
  /** The ticker for a company (BRK-B), "w:" + the article title for a topic. */
  id: string;
  /** The English Wikipedia article title, spaces as underscores. */
  title: string;
  /** Shown name ("Apple", "Strait of Hormuz"). */
  label: string;
  group: GroupId;
  kind: "company" | "topic";
  /** The company's ticker (repo spelling: BRK-B), null for topics. */
  ticker: string | null;
  /** Every listed ticker of the company (GOOGL and GOOG). */
  tickers: string[];
  /** Wikidata item (Q312), when known. */
  wikidata: string | null;
  /** GICS sector name (from the SEC SIC code), companies only. */
  sector: string | null;
};

export { SUBJECTS_AS_OF };

/** Every subject, in the generated order (companies in S&P 500 list order, then topics in curated order). */
export function allSubjects(): readonly Subject[] {
  return SUBJECTS_GENERATED;
}

/** Group id -> label. */
export const GROUP_LABEL: Record<GroupId, string> = Object.fromEntries(GROUPS.map((g) => [g.id, g.label])) as Record<GroupId, string>;
