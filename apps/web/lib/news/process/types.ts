/**
 * News processing v1: the stored result of one processed story (the
 * `result` column of public.news_processing, migration
 * 20261209_news_processing.sql) and its checks.
 *
 * Every number in the result comes from code (prices, counts, Yahoo's
 * consensus) or from the source text, where the verifier found it
 * (lib/desk/citations.ts verifyCitation). The model writes words, picks
 * companies and quotes the text; it never produces a number that is
 * measured.
 *
 * Pure and client-safe (the popup card imports the types).
 */


export const PROCESS_MODEL = "claude-opus-5-5";
export const PROCESS_PROMPT_VERSION = "process-v1.4";
/** Fewer past events than this and a link counts as unmeasured. */
export const MIN_LINK_EVENTS = 10;
/** Claims are scored over this many sessions after the first open after processing. */
export const CLAIM_WINDOW_SESSIONS = 5;

export const EVENT_TYPES = [
  "earnings_result",
  "guidance_change",
  "m_and_a",
  "equity_offering_dilution",
  "debt_financing",
  "buyback_dividend",
  "executive_change",
  "activist_or_13d",
  "insider_trade",
  "regulatory_or_legal",
  "fda_or_clinical",
  "product_launch",
  "contract_win_loss",
  "supply_chain_disruption",
  "analyst_rating",
  "macro_policy",
  "geopolitical",
  "index_change",
  "bankruptcy_or_going_concern",
  "other",
] as const;
export const ROLES = ["primary", "supplier", "customer", "competitor", "peer", "partner", "other"] as const;
export const DIRECTIONS = ["positive", "negative", "mixed", "unclear"] as const;
export const CHANNELS = ["demand", "cost", "capital", "competition", "regulation", "sentiment", "other"] as const;
export const VERDICTS = ["above", "in_line", "below", "mixed", "no_expectation"] as const;

export type EventType = (typeof EVENT_TYPES)[number];
export type Role = (typeof ROLES)[number];
export type Direction = (typeof DIRECTIONS)[number];
export type Channel = (typeof CHANNELS)[number];
export type Verdict = (typeof VERDICTS)[number];

export type ProcessStatus = "pending" | "running" | "done" | "failed";

/** One document read for the analysis. `id` is what facts cite ("s1"). */
export type SourceDoc = {
  id: string;
  role: "primary" | "same_day_filing" | "results_release" | "prior_guidance" | "press_release" | "original_event";
  kind: "article" | "filing";
  title: string;
  url: string;
  form?: string;
  accession?: string;
  publishedAt: string | null;
  /** full_text: read in full (capped); summary_only: the page could not be read, the stored summary stands in; unavailable: nothing read. */
  status: "full_text" | "summary_only" | "unavailable";
  reason?: string;
  chars: number;
  truncated: boolean;
  /** Filings: the documents read (main document and EX-99 exhibits). */
  documents?: { type: string; url: string }[];
};

export type FactStatus = "verified" | "number_not_found" | "quote_not_found" | "unchecked";

/** A key fact from the source, as written there, and whether the verifier found it. */
export type Fact = {
  /** number: checked by the citation verifier and the quote; text (an approval, a counterparty): the quote only. Absent before process-v1.2 (numbers). */
  kind?: "number" | "text";
  label: string;
  /** The number exactly as the source writes it ("$2.08 billion"), or for a text fact the words copied from it. */
  value: string;
  /** Source id ("s1"). */
  source: string;
  quote: string;
  status: FactStatus;
  note?: string;
  /** The passage around the number in the source, when verified. */
  excerpt?: string;
};

export type Consensus = {
  /** Yahoo's quarter matched to the event (release date within 3 days). */
  date: string;
  fiscalQuarter: string | null;
  epsEstimate: number | null;
  epsActual: number | null;
  surprisePct: number | null;
  source: string;
};

export type Expectations = {
  consensus: Consensus | null;
  /** "no consensus available" with the reason, or how the consensus was matched. */
  consensusNote: string;
  /** The company's previous results release (its outlook passage), or null. */
  priorGuidance: { source: string; filedAt: string; url: string; excerpt: string } | null;
  priorGuidanceNote: string;
};

export type Surprise = {
  verdict: Verdict;
  versusConsensus: string;
  versusGuidance: string;
  /** Data-like numbers in the two sentences the verifier did not find in the sources or the expectations. */
  unverifiedNumbers: string[];
};

/** A link's measured history: how the linked stock moved on the primary's past events of this kind. */
export type LinkHistory = {
  status: "measured" | "unmeasured";
  /**
   * What `hits` counts. "same_direction" (claims-v3 on): events where the
   * linked stock's abnormal move had the primary's own sign. Absent (results
   * stored before claims-v3): events where it had the sign the role implied
   * (`impliedSign`). Stored results are never rewritten.
   */
  basis?: "same_direction";
  /** Past events measured (the linked stock and its ETF priced on both ends). */
  n: number;
  /** See `basis`. */
  hits: number;
  hitRate: number | null;
  /** Mean of the linked stock's abnormal two-day return times the primary's abnormal sign (claims-v3; before it, the role-implied sign). Fraction. */
  meanAligned: number | null;
  /** claims-v3: the sign the link learned from these events (links.ts learnedSign), null when no direction is supported. */
  sign?: "same" | "opposite" | null;
  /** claims-v3: Wilson 95% lower bound of the share on the side reported (the learned sign's, else the larger side's). */
  wilsonLower?: number | null;
  /** Results stored before claims-v3 only: the sign the role implied (a competitor opposite, every other role the same). */
  impliedSign?: "same" | "opposite";
  /** historical_events kinds used ("earnings"), or null when this event type has no stored history. */
  eventKinds: string[] | null;
  /** The link's first report date: events before it are not counted (point in time). */
  firstSeen: string | null;
  reason?: string;
};

/** A graph link's scored record (public.news_link_stats; packages/engine/src/news/link-learning.ts). */
export type ScoredLinkStats = {
  linkId: string;
  status: "measured" | "unmeasured";
  /** Independent scored events (one per event and link). */
  n: number;
  /** Events where the abnormal return had the claimed sign. */
  hits: number;
  hitRate: number | null;
  /** Wilson 95% lower bound of the hit rate. */
  wilsonLower: number | null;
  /** Mean abnormal return (stock minus sector ETF), fraction. */
  meanAbnormal: number | null;
  /** Mean abnormal return times the claimed sign, fraction. */
  meanAligned: number | null;
  /** The stats include only scores completed before this instant. */
  asOf: string;
};

export type GraphInfo = { relation: string; tier: string; firstSeen: string; basis: string; endedAt: string | null };

export type AffectedCompany = {
  ticker: string;
  name: string | null;
  /** primary; graph: a filing-graph link; related: a peer or curated value-chain neighbour (related.ts); candidate: named only in the text. */
  link: "primary" | "graph" | "related" | "candidate";
  /** Related companies (related.ts): where the row comes from, in words ("peer (same industry)"), why, and a former name ("Pure Storage" for P). */
  sourceLabel?: string | null;
  why?: string | null;
  formerName?: string | null;
  role: Role;
  direction: Direction;
  channel: Channel;
  reason: string;
  graph: GraphInfo | null;
  history: LinkHistory | null;
  /**
   * The link's scored record: Falcon's own past claims and hypotheses on this
   * link, scored after their window (public.news_link_stats as of the
   * processing time). A separate measure from `history`. Absent in results
   * made before it existed; null when the link has no scored event yet.
   */
  scored?: ScoredLinkStats | null;
  /** Where the text names the relationship (candidate links), and whether that quote is in the source. */
  evidence: { source: string; quote: string; found: boolean } | null;
  /**
   * claims-v3 (absent in older results). `direction` of a company other than
   * the primary is then the rule's (claims.ts withRuleDirections): its
   * learned sign applied to the primary's direction, else the direction the
   * story states, else unclear. `modelDirection` keeps what the model said;
   * `stated` is true when the model flagged the effect as stated in the
   * sources and code verified it (the evidence quote is in the source and
   * names the company); `directionBasis` says which one set `direction`.
   */
  modelDirection?: Direction;
  stated?: boolean;
  directionBasis?: "primary" | "record" | "stated" | "none";
};

export type MarketMove = {
  ticker: string;
  etf: string;
  /** Last regular close before the news (New York date) and the price then. */
  refDate: string | null;
  refClose: number | null;
  etfRefClose: number | null;
  price: number | null;
  etfPrice: number | null;
  /** ISO time of the latest price. */
  priceTime: string | null;
  basis: "intraday" | "close" | null;
  /** Fractions (0.05 = 5%). */
  stockReturn: number | null;
  etfReturn: number | null;
  abnormalReturn: number | null;
  status: "ok" | "no_reference" | "no_price" | "no_etf" | "listing_cut";
};

export type MarketSoFar = {
  asOf: string;
  /** The time the move is measured from (the news, or the original event of a follow-up). */
  measuredFrom?: string;
  /** Regular sessions that traded between measuredFrom and processing; 0: the market has been closed since the news. */
  sessionsSinceNews?: number;
  /** How the reference was chosen and what the latest price is. */
  note: string;
  moves: MarketMove[];
};

export type ClaimOutcome = {
  entryDate: string | null;
  exitDate: string | null;
  stockReturn: number | null;
  etfReturn: number | null;
  abnormalReturn: number | null;
  hit: boolean | null;
  status: string;
};

export type Claim = {
  ticker: string;
  kind: "claim" | "hypothesis";
  link: AffectedCompany["link"];
  role: Role;
  direction: "positive" | "negative";
  windowSessions: number;
  startsAfter: string;
  etf: string;
  statement: string;
  /** Events in the link record shown (the one backing a claim, else the first), and those in the claimed direction. */
  linkN: number | null;
  linkHits: number | null;
  /** The claim rule and the record used ("claims-v3; historical_events pit v1, learned sign"); news_claims.link_method. Absent before claims-v2. */
  linkMethod?: string | null;
  /** Filled when read back after scoring. */
  outcome?: ClaimOutcome | null;
};

export type Catalyst = { date: string; type: string; ticker: string | null; title: string; timeLabel: string | null; source: string };
export type WatchNote = { text: string; source: string; quote: string; found: boolean };

export type Usage = { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number; costUsd: number };

// ---------------------------------------------------------------- step zero (origin.ts)

/** An earlier record about the company: a filing, an earnings date or an earlier story. */
export type Anchor = {
  /** What the model cites ("a3"). */
  id: string;
  kind: "filing" | "story" | "earnings";
  /** ISO time of the record (a filing's acceptance, a story's event time, a report date's session time). */
  at: string;
  title: string;
  /** The stored summary or body, clipped (only sent to the model). */
  detail?: string;
  url: string | null;
  /** The record's story in Falcon's store, when it is stored: it can be processed or viewed. */
  storyId: string | null;
  /** The stored row behind it (what the card posts to process or view it). */
  ref: { kind: "news" | "filing"; id: number } | null;
  form?: string;
  items?: string[];
  publisher?: string;
};

/** What the model answers. */
export type OriginAnswer = {
  label: "new_event" | "recap" | "commentary" | "follow_up" | "unclear";
  original_record: string;
  original_date: string;
  original_event: string;
  date_quote: string;
  new_developments: string[];
  reason: string;
};

/** The stored record of step zero (ProcessResult.origin). */
export type OriginCheck = {
  decision: "new_event" | "follow_up";
  /** The rule that decided, in plain words. */
  rule: string;
  label: OriginAnswer["label"] | "skipped" | "failed";
  /** The original event in a few words (the model's), or null. */
  originalEvent: string | null;
  originalAt: string | null;
  originalBasis: "filing" | "story" | "earnings_calendar" | "text" | null;
  anchor: Omit<Anchor, "detail"> | null;
  /** Hours from the original event to the item, or null. */
  ageHours: number | null;
  newDevelopments: string[];
  reason: string;
  recordsConsidered: number;
  /** Developments the model called new that an earlier record had already reported more than a day before (pass two). */
  reportedEarlier?: { text: string; at: string; title: string }[];
  model: string | null;
  usage: Usage;
};

/** A follow-up of an earlier event: what it was, when, and where it is in Falcon's store. */
export type FollowUp = {
  event: string;
  at: string;
  basis: NonNullable<OriginCheck["originalBasis"]>;
  title: string | null;
  url: string | null;
  /** The original's story and stored row, when Falcon has it (it can be viewed or processed). */
  storyId: string | null;
  ref: { kind: "news" | "filing"; id: number } | null;
  ageHours: number;
};

/** The analyzed story of the same underlying event whose result a duplicate reuses (dedupe.ts). */
export type DuplicateOf = {
  storyId: string;
  processingId: string;
  headline: string;
  /** The analyzed story's earliest time (its event or publication). */
  at: string;
  url: string | null;
  /** The rule that matched, in plain words. */
  rule: string;
};

export type ProcessResult = {
  v: 1;
  storyId: string;
  processedAt: string;
  model: string;
  promptVersion: string;
  story: { kind: "news" | "filing"; headline: string; url: string; publisher: string; publishedAt: string; eventAt: string; primary: string | null; symbols: string[] };
  eventType: EventType;
  summary: string;
  /** The three lines at the top of the card that the model writes (the third, who is affected and priced in, is code). */
  brief?: { whatIsNew: string; surprise: string };
  /** Step zero: when the event first happened (origin.ts). */
  origin?: OriginCheck;
  /** Set when the item is a follow-up of an older event: no analysis, no claims. */
  followUp?: FollowUp | null;
  /** Set when another story about the same event (dedupe.ts) was already analyzed: its analysis is reused, no model call. */
  duplicateOf?: DuplicateOf | null;
  /** Who started it: a member's click, or the news-classify job for mid and high impact stories. */
  trigger?: "manual" | "auto";
  /** Why no claims were made at all (claims.ts claimsAllowed), when that rule stopped them. */
  claimsBlocked?: string | null;
  sources: SourceDoc[];
  facts: Fact[];
  expectations: Expectations;
  surprise: Surprise;
  affected: AffectedCompany[];
  market: MarketSoFar;
  claims: Claim[];
  watch: { catalysts: Catalyst[]; notes: WatchNote[]; note: string };
  method: { facts: string; links: string; market: string; claims: string; watch?: string; origin?: string };
  usage: Usage;
  timingsMs: Record<string, number>;
  warnings: string[];
};

/** What the API returns for a story (GET and POST /api/news/process). */
export type ProcessView = {
  storyId: string;
  status: ProcessStatus | "none";
  attempt: number;
  createdAt: string | null;
  finishedAt: string | null;
  error: string | null;
  result: ProcessResult | null;
};

// ---------------------------------------------------------------- copy rules

const DASHES = /[‒–—―⸺⸻]/g;
const EMOJI = /\p{Extended_Pictographic}/u;
const AI_LABEL = /\b(ai[- ]generated|generated by ai|as an ai|ai summary|ai insight)\b/i;

/** Copy problems in one text shown to members (empty when fine). Pure. */
export function copyProblems(text: string): string[] {
  const out: string[] = [];
  if (new RegExp(DASHES.source).test(text)) out.push("has an em dash or en dash");
  if (EMOJI.test(text)) out.push("has an emoji or pictograph");
  if (AI_LABEL.test(text)) out.push("has an AI label");
  return out;
}

/** The text with em and en dashes turned into commas and pictographs removed: the last resort after a retry. Pure. */
export function cleanCopy(text: string): string {
  return text
    .replace(/\s*[‒–—―⸺⸻]\s*/g, ", ")
    .replace(/\p{Extended_Pictographic}️?/gu, "")
    .replace(/,\s*,/g, ",")
    .replace(/\s{2,}/g, " ")
    .trim();
}

// ---------------------------------------------------------------- validation

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === "string";
const isNumOrNull = (v: unknown) => v === null || (typeof v === "number" && Number.isFinite(v));
const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === "string" && (list as readonly string[]).includes(v);

/**
 * Structural check of a stored result (the API refuses to serve one that
 * fails, and the unit tests run it on built results). Returns the problems,
 * empty when the result is well formed. Pure.
 */
export function resultProblems(r: unknown): string[] {
  const p: string[] = [];
  if (!isObj(r)) return ["result is not an object"];
  if (r.v !== 1) p.push("v must be 1");
  for (const k of ["storyId", "processedAt", "model", "promptVersion", "summary"]) if (!isStr(r[k])) p.push(`${k} must be a string`);
  if (!oneOf(EVENT_TYPES, r.eventType)) p.push("eventType is not in the list");
  if (!isObj(r.story)) p.push("story missing");
  if (!Array.isArray(r.sources)) p.push("sources must be an array");
  else r.sources.forEach((s, i) => {
    if (!isObj(s) || !isStr(s.id) || !isStr(s.url) || !oneOf(["full_text", "summary_only", "unavailable"] as const, s.status)) p.push(`sources[${i}] is malformed`);
  });
  if (!Array.isArray(r.facts)) p.push("facts must be an array");
  else r.facts.forEach((f, i) => {
    if (!isObj(f) || !isStr(f.label) || !isStr(f.value) || !isStr(f.source) || !oneOf(["verified", "number_not_found", "quote_not_found", "unchecked"] as const, f.status) || (f.kind !== undefined && !oneOf(["number", "text"] as const, f.kind))) p.push(`facts[${i}] is malformed`);
  });
  if (!isObj(r.expectations) || !isStr(r.expectations.consensusNote)) p.push("expectations malformed");
  if (!isObj(r.surprise) || !oneOf(VERDICTS, r.surprise.verdict)) p.push("surprise malformed");
  if (!Array.isArray(r.affected)) p.push("affected must be an array");
  else r.affected.forEach((a, i) => {
    if (!isObj(a) || !isStr(a.ticker) || !oneOf(["primary", "graph", "related", "candidate"] as const, a.link) || !oneOf(ROLES, a.role) || !oneOf(DIRECTIONS, a.direction) || !oneOf(CHANNELS, a.channel)) {
      p.push(`affected[${i}] is malformed`);
      return;
    }
    const h = a.history;
    if (h !== null && (!isObj(h) || !oneOf(["measured", "unmeasured"] as const, h.status) || typeof h.n !== "number" || !isNumOrNull(h.hitRate))) p.push(`affected[${i}].history is malformed`);
    if (isObj(h) && h.status === "measured" && (h.n as number) < MIN_LINK_EVENTS) p.push(`affected[${i}] is measured with fewer than ${MIN_LINK_EVENTS} events`);
  });
  if (!isObj(r.market) || !Array.isArray(r.market.moves) || !isStr(r.market.asOf)) p.push("market malformed");
  else r.market.moves.forEach((m, i) => {
    if (!isObj(m) || !isStr(m.ticker) || !isNumOrNull(m.abnormalReturn)) p.push(`market.moves[${i}] is malformed`);
  });
  if (!Array.isArray(r.claims)) p.push("claims must be an array");
  else r.claims.forEach((c, i) => {
    if (!isObj(c) || !isStr(c.ticker) || !oneOf(["claim", "hypothesis"] as const, c.kind) || !oneOf(["positive", "negative"] as const, c.direction) || typeof c.windowSessions !== "number") p.push(`claims[${i}] is malformed`);
    else if (c.kind === "claim" && !(typeof c.linkN === "number" && c.linkN >= MIN_LINK_EVENTS)) p.push(`claims[${i}] is a claim without a measured link`);
  });
  if (!isObj(r.watch) || !Array.isArray(r.watch.catalysts)) p.push("watch malformed");
  if (r.followUp !== undefined && r.followUp !== null) {
    if (!isObj(r.followUp) || !isStr(r.followUp.event) || !isStr(r.followUp.at)) p.push("followUp malformed");
    if (Array.isArray(r.claims) && r.claims.length) p.push("a follow-up makes no claims");
    if (Array.isArray(r.facts) && r.facts.length) p.push("a follow-up is not analyzed");
  }
  if (r.duplicateOf !== undefined && r.duplicateOf !== null) {
    if (!isObj(r.duplicateOf) || !isStr(r.duplicateOf.storyId) || !isStr(r.duplicateOf.headline) || !isStr(r.duplicateOf.at)) p.push("duplicateOf malformed");
    if (Array.isArray(r.claims) && r.claims.length) p.push("a duplicate makes no claims");
  }
  if (r.brief !== undefined && (!isObj(r.brief) || !isStr(r.brief.whatIsNew) || !isStr(r.brief.surprise))) p.push("brief malformed");
  if (!isObj(r.usage) || typeof r.usage.costUsd !== "number") p.push("usage malformed");
  // Copy rules on everything a member reads that the model wrote.
  const texts: string[] = [];
  if (isStr(r.summary)) texts.push(r.summary);
  if (isObj(r.brief)) for (const k of ["whatIsNew", "surprise"]) if (isStr(r.brief[k])) texts.push(r.brief[k] as string);
  if (isObj(r.followUp) && isStr(r.followUp.event)) texts.push(r.followUp.event);
  if (isObj(r.surprise)) for (const k of ["versusConsensus", "versusGuidance"]) if (isStr(r.surprise[k])) texts.push(r.surprise[k] as string);
  if (Array.isArray(r.affected)) for (const a of r.affected) if (isObj(a) && isStr(a.reason)) texts.push(a.reason);
  if (Array.isArray(r.facts)) for (const f of r.facts) if (isObj(f) && isStr(f.label)) texts.push(f.label);
  if (isObj(r.watch) && Array.isArray(r.watch.notes)) for (const n of r.watch.notes) if (isObj(n) && isStr(n.text)) texts.push(n.text);
  for (const t of texts) for (const c of copyProblems(t)) p.push(`text "${t.slice(0, 40)}" ${c}`);
  return p;
}
