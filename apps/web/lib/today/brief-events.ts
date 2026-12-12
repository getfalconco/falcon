/**
 * What happened, per story, for the Today brief: one clause that names the
 * actual change (who upgraded whom to what, who signed with whom and for how
 * much, the EPS against the consensus), built by code from what the Process
 * analysis already stored for the story:
 *
 *   facts        result.facts, verified ones only (the citation verifier found
 *                the number or the quote in the source): ratings, price
 *                targets, counterparties, deal values, guidance, names
 *   consensus    result.expectations.consensus (Yahoo's EPS estimate and
 *                actual, matched to the report by code)
 *   verdict      result.surprise.verdict
 *   headline     the story's headline and the Process card's first line
 *                (whatIsNew): read for the verb only (upgraded, cut, raised,
 *                called off), never copied, never a source of numbers
 *   affected     companies the text names (link "candidate"), as a deal's
 *                counterparty when no fact names one
 *
 * A story whose event type has no clause here, or whose stored data lacks the
 * specifics (a rating story without the firm or the new rating, a deal without
 * a counterparty, guidance without the new figure), gets null: the brief drops
 * it rather than write a vague line. Numbers are always code-filled
 * placeholders, so a model writing around the clause never writes one.
 *
 * Pure: no fetch, no clock, no model.
 */

export type StoredFact = { kind: "number" | "text"; label: string; value: string };
export type StoredConsensus = { epsActual: number | null; epsEstimate: number | null };

/** What a clause is built from (a ProcessedStory, trimmed). */
export type EventInput = {
  /** Placeholder prefix ("a" to "f"). */
  id: string;
  eventType: string;
  ticker: string | null;
  company: string;
  headline: string;
  whatIsNew: string | null;
  verdict: string;
  facts: readonly StoredFact[];
  consensus: StoredConsensus | null;
  /** Non-primary companies, with how the analysis linked them. */
  affected: readonly { ticker: string; name?: string | null; link?: string; role: string }[];
};

/** The clause (a template over this story's placeholders, no final period) and the values it adds. */
export type EventClause = { template: string; values: Record<string, string> };

/* ================================================================== values */

const UNIT = "(?:million|billion|trillion|thousand)";
const NUM = "\\d[\\d,]*(?:\\.\\d+)?";
const AMOUNT = `[$€£]\\s?${NUM}(?:\\s?${UNIT})?`;
const QUAL = "(?:(?:up to|about|around|roughly|more than|at least|over|nearly|almost) )?";
const AMOUNT_RE = new RegExp(`^${QUAL}${AMOUNT}(?: to (?:[$€£]\\s?)?${NUM}(?:\\s?${UNIT})?)?(?: per share)?(?: over (?:\\w+ )?(?:years?|months?))?$`, "i");
const SINGLE_AMOUNT_RE = new RegExp(`^${QUAL}${AMOUNT}(?: per share)?$`, "i");
const PERCENT_RE = new RegExp(`^${QUAL}-?\\d+(?:\\.\\d+)?%?(?: to -?\\d+(?:\\.\\d+)?)?%$`, "i");
const SHARES_RE = /^(?:up to )?\d[\d,]* (?:ordinary |common )?shares$/i;

/**
 * A stored fact value in the brief's style: "US$11 million" to "$11 million",
 * "$818M" to "$818 million", "€2,530-€2,560 million" to "€2,530 to €2,560
 * million", "between 7% and 9%" to "7% to 9%", "approximately" to "about".
 * Pure.
 */
export function cleanValue(raw: string): string {
  let v = raw
    .replace(/[®™]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.;,:]+$/, "");
  v = v
    .replace(/\bUS\$\s?/g, "$")
    .replace(/^USD\s?/i, "$")
    .replace(/^EUR\s?/i, "€")
    .replace(/^GBP\s?/i, "£")
    .replace(/^(\d[\d,]*(?:\.\d+)?) pounds$/i, "£$1");
  v = v.replace(/^approximately /i, "about ").replace(/^(?:up to|about|around|roughly|more than|at least|over|nearly|almost)\b/i, (q) => q.toLowerCase());
  v = v.replace(/([$€£]\s?\d[\d,]*(?:\.\d+)?)\s?([MB]|bn|mn)\b/g, (_, n: string, u: string) => `${n} ${/^[Mm]/.test(u) ? "million" : "billion"}`);
  v = v.replace(/^between (.+?) and (.+)$/i, "$1 to $2");
  // A range dash between numbers ("5-6%", "$40-$60 million") reads "to"; dashes never reach the page.
  v = v.replace(/(\d%?)\s*[-‒–—]\s*(?=[$€£]?\d)/g, "$1 to ");
  return v;
}

const isAmount = (v: string) => AMOUNT_RE.test(v);
const isSingleAmount = (v: string) => SINGLE_AMOUNT_RE.test(v);
const isPercent = (v: string) => PERCENT_RE.test(v);
const isRange = (v: string) => / to /.test(v);
const numberOf = (v: string): number | null => {
  const m = /-?\d[\d,]*(?:\.\d+)?/.exec(v);
  if (!m) return null;
  const n = Number(m[0].replace(/,/g, ""));
  const scale = /billion/i.test(v) ? 1e9 : /million/i.test(v) ? 1e6 : /thousand/i.test(v) ? 1e3 : 1;
  return Number.isFinite(n) ? n * scale : null;
};

const VAGUE_NAME = /=|;|\b(not disclosed|undisclosed|none|unknown|unnamed|n\/a|various|several|multiple)\b/i;

/** A name from a text fact ("Mr Gan Hong Loon" to "Gan Hong Loon"), or null when it is not one. Pure. */
export function cleanName(raw: string, maxWords = 8): string | null {
  const v = cleanValue(raw)
    .replace(/^["'‘’“”]+|["'‘’“”]+$/g, "")
    .replace(/^(?:the|mr\.?|mrs\.?|ms\.?|dr\.?)\s+/i, "")
    .trim();
  if (v.length < 2 || VAGUE_NAME.test(v) || v.split(/\s+/).length > maxWords) return null;
  return v;
}

/** "Q1 net revenue" from "Q1 Net Revenue"; acronyms and labels with digits keep their case. Pure. */
export function metricName(label: string): string {
  return label
    .replace(/\((?:new|updated|raised|lowered)\)/gi, "")
    .replace(/\b(?:new|updated|raised|lowered|current|reported)\b/gi, "")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .map((w) => (/\d|[A-Z].*[A-Z]/.test(w) ? w : w.toLowerCase()))
    .join(" ");
}

const money2 = (x: number) => `$${new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.abs(x))}`;

/* ================================================================== reading the story */

type Ctx = EventInput & { text: string; co: string; v: Record<string, string> };

/** The first fact whose label matches (and does not match `not`) and whose cleaned value passes `ok`. */
function fact(c: Ctx, label: RegExp, ok: (v: string) => boolean, not?: RegExp): { label: string; value: string } | null {
  for (const f of c.facts) {
    if (!label.test(f.label) || (not && not.test(f.label))) continue;
    const value = cleanValue(f.value);
    if (ok(value)) return { label: f.label, value };
  }
  return null;
}
const nameFact = (c: Ctx, label: RegExp, not?: RegExp, maxWords = 8) => {
  for (const f of c.facts) {
    if (!label.test(f.label) || (not && not.test(f.label))) continue;
    const n = cleanName(f.value, maxWords);
    if (n) return { label: f.label, value: n };
  }
  return null;
};

/** The first of several verb patterns found, by position: the headline first, then the card's first line. */
function firstVerb<K extends string>(c: Ctx, verbs: Record<K, RegExp>): K | null {
  for (const src of [c.headline, c.whatIsNew ?? ""]) {
    let best: { k: K; at: number } | null = null;
    for (const k of Object.keys(verbs) as K[]) {
      const m = verbs[k].exec(src);
      if (m && (!best || m.index < best.at)) best = { k, at: m.index };
    }
    if (best) return best.k;
  }
  return null;
}

/** Sets a placeholder and returns it ("{a_firm}"). */
const put = (c: Ctx, key: string, value: string) => {
  c.v[`${c.id}_${key}`] = value;
  return `{${c.id}_${key}}`;
};

/* ================================================================== analyst ratings */

const FIRM_VERBS =
  "upgrades|downgrades|initiates|assumes|resumes|reinstates|maintains|reiterates|raises|lowers|cuts|boosts|lifts|starts|begins|upgraded|downgraded|initiated|assumed|cut|raised|lowered|lifted|moved|started|began|kept|keeps|reiterated|maintained|names|named";
const FIRM_RE = new RegExp(`^(.{2,40}?)\\s+(?:${FIRM_VERBS})\\b`, "i");
const NOT_FIRM = /^(?:the|a|an|shares?|stocks?|analysts?|why|how|what|is|this|these|wall street|investors?)\b|[:?!]|'s\b|’s\b|\d/i;

function firmOf(c: Ctx): string | null {
  const own = c.company.split(/\s+/)[0]!.toLowerCase();
  const ok = (s: string | undefined) => {
    const f = s?.trim();
    if (!f || NOT_FIRM.test(f) || f.split(/\s+/).length > 5) return null;
    if (f.toLowerCase().includes(own) || (c.ticker && new RegExp(`\\b${c.ticker}\\b`).test(f))) return null;
    return f;
  };
  return (
    ok(FIRM_RE.exec(c.headline)?.[1]) ??
    ok(FIRM_RE.exec(c.whatIsNew ?? "")?.[1]) ??
    nameFact(c, /^analyst firm|^(?:rating )?firm$|^brokerage$/i, undefined, 5)?.value ??
    // "Stifel price target", "Baird rating": the firm leads the label.
    (() => {
      for (const f of c.facts) {
        const m = /^(.+?) (?:new |prior )?(?:price target|rating)$/i.exec(f.label);
        if (m && !/^(?:new|prior|previous|initial|initiation|average|analyst|analyst average|average analyst|lowest|highest|consensus|street|target)\b/i.test(m[1]!)) {
          const f2 = ok(m[1]);
          if (f2) return f2;
        }
      }
      return null;
    })()
  );
}

/** 0 sell side, 1 neutral, 2 buy side; null when the rating is not on the usual scale. Pure. */
export function ratingRank(r: string): 0 | 1 | 2 | null {
  if (/\b(?:strong sell|sell|underweight|underperform|reduce)\b/i.test(r)) return 0;
  if (/\b(?:buy|overweight|outperform|accumulate|top pick|positive)\b/i.test(r)) return 2;
  if (/\b(?:hold|neutral|equal[- ]weight|market perform|sector perform|peer perform|in[- ]line|market weight)\b/i.test(r)) return 1;
  return null;
}

const cleanRating = (s: string) =>
  cleanName(
    s
      .replace(/^["'‘’“”]+|["'‘’“”]+/g, "")
      .replace(/\s+rating$/i, "")
      .trim(),
    4,
  );

function ratingsOf(c: Ctx): { now: string | null; prior: string | null } {
  let now: string | null = null;
  let prior: string | null = null;
  for (const f of c.facts) {
    if (!/\brating\b/i.test(f.label) || /price target|change in|count/i.test(f.label)) continue;
    const v = cleanValue(f.value).replace(/["'‘’“”]/g, "");
    if (/^(?:prior|previous|old|former) rating$/i.test(f.label)) {
      prior ??= cleanRating(v);
      continue;
    }
    const fromTo = /^from (.+?) to (.+)$/i.exec(v);
    const toFrom = /^(.+?) from (.+)$/i.exec(v);
    if (fromTo) {
      prior ??= cleanRating(fromTo[1]!);
      now ??= cleanRating(fromTo[2]!);
    } else if (toFrom) {
      now ??= cleanRating(toFrom[1]!);
      prior ??= cleanRating(toFrom[2]!);
    } else now ??= cleanRating(v);
  }
  return { now, prior };
}

const TARGET_NOT = /prior|previous|old|average|consensus|lowest|highest|street|implied|mean|median/i;

function analystRating(c: Ctx): string | null {
  const firm = firmOf(c);
  if (!firm) return null;
  const { now, prior } = ratingsOf(c);
  const target = fact(c, /price target/i, isSingleAmount, TARGET_NOT);
  const priorTarget = fact(c, /(?:prior|previous|old) price target/i, isSingleAmount);
  let action = firstVerb(c, {
    up: /\bupgrad\w*|\brais\w* (?:its |the )?rating\b/i,
    down: /\bdowngrad\w*|\bcut\w* (?:its |the )?rating\b|\bcuts? (?:\S+ ){1,4}?(?:rating\b|to (?:underweight|underperform|sell|hold|neutral|equal|market perform|sector perform|in line|reduce))/i,
    init: /\binitiat\w*|\bstart\w* (?:coverage|covering)|\bbeg(?:an|ins) covering|\bstarts? at\b/i,
    assume: /\bassum\w*|\bresum\w* coverage|\breinstat\w*/i,
    keep: /\bmaintain\w*|\breiterat\w*|\bkeep(?:s|ing)?\b|\bkept\b/i,
    target_up: /\b(?:rais|lift|boost)\w* (?:its |the )?(?:\S+ ){0,3}?(?:price )?target/i,
    target_down: /\b(?:lower|cut|trim|reduc)\w* (?:its |the )?(?:\S+ ){0,3}?(?:price )?target/i,
  });
  // Both ratings known: the scale says which way it went.
  if (now && prior && (action === null || action === "keep" || action === "target_up" || action === "target_down")) {
    const a = ratingRank(prior);
    const b = ratingRank(now);
    if (a !== null && b !== null && a !== b) action = b > a ? "up" : "down";
  }
  const f = put(c, "firm", firm);
  const t = target ? put(c, "target", target.value) : null;
  const tn = target ? numberOf(target.value) : null;
  const pn = priorTarget ? numberOf(priorTarget.value) : null;
  const targetDir = tn !== null && pn !== null ? (tn > pn ? "raised" : tn < pn ? "cut" : "kept") : action === "target_up" ? "raised" : action === "target_down" ? "cut" : null;
  const tail = (lead: string) => {
    if (!t) return "";
    if (targetDir === "kept") return ` and kept its price target at ${t}`;
    if (targetDir) return ` and ${targetDir} its price target to ${t}`;
    return `${lead} a price target of ${t}`;
  };
  if ((action === "up" || action === "down") && now) {
    const r = put(c, "rating", now);
    const from = prior && prior.toLowerCase() !== now.toLowerCase() ? ` from ${put(c, "prior_rating", prior)}` : "";
    return `${f} ${action === "up" ? "upgraded" : "downgraded"} ${c.co} to ${r}${from}${tail(", with")}`;
  }
  if ((action === "init" || action === "assume") && now) {
    const r = put(c, "rating", now);
    return `${f} ${action === "init" ? "started" : "assumed"} coverage of ${c.co} at ${r}${tail(" with")}`;
  }
  if (action === "keep" && now) {
    const r = put(c, "rating", now);
    return `${f} reiterated ${r} on ${c.co}${tail(", with")}`;
  }
  if (t && (targetDir === "raised" || targetDir === "cut")) {
    const keep = now ? ` and kept its ${put(c, "rating", now)} rating` : "";
    return `${f} ${targetDir} its price target on ${c.co} to ${t}${keep}`;
  }
  return null;
}

/* ================================================================== earnings and guidance */

const PLURAL_VS: Record<string, string> = { above: "beat expectations", below: "missed expectations", in_line: "matched expectations", mixed: "were mixed against expectations" };
const SINGULAR_VS: Record<string, string> = { above: "beat expectations", below: "missed expectations", in_line: "matched expectations", mixed: "was mixed against expectations" };

const BEAT_WORDS = /\b(?:beat|beats|beating|tops|topped|exceed(?:s|ed)?|surpass(?:es|ed)?|above (?:the )?(?:estimates?|consensus|expectations)|ahead of (?:the )?(?:estimates?|consensus|expectations))\b/i;
const MISS_WORDS = /\b(?:miss|misses|missed|missing|falls? short|fell short|below (?:the )?(?:estimates?|consensus|expectations)|short of (?:the )?(?:estimates?|consensus|expectations)|lag(?:s|ged)? (?:the )?(?:estimates?|consensus|expectations))\b/i;

/**
 * The verdict the brief may state: the stored one, unless the headline, the
 * card line or a verified fact says otherwise (a beat when it says missed, a
 * miss when it says beat, either when it says in line). Then "mixed" only
 * when verified facts show both a beat and a miss, else none (the figure
 * alone). Pure.
 */
export function statedVerdict(c: Pick<EventInput, "verdict" | "headline" | "whatIsNew" | "facts">): string | null {
  const text = `${c.headline} ${c.whatIsNew ?? ""}`;
  const facts = c.facts.map((f) => `${f.label} ${f.value}`).join(" | ");
  const factBeat = BEAT_WORDS.test(facts);
  const factMiss = MISS_WORDS.test(facts);
  const beat = BEAT_WORDS.test(text) || factBeat;
  const miss = MISS_WORDS.test(text) || factMiss;
  const v = c.verdict;
  const conflict = (v === "above" && miss) || (v === "below" && beat) || (v === "in_line" && (beat || miss));
  if (!conflict) return v;
  return factBeat && factMiss ? "mixed" : null;
}

function earnings(c: Ctx): string | null {
  const a = c.consensus?.epsActual;
  const e = c.consensus?.epsEstimate;
  if (typeof a === "number" && typeof e === "number" && Number.isFinite(a) && Number.isFinite(e)) {
    const ra = Math.round(a * 100) / 100;
    const re = Math.round(e * 100) / 100;
    const eps = put(c, "eps", money2(ra));
    const est = put(c, "eps_consensus", money2(re));
    if (ra < 0 && re < 0) return `${c.co} reported a quarterly loss of ${eps} per share against the ${est} loss expected`;
    if (ra < 0) return `${c.co} reported a quarterly loss of ${eps} per share against the ${est} profit expected`;
    if (re < 0) return `${c.co} reported quarterly EPS of ${eps} against the ${est} loss expected`;
    const cmp = ra > re ? "above" : ra < re ? "below" : "in line with";
    return `${c.co} reported quarterly EPS of ${eps}, ${cmp} the ${est} consensus`;
  }
  if (!PLURAL_VS[c.verdict]) return null;
  const stated = statedVerdict(c);
  const vs = stated ? PLURAL_VS[stated] : null;
  const m = fact(
    c,
    /\b(?:revenues?|net sales|sales|EPS|earnings per share|net income)\b/i,
    isSingleAmount,
    /outlook|guidance|forecast|growth|comparable|\bcomps?\b|margin|prior|expected|estimate|consensus|per (?:active|client|member)|impact|benefit|target|share of|segment|backlog|from/i,
  );
  if (!m) return null;
  const figure = `${c.co} reported ${put(c, "metric", metricName(m.label))} of ${put(c, "metric_value", m.value)}`;
  return vs ? `${figure}, and results ${put(c, "vs", vs)}` : figure;
}

const GUIDANCE_LABEL = /\b(?:outlook|guidance|forecast)\b/i;
const GUIDANCE_NOT = /\b(?:prior|previous|old|analyst|analysts'|consensus|street|change|impact|updated and prior|reaffirmed|range \(millions\))\b/i;

function guidance(c: Ctx): string | null {
  const verb = firstVerb(c, {
    raised: /\b(?:rais|lift|boost|increas|hik)\w*/i,
    cut: /\b(?:cut|cuts|lower\w*|reduc\w*|slash\w*|trim\w*)\b/i,
    withdrew: /\bwithdr[ae]w\w*|\bpull(?:s|ed)? (?:its )?(?:outlook|guidance)/i,
    reaffirmed: /\breaffirm\w*|\breiterat\w*|\bmaintain\w*|\bconfirm\w*/i,
    issued: /\bguid(?:es|ed)\b|\binitiat\w*|\bissu\w*|\bintroduc\w*|\bsets?\b/i,
  });
  if (verb === "withdrew") return `${c.co} withdrew its outlook`;
  // The new figure: a verified guidance fact, preferring one marked new and one about what the headline names.
  // What the story names: a figure about that metric is the one that changed.
  const head = `${c.headline} ${c.whatIsNew ?? ""}`.toLowerCase();
  const cands = c.facts
    .filter((f) => GUIDANCE_LABEL.test(f.label) && !GUIDANCE_NOT.test(f.label))
    .map((f) => ({ f, value: cleanValue(f.value) }))
    .filter((x) => isAmount(x.value) || isPercent(x.value))
    .map((x) => ({ ...x, score: (/\bnew\b|\(new\)/i.test(x.f.label) ? 2 : 0) + (metricName(x.f.label).split(" ").some((w) => w.length > 3 && !/outlook|guidance|forecast/.test(w) && head.includes(w.toLowerCase())) ? 1 : 0) }))
    .sort((a, b) => b.score - a.score);
  const pick = cands.find((x) => x.score > 0) ?? (verb === "issued" || verb === "reaffirmed" ? cands[0] : undefined);
  if (!pick) return null;
  // Direction: the verb, else the new figure against the prior one.
  let dir = verb;
  if (!dir || dir === "issued") {
    const priorFact = fact(c, /\b(?:prior|previous|old)\b.*\b(?:outlook|guidance|forecast)\b/i, (v) => isAmount(v) || isPercent(v));
    const a = priorFact ? numberOf(priorFact.value) : null;
    const b = numberOf(pick.value);
    if (a !== null && b !== null && a !== b) dir = b > a ? "raised" : "cut";
  }
  if (!dir) return null;
  const metric = put(c, "metric", metricName(pick.f.label));
  const val = put(c, "metric_value", pick.value);
  // The verdict reads on the outlook only when it is one way; "mixed" belongs to a whole report.
  const stated = statedVerdict(c);
  const vs = stated === "above" || stated === "below" ? `, which ${put(c, "vs", SINGULAR_VS[stated]!)}` : "";
  const range = isRange(pick.value) ? "a range of " : "";
  if (dir === "raised" || dir === "cut") return `${c.co} ${dir} its ${metric} to ${range}${val}${vs}`;
  if (dir === "reaffirmed") return `${c.co} reaffirmed its ${metric} of ${val}${vs}`;
  // Issued: "guided to 2027 adjusted EPS of at least $20".
  const bare = metricName(pick.f.label).replace(/\s*\b(?:outlook|guidance|forecast)\b\s*/gi, " ").trim();
  if (!bare) return null;
  c.v[`${c.id}_metric`] = bare;
  return `${c.co} guided to ${metric} of ${val}${vs}`;
}

/* ================================================================== deals and contracts */

const DEAL_VALUE = /\b(?:deal|transaction|total deal|purchase|acquisition|merger|offer|enterprise|equity|takeover) (?:value|price|valuation|consideration|size)\b|\bdeal value\b|\bvalued at\b|\bpurchase price\b|\boffer price\b|\btotal consideration\b/i;

/** A counterparty named in the text (a candidate link), as "Name (TKR)". */
function namedCompany(c: Ctx, roles: readonly string[]): string | null {
  const a = c.affected.find((x) => x.link === "candidate" && roles.includes(x.role) && x.ticker);
  if (!a) return null;
  const n = a.name ? cleanName(shortName(a.name), 6) : null;
  return n && n !== a.ticker ? `${n} (${a.ticker})` : a.ticker;
}

/** "Space Exploration Technologies" from "SPACE EXPLORATION TECHNOLOGIES CORP". Pure. */
export function shortName(name: string): string {
  let n = name
    .replace(/\s+(inc|corp)\b[\s./A-Z]*$/i, "")
    .replace(/,?\s+(inc|incorporated|corp|corporation|co|company|ltd|limited|plc|n\.v|s\.a|ag|se|pbc|holdings? inc)\.?$/i, "")
    .replace(/[\s,]+$/, "")
    .trim();
  if (n && n === n.toUpperCase() && /[A-Z]{4}/.test(n)) n = n.toLowerCase().replace(/\b([a-z])([a-z]*)/g, (_, a: string, r: string) => (r.length >= 3 ? a.toUpperCase() + r : (a + r).toUpperCase()));
  return n;
}

/** Words that start a deal-value label without naming a company ("Total deal value", "Purchase price"). */
const VALUE_LEAD = /^(?:total|deal|purchase|transaction|equity|enterprise|offer|upfront|cash|implied|aggregate|acquisition|merger|takeover|headline)\b/i;

/**
 * The deal value that belongs to this counterparty: a label that names a
 * company ("Fidium purchase price") must name this one; the asset bought is
 * what the label adds ("Array Digital spectrum price": spectrum).
 */
function dealValueFor(c: Ctx, counterparty: string): { value: string; asset: string | null } | null {
  const words = counterparty
    .replace(/\([^)]*\)/g, "")
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w.length > 2);
  for (const f of c.facts) {
    const value = cleanValue(f.value);
    if (!isAmount(value)) continue;
    const label = f.label.toLowerCase();
    const named = words.some((w) => label.includes(w));
    const valueLabel = DEAL_VALUE.test(f.label) || (named && /\b(?:price|value|consideration)\b/i.test(f.label));
    if (!valueLabel) continue;
    if (!named && !VALUE_LEAD.test(f.label)) continue;
    const asset = named
      ? label
          .split(/\s+/)
          .filter((w) => !words.includes(w) && !/^(?:price|value|purchase|consideration|deal|total|the)$/.test(w))
          .join(" ") || null
      : null;
    return { value, asset: asset && !/\d/.test(asset) && asset.split(" ").length <= 3 ? asset : null };
  }
  return null;
}

function mAndA(c: Ctx): string | null {
  const target = nameFact(c, /\b(?:acquisition target|target company|acquired company|company acquired|being acquired|target)\b/i, /\b(?:price|value|rival|competing|date|market)\b/i);
  const acquirer = nameFact(c, /\b(?:acquirer|buyer|bidder|purchaser|acquiring company|suitor)\b/i, /\b(?:rival|competing|other|backer|price|value)\b/i);
  const seller = nameFact(c, /\b(?:seller|vendor)\b/i, /\b(?:price|value)\b/i);
  const partner = nameFact(c, /\b(?:counterparty|merger partner|partner|licensee|licensor)\b/i, /\b(?:backer|price|value)\b/i);
  const named = target?.value ?? acquirer?.value ?? seller?.value ?? partner?.value ?? namedCompany(c, ["partner", "other", "customer", "competitor"]);
  if (!named) return null;
  const value = dealValueFor(c, named);
  const cp = put(c, "counterparty", named);
  const worth = value ? put(c, "deal_value", value.value) : null;
  if (seller && !target && !acquirer) {
    const what = value?.asset ? put(c, "asset", value.asset) : "assets";
    return `${c.co} agreed to buy ${what} from ${cp}${worth ? ` for ${worth}` : ""}`;
  }
  const verb = firstVerb(c, {
    ended: /\bcall(?:ed|s|ing)? off\b|\bterminat\w*|\bend(?:ed|s)? (?:\w+ )?(?:talks|discussions|deal|agreement)|\bwalk(?:ed|s)? away\b|\babandon\w*|\bscrap\w*|\bcollaps\w*/i,
    talks: /\btalks\b|\bdiscussions\b|\bexplor\w*|\bconsider\w*|\bapproach\w*|\bweigh\w*|\bproposal\b|\bbid for\b/i,
    license: /\blicens\w*/i,
    done: /\bcomplet\w*|\bclos(?:ed|es)\b|\bfinaliz\w*|\bhas acquired\b|\bacquired\b/i,
  });
  if (verb === "ended") return `${c.co} called off ${/talks|discussions/i.test(`${c.headline} ${c.whatIsNew ?? ""}`) ? "merger talks" : "its deal"} with ${cp}`;
  if (verb === "talks") return `${c.co} is in merger talks with ${cp}`;
  if (verb === "license") return `${c.co} signed a licensing deal with ${cp}${worth ? ` worth ${worth}` : ""}`;
  if (target && !acquirer) return `${c.co} ${verb === "done" ? "completed its acquisition of" : "agreed to acquire"} ${cp}${worth ? ` for ${worth}` : ""}`;
  if (acquirer) return `${c.co} ${verb === "done" ? "was acquired by" : "agreed to be acquired by"} ${cp}${worth ? ` for ${worth}` : ""}`;
  return `${c.co} agreed to a deal with ${cp}${worth ? ` worth ${worth}` : ""}`;
}

function contract(c: Ctx): string | null {
  const who = nameFact(c, /\b(?:counterparty|customer|client|awarding|agency|partner|buyer|purchaser|contracting)\b/i, /\b(?:analyst|count|number|share)\b/i);
  if (!who) return null;
  const value = fact(c, /\b(?:contract|deal|award|order|agreement|partnership)\b.*\b(?:value|size|worth|amount)\b|\b(?:total|contract) value\b|\baward\b/i, isAmount);
  const cp = put(c, "counterparty", who.value);
  const worth = value ? ` worth ${put(c, "deal_value", value.value)}` : "";
  const verb = firstVerb(c, {
    lost: /\blost\b|\bloses\b|\bcancel\w*|\bterminat\w*|\bnot renew\w*|\bend(?:ed|s) (?:its )?(?:contract|deal|agreement)/i,
    partner: /\bpartnership\b|\bpartners? with\b/i,
    won: /\bwon\b|\bwins\b|\baward\w*|\brenew\w*|\bsecur\w*/i,
  });
  if (verb === "lost") return `${c.co} lost its contract with ${cp}`;
  if (verb === "partner" || /partner/i.test(who.label)) return `${c.co} signed a partnership with ${cp}${worth}`;
  if (verb === "won") return `${c.co} won a contract with ${cp}${worth}`;
  return `${c.co} signed a contract with ${cp}${worth}`;
}

/* ================================================================== the rest */

function fda(c: Ctx): string | null {
  const text = `${c.headline} ${c.whatIsNew ?? ""}`;
  const product = (() => {
    const m = /\b(?:approval|approved|application|NDA|BLA|letter)\b[^.;]*?\b(?:for|of) ([A-Z][\w-]{2,})/.exec(c.headline);
    const p = m?.[1] && !/^(?:the|its|a|an|patients|adults|treatment|use)$/i.test(m[1]) ? m[1] : null;
    return p ?? nameFact(c, /\b(?:drug|product|therapy|treatment|candidate|approved product)\b/i, /\b(?:price|sales|revenue|patients|count)\b/i, 5)?.value ?? null;
  })();
  const p = product ? put(c, "product", product) : null;
  if (/complete response letter|\bCRL\b|declined to approve|rejected/i.test(text)) return `${c.co} received an FDA complete response letter${p ? ` for ${p}` : ""}`;
  if (/\bFDA approv|\bapproval (?:for|of)\b|\bapproved\b/i.test(text) && p && /\bFDA\b/.test(text)) return `${c.co} won FDA approval for ${p}`;
  const sub = nameFact(c, /\b(?:regulatory submission|regulatory filing|submission)\b/i, undefined, 6);
  if (sub && p && /\b(?:submit\w*|filed|files)\b/i.test(text)) return `${c.co} filed ${/^[aeiou]/i.test(sub.value) ? "an" : "a"} ${put(c, "submission", sub.value.replace(/^(?:a|an) /i, ""))} with the FDA for ${p}`;
  // Trial results: the outcome as the analysis recorded it.
  const trial = /\b(Phase \d[a-z]?(?:\/\d[a-z]?)?)(?: ([A-Z][A-Z0-9-]{2,}))?\b/.exec(c.headline);
  const outcome = nameFact(c, /\b(?:topline result|primary endpoint|interim result|trial result|result|outcome)\b/i, /\b(?:timing|date|count|size|enrollment)\b/i, 9);
  if (trial && outcome) {
    const tname = put(c, "trial", trial[2] ? `${trial[1]} ${trial[2]}` : trial[1]!);
    const o = outcome.value.charAt(0).toLowerCase() + outcome.value.slice(1);
    if (/^(?:did not|failed|missed|was not|showed no)\b/i.test(o)) return `${c.co} said its ${tname} trial ${put(c, "outcome", o)}`;
    if (/^(?:statistically significant|significant|positive|met|improv)/i.test(o)) return `${c.co} reported ${put(c, "outcome", o.replace(/^met\b/, "results that met"))} in its ${tname} trial`;
  }
  return null;
}

function leadership(c: Ctx): string | null {
  const NEW = /^(?:new|next|incoming|appointed|named|permanent)\s+(?:[A-Z]{1,5}\s+(?=[A-Za-z]))?(.+)$/i;
  const OLD = /^(?:departing|retiring|outgoing|former|resigning|exiting)\s+(?:[A-Z]{1,5}\s+(?=[A-Za-z]))?(.+)$/i;
  const roleOk = (r: string) => !/\b(?:role|salary|age|date|compensation|bonus|award|since|term|reason|prior)\b/i.test(r) && r.split(/\s+/).length <= 7 && !/\d/.test(r);
  let joined: { role: string; name: string } | null = null;
  let left: { role: string; name: string } | null = null;
  for (const f of c.facts) {
    const n = NEW.exec(f.label);
    const o = OLD.exec(f.label);
    const name = cleanName(f.value, 6);
    if (!name || /\d/.test(name)) continue;
    if (n && roleOk(n[1]!) && !joined) joined = { role: n[1]!, name };
    else if (o && roleOk(o[1]!) && !left) left = { role: o[1]!, name };
  }
  const role = (r: string) => r.replace(/\b(President|Chief|Officer|Executive|Director|Chairman|Chairperson|Chair|Vice|Financial|Operating|Medical|Technology|Representative|Head)\b/gi, (w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase());
  if (joined) {
    const succeed = left && role(left.role).toLowerCase() === role(joined.role).toLowerCase() ? `, succeeding ${put(c, "old_name", left.name)}` : "";
    return `${c.co} named ${put(c, "new_name", joined.name)} ${put(c, "role", role(joined.role))}${succeed}`;
  }
  if (left) return `${c.co} said ${put(c, "role", role(left.role))} ${put(c, "old_name", left.name)} is leaving`;
  return null;
}

function offering(c: Ctx): string | null {
  const text = `${c.headline} ${c.whatIsNew ?? ""}`;
  const size = fact(c, /\b(?:offering size|offering amount|gross proceeds|expected gross proceeds|proceeds|raise|program size|offering)\b/i, isSingleAmount, /\b(?:prior|previous|march|underwriter|option|commission|price per|per share|market value)\b/i);
  const priced = /\bpric(?:ed|es|ing)\b/i.test(text);
  if (size) return `${c.co} ${priced ? "priced" : "announced"} ${/at[- ]the[- ]market|\bATM\b/i.test(text) ? "an at-the-market offering" : "a share offering"} of ${put(c, "offering_size", size.value)}`;
  const shares = fact(c, /\b(?:shares offered|program size|atm program|shares to be issued|shares issued|offering)\b/i, (v) => SHARES_RE.test(v), /\balready sold\b/i);
  if (!shares) return null;
  const buyer = nameFact(c, /\b(?:purchaser|buyer|investor)\b/i, /\b(?:named participating)\b/i, 6);
  if (buyer && /to be issued|issued/i.test(shares.label)) return `${c.co} agreed to sell ${put(c, "offering_size", shares.value)} to ${put(c, "counterparty", buyer.value)}`;
  return `${c.co} ${priced ? "priced" : "filed for"} ${/at[- ]the[- ]market|\bATM\b/i.test(text) ? "an at-the-market offering" : "a share offering"} of ${put(c, "offering_size", shares.value)}`;
}

function debt(c: Ctx): string | null {
  const f = fact(c, /\b(?:notes?|bonds?|debt|loan|credit facility|facility|financing|principal|term loan|convertible|offering)\b/i, isSingleAmount, /\b(?:prior|previous|existing|repaid|outstanding|interest|coupon|rate|price)\b/i);
  if (!f) return null;
  const kind = /convertible/i.test(f.label) ? "a convertible notes offering" : /notes?|bonds?/i.test(f.label) ? "a notes offering" : /facility|revolv/i.test(f.label) ? "a credit facility" : /loan/i.test(f.label) ? "a loan" : "debt financing";
  const verb = /\bpric(?:ed|es|ing)\b/i.test(`${c.headline} ${c.whatIsNew ?? ""}`) ? "priced" : kind === "a credit facility" || kind === "a loan" ? "secured" : "announced";
  return `${c.co} ${verb} ${kind} of ${put(c, "debt_size", f.value)}`;
}

function payout(c: Ctx): string | null {
  const text = `${c.headline} ${c.whatIsNew ?? ""}`;
  const div = fact(c, /\bdividend\b/i, isSingleAmount, /\b(?:prior|previous|old|yield|increase|growth|payout ratio|consecutive|annual(?:ized)? rate)\b/i);
  if (div) {
    const v = put(c, "dividend", div.value);
    const kind = /special/i.test(div.label) || /\bspecial dividend\b/i.test(text) ? "special" : /annual/i.test(div.label) ? "annual" : "quarterly";
    if (kind === "special") return `${c.co} declared a special dividend of ${v}`;
    if (/\b(?:rais|increas|hik|boost|lift)\w*/i.test(c.headline)) return `${c.co} raised its ${kind} dividend to ${v}`;
    if (/\b(?:cut|cuts|reduc\w*|lower\w*)\b/i.test(c.headline)) return `${c.co} cut its ${kind} dividend to ${v}`;
    return `${c.co} declared a ${kind} dividend of ${v}`;
  }
  if (/\bsuspend\w*\b[^.]*\bdividend|\bdividend\b[^.]*\bsuspend/i.test(c.headline)) return `${c.co} suspended its dividend`;
  const bb = fact(c, /\b(?:buyback|repurchase|authori[sz]ation)\b/i, isSingleAmount, /\b(?:prior|previous|remaining|completed|executed|to date)\b/i);
  if (bb) return `${c.co} authorized a share buyback of ${put(c, "buyback", bb.value)}`;
  return null;
}

function insider(c: Ctx): string | null {
  const who = nameFact(c, /\b(?:insider|seller|buyer|purchaser|director|officer|executive|filer|reporting person)\b/i, /\b(?:count|number|price|value)\b/i, 5);
  const value = fact(c, /\b(?:value|proceeds|total|worth|amount)\b/i, isSingleAmount, /\b(?:remaining|holding|stake|market)\b/i);
  if (!who || !value) return null;
  const sold = /\b(?:sold|sells|sale|selling|dispos\w*)\b/i.test(`${c.headline} ${c.whatIsNew ?? ""}`);
  const bought = /\b(?:bought|buys|purchas\w*|acquir\w*)\b/i.test(`${c.headline} ${c.whatIsNew ?? ""}`);
  if (sold === bought) return null;
  return `${put(c, "insider", who.value)} ${sold ? "sold" : "bought"} ${put(c, "trade_value", value.value)} of ${c.co} stock`;
}

function activist(c: Ctx): string | null {
  const who = nameFact(c, /\b(?:holder|investor|activist|filer|fund|stakeholder)\b/i, /\b(?:count|number|price|value)\b/i, 6);
  const stake = fact(c, /\b(?:stake|ownership|percent|position|holding)\b/i, isPercent);
  if (!who || !stake) return null;
  return `${put(c, "holder", who.value)} disclosed a stake of ${put(c, "stake", stake.value)} in ${c.co}`;
}

const INDEX_NAME = /\b(S&P 500|S&P MidCap 400|S&P SmallCap 600|Nasdaq-100|Nasdaq 100|Dow Jones Industrial Average|Russell (?:1000|2000|3000|Microcap|Midcap|Top 200)(?: (?:Growth|Value))?(?: Index)?)\b/i;

function indexChange(c: Ctx): string | null {
  const f = nameFact(c, /\bindex\b/i, /\b(?:date|weight|effective|timing|count)\b/i, 6);
  const raw = f?.value ?? INDEX_NAME.exec(c.headline)?.[1] ?? null;
  if (!raw) return null;
  const idx = raw.replace(/^the\s+/i, "").replace(/Nasdaq 100/i, "Nasdaq-100");
  const leave = /\b(?:remov\w*|leav\w*|delet\w*|drop\w*|exit\w*)\b/i.test(`${c.headline} ${c.whatIsNew ?? ""}`);
  return `${c.co} ${leave ? "is set to leave" : "is set to join"} the ${put(c, "index", idx)}`;
}

function bankruptcy(c: Ctx): string | null {
  const text = `${c.headline} ${c.whatIsNew ?? ""} ${c.facts.map((f) => f.value).join(" ")}`;
  const ch = /\bchapter (7|11|15)\b/i.exec(text);
  if (ch) return `${c.co} filed for ${put(c, "chapter", `Chapter ${ch[1]}`)} bankruptcy protection`;
  if (/going concern/i.test(text)) return `${c.co} flagged substantial doubt about its ability to continue as a going concern`;
  return null;
}

function launch(c: Ctx): string | null {
  const p = nameFact(c, /\b(?:product|launch|model|device|service|platform|vehicle|chip|drug)\b/i, /\b(?:price|cost|sales|revenue|date|timing|count|share|growth|market)\b/i, 6);
  return p ? `${c.co} launched ${put(c, "product", p.value)}` : null;
}

function legal(c: Ctx): string | null {
  const f = fact(c, /\b(?:settlement|fine|penalty|damages|judgment|verdict|civil penalty)\b/i, isSingleAmount);
  if (!f) return null;
  const v = put(c, "amount", f.value);
  if (/settlement/i.test(f.label)) return `${c.co} agreed to a settlement of ${v}`;
  if (/fine|penalty/i.test(f.label)) return `${c.co} was fined ${v}`;
  return `${c.co} was ordered to pay ${v} in damages`;
}

const BANKS: [RegExp, string][] = [
  [/\b(?:fed|federal reserve|fomc)\b/i, "The Fed"],
  [/\b(?:ecb|european central bank)\b/i, "The ECB"],
  [/\bbank of england\b/i, "The Bank of England"],
  [/\b(?:bank of japan|boj)\b/i, "The Bank of Japan"],
];

function macroPolicy(c: Ctx): string | null {
  const text = `${c.headline} ${c.whatIsNew ?? ""}`;
  const bank = BANKS.find(([re]) => re.test(text))?.[1];
  if (!bank) return null;
  const rate = fact(c, /\b(?:fed funds|federal funds|policy rate|target range|benchmark rate|interest rate|deposit rate|bank rate)\b/i, isPercent, /\b(?:prior|previous|expected|projection|dot|median|longer run)\b/i);
  if (!rate) return null;
  const verb = firstVerb(c, { cut: /\b(?:cut\w*|lower\w*|reduc\w*|eas\w*)\b/i, raised: /\b(?:rais\w*|hik\w*|increas\w*|tighten\w*)\b/i, held: /\b(?:held|hold\w*|unchanged|kept|keeps|steady|paus\w*|leaves?)\b/i });
  if (!verb) return null;
  const subject = put(c, "bank", bank);
  const r = put(c, "rate", rate.value);
  const range = isRange(rate.value) ? "a range of " : "";
  return verb === "held" ? `${subject} held rates at ${range}${r}` : `${subject} ${verb} rates to ${range}${r}`;
}

const BUILDERS: Record<string, (c: Ctx) => string | null> = {
  analyst_rating: analystRating,
  earnings_result: earnings,
  guidance_change: guidance,
  m_and_a: mAndA,
  contract_win_loss: contract,
  fda_or_clinical: fda,
  executive_change: leadership,
  equity_offering_dilution: offering,
  debt_financing: debt,
  buyback_dividend: payout,
  insider_trade: insider,
  activist_or_13d: activist,
  index_change: indexChange,
  bankruptcy_or_going_concern: bankruptcy,
  product_launch: launch,
  regulatory_or_legal: legal,
  macro_policy: macroPolicy,
};

/** Event types with a clause (the rest, such as geopolitical, supply chain and other, are always dropped). */
export const EVENT_TYPES_WITH_CLAUSE = Object.keys(BUILDERS);

/**
 * The story's clause: "{a_firm} downgraded {a_company} (KBH) to
 * {a_rating}", with its values; null when the stored data does not say what
 * happened. `{id_company}` is the caller's (set before). Pure.
 */
export function storyEvent(input: EventInput): EventClause | null {
  const build = BUILDERS[input.eventType];
  if (!build) return null;
  const tick = input.ticker ? (/\d/.test(input.ticker) ? ` ({${input.id}_ticker})` : ` (${input.ticker})`) : "";
  const co = input.ticker && input.company === input.ticker ? (/\d/.test(input.ticker) ? `{${input.id}_ticker}` : input.ticker) : `{${input.id}_company}${tick}`;
  const c: Ctx = { ...input, text: `${input.headline} ${input.whatIsNew ?? ""}`, co, v: {} };
  // A macro story without a company names the bank instead.
  if (!input.ticker && input.eventType !== "macro_policy") return null;
  const template = build(c);
  if (!template) return null;
  return { template, values: c.v };
}
