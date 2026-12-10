/**
 * The contract between the Ripple Engine and every surface that shows its
 * output (web app host, iPhone app). The engine writes these shapes; the
 * screens only read them. Change additively.
 *
 * Framing rule (see vault: Legal and Compliance): everything here is
 * information about what happened and what the record shows. No buy or sell
 * calls, no return promises.
 */

export type Direction = "up" | "down" | "unclear";
export type Confidence = "low" | "medium" | "high";
/**
 * What a hit company is to the event company. "self" (v1): the event is
 * about the hit company itself (an insider purchase cluster, a late filing);
 * the card's single hit is the company itself. Screens must render an
 * unknown relation with a neutral fallback label.
 */
export type Relation = "customer" | "supplier" | "competitor" | "peer" | "self";

/**
 * Card and hit tiers (design ripple-engine-v1, 7.1), written by the engine;
 * screens read them and never re-derive them.
 *   measured:   the hit's family passed Falcon's own statistical test.
 *   documented: published research documents this trigger and Falcon's own
 *               post-2015 estimate is positive; Falcon's live record is building.
 *   watch:      everything else; shown collapsed, never in main sections.
 */
export type Tier = "measured" | "documented" | "watch";

/** How directly the filings tie the hit to the event (the judge's read; display only, gates nothing). */
export type LinkClarity = "direct" | "inferred" | "weak";

/** A source document a fact rests on: a filing, a press release, an article. */
export type Source = {
  title: string;
  url: string;
  publisher: string;
  publishedAt?: string;
};

/** The event that starts a ripple (v0: earnings surprises). */
export type RippleEvent = {
  id: string;
  ticker: string;
  companyName: string;
  kind: "earnings_surprise" | "guidance" | "filing" | "news";
  headline: string;
  /** ISO time the event became public. */
  occurredAt: string;
  /** One or two plain sentences on what happened, numbers included. */
  summary: string;
  source: Source;
  /**
   * Optional (added by the engine): further lines quoted from the source,
   * such as the outlook sentence of an earnings release. Each one is a quote.
   */
  facts?: string[];
  /** Optional (added by the engine): other sources the summary uses (the consensus estimate). */
  sources?: Source[];
  /**
   * Optional (v1): the event type, the key of the engine's event registry,
   * e.g. "insider_cluster", "earnings_read_through", "monthly_revenue".
   * `kind` stays the coarse bucket. Screens show `eventLabel`, never this key.
   */
  eventType?: string;
  /** Optional (v1): a plain label for the event type, e.g. "Insider purchase cluster". */
  eventLabel?: string;
  /** Optional (v1): EDGAR acceptance time (ISO), when the event is a filing. */
  acceptedAt?: string;
  /**
   * Optional (v1): the detector's structured filed facts (insiders, dollars,
   * counterparty, stated reason...). Screens read them only through
   * `cardExplain`, which turns them into plain sentences.
   */
  details?: Record<string, string | number | boolean | null>;
};

/** A quote from a filing that proves the link between two companies. */
export type LinkEvidence = {
  quote: string;
  form: string;
  filedAt: string;
  url: string;
};

/**
 * What the record says about past events of this kind on this link, as
 * measured by the engine (packages/engine/src/history.ts), never estimated:
 *
 *   - Past events: the event company's own events of the same kind and the
 *     same sign as the card's event, over the 5 years before it (v0: an 8-K
 *     item 2.02 earnings release with an EPS beat for a beat, a miss for a
 *     miss; a Taiwan monthly revenue 6-K up from a year earlier for one up).
 *   - Reaction day: the first New York session that could trade on the event
 *     (EDGAR's acceptance time: before the 09:30 open or during the session,
 *     that day; after the 16:00 close, the next session).
 *   - Move: the hit company's adjusted close from the session before the
 *     reaction day to `windowDays` sessions later (the reaction day counted),
 *     in percent, minus the benchmark's move over the same closes.
 *
 * Null when fewer than 6 past events can be measured, when the hit's
 * direction is "unclear" (no implied way to test), or when the event kind
 * has no history yet. Survivorship: only companies listed today are measured.
 */
export type RippleHistory = {
  /** Past events measured, at least 6. */
  sample: number;
  /**
   * Mean market-adjusted move of the hit company over the window, percent, in
   * its actual sign: positive means it rose more than the benchmark. Not
   * flipped for a "down" hit (there a negative value is the implied way).
   */
  avgMovePct: number;
  /**
   * Share of past events where the move went the implied way, 0 to 1:
   * adjusted move above 0 for an "up" hit, below 0 for a "down" one.
   * `Math.round(hitRate * sample)` is the count.
   */
  hitRate: number;
  /** Trading days measured, the reaction day included (1 = the reaction day close to close). At most 20. */
  windowDays: number;
  /** Optional (added by the engine): what the move is measured against, e.g. "SPY". */
  benchmark?: string;
  /** Optional (added by the engine): reaction days of the first and last past event measured, YYYY-MM-DD. */
  from?: string;
  to?: string;
  /**
   * Optional (v1): the past events behind the record, oldest first, so
   * "Backtest this" can show the same numbers. `movePct` is the hit
   * company's own move over the window, `benchmarkPct` the benchmark's over
   * the same closes (the record's adjusted move is their difference), both
   * percent. `eventDate` is the past event's New York date, `reactionDate`
   * its first tradable session.
   */
  events?: Array<{ accession: string; eventDate: string; reactionDate: string; movePct: number; benchmarkPct: number }>;
};

/** Published research behind a Documented hit (design 7.1; the engine's evidence registry). */
export type DocumentedBy = {
  citation: string;
  url: string;
  /** The effect as the paper states it, e.g. "opportunistic insider purchases earned about 82 bp/month value-weighted". */
  effect: string;
  /** The paper's sample period, e.g. "1986-2007". */
  period: string;
  /** "exact": the paper studies this trigger; "analogous": a related one. */
  match: "exact" | "analogous";
  /**
   * Optional: Falcon's own post-2015 estimate for this family (the evidence
   * registry's ownEstimate): events, average move versus the market, window.
   */
  ownEstimate?: { n: number; meanAbnPct: number; windowDays: number; period: string };
};

/** How much attention the hit company gets (display only). */
export type Attention = { analysts: number | null; sameSic: boolean | null; daysToEarnings: number | null };

/** One company the event reaches, and how. */
export type RippleHit = {
  ticker: string;
  companyName: string;
  /** What this company is to the event company (degree 1) or to `via` (degree 2). */
  relation: Relation;
  /** 1 = direct link to the event company, 2 = through one other company. */
  degree: 1 | 2;
  /** For degree 2: the company in between. */
  via?: string;
  direction: Direction;
  confidence: Confidence;
  /** Expected window in plain words, e.g. "1 to 5 trading days". */
  window: string;
  /** Why the event reaches this company, one or two sentences. */
  mechanism: string;
  evidence: LinkEvidence[];
  /** The measured record of past events like this one, or null when there is too little of it (see RippleHistory). */
  history: RippleHistory | null;
  /**
   * Optional (added by the engine): the hit's rank score, 0 to 100, from the
   * filing link's strength, the measured record (Wilson lower bound of the
   * hit rate), the judge's confidence and the event's size. Hits on a card
   * and cards in the feed come ordered by it. Formula:
   * packages/engine/README.md, "Ranking". `confidence` is already capped by
   * the record (a coin-flip record is "low"; "high" needs a record better
   * than a coin flip).
   */
  score?: number;
  /** Optional (added by the engine): one plain sentence on what the score rests on, e.g. "A filing puts this link above 10% of revenue; went the implied way 27 of 50 times, no better than a coin flip." */
  scoreReason?: string;
  /**
   * Optional (added by the engine): the hit company's market-adjusted move
   * since the event, measured like `history` (adjusted close from the session
   * before the event's reaction day to the latest completed close, minus the
   * benchmark's move over the same closes). Null when the reaction day has
   * not closed yet, the prices could not be read, or the hit has no implied
   * way ("unclear").
   */
  sinceEvent?: RippleSinceEvent | null;
  /**
   * Optional (added by the engine): true when `sinceEvent.movePct` already
   * went more than half of the record's average move in the implied way
   * (`|movePct| > |history.avgMovePct| / 2`, same sign as the implied way).
   * False without a record, or when the record's average went the other way.
   */
  pricedIn?: boolean;
  /**
   * Optional (added by the engine): whether the hit may be listed under
   * Opportunities. v1: true only for a Measured hit, or (interim rule,
   * OPPORTUNITIES_INTERIM_DOCUMENTED) a Documented own-firm hit with exact
   * evidence; only when its direction is "up" (a Measured or Documented hit
   * pointing down is a Risk signal: Sightings and the portfolio, never
   * Opportunities); never for an unclear or priced-in hit. v0 cards (no
   * tier): the record's Wilson lower bound cleared the "better than a coin
   * flip" bound, direction "up".
   * Screens read this flag through `opportunityHit`; they never re-derive it.
   */
  opportunityEligible?: boolean;
  /**
   * Optional (added by the engine): how many analysts give an opinion on the
   * hit company (Yahoo's numberOfAnalystOpinions at the run), null when
   * unknown. Fewer analysts raise the hit's score (README, "Coverage").
   */
  analysts?: number | null;
  /**
   * Optional (added by the engine): how the judge's votes on this hit split
   * (several calls with the same prompt, README "Judge votes"); `excluded`
   * counts votes that left the company out. Direction and confidence are
   * the vote's result.
   */
  votes?: { up: number; down: number; unclear: number; excluded: number };
  /** Optional (v1): the hit's tier (see Tier). Older cards have none. */
  tier?: Tier;
  /** Optional (v1): the pre-registered family, e.g. "F7". */
  family?: string;
  /** Optional (v1): the deterministic channel, e.g. "own_firm" or "supply_chain". */
  channel?: string;
  /** Optional (v1): how directly the filings tie this hit to the event (display only). */
  linkClarity?: LinkClarity;
  /** Optional (v1): attention on the hit company (display only). */
  attention?: Attention;
  /** Optional (v1): the published research behind a Documented hit. */
  documentedBy?: DocumentedBy;
  /** Optional (v1): what would invalidate the reading, one templated sentence. */
  invalidatedBy?: string;
  /** Optional (added by the engine): what the options market prices for this company (see RippleOptions). Display-gated like RippleCard.options. */
  options?: RippleOptions;
};

/** A hit's move since its event (see RippleHit.sinceEvent). */
export type RippleSinceEvent = {
  /** Market-adjusted move, percent, in its actual sign (positive: rose more than the benchmark). */
  movePct: number;
  /** The close measured from (the session before the reaction day), YYYY-MM-DD. */
  fromDate: string;
  /** The event's reaction day, YYYY-MM-DD. */
  reactionDate: string;
  /** The latest completed close measured to, YYYY-MM-DD. */
  asOf: string;
  /** What the move is measured against, e.g. "SPY". */
  benchmark: string;
  /** Half the record's average move in the implied way, percent, signed like movePct; null without a record that moved the implied way on average. */
  pricedInAtPct: number | null;
};

/** One Sightings card. */
export type RippleCard = {
  id: string;
  event: RippleEvent;
  hits: RippleHit[];
  sector: string;
  generatedAt: string;
  /**
   * Optional (added by the engine): the card's confidence, the highest
   * confidence among its hits with an implied way (up or down; after the
   * record's cap). An "unclear" hit has no implied way, so no record can
   * back it, and it does not lift a card. "low" with no such hit. A "low"
   * card is a weak signal: never on Today or under Opportunities, and listed
   * last in Sightings under "Weak signals". `cardConfidence` reads it, or
   * derives it the same way for older cards.
   */
  confidence?: Confidence;
  /** Optional (added by the engine): true when every hit with an implied way is priced in (see RippleHit.pricedIn). */
  pricedIn?: boolean;
  /** Optional (v1): the card's tier, the best of its hits' tiers. */
  tier?: Tier;
  /**
   * Optional (v1): when the card stops being served (ISO): publish time plus
   * its longest hit window (trading sessions counted as calendar days x1.5).
   * Cards without it are served for 7 days after their event.
   */
  expiresAt?: string;
  /**
   * Optional (added by the engine): what the options market prices for the
   * event company at the run (see RippleOptions). Display-gated: the API
   * strips it unless OPTIONS_DISPLAY allows the viewer.
   */
  options?: RippleOptions;
  /**
   * Optional (added on read, mergeEventCards): the other cards of the same
   * filing or event that shared a hit with this one and were folded into it.
   * The card keeps its own event; `events` lists the others for display.
   */
  merged?: { cardIds: string[]; events: { id: string; label: string; headline: string }[] };
};

/** An options-implied move over a number of trading sessions (see RippleOptions). */
export type OptionsMove = {
  /** Trading sessions after the snapshot session. */
  sessions: number;
  /** Expiry whose ATM implied volatility was used: the first on or after the window's last session, YYYY-MM-DD. */
  expiration: string;
  /** Expected absolute move, percent: ATM IV x sqrt(sessions / 252) x sqrt(2 / pi). */
  rawPct: number;
  /**
   * The same with the market's part taken out, percent: the ATM variance minus
   * beta^2 x VIX^2 (floored at 0), then scaled the same way. Comparable with
   * Falcon's market-adjusted history. Null without a beta or a VIX close,
   * or when the market's part is the whole implied variance or more.
   */
  marketAdjustedPct: number | null;
};

/**
 * Options-implied numbers for one company from one snapshot of its listed
 * option chain (OPRA via Databento): descriptive only, never a signal. Falcon's
 * study (packages/engine/docs/options-study.md) found no stand-alone edge in
 * any of these; the implied move is shown as a yardstick for the size of a
 * move. Percentages are percent (4.1 = 4.1%), volatilities in vol points
 * (42.0 = 42%).
 */
export type RippleOptions = {
  /** Snapshot instant (ISO). */
  asOf: string;
  source: "OPRA via Databento";
  /** Underlying price used. */
  spot: number;
  /** At-the-money implied volatility, 30 calendar days, vol points. */
  atmIv: number;
  impliedMove5: OptionsMove | null;
  impliedMove20: OptionsMove | null;
  /** Optional: percentile of atmIv in the name's own trailing history, 0 to 100 (omitted while that history is not kept). */
  ivPct?: number | null;
  /** Optional: put-minus-call skew (Xing, Zhang and Zhao: an out-of-the-money put near 95% of spot minus the at-the-money call), vol points, about 30 days. */
  skew?: number | null;
  /** Optional: mean call minus put IV at the same strikes (Cremers and Weinbaum), vol points. */
  cpSpread?: number | null;
  /** Optional: market-model beta used for the market-adjusted moves. */
  beta?: number | null;
  /** Optional: VIX close used for the market-adjusted moves, points. */
  vix?: number | null;
  /**
   * Hits only, optional: the options' market-adjusted move over the window of
   * the hit's own record, next to the record's mean absolute market-adjusted
   * move after similar events (matched units: both beyond the market, same
   * number of sessions). Absent when either side is missing.
   */
  matched?: OptionsMatched | null;
};

/** See RippleOptions.matched. */
export type OptionsMatched = {
  windowDays: number;
  /** Total implied move over the window, percent. */
  rawPct: number;
  /** Implied move beyond the market over the window, percent. */
  impliedPct: number;
  /** Mean |move - benchmark move| after the similar past events, percent. */
  historyPct: number;
  sample: number;
};

export type SightingsFeed = {
  generatedAt: string;
  cards: RippleCard[];
  /** Optional (added by the engine): how the feed was made. */
  meta?: {
    engine: string;
    /** Who judged direction and mechanism, e.g. "claude-sonnet-5-5". */
    judge: string;
    sector: string;
    /** The window events were read from, ISO instants. */
    since: string;
    until: string;
  };
};

/**
 * The Today screen's top block. The hero metric is still open (vault:
 * Exposure Score); v0 uses Net direction (-100 to 100) until the backtest exists.
 */
export type TodaySummary = {
  date: string;
  metric: { kind: "net_direction"; value: number | null; label: string };
  /** One line: "3 events are hitting your portfolio. NVDA is the most exposed." */
  why: string;
  portfolio: RippleCard[];
  opportunities: RippleCard[];
};

// ---------------------------------------------------------------------------
// Shared reading rules. Pure, no imports: the engine, the website and the
// iPhone app all apply the same ones.

const CONFIDENCE_ORDER: Record<Confidence, number> = { low: 0, medium: 1, high: 2 };

/** A record shorter than this is not shown (the engine already writes null below it). */
export const MIN_RECORD_SAMPLE = 6;

/** The highest confidence among hits; "low" with none. */
export function topConfidence(hits: readonly Pick<RippleHit, "confidence">[]): Confidence {
  let best: Confidence = "low";
  for (const h of hits) if ((CONFIDENCE_ORDER[h.confidence] ?? 0) > CONFIDENCE_ORDER[best]) best = h.confidence;
  return best;
}

/** A card's confidence from its hits: the highest among those with an implied way; "low" with none. */
export function cardConfidenceOf(hits: readonly Pick<RippleHit, "confidence" | "direction">[]): Confidence {
  return topConfidence(hits.filter((h) => h.direction !== "unclear"));
}

/** The card's confidence: the engine's, else derived from its hits (cardConfidenceOf). */
export function cardConfidence(card: Pick<RippleCard, "confidence" | "hits">): Confidence {
  return card.confidence && card.confidence in CONFIDENCE_ORDER ? card.confidence : cardConfidenceOf(card.hits);
}

// ---------------------------------------------------------------------------
// Tiers (v1). Older cards carry no tier; every helper falls back to the v0 rules.

export const TIERS: readonly Tier[] = ["measured", "documented", "watch"];
const TIER_RANK: Record<Tier, number> = { watch: 0, documented: 1, measured: 2 };

function validTier(t: unknown): t is Tier {
  return typeof t === "string" && t in TIER_RANK;
}

/** The best tier among hits that carry one; null when none does (an older card). */
export function bestTier(hits: readonly Pick<RippleHit, "tier">[]): Tier | null {
  let best: Tier | null = null;
  for (const h of hits) if (validTier(h.tier) && (best === null || TIER_RANK[h.tier] > TIER_RANK[best])) best = h.tier;
  return best;
}

/** The card's tier: the engine's, else the best of its hits'; null for an older card without tiers. */
export function cardTier(card: Pick<RippleCard, "tier" | "hits">): Tier | null {
  return validTier(card.tier) ? card.tier : bestTier(card.hits);
}

/** Whether a hit or a card is Measured (its family passed Falcon's own test). */
export function isMeasured(x: { tier?: Tier }): boolean {
  return x.tier === "measured";
}

/** Whether a hit or a card is Documented (published research, Falcon's own record building). */
export function isDocumented(x: { tier?: Tier }): boolean {
  return x.tier === "documented";
}

/** A card shown as "Context" on Today: Documented, never in the hero metric. */
export function isContext(card: Pick<RippleCard, "tier" | "hits">): boolean {
  return cardTier(card) === "documented";
}

/** The label a Documented card or hit carries. */
export const DOCUMENTED_LABEL = "Documented in published research; Falcon's own record is building.";

/** Short tier badge text. */
export const TIER_LABEL: Record<Tier, string> = { measured: "Measured", documented: "Documented", watch: "Watch" };

/** The badge for a tier, "" for none or an unknown value. */
export function tierLabel(tier: unknown): string {
  return validTier(tier) ? TIER_LABEL[tier] : "";
}

/** The empty state of a main section when no card clears the publishing bar. */
export const NOTHING_CLEARED = "Nothing backed by evidence today";

/** Plain labels for the engine's event types; screens prefer `event.eventLabel`. */
export const EVENT_TYPE_LABEL: Record<string, string> = {
  earnings_read_through: "Earnings read-through",
  monthly_revenue: "Monthly revenue",
  insider_cluster: "Insider purchase cluster",
  distress_nt: "Late filing notice",
  restatement_402: "Restatement notice",
  customer_bankruptcy: "Customer bankruptcy",
  contract_material: "Material contract",
  contract_termination: "Contract termination",
  guidance_down: "Outlook cut",
  guidance_up: "Outlook raise",
  activist_stake: "Activist stake",
};

/** The event's label: the engine's, else the type's, else null (screens then use their kind label or "Event"). */
export function eventTypeLabel(event: Pick<RippleEvent, "eventType" | "eventLabel">): string | null {
  if (typeof event.eventLabel === "string" && event.eventLabel.trim()) return event.eventLabel;
  if (typeof event.eventType === "string" && EVENT_TYPE_LABEL[event.eventType]) return EVENT_TYPE_LABEL[event.eventType]!;
  return null;
}

/**
 * A weak signal: listed last, under a collapsed "Watch list", never on Today
 * or under Opportunities. A card with a tier is weak when it is "watch"; an
 * older card without one when its confidence is "low" (v0 rule).
 */
export function isWeakSignal(card: Pick<RippleCard, "confidence" | "hits"> & { tier?: Tier }): boolean {
  const tier = cardTier({ tier: card.tier, hits: card.hits });
  if (tier !== null) return tier === "watch";
  return cardConfidence(card) === "low";
}

/** Whether any card clears the publishing bar (is not a weak signal). False means "Nothing cleared the bar today". */
export function anyClearsBar(cards: readonly (Pick<RippleCard, "confidence" | "hits"> & { tier?: Tier })[]): boolean {
  return cards.some((c) => !isWeakSignal(c));
}

/** Splits cards into the ones to list and the weak signals, each keeping its order. */
export function splitWeakSignals<T extends Pick<RippleCard, "confidence" | "hits">>(cards: readonly T[]): { strong: T[]; weak: T[] } {
  const strong: T[] = [];
  const weak: T[] = [];
  for (const c of cards) (isWeakSignal(c) ? weak : strong).push(c);
  return { strong, weak };
}

/** Whether every hit with an implied way is priced in: the engine's flag, else derived from the hits' flags. */
export function cardPricedIn(card: Pick<RippleCard, "pricedIn" | "hits">): boolean {
  if (typeof card.pricedIn === "boolean") return card.pricedIn;
  const directional = card.hits.filter((h) => h.direction !== "unclear");
  return directional.length > 0 && directional.every((h) => h.pricedIn === true);
}

/** The count behind a record: moves the implied way, of the sample. Null with no record or a sample under 6. */
export function recordCount(history: RippleHistory | null | undefined): { wins: number; sample: number } | null {
  if (!history || !Number.isFinite(history.sample) || history.sample < MIN_RECORD_SAMPLE) return null;
  return { wins: Math.round(history.hitRate * history.sample), sample: history.sample };
}

/** "5 of 6 similar events", or null when there is no record to show. */
export function recordLabel(history: RippleHistory | null | undefined): string | null {
  const r = recordCount(history);
  return r ? `${r.wins} of ${r.sample} similar events` : null;
}

/**
 * Default of the founder's interim rule (design 7.3): while no hit is
 * Measured, Opportunities shows Documented own-firm hits whose evidence is
 * an `exact` match, labelled DOCUMENTED_LABEL. The engine and the website
 * read the flag OPPORTUNITIES_INTERIM_DOCUMENTED ("0"/"false" turns it off).
 */
export const OPPORTUNITIES_INTERIM_DOCUMENTED = true;

/** A hit the interim rule may list: Documented, own-firm ("self"), exact evidence. */
export function interimDocumentedHit(h: Pick<RippleHit, "tier" | "relation" | "documentedBy">): boolean {
  return h.tier === "documented" && h.relation === "self" && h.documentedBy?.match === "exact";
}

export type OpportunityOptions = {
  /** Whether Documented own-firm hits may be listed (the interim rule; default OPPORTUNITIES_INTERIM_DOCUMENTED). */
  interimDocumented?: boolean;
};

/**
 * Whether a hit may be listed under Opportunities. It must point up (a hit
 * pointing down is a Risk signal, however well documented, and is never an
 * opportunity) and carry the engine's `opportunityEligible` flag; a hit with
 * a tier must also be Measured, or a Documented own-firm exact hit while the
 * interim rule allows it. Older hits without a tier: up and the flag (v0 rule).
 */
export function opportunityHit(h: RippleHit, opts: OpportunityOptions = {}): boolean {
  if (h.direction !== "up") return false;
  if (h.opportunityEligible !== true) return false;
  if (!validTier(h.tier)) return true;
  if (h.tier === "measured") return true;
  return (opts.interimDocumented ?? OPPORTUNITIES_INTERIM_DOCUMENTED) && interimDocumentedHit(h);
}

/**
 * The card as Opportunities shows it: only its hits that pass
 * `opportunityHit`, minus `exclude` (held tickers). Null when the card is a
 * weak signal or no hit is left.
 */
export function opportunityCard<T extends RippleCard>(card: T, exclude?: ReadonlySet<string>, opts: OpportunityOptions = {}): T | null {
  if (isWeakSignal(card)) return null;
  const hits = card.hits.filter((h) => opportunityHit(h, opts) && !exclude?.has(h.ticker.toUpperCase()));
  return hits.length ? { ...card, hits } : null;
}

/**
 * Opportunities for a whole feed: the interim rule applies only while no
 * hit on any card is Measured; once one is, only Measured hits are listed.
 */
export function opportunityCards<T extends RippleCard>(cards: readonly T[], exclude?: ReadonlySet<string>, opts: OpportunityOptions = {}): T[] {
  const anyMeasured = cards.some((c) => c.hits.some((h) => h.tier === "measured"));
  const interimDocumented = (opts.interimDocumented ?? OPPORTUNITIES_INTERIM_DOCUMENTED) && !anyMeasured;
  return cards.map((c) => opportunityCard(c, exclude, { interimDocumented })).filter((c): c is T => c !== null);
}

/**
 * When a card stops being served: `expiresAt`, else 7 days after its event
 * (the v0 rule). Epoch milliseconds; NaN when neither can be read.
 */
export const LEGACY_SERVE_DAYS = 7;
export function cardExpiryMs(card: Pick<RippleCard, "expiresAt" | "event">): number {
  const at = typeof card.expiresAt === "string" ? Date.parse(card.expiresAt) : NaN;
  if (Number.isFinite(at)) return at;
  return Date.parse(card.event.occurredAt) + LEGACY_SERVE_DAYS * 86_400_000;
}

/** Whether a card is still served at `nowMs`. */
export function cardLive(card: Pick<RippleCard, "expiresAt" | "event">, nowMs: number = Date.now()): boolean {
  return cardExpiryMs(card) > nowMs;
}

/** The analyst count the engine recorded for a ticker on any of these cards' hits, or null. */
export function analystsFor(cards: readonly Pick<RippleCard, "hits">[], ticker: string): number | null {
  const t = ticker.toUpperCase();
  for (const c of cards) for (const h of c.hits) if (h.ticker.toUpperCase() === t && typeof h.analysts === "number") return h.analysts;
  return null;
}

/** "1 analyst", "8 analysts". */
export function analystsLabel(n: number): string {
  return `${n} analyst${n === 1 ? "" : "s"}`;
}

// ---------------------------------------------------------------------------
// Plain-language explanation of a card (every surface shows the same words).
// ---------------------------------------------------------------------------

/** How much evidence stands behind a card, in plain words. */
export type CardStrength = {
  level: "measured" | "research" | "watching";
  /** Badge text, e.g. "Backed by research". */
  label: string;
  /** One sentence on what the badge means. */
  detail: string;
};

/** Which way the card's news points for the companies it names. */
export type CardSignal = "positive" | "negative" | "mixed" | "unclear";

/**
 * A card in four plain answers: what happened, why it matters, what happened
 * after similar events, and what to keep in mind. Built from templates and
 * filed facts only (never free model text); information, never advice.
 */
export type CardExplain = {
  /** Short category, e.g. "Insider buying". */
  kicker: string;
  /** Short plain headline, e.g. "3 Kodiak Gas insiders bought $544K of stock". */
  title: string;
  what: string;
  why: string;
  /** The first sentence of `why`, for list cards. */
  whyShort: string;
  past: string;
  /** A short form of `past` for list cards, or null when nothing was measured. */
  pastShort: string | null;
  caution: string;
  signal: CardSignal;
  strength: CardStrength;
};

export const STRENGTH: Record<CardStrength["level"], CardStrength> = {
  measured: {
    level: "measured",
    label: "Measured by Falcon",
    detail: "Falcon's own data shows this kind of event has moved stocks in the past.",
  },
  research: {
    level: "research",
    label: "Backed by research",
    detail: "Published research and Falcon's own data since 2015 both found an effect after this kind of event, on average.",
  },
  watching: {
    level: "watching",
    label: "Watching",
    detail: "Falcon has no evidence yet that this kind of event moves the stock. Shown for context.",
  },
};

/** Plain category per event type (falls back to the coarse kind). */
export const EVENT_KICKER: Record<string, string> = {
  insider_cluster: "Insider buying",
  distress_nt: "Late filing",
  restatement_402: "Restatement",
  customer_bankruptcy: "Customer bankruptcy",
  contract_material: "New contract",
  contract_termination: "Contract ended",
  guidance_down: "Outlook cut",
  guidance_up: "Outlook raised",
  activist_stake: "Activist investor",
  earnings_read_through: "Earnings",
  monthly_revenue: "Monthly sales",
};

const KIND_KICKER: Record<RippleEvent["kind"], string> = {
  earnings_surprise: "Earnings",
  guidance: "Outlook",
  filing: "Filing",
  news: "News",
};

/** "$544K", "$15.1M", "$1.2B", "$950". */
export function moneyShort(usd: number): string {
  const a = Math.abs(usd);
  const fmt = (n: number) => (n >= 100 ? Math.round(n).toString() : n.toFixed(1).replace(/\.0$/, ""));
  if (a >= 1e9) return `$${fmt(usd / 1e9)}B`;
  if (a >= 1e6) return `$${fmt(usd / 1e6)}M`;
  if (a >= 1e3) return `$${fmt(usd / 1e3)}K`;
  return `$${Math.round(usd)}`;
}

/** "Nov 11" from "2026-11-11"; the input when it is not a date. */
function dayLabel(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return iso;
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${months[Number(m[2]) - 1] ?? m[2]} ${Number(m[3])}`;
}

/** A company's short name: legal suffixes dropped ("Kodiak Gas Services, Inc." -> "Kodiak Gas Services"). */
export function shortCompany(name: string): string {
  const cleaned = name
    .replace(/,?\s+(Inc\.?|Incorporated|Corp\.?|Corporation|Co\.?|Company|Ltd\.?|Limited|PLC|plc|N\.V\.|S\.A\.|SE|AG|LLC|L\.P\.|LP|Holdings?,? Inc\.?)$/i, "")
    .replace(/,\s*$/, "")
    .trim();
  return cleaned || name;
}

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}
function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}
function clipText(s: string, max: number): string {
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const at = cut.lastIndexOf(" ");
  return `${(at > max * 0.6 ? cut.slice(0, at) : cut).replace(/[,;:.\s]+$/, "")}...`;
}
function sentence(s: string): string {
  const t = s.trim();
  return /[.!?…"”]$/.test(t) ? t : `${t}.`;
}

/** The card's evidence level in plain words; older cards without a tier count as watching. */
export function cardStrength(card: Pick<RippleCard, "tier" | "hits">): CardStrength {
  const t = cardTier(card);
  if (t === "measured") return STRENGTH.measured;
  if (t === "documented") return STRENGTH.research;
  return STRENGTH.watching;
}

/** Which way the card points: one direction for all directional hits, else mixed or unclear. */
export function cardSignal(card: Pick<RippleCard, "hits">): CardSignal {
  const dirs = new Set(card.hits.map((h) => h.direction).filter((d) => d !== "unclear"));
  if (dirs.size === 0) return "unclear";
  if (dirs.size > 1) return "mixed";
  return dirs.has("up") ? "positive" : "negative";
}

/** "positive" -> "Positive signal". */
export const SIGNAL_LABEL: Record<CardSignal, string> = {
  positive: "Positive signal",
  negative: "Risk signal",
  mixed: "Mixed signals",
  unclear: "Direction unclear",
};

/** How a hit relates to the event company, as a phrase: "a customer of TSMC". */
export function relationPhrase(relation: Relation, eventCompany: string): string {
  switch (relation) {
    case "customer":
      return `a customer of ${eventCompany}`;
    case "supplier":
      return `a supplier to ${eventCompany}`;
    case "competitor":
      return `a competitor of ${eventCompany}`;
    case "peer":
      return `in the same business as ${eventCompany}`;
    case "self":
      return eventCompany;
    default:
      return `linked to ${eventCompany}`;
  }
}

/** "Kodiak's", "Bloomin' Brands'". */
function possessive(name: string): string {
  return /s$/i.test(name) ? `${name}'` : `${name}'s`;
}

/** "A" or "An" before a word. */
function article(word: string): string {
  return /^[aeiou]/i.test(word) ? "An" : "A";
}

/** "Travis Dalton (Pres., CEO & Executive Chair, Director)" -> { name: "Travis Dalton", role: "CEO" }. */
function personRole(entry: string): { name: string; role: string | null } {
  const at = entry.indexOf("(");
  const name = (at > 0 ? entry.slice(0, at) : entry).trim();
  const roles = at > 0 ? entry.slice(at) : "";
  return { name, role: insiderRole(roles) };
}

/** Insider role in plain words from "Name (Pres., CEO & Executive Chair, Director)". */
function insiderRole(names: string): string | null {
  if (/\bCEO\b|Chief Executive/i.test(names)) return "CEO";
  if (/\bCFO\b|Chief Financial/i.test(names)) return "CFO";
  if (/\bCOO\b|Chief Operating/i.test(names)) return "COO";
  if (/\bPres(\.|ident)\b/i.test(names)) return "president";
  if (/\bChair/i.test(names)) return "chair";
  if (/Director/i.test(names)) return "a director";
  if (/10% owner/i.test(names)) return "a large shareholder";
  return null;
}

function ownEstimatePast(doc: DocumentedBy | undefined, eventWord: string): string | null {
  const own = doc?.ownEstimate;
  if (!own || own.n <= 0) return null;
  const since = /^(\d{4})/.exec(own.period)?.[1] ?? "2015";
  const avg = Math.abs(own.meanAbnPct).toFixed(1);
  const way = own.meanAbnPct >= 0 ? "beat" : "trailed";
  return `Since ${since}, Falcon found ${own.n.toLocaleString("en-US")} similar ${eventWord}. On average the stock ${way} the market by about ${avg}% over the next ${own.windowDays} trading days. Many did not: this is an average, not a promise.`;
}

const CAUTION_BASE = "For information only, not investment advice.";

/**
 * The card in plain words (see CardExplain). Pure; works for every card,
 * old or new: detector facts make the sentences specific when present.
 */
export function cardExplain(card: RippleCard): CardExplain {
  const base = explainBase(card);
  const short = WHY_SHORT[card.event.eventType ?? ""];
  return { ...base, whyShort: short ?? firstSentence(base.why), pastShort: pastShortOf(card) };
}

/** One-line "why it matters" for list cards, per event type (linked cards use the first sentence of `why`). */
const WHY_SHORT: Record<string, string> = {
  insider_cluster: "Insiders buying shares with their own money is uncommon, and research has studied what tends to follow.",
  distress_nt: "Missing a filing deadline is often an early sign of trouble.",
  restatement_402: "The stock was valued using numbers that turned out to be wrong.",
  activist_stake: "Activists buy large stakes to push for changes such as a sale or new directors.",
  contract_material: "A large contract can change the company's revenue outlook.",
  contract_termination: "Losing an agreement can take away revenue the company expected.",
};

/** The first sentence of a text. */
function firstSentence(text: string): string {
  const m = /^(.+?[.!?])(\s|$)/.exec(text.trim());
  return m ? m[1]! : text.trim();
}

/** "Avg +1.0% vs market over 20 days, 2,844 cases since 2015" or "26 of 48 similar events went the expected way". */
function pastShortOf(card: RippleCard): string | null {
  const own = card.hits.find((h) => h.documentedBy?.ownEstimate)?.documentedBy?.ownEstimate;
  if (own && own.n > 0) {
    const since = /^(\d{4})/.exec(own.period)?.[1] ?? "2015";
    const sign = own.meanAbnPct >= 0 ? "+" : "-";
    return `Similar cases: avg ${sign}${Math.abs(own.meanAbnPct).toFixed(1)}% vs market over ${own.windowDays} trading days (${own.n.toLocaleString("en-US")} since ${since})`;
  }
  const lead = card.hits.find((h) => h.direction !== "unclear" && recordCount(h.history));
  const r = lead ? recordCount(lead.history) : null;
  return r && lead ? `${lead.ticker}: ${r.wins} of ${r.sample} similar events went the expected way` : null;
}

function explainBase(card: RippleCard): Omit<CardExplain, "whyShort" | "pastShort"> {
  const ev = card.event;
  const d = ev.details ?? {};
  const co = shortCompany(ev.companyName);
  const type = ev.eventType ?? "";
  const kicker = EVENT_KICKER[type] ?? eventTypeLabel(ev) ?? KIND_KICKER[ev.kind] ?? "Event";
  const strength = cardStrength(card);
  const signal = cardSignal(card);
  const lead = card.hits.find((h) => h.direction !== "unclear") ?? card.hits[0];
  const doc = card.hits.find((h) => h.documentedBy)?.documentedBy;
  const pricedIn = cardPricedIn(card);
  const watchNote = strength.level === "watching" ? " Falcon has no evidence yet that this kind of event moves the stock." : "";
  const pricedNote = pricedIn ? " Much of the usual move may already have happened." : "";
  const caution = (extra: string) => `${CAUTION_BASE}${extra ? ` ${extra}` : ""}${watchNote}${pricedNote}`;

  const unmeasured = "Falcon has not measured this kind of event yet.";
  const researchPast = (what: string) =>
    doc ? `Published research (${doc.period}) found ${what}. Falcon's own record is building.` : unmeasured;

  switch (type) {
    case "insider_cluster": {
      const n = num(d.insiders) ?? 1;
      const total = num(d.totalUsd);
      const names = str(d.insiderNames) ?? "";
      const role = n === 1 ? insiderRole(names) : null;
      const amount = total !== null ? moneyShort(total) : null;
      const bought = `bought ${amount ? `${amount} of stock` : "shares"}`;
      const title =
        n > 1
          ? `${n} ${co} insiders ${bought}`
          : role === null
            ? `${article(co)} ${co} insider ${bought}`
            : role.startsWith("a ")
              ? `${article(co)} ${co} ${role.slice(2)} ${bought}`
              : `${possessive(co)} ${role} ${bought}`;
      const first = str(d.firstTradeDate);
      const last = str(d.lastTradeDate);
      const when = first ? (last && last !== first ? ` between ${dayLabel(first)} and ${dayLabel(last)}` : ` on ${dayLabel(first)}`) : "";
      const shares = num(d.totalShares);
      const mv = num(d.marketValueUsd);
      const share = total !== null && mv ? (total / mv) * 100 : null;
      const people = names ? names.split(";").map((x) => personRole(x.trim())).filter((p) => p.name) : [];
      const label = (p: { name: string; role: string | null }) => (p.role ? `${p.name} (${p.role.replace(/^a /, "")})` : p.name);
      const subject =
        n > 1
          ? `${n} insiders${people.length ? `, including ${people.slice(0, 2).map(label).join(" and ")},` : ""}`
          : people[0]
            ? label(people[0])
            : "An insider";
      const what = sentence(
        `${subject} bought${shares ? ` ${Math.round(shares).toLocaleString("en-US")} shares` : " shares"}${amount ? ` for ${amount}` : ""} on the open market${when}, as reported to the SEC on Form 4`,
      ) + (share !== null && share >= 0.01 ? ` That is about ${share < 0.1 ? share.toFixed(2) : share.toFixed(1)}% of the company's market value.` : "");
      return {
        kicker,
        title,
        what,
        why: "Insiders know their company best. Buying shares with their own money on the open market can mean they expect the business to do better than its share price suggests. Several insiders buying at the same time is less common and has been the stronger signal.",
        past: ownEstimatePast(doc, "purchases") ?? researchPast("that insider purchases like these were followed by higher returns on average"),
        caution: caution("Insiders can be wrong, and part of the move often happens before the filing is public."),
        signal,
        strength,
      };
    }
    case "distress_nt": {
      const report = str(d.lateReport) ?? "report";
      const rawReason = str(d.reason);
      // The form's stock sentence says nothing about the cause.
      const reason = rawReason && !/without unreasonable effort (and|or) expense/i.test(rawReason) ? rawReason : null;
      return {
        kicker,
        title: `${co} could not file its ${report} on time`,
        what: `${co} told the SEC it needs more time to file its ${report}.${reason ? ` Its stated reason: "${clipText(reason, 220)}"` : ""}`,
        why: "Companies that miss a filing deadline report problems later more often than others, such as losses, accounting fixes or weak results. Many delays have ordinary reasons, like a change of auditor.",
        past: ownEstimatePast(doc, "notices") ?? researchPast("that shares tended to fall around late-filing notices"),
        caution: caution("Read the stated reason: a short delay for a routine reason is common."),
        signal,
        strength,
      };
    }
    case "restatement_402": {
      const revenue = d.revenueRestated === "yes";
      const reason = str(d.reason);
      return {
        kicker,
        title: `${co} says past financial reports can't be relied on`,
        what: `${co} told investors that some past financial statements contain errors and can no longer be relied on${revenue ? ", including reported revenue" : ""}.${reason ? ` What was wrong: ${sentence(clipText(reason, 220))}` : ""}`,
        why: "Investors valued the stock using numbers that turned out to be wrong. Errors that change revenue or profit usually matter more than ones about how items were presented.",
        past: ownEstimatePast(doc, "restatements") ?? unmeasured,
        caution: caution("Check how large the error is and which periods it covers."),
        signal,
        strength,
      };
    }
    case "activist_stake": {
      const pct = num(d.percentOfClass);
      const filers = str(d.filers);
      return {
        kicker,
        title: pct !== null ? `Activist investor discloses a ${pct}% stake in ${co}` : `Activist investor discloses a stake in ${co}`,
        what: `${filers ? clipText(filers, 120) : "An investor"} reported owning ${pct !== null ? `${pct}% of` : "a large stake in"} ${co} and said it may push for changes (SEC Schedule 13D).`,
        why: "Activist investors buy large stakes to push for changes such as selling the company, buying back shares or replacing board members.",
        past: ownEstimatePast(doc, "stakes") ?? researchPast("that targets of activist investors tended to rise around the disclosure"),
        caution: caution("Much of the reaction to a 13D usually comes on the day it is filed."),
        signal,
        strength,
      };
    }
    case "contract_material":
    case "contract_termination": {
      const ended = type === "contract_termination";
      const cp = str(d.counterparty);
      const kind = str(d.agreementType)?.toLowerCase() ?? "agreement";
      const value = str(d.value);
      const pct = num(d.valuePctOfRevenue);
      return {
        kicker,
        title: ended ? `${co} ended ${cp ? `its agreement with ${cp}` : "an agreement"}` : `${co} signed ${article(kind).toLowerCase()} ${kind}${cp ? ` with ${cp}` : ""}`,
        what: sentence(`${co} reported ${ended ? "the end of" : ""} ${ended ? `its ${kind}` : `a new ${kind}`}${cp ? ` with ${cp}` : ""} in an SEC filing (8-K)`.replace(/\s+/g, " ")) + (value ? ` Stated value: ${value}${pct !== null ? `, about ${pct.toFixed(pct < 10 ? 1 : 0)}% of its yearly revenue` : ""}.` : ""),
        why: ended
          ? "Losing an agreement can take away revenue the company was counting on, especially when it was large compared with the company's size."
          : "A contract that is large compared with the company's size can change its revenue outlook.",
        past: ownEstimatePast(doc, "contracts") ?? unmeasured,
        caution: caution("Small companies sometimes announce contracts that never turn into much revenue."),
        signal,
        strength,
      };
    }
    default: {
      // Linked cards: the event happened at one company and reaches others.
      const title = ev.headline;
      const what = sentence(ev.summary || ev.headline);
      let why = "News at one company often reaches the companies it buys from, sells to or competes with.";
      if (lead && lead.relation !== "self") {
        why = `${shortCompany(lead.companyName)} is ${relationPhrase(lead.relation, co)}. ${why}`;
        if (type === "customer_bankruptcy") why = `${shortCompany(lead.companyName)} sells to ${co}. A customer in bankruptcy may pay late, pay less or buy less.`;
        if (type === "guidance_up" || type === "guidance_down")
          why = `${shortCompany(lead.companyName)} is ${relationPhrase(lead.relation, co)}. When a customer expects to sell more or less, its suppliers usually feel it.`;
      }
      const r = lead ? recordCount(lead.history) : null;
      const past = r && lead?.history
        ? `In ${r.wins} of ${r.sample} similar past events, ${lead.ticker} moved the expected way over the next ${lead.history.windowDays} trading days, compared with the market.`
        : lead?.relation === "self"
          ? ownEstimatePast(doc, "events") ?? unmeasured
          : "Falcon has not measured this link yet.";
      return { kicker, title, what, why, past, caution: caution(""), signal, strength };
    }
  }
}

// ---------------------------------------------------------------------------
// Options (RippleOptions). Descriptive only: no "should", no edge claimed.

/** The caveat shown under every options line. */
export const OPTIONS_CAVEAT =
  "Options prices show the size of move the market expects, not its direction, and they are not a forecast. For information only, not investment advice.";

/** Where the options numbers come from, for a source line. */
export const OPTIONS_SOURCE = "OPRA via Databento";

/**
 * Mean absolute market-adjusted move of the hit after the similar past
 * events of its record, percent: the mean of |movePct - benchmarkPct| over
 * `history.events`. Null without at least MIN_RECORD_SAMPLE events. This is
 * the record's own number in the units an options-implied move beyond the
 * market can be compared with (the record's avgMovePct is signed, so it is
 * not). Pure.
 */
export function historyAbsMovePct(history: RippleHistory | null | undefined): number | null {
  const evs = history?.events;
  if (!evs || evs.length < MIN_RECORD_SAMPLE) return null;
  let s = 0;
  let n = 0;
  for (const e of evs) {
    const d = e.movePct - e.benchmarkPct;
    if (!Number.isFinite(d)) continue;
    s += Math.abs(d);
    n++;
  }
  return n >= MIN_RECORD_SAMPLE ? s / n : null;
}

/** "the next week", "the next month", "the next 3 trading days". */
export function horizonWords(sessions: number): string {
  if (sessions === 5) return "the next week";
  if (sessions === 20 || sessions === 21) return "the next month";
  if (sessions === 1) return "the next trading day";
  return `the next ${sessions} trading days`;
}

/** "±4.1%" (one decimal; below 0.05 shown as "under ±0.1%"). */
export function plusMinusPct(pct: number): string {
  if (!(pct >= 0.05)) return "under ±0.1%";
  return `±${pct.toFixed(1)}%`;
}

/**
 * The options block in plain words. With a matched comparison (hits with a
 * record): "Options price a move of about ±4.1% over the next week (±2.6%
 * beyond the market). After similar events this stock moved about ±3.2%
 * beyond the market over a week." Without one, the first sentence alone,
 * over the next week (or month when the week is missing). History is only
 * set beside the options in matched units (both beyond the market, same
 * window). Null when there is nothing to say. Pure.
 */
export function optionsSentence(o: RippleOptions | null | undefined): string | null {
  if (!o) return null;
  const m = o.matched;
  if (m && Number.isFinite(m.impliedPct) && Number.isFinite(m.historyPct)) {
    const over = m.windowDays === 5 ? "over a week" : m.windowDays === 20 || m.windowDays === 21 ? "over a month" : `over ${m.windowDays} trading days`;
    return (
      `Options price a move of about ${plusMinusPct(m.rawPct)} over ${horizonWords(m.windowDays)} (${plusMinusPct(m.impliedPct)} beyond the market). ` +
      `After similar events this stock moved about ${plusMinusPct(m.historyPct)} beyond the market ${over}.`
    );
  }
  const mv = o.impliedMove5 ?? o.impliedMove20;
  if (!mv) return null;
  const beyond = mv.marketAdjustedPct !== null ? ` (${plusMinusPct(mv.marketAdjustedPct)} beyond the market)` : "";
  return `Options price a move of about ${plusMinusPct(mv.rawPct)} over ${horizonWords(mv.sessions)}${beyond}.`;
}

/** Short chip text for list rows: "±4.1% priced" (the 5-session move, else the 20-session one). Null without either. */
export function optionsChip(o: RippleOptions | null | undefined): string | null {
  const mv = o?.impliedMove5 ?? o?.impliedMove20;
  return mv ? `${plusMinusPct(mv.rawPct)} priced` : null;
}

/** The options block a card shows on list rows: the event company's, else the first hit's that has one. */
export function cardOptions(card: Pick<RippleCard, "options" | "hits">): RippleOptions | null {
  return card.options ?? card.hits.find((h) => h.options)?.options ?? null;
}

/** A card with every options block removed (card and hits); the same object when it has none. Pure. */
export function withoutOptions<T extends RippleCard>(card: T): T {
  const has = card.options !== undefined || card.hits.some((h) => h.options !== undefined);
  if (!has) return card;
  const rest: T = { ...card };
  delete rest.options;
  rest.hits = card.hits.map((h) => {
    if (h.options === undefined) return h;
    const hit: RippleHit = { ...h };
    delete hit.options;
    return hit;
  });
  return rest;
}

// ---------------------------------------------------------------------------
// One row per filing: cards of the same event that share hits.

/** The filing or event a card comes from: the EDGAR accession in its id or source URL, else its event id. Pure. */
export function cardEventKey(card: Pick<RippleCard, "id" | "event">): string {
  const fromId = /(\d{10}-\d{2}-\d{6})$/.exec(card.id)?.[1];
  const fromUrl = /\/edgar\/data\/\d+\/(\d{10})(\d{2})(\d{6})\//.exec(card.event.source?.url ?? "");
  const acc = fromId ?? (fromUrl ? `${fromUrl[1]}-${fromUrl[2]}-${fromUrl[3]}` : null);
  return `${card.event.ticker.toUpperCase()}|${acc ?? card.event.id}`;
}

const hitScore = (h: Pick<RippleHit, "score">) => (typeof h.score === "number" ? h.score : -1);
const cardTop = (c: RippleCard) => Math.max(-1, ...c.hits.map(hitScore));

/**
 * Folds cards of one filing or event (same event company, same EDGAR
 * accession; cardEventKey) that share at least one hit into one card, so a
 * filing read two ways (an earnings read-through and an outlook raise) is one
 * row instead of two repeating the same companies. The card with the best hit
 * score leads and keeps its event; hits are the union, one per ticker (the
 * higher score wins); tier and confidence are the best, expiresAt and
 * generatedAt the latest, pricedIn only when every card was; `merged` names
 * the folded cards. Cards that share no hit stay apart (an outlook cut and an
 * outlook raise on one filing touching different companies). Order is kept
 * (a merged card takes its first member's place). Pure.
 */
export function mergeEventCards(cards: readonly RippleCard[]): RippleCard[] {
  const groups = new Map<string, number[]>();
  cards.forEach((c, i) => {
    const k = cardEventKey(c);
    (groups.get(k) ?? groups.set(k, []).get(k)!).push(i);
  });
  const parent = cards.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
  for (const idx of groups.values()) {
    for (let a = 0; a < idx.length; a++)
      for (let b = a + 1; b < idx.length; b++) {
        const A = cards[idx[a]!]!;
        const B = cards[idx[b]!]!;
        const tickers = new Set(A.hits.map((h) => h.ticker.toUpperCase()));
        if (B.hits.some((h) => tickers.has(h.ticker.toUpperCase()))) parent[find(idx[b]!)] = find(idx[a]!);
      }
  }
  const members = new Map<number, number[]>();
  cards.forEach((_, i) => {
    const r = find(i);
    (members.get(r) ?? members.set(r, []).get(r)!).push(i);
  });
  const out: RippleCard[] = [];
  const done = new Set<number>();
  cards.forEach((_, i) => {
    const r = find(i);
    if (done.has(r)) return;
    done.add(r);
    const list = members.get(r)!.map((j) => cards[j]!);
    if (list.length === 1) {
      out.push(list[0]!);
      return;
    }
    const lead = [...list].sort((x, y) => cardTop(y) - cardTop(x))[0]!;
    const byTicker = new Map<string, RippleHit>();
    for (const c of [lead, ...list.filter((c) => c !== lead)])
      for (const h of c.hits) {
        const k = h.ticker.toUpperCase();
        const had = byTicker.get(k);
        if (!had || hitScore(h) > hitScore(had)) byTicker.set(k, h);
      }
    const hits = [...byTicker.values()].sort((x, y) => hitScore(y) - hitScore(x));
    const tiers = list.map((c) => c.tier).filter((t): t is Tier => validTier(t));
    const tier = tiers.length ? tiers.reduce((a, b) => (TIER_RANK[b] > TIER_RANK[a] ? b : a)) : undefined;
    const confs = list.map((c) => cardConfidence(c));
    const confidence = confs.reduce((a, b) => (CONFIDENCE_ORDER[b] > CONFIDENCE_ORDER[a] ? b : a));
    const latest = (xs: (string | undefined)[]) => xs.filter((x): x is string => !!x).sort().pop();
    const others = list.filter((c) => c !== lead);
    out.push({
      ...lead,
      hits,
      confidence,
      ...(tier ? { tier } : {}),
      generatedAt: latest(list.map((c) => c.generatedAt)) ?? lead.generatedAt,
      ...(latest(list.map((c) => c.expiresAt)) ? { expiresAt: latest(list.map((c) => c.expiresAt)) } : {}),
      ...(list.some((c) => c.pricedIn !== undefined) ? { pricedIn: list.every((c) => c.pricedIn === true) } : {}),
      merged: {
        cardIds: others.map((c) => c.id),
        events: others.map((c) => ({ id: c.event.id, label: c.event.eventLabel ?? c.event.kind, headline: c.event.headline })),
      },
    });
  });
  return out;
}
