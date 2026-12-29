/**
 * Which past events are like one that a page shows. What can be counted are the kinds that the Workflows page has years
 * of (workflows/model.ts). Falcon's own types (events/plain-words.ts) read the text of a filing and are finer; what is
 * said about the difference stands here, and a type without a long history has its reason. No price is in this file.
 */
import type { Size } from "../engine";
import type { FiledEvent } from "../events/types";
import type { EventBox } from "../workflows/model";

type What = {
  box: EventBox;
  /** On the company's page. */
  name: string;
  /** `who`: "Companies of a similar size". */
  said: (who: string) => string;
  /** Where the counted filings are more, or others, than the words say. */
  note?: string;
};

export const KINDS = {
  earnings: { box: { kind: "event", event: "earnings" }, name: "Results", said: (who) => `${who} published results`, note: "Early results and operating numbers are in this count as well." },
  buyback: { box: { kind: "event", event: "buyback" }, name: "Buyback", said: (who) => `${who} announced a new or larger buyback`, note: "The buybacks were found by rules in form 8-K, so some are wrong. Small ones are left out. An event on the Events page may only mention a buyback. About half came together with results." },
  officer: { box: { kind: "event", event: "officer" }, name: "Change of directors or officers", said: (who) => `${who} filed news about their directors or officers`, note: "This count has every filing of the kind, also about a single director or about pay." },
  offering: { box: { kind: "event", event: "offering" }, name: "Prospectus for shares or notes", said: (who) => `${who} filed a prospectus for new shares or notes`, note: "Some of these prospectuses sell notes and not shares, and one sale can have several." },
  contract: { box: { kind: "event", event: "contract" }, name: "End of an agreement", said: (who) => `${who} reported the end of an important agreement`, note: "Often that is a loan that was replaced or a merger that was called off." },
  delist: { box: { kind: "event", event: "delist" }, name: "Listing notice or change", said: (who) => `${who} reported a listing notice or a change of their listing`, note: "This count has every filing of the kind, also a move to another exchange or a company that is being bought." },
  impairment: { box: { kind: "event", event: "impairment" }, name: "Write-down", said: (who) => `${who} reported a write-down` },
  debt: { box: { kind: "event", event: "debt" }, name: "Debt due early or larger", said: (who) => `${who} reported a debt due early or a larger debt` },
  restate: { box: { kind: "event", event: "restate" }, name: "Past figures not reliable", said: (who) => `${who} withdrew past financial statements` },
  late: { box: { kind: "event", event: "late" }, name: "Late report", said: (who) => `${who} announced a late report` },
  bought: { box: { kind: "event", event: "insider", side: "bought" }, name: "Insiders bought", said: (who) => `Insiders at ${lower(who)} reported buying shares`, note: "One report counts once. Purchases can be private, and trades planned long before are counted too." },
  sold: { box: { kind: "event", event: "insider", side: "sold" }, name: "Insiders sold", said: (who) => `Insiders at ${lower(who)} reported selling shares`, note: "One report counts once. Trades planned long before are counted too." },
} satisfies Record<string, What>;
export type Kind = keyof typeof KINDS;
export const isKind = (text: string): text is Kind => Object.hasOwn(KINDS, text);

const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

type Filed = Pick<FiledEvent, "type" | "form" | "items">;
/** Falcon's types that have such a kind, and what the filing itself has to be: the count knows only forms and item numbers. */
export const LIKE: Record<string, { kind: Kind; item?: string; form?: RegExp }> = {
  "earnings": { kind: "earnings", item: "2.02" },
  "buyback": { kind: "buyback" },
  "CEO or CFO change": { kind: "officer", item: "5.02" },
  "share offering": { kind: "offering", form: /^424B[45]$/ },
  "agreement terminated": { kind: "contract", item: "1.02" },
  "listing notice": { kind: "delist", item: "3.01" },
  "price under $1 notice": { kind: "delist", item: "3.01" },
  "impairment": { kind: "impairment", item: "2.06" },
  "debt accelerated": { kind: "debt", item: "2.04" },
  "restatement": { kind: "restate", item: "4.02" },
  "late filing": { kind: "late", form: /^NT 10-[KQ]$/ },
};

const NOT = {
  short: "Falcon reads filings of this kind only since December 2026. That is too short to say what came after them.",
  parts: "Most older filings of this kind cannot be told apart from full results, so they have no count of their own.",
  correction: "This corrects an earlier filing. Corrections are not counted.",
  foreign: "Foreign companies report this on another form, and Falcon reads that form only since December 2026.",
  words: "Falcon found this by words in the filing. It has older filings of this kind only by their form and item number.",
};
export const PARTS = ["early results", "operating numbers", "other results filing"];

/** The kind to count for a filing, or in one sentence why there is none. */
export function likeOf({ type, form, items }: Filed): { kind: Kind } | { not: string } {
  if (PARTS.includes(type)) return { not: NOT.parts };
  const like = Object.hasOwn(LIKE, type) ? LIKE[type] : null;
  if (!like) return { not: NOT.short };
  if (form.endsWith("/A")) return { not: NOT.correction };
  if (/^(?:6-K|20-F|40-F)$/.test(form)) return { not: NOT.foreign };
  const fits = like.form ? like.form.test(form) : form === "8-K" && (!like.item || items.includes(like.item));
  return fits ? { kind: like.kind } : { not: NOT.words };
}

/** Trading days after the open at which a workflow would have bought. */
export const HORIZONS = [5, 20, 60] as const;

/** What came after events of one kind, as the server sends it. All shares are fractions, to a tenth of a percent. */
export type After = {
  kind: Kind;
  /** Which companies were counted, null for all sizes, and why it is not only those of its own size. */
  size: Size | null;
  wider?: "few" | "unknown";
  /** How often it happened, and in which days. */
  times: number;
  from: string;
  through: string;
  /** Of those a workflow would have traded. With too few of them nothing but their number is here. `difference`: null when chance or the costs could have made it. */
  rows: { days: number; cases: number; shown?: { middle: number; low: number; high: number; costs: number; clear: "ahead" | "behind" | null } }[];
};
