/** An event as the pages have it: what a company filed with the SEC, and nothing that Falcon thinks of it. */

export const STRENGTHS = ["strong", "medium", "unsorted", "earnings"] as const;
export type Strength = (typeof STRENGTHS)[number];

/** Times are ISO strings, `happenedOn` a day like 2026-12-28. The other columns of falcon.events are for nobody's eyes. */
export type FiledEvent = {
  accession: string;
  /** SEC's number of the company, or null when it is not in the list of companies. */
  cik: string | null;
  ticker: string;
  company: string;
  form: string;
  items: string[];
  type: string;
  strength: Strength;
  /** The filing's own words, or null for a filing whose text was not kept. */
  evidence: string | null;
  url: string;
  happenedOn: string | null;
  acceptedAt: string;
  /** Null for a filing that Falcon did not see on its day. */
  seenAt: string | null;
};

/** What one company filed on one New York day under one type, newest first. Most have one event. */
export type EventGroup = { key: string; day: string; events: FiledEvent[] };

/** The strongest of a group: a CEO change can be medium in one filing and unsorted in the next. */
export const strengthOf = ({ events }: EventGroup): Strength => STRENGTHS.find((s) => events.some((e) => e.strength === s))!;

/** A link to SEC's own pages, or null: the address comes from a table. */
export const secPage = (url: string) => (url.startsWith("https://www.sec.gov/") ? url : null);

export const companyPath = (ticker: string) => `/company/${encodeURIComponent(ticker)}`;
