/**
 * Candidate findings for Falcon's first message (./shared.ts), computed by
 * code from data the route loads (./server.ts). Pure: every input is passed
 * in, so the tests run with no network.
 *
 *   overlap        Holdings that share a key supplier or customer in Falcon's
 *                  point-in-time filing graph (packages/engine/data/graph-pit.json,
 *                  links stated in annual reports, the ticker audit applied by
 *                  lib/news/process/links.ts linksAsOf). Only links a
 *                  holding's own reports state (a tier is how much a link
 *                  matters to the company that filed it). Key: a critical or
 *                  important link (a disclosed share, a sole source, or named
 *                  on its own), still current. Two or more holdings.
 *   return         The holdings as they are today, priced over the past year
 *                  (Yahoo daily closes), against the member's benchmark, in
 *                  the member's currency (TRY through Yahoo's USD/TRY).
 *                  Weighted by today's value; not the member's own trades.
 *   event          Earnings and other calendar events on a holding in the
 *                  next 14 days (lib/calendar/server.ts loadCalendar), with
 *                  Falcon's expected move and the options-implied move when
 *                  the ticker page's earnings card has them.
 *   concentration  The largest position, and the largest sector (GICS from
 *                  SEC SIC codes), against the office's watch lines.
 *   news           Processed stories of the last 7 days on a holding
 *                  (public.news_processing with its latest classification's
 *                  impact) and material SEC filings (public.news_filings).
 *
 * Every figure is a Fact (packages/engine/src/fund/facts.ts) with its source
 * and time; drafts and analysis cite them as {F3}. Each candidate carries a
 * code-written draft (shown when the model is not called or its text fails
 * the checks), what it read, its analysis and the test it passed.
 */

import { FactBook, formatFact } from "../../../../packages/engine/src/fund/facts.ts";
import type { Fact } from "../../../../packages/engine/src/fund/types.ts";
import type { MarketEvent } from "../../../../packages/engine/src/calendar/events.ts";
import { linksAsOf, type PitEdge } from "../news/process/links";
import { portfolioShape, WATCH_LINES, type HoldingRow } from "../office-setup/steps";
import type { SetupBrief } from "../office-setup/shared";
import type { FindingKind, LineageSource } from "./shared";

export type Candidate = {
  id: string;
  kind: FindingKind;
  tickers: string[];
  /** 0 to 1: how notable code finds it (the order candidates are offered in). */
  score: number;
  /** Passed its test: only notable candidates are offered to the model. */
  notable: boolean;
  facts: Fact[];
  /** The id of the key number. */
  key: string;
  /** Code's own wording, citing facts. */
  draft: { title: string; body: string };
  sources: LineageSource[];
  /** Outside text the finding may quote verbatim (headlines). */
  quotes: string[];
  /** What code computed, in order, citing facts. */
  analysis: string[];
  /** The test it passed (or failed). */
  test: string;
};

/** What the member set in Make Falcon yours that the candidates use. */
export type LookSetup = {
  benchmark: "sp500" | "bist100" | "gold" | "try_inflation" | "usd_cash";
  currency: "USD" | "TRY";
  morningNote: string;
};

/** The setup fields the first look uses, from user_metadata.analyst_setup_v1 as the browser sent it. Pure. */
export function lookSetupOf(raw: unknown): LookSetup {
  const o = (v: unknown) => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
  const inv = o(o(raw).investing);
  const notes = o(o(raw).notes);
  const benchmark = ["sp500", "bist100", "gold", "try_inflation", "usd_cash"].includes(String(inv.benchmark)) ? (inv.benchmark as LookSetup["benchmark"]) : "sp500";
  const currency = inv.currency === "TRY" ? "TRY" : "USD";
  const morningNote = typeof notes.morningNote === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(notes.morningNote) ? notes.morningNote : "16:30";
  return { benchmark, currency, morningNote };
}

export type PriceSeries = { t: number[]; c: number[] };

export type StoryInput = { storyId: string; ticker: string; headline: string; url: string | null; publisher: string | null; eventType: string; impact: "high" | "mid" | "low" | "none" | null; whatIsNew: string | null; abnormal: number | null; atMs: number };

export type FilingInput = { ticker: string; form: string; items: string[]; headline: string; url: string; publishedMs: number };

export type CandidateInputs = {
  brief: SetupBrief;
  setup: LookSetup;
  nowMs: number;
  edges: readonly PitEdge[];
  /** Yahoo daily closes by quote symbol, the past year. */
  series: Readonly<Record<string, PriceSeries>>;
  events: readonly MarketEvent[];
  stories: readonly StoryInput[];
  filings: readonly FilingInput[];
};

const STOCK_KINDS = new Set(["stock", "adr"]);
const PRICED_KINDS = new Set(["stock", "adr", "etf", "fund"]);
const DAY_MS = 86_400_000;

export const EVENT_DAYS = 14;
export const NEWS_DAYS = 7;
/** Overlap: at least this many holdings share the company. */
export const OVERLAP_MIN = 2;
/** Return: notable when the gap to the benchmark is at least this (a fraction), or the lira moved at least FX_NOTABLE. */
export const RETURN_GAP_NOTABLE = 0.05;
export const FX_NOTABLE = 0.1;
/** Return: the priced holdings must make up at least this share of the portfolio. */
export const RETURN_MIN_COVERAGE = 0.6;
/** News: a mid-impact story counts when the stock's abnormal move is at least this. */
export const NEWS_MID_MOVE = 0.03;
/** 8-K items that are material events (agreements, acquisitions, results, officers, impairments, restatements...). */
const MATERIAL_ITEMS = new Set(["1.01", "1.02", "1.03", "1.05", "2.01", "2.03", "2.05", "2.06", "3.01", "4.01", "4.02", "5.01", "5.02"]);
const MATERIAL_FORMS = /^(SC 13D|SCHEDULE 13D|SC TO-T|SC 14D9|425)/i;

const iso = (ms: number) => new Date(ms).toISOString();
const ymd = (ms: number) => iso(ms).slice(0, 10);
const r4 = (n: number) => Math.round(n * 10_000) / 10_000;
const label = (r: HoldingRow) => r.ticker ?? r.symbol;
const dayName = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });

/** The quote symbol Yahoo knows a holding by (share classes with a dash). Pure. */
export function quoteSymbol(r: Pick<HoldingRow, "ticker" | "symbol">): string {
  return (r.ticker ?? r.symbol).toUpperCase().replace(/\./g, "-");
}

/** Holdings with a weight (largest first), as fractions. Pure. */
export function weighted(brief: SetupBrief): (HoldingRow & { w: number })[] {
  return portfolioShape(brief)
    .rows.filter((r) => r.weight !== null && r.weight > 0)
    .map((r) => ({ ...r, w: r.weight! / 100 }));
}

/* ------------------------------------------------------------------ overlap */

const KEY_TIERS = new Set(["critical", "important"]);
const firstSeenOf = (e: PitEdge) => (typeof e.firstSeen === "string" ? e.firstSeen : e.firstSeen?.filedAt ?? "");
const dotted = (t: string) => t.toUpperCase().replace(/-/g, ".");

/** Company names the graph knows (the `to` side names them). Pure. */
function graphNames(edges: readonly PitEdge[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const e of edges) if (e.to && e.toName && !out.has(dotted(e.to))) out.set(dotted(e.to), e.toName);
  return out;
}

/** "Taiwan Semiconductor Manufacturing Company Limited" -> "Taiwan Semiconductor Manufacturing". Pure. */
export function shortName(name: string): string {
  return name
    .replace(/,?\s+(Inc\.?|Incorporated|Corp\.?|Corporation|Co\.?|Company|Ltd\.?|Limited|plc|PLC|N\.V\.|S\.A\.|AG|SE|Holdings?|Group)(?=$|[\s,])/g, "")
    .replace(/,?\s+(Inc\.?|Incorporated|Corp\.?|Corporation|Co\.?|Company|Ltd\.?|Limited|plc|PLC|Holdings?|Group)$/g, "")
    .replace(/[,\s]+$/, "")
    .trim();
}

type Link = { holding: string; weight: number; tier: string; firstSeen: string; edge: PitEdge | undefined };

/**
 * Companies that are a key supplier or customer of two or more holdings,
 * strongest first (most holdings, then their combined weight). Pure.
 */
export function overlapCandidates(inputs: Pick<CandidateInputs, "brief" | "edges" | "nowMs">, book: FactBook, next: () => string): Candidate[] {
  const asOf = ymd(inputs.nowMs);
  const rows = weighted(inputs.brief).filter((r) => STOCK_KINDS.has(r.kind) && r.ticker);
  if (rows.length < OVERLAP_MIN) return [];
  const held = new Set(weighted(inputs.brief).flatMap((r) => (r.ticker ? [dotted(r.ticker)] : [])));
  const chain = inputs.edges.filter((e) => e.category === "supplier" || e.category === "customer");
  const names = graphNames(inputs.edges);
  const by = new Map<string, { other: string; relation: "supplier" | "customer"; links: Link[] }>();
  for (const r of rows) {
    const t = dotted(r.ticker!);
    // Only links the holding's own reports state: a link's tier is how much it matters to the company that filed it.
    for (const l of linksAsOf(chain.filter((e) => dotted(e.from) === t), t, asOf)) {
      if (!KEY_TIERS.has(l.tier)) continue;
      if (l.relation !== "supplier" && l.relation !== "customer") continue;
      const k = `${l.ticker}|${l.relation}`;
      const g = by.get(k) ?? { other: l.ticker, relation: l.relation, links: [] };
      const edge = chain.find((e) => e.to && dotted(e.from) === t && dotted(e.to) === l.ticker && e.category === l.relation && e.tier === l.tier && !e.endedAt);
      g.links.push({ holding: label(r), weight: r.w, tier: l.tier, firstSeen: l.firstSeen, edge });
      by.set(k, g);
    }
  }
  const groups = [...by.values()]
    .filter((g) => g.links.length >= OVERLAP_MIN)
    .map((g) => ({ ...g, weight: g.links.reduce((s, l) => s + l.weight, 0), critical: g.links.filter((l) => l.tier === "critical").length }))
    .sort((a, b) => b.links.length - a.links.length || b.weight - a.weight || a.other.localeCompare(b.other))
    .slice(0, 3);
  const at = iso(inputs.nowMs);
  return groups.map((g) => {
    const name = shortName(names.get(g.other) ?? g.other);
    const who = g.other === name ? g.other : `${name} (${g.other})`;
    const src = "Falcon filing graph (annual reports)";
    const n = book.add(`Holdings with ${g.other} as a key ${g.relation}`, g.links.length, "count", src, at);
    const w = book.add(`Combined weight of those holdings`, r4(g.weight), "pct", "Computed from your holdings", at);
    const linked = g.links.map((l) => l.holding);
    const own = held.has(g.other);
    const tickers = own ? [...linked, g.other] : linked;
    const list = linked.join(", ");
    const title = g.relation === "supplier" ? `{${n}} of your companies depend on ${name}` : `{${n}} of your companies count ${name} as a key customer`;
    const body = `${list} each name ${who} as a key ${g.relation} in their annual reports. Together they are {${w}} of your portfolio${own ? `, and you hold ${g.other} as well` : ""}.`;
    const notable = g.links.length >= 3 || g.weight >= 0.2 || g.critical > 0 || own;
    return {
      id: next(),
      kind: "overlap" as const,
      tickers,
      score: Math.min(1, g.weight * (1 + 0.5 * g.critical) * (g.relation === "supplier" ? 1.2 : 1) + 0.1 * (g.links.length - 2)),
      notable,
      facts: book.facts.filter((f) => f.id === n || f.id === w),
      key: n,
      draft: { title, body },
      sources: g.links.map((l) => {
        const fs = l.edge && typeof l.edge.firstSeen === "object" ? (l.edge.firstSeen as { form?: string; url?: string; quote?: string; filedAt: string }) : null;
        const filer = l.edge ? dotted(l.edge.from) : l.holding;
        const named = l.edge?.to ? dotted(l.edge.to) : g.other;
        return {
          kind: "filing",
          label: `${filer} ${fs?.form ?? "annual report"} names ${named} as a ${l.edge?.category ?? g.relation} (${l.tier})`,
          ...(fs?.url ? { url: fs.url } : {}),
          ...(fs?.quote ? { quote: fs.quote.length > 220 ? `${fs.quote.slice(0, fs.quote.lastIndexOf(" ", 220))}...` : fs.quote } : {}),
          asOf: l.edge ? firstSeenOf(l.edge) : l.firstSeen,
        };
      }),
      quotes: [],
      analysis: [
        `Read the suppliers and customers each stock you hold names in its own annual reports (Falcon's filing graph, as known on ${asOf}; links a later report dropped left out).`,
        `Kept key links only (critical or important: a disclosed share, a sole source, or named on its own).`,
        `${who} is a key ${g.relation} of ${list}: {${n}} holdings, {${w}} of your portfolio by today's value${own ? `; you hold ${g.other} too` : ""}.`,
      ],
      test: `Shown when at least ${OVERLAP_MIN} holdings name the same key supplier or customer; notable at 3 or more, a combined weight of 20% or more, a critical link, or when you hold that company too.`,
    };
  });
}

/* ------------------------------------------------------------------ return */

const BENCH: Record<LookSetup["benchmark"], { symbol: string | null; name: string; currency: "USD" | "TRY" }> = {
  sp500: { symbol: "SPY", name: "the S&P 500", currency: "USD" },
  bist100: { symbol: "XU100.IS", name: "the BIST 100", currency: "TRY" },
  gold: { symbol: "GC=F", name: "gold", currency: "USD" },
  usd_cash: { symbol: null, name: "holding US dollars", currency: "USD" },
  try_inflation: { symbol: null, name: "inflation in TRY", currency: "TRY" },
};
export const FX_SYMBOL = "TRY=X";
export const BENCH_SYMBOLS = ["SPY", "XU100.IS", "GC=F"] as const;

/** The close at or after `fromMs`, and the last close. Pure. */
export function windowReturn(s: PriceSeries | undefined, fromMs: number): { r: number; from: number; to: number } | null {
  if (!s || s.t.length < 2) return null;
  const i = s.t.findIndex((t) => t >= fromMs);
  if (i < 0 || i >= s.t.length - 1) return null;
  // The series must start within a week of the window (a listing younger than a year is left out).
  if (s.t[i]! - fromMs > 7 * DAY_MS) return null;
  const a = s.c[i]!;
  const b = s.c[s.t.length - 1]!;
  if (!(a > 0) || !(b > 0)) return null;
  return { r: b / a - 1, from: s.t[i]!, to: s.t[s.t.length - 1]! };
}

/** A return in one currency moved into another, given USD/TRY's change over the same time. Pure. */
export function inCurrency(r: number, from: "USD" | "TRY", to: "USD" | "TRY", fx: number): number {
  if (from === to) return r;
  return from === "USD" ? (1 + r) * (1 + fx) - 1 : (1 + r) / (1 + fx) - 1;
}

/** The holdings' past-year return against the benchmark, in the member's currency. Null when too little is priced. Pure. */
export function returnCandidate(inputs: Pick<CandidateInputs, "brief" | "series" | "setup" | "nowMs">, book: FactBook, next: () => string): Candidate | null {
  const shape = portfolioShape(inputs.brief);
  const main = shape.main;
  if (main !== "USD" && main !== "TRY") return null;
  const fromMs = inputs.nowMs - 365 * DAY_MS;
  const rows = weighted(inputs.brief).filter((r) => PRICED_KINDS.has(r.kind));
  let covered = 0;
  let sum = 0;
  let first = Infinity;
  let last = 0;
  const priced: string[] = [];
  for (const r of rows) {
    const x = windowReturn(inputs.series[quoteSymbol(r)], fromMs);
    if (!x) continue;
    covered += r.w;
    sum += r.w * x.r;
    first = Math.min(first, x.from);
    last = Math.max(last, x.to);
    priced.push(label(r));
  }
  if (covered < RETURN_MIN_COVERAGE || !priced.length) return null;
  const cur = inputs.setup.currency;
  const needFx = main !== cur || cur === "TRY";
  const fxRet = needFx ? windowReturn(inputs.series[FX_SYMBOL], fromMs) : null;
  if (main !== cur && !fxRet) return null;
  const fx = fxRet?.r ?? 0;
  const port = inCurrency(sum / covered, main, cur, fx);
  const b = BENCH[inputs.setup.benchmark];
  let bench: number | null = null;
  if (b.symbol) {
    const x = windowReturn(inputs.series[b.symbol], fromMs);
    if (x && (b.currency === cur || fxRet)) bench = inCurrency(x.r, b.currency, cur, fx);
  } else if (inputs.setup.benchmark === "usd_cash") bench = cur === "USD" ? 0 : fx;
  const at = iso(last);
  const span = `${ymd(first)} to ${ymd(last)}`;
  const curName = cur === "TRY" ? "lira" : "dollar";
  const p = book.add(`Your holdings over the past year, in ${cur}`, r4(port), "ret", "Yahoo Finance daily closes, weighted by today's value", at);
  const bId = bench !== null ? book.add(`${b.name.replace(/^the /, "")} over the same year, in ${cur}`, r4(bench), "ret", b.symbol ? `Yahoo Finance daily closes (${b.symbol})` : "Yahoo Finance daily closes (USD/TRY)", at) : null;
  const gap = bench !== null ? port - bench : null;
  // The gap's size, its direction in the label, so no text says "behind by -8 points".
  const gId = gap !== null ? book.add(`Gap ${gap >= 0 ? "ahead of" : "behind"} ${b.name.replace(/^the /, "")}`, `${(r4(Math.abs(gap)) * 100).toFixed(2)} points`, "pp", "Computed from those Yahoo Finance closes", at) : null;
  const fxId = cur === "TRY" && fxRet ? book.add("US dollar against the lira over the same year", r4(fx), "ret", "Yahoo Finance daily closes (USD/TRY)", at) : null;
  const cov = book.add("Share of your portfolio priced for this", r4(covered), "pct", "Computed from your holdings", at);
  const ahead = gap !== null && gap >= 0;
  const title =
    gap === null
      ? `Your holdings returned {${p}} in ${cur} over the past year`
      : `${ahead ? "Ahead of" : "Behind"} ${b.name} by {${gId}} over the past year`;
  const body = [
    `The stocks and funds you hold today returned {${p}} in ${cur} over the past year${bId ? `, against {${bId}} for ${b.name}` : ""}.`,
    fxId ? `The dollar moved {${fxId}} against the lira over the same time, which is part of the lira figure.` : "",
    !bId && inputs.setup.benchmark === "try_inflation" ? "Falcon has no TRY inflation series yet, so there is no benchmark figure." : "",
  ]
    .filter(Boolean)
    .join(" ");
  const notable = (gap !== null && Math.abs(gap) >= RETURN_GAP_NOTABLE) || (fxId !== null && Math.abs(fx) >= FX_NOTABLE);
  return {
    id: next(),
    kind: "return",
    tickers: priced,
    score: Math.min(1, Math.max(gap !== null ? Math.abs(gap) / 0.3 : 0, fxId !== null ? Math.abs(fx) / 0.5 : 0)),
    notable,
    facts: book.facts.filter((f) => [p, bId, gId, fxId, cov].includes(f.id)),
    key: gId ?? p,
    draft: { title, body },
    sources: [
      { kind: "prices", label: `Yahoo Finance daily closes for ${priced.join(", ")}, ${span}`, asOf: at },
      ...(b.symbol ? [{ kind: "prices", label: `Yahoo Finance daily closes for ${b.symbol} (${b.name}), ${span}`, asOf: at }] : []),
      ...(needFx && fxRet ? [{ kind: "prices", label: `Yahoo Finance daily closes for USD/TRY (${FX_SYMBOL}), ${span}`, asOf: at }] : []),
    ],
    quotes: [],
    analysis: [
      `Priced each stock and fund you hold from its close a year ago to its latest close (${span}); options, crypto and cash left out.`,
      `Weighted each by its share of today's value ({${cov}} of the portfolio priced) for {${p}} in ${cur}.`,
      ...(bId ? [`Priced ${b.name} the same way in ${cur}: {${bId}}, a gap of {${gId}}.`] : []),
      ...(fxId ? [`Moved dollar returns into lira with USD/TRY over the same days ({${fxId}}).`] : []),
      `This is today's holdings over the past year, not your own trades or the dates you bought.`,
    ],
    test: `Shown when the gap to your benchmark is at least ${RETURN_GAP_NOTABLE * 100} points${cur === "TRY" ? ` or the dollar moved at least ${FX_NOTABLE * 100}% against the ${curName}` : ""}, and at least ${RETURN_MIN_COVERAGE * 100}% of the portfolio could be priced.`,
  };
}

/* ------------------------------------------------------------------ events */

const EVENT_NAME: Record<string, string> = { earnings: "reports earnings", index: "has an index change", lockup: "has a share lock-up expiring", fda: "has an FDA decision date" };

/** Events on holdings in the next EVENT_DAYS days, the largest holding first. Pure. */
export function eventCandidates(inputs: Pick<CandidateInputs, "brief" | "events" | "nowMs">, book: FactBook, next: () => string): Candidate[] {
  const today = ymd(inputs.nowMs);
  const last = ymd(inputs.nowMs + EVENT_DAYS * DAY_MS);
  const weight = new Map(weighted(inputs.brief).map((r) => [dotted(label(r)), r.w]));
  const seen = new Set<string>();
  const out: Candidate[] = [];
  const events = inputs.events
    .filter((e) => e.ticker && EVENT_NAME[e.type] && e.date >= today && e.date <= last && weight.has(dotted(e.ticker)))
    .sort((a, b) => (weight.get(dotted(b.ticker!)) ?? 0) - (weight.get(dotted(a.ticker!)) ?? 0) || a.date.localeCompare(b.date));
  for (const e of events) {
    const t = dotted(e.ticker!);
    if (seen.has(`${t}|${e.type}`)) continue;
    seen.add(`${t}|${e.type}`);
    const w = weight.get(t)!;
    const at = iso(inputs.nowMs);
    const when = `${dayName(e.date)}${e.timeLabel ? `, ${e.timeLabel}` : ""}`;
    const d = book.add(`${t} ${e.type === "earnings" ? "earnings date" : "event date"}`, when, "date", e.source || "Falcon calendar", at);
    const wId = book.add(`${t} weight`, r4(w), "pct", "Computed from your holdings", at);
    const em = e.details?.expectedMove as { expected?: number; optionsImplied?: number; optionsAsOf?: string; source?: string } | undefined;
    const exp = typeof em?.expected === "number" ? book.add(`${t} expected move on the report (Falcon)`, r4(em.expected), "pct", em.source ?? "Falcon earnings card", at) : null;
    const opt = typeof em?.optionsImplied === "number" ? book.add(`${t} move options imply for the report`, r4(em.optionsImplied), "pct", "options straddle (OPRA via Databento)", em.optionsAsOf && Number.isFinite(Date.parse(em.optionsAsOf)) ? new Date(em.optionsAsOf).toISOString() : at) : null;
    const confirmed = e.status === "confirmed";
    const body = [
      `${t} ${EVENT_NAME[e.type]} on {${d}}${confirmed ? "" : " (date not yet confirmed)"}. It is {${wId}} of your portfolio.`,
      exp && opt ? `Falcon expects a move of about {${exp}} either way; options imply {${opt}}.` : exp ? `Falcon expects a move of about {${exp}} either way.` : opt ? `Options imply a move of about {${opt}} either way.` : "",
    ]
      .filter(Boolean)
      .join(" ");
    out.push({
      id: next(),
      kind: "event",
      tickers: [t],
      score: Math.min(1, w * 2 + (exp || opt ? 0.3 : 0) + (e.type === "earnings" ? 0.1 : 0)),
      notable: w >= 0.03 || Boolean(exp || opt),
      facts: book.facts.filter((f) => [d, wId, exp, opt].includes(f.id)),
      key: exp ?? opt ?? d,
      draft: { title: `${t} ${EVENT_NAME[e.type]} on {${d}}`, body },
      sources: [{ kind: "calendar", label: `${e.title} (${e.source || "Falcon calendar"})`, ...(e.sourceUrl ? { url: e.sourceUrl } : {}), asOf: at }],
      quotes: [],
      analysis: [
        `Read Falcon's calendar for your holdings from ${today} to ${last}: earnings, index changes, lock-ups and FDA dates.`,
        `${t} ${EVENT_NAME[e.type]} on {${d}}, ${confirmed ? "a confirmed date" : "a date the company has not confirmed"}.`,
        ...(exp || opt ? [`The ticker page's earnings card has the move for this report${exp ? `: Falcon's expected move {${exp}}` : ""}${opt ? `${exp ? "," : ":"} the options straddle {${opt}}` : ""}.`] : []),
      ],
      test: `Shown for a holding with an event in the next ${EVENT_DAYS} days; notable at 3% of the portfolio or more, or with an expected move.`,
    });
  }
  return out.slice(0, 3);
}

/* ------------------------------------------------------------------ concentration */

/** The largest position and the largest sector, each when above the office's watch line. Pure. */
export function concentrationCandidates(inputs: Pick<CandidateInputs, "brief" | "nowMs">, book: FactBook, next: () => string): Candidate[] {
  const shape = portfolioShape(inputs.brief);
  const rows = weighted(inputs.brief);
  const at = iso(inputs.nowMs);
  const out: Candidate[] = [];
  const top = rows[0];
  if (top && rows.length > 1 && top.w > WATCH_LINES.position) {
    const w = book.add(`${label(top)} weight`, r4(top.w), "pct", "Computed from your holdings", at);
    const line = book.add("Single-position watch line", WATCH_LINES.position, "pct", "Falcon office default", at);
    const second = rows[1]!;
    const w2 = book.add(`${label(second)} weight (second largest)`, r4(second.w), "pct", "Computed from your holdings", at);
    out.push({
      id: next(),
      kind: "concentration",
      tickers: [label(top)],
      score: Math.min(1, top.w * 1.5),
      notable: true,
      facts: book.facts.filter((f) => [w, line, w2].includes(f.id)),
      key: w,
      draft: { title: `${label(top)} is {${w}} of your portfolio`, body: `That is above the {${line}} line Falcon watches for a single name. The next largest, ${label(second)}, is {${w2}}.` },
      sources: [{ kind: "holdings", label: "Your holdings, valued at the latest prices", asOf: inputs.brief.asOf }],
      quotes: [],
      analysis: [`Weighted each position by its share of the portfolio's value: ${label(top)} {${w}}, ${label(second)} {${w2}}.`, `Compared the largest with the office's single-position watch line {${line}}.`],
      test: `Shown when one position is above the single-position watch line of ${WATCH_LINES.position * 100}%.`,
    });
  }
  const sector = shape.sectors.find(([s]) => s !== "Funds and ETFs" && s !== "Other" && s !== "Crypto");
  if (sector && sector[1] / 100 > WATCH_LINES.sector) {
    const names = rows.filter((r) => r.sector === sector[0]).map(label);
    const w = book.add(`${sector[0]} weight`, r4(sector[1] / 100), "pct", "Computed from your holdings (GICS sector from SEC SIC codes)", at);
    const line = book.add("Sector watch line", WATCH_LINES.sector, "pct", "Falcon office default", at);
    const n = book.add(`Holdings in ${sector[0]}`, names.length, "count", "Computed from your holdings", at);
    out.push({
      id: next(),
      kind: "concentration",
      tickers: names,
      score: Math.min(1, sector[1] / 100),
      notable: true,
      facts: book.facts.filter((f) => [w, line, n].includes(f.id)),
      key: w,
      draft: { title: `${sector[0]} is {${w}} of your portfolio`, body: `{${n}} of your holdings are in it (${names.slice(0, 6).join(", ")}), above the {${line}} line Falcon watches for one sector.` },
      sources: [{ kind: "holdings", label: "Your holdings, valued at the latest prices; sectors from SEC SIC codes mapped to GICS", asOf: inputs.brief.asOf }],
      quotes: [],
      analysis: [`Put each stock in its GICS sector (from its SEC SIC code) and added up the weights: ${sector[0]} {${w}} across {${n}} holdings.`, `Compared it with the office's sector watch line {${line}}; funds and ETFs are not split into sectors.`],
      test: `Shown when one sector is above the sector watch line of ${WATCH_LINES.sector * 100}%.`,
    });
  }
  return out;
}

/* ------------------------------------------------------------------ news and filings */

/** Material news and filings of the last NEWS_DAYS days, one per holding, the most material first. Pure. */
export function newsCandidates(inputs: Pick<CandidateInputs, "brief" | "stories" | "filings" | "nowMs">, book: FactBook, next: () => string): Candidate[] {
  const since = inputs.nowMs - NEWS_DAYS * DAY_MS;
  const weight = new Map(weighted(inputs.brief).map((r) => [dotted(label(r)), r.w]));
  type Pick = { ticker: string; rank: number; story?: StoryInput; filing?: FilingInput };
  const best = new Map<string, Pick>();
  const offer = (p: Pick) => {
    const prev = best.get(p.ticker);
    if (!prev || p.rank > prev.rank) best.set(p.ticker, p);
  };
  for (const s of inputs.stories) {
    const t = dotted(s.ticker);
    if (!weight.has(t) || s.atMs < since || s.atMs > inputs.nowMs) continue;
    const move = s.abnormal !== null ? Math.abs(s.abnormal) : 0;
    if (s.impact === "high") offer({ ticker: t, rank: 2 + move, story: s });
    else if (s.impact === "mid" && move >= NEWS_MID_MOVE) offer({ ticker: t, rank: 1 + move, story: s });
  }
  for (const f of inputs.filings) {
    const t = dotted(f.ticker);
    if (!weight.has(t) || f.publishedMs < since || f.publishedMs > inputs.nowMs) continue;
    const material = MATERIAL_FORMS.test(f.form) || (/^8-K/i.test(f.form) && f.items.some((i) => MATERIAL_ITEMS.has(i)));
    if (material) offer({ ticker: t, rank: 1.5, filing: f });
  }
  const at = iso(inputs.nowMs);
  return [...best.values()]
    .sort((a, b) => b.rank * (weight.get(b.ticker) ?? 0) - a.rank * (weight.get(a.ticker) ?? 0))
    .slice(0, 3)
    .map((p) => {
      const t = p.ticker;
      const w = weight.get(t)!;
      const wId = book.add(`${t} weight`, r4(w), "pct", "Computed from your holdings", at);
      if (p.story) {
        const s = p.story;
        const when = book.add(`${t} story date`, dayName(ymd(s.atMs)), "date", s.publisher ?? "Falcon news", iso(s.atMs));
        // The move's size, its direction in the label and the words (as the return gap).
        const up = (s.abnormal ?? 0) >= 0;
        const mv = s.abnormal !== null ? book.add(`${t} ${up ? "ahead of" : "behind"} its sector since the story`, r4(Math.abs(s.abnormal)), "pct", "Falcon news processing (Yahoo closes, sector ETF)", at) : null;
        return {
          id: next(),
          kind: "news" as const,
          tickers: [t],
          score: Math.min(1, (s.impact === "high" ? 0.6 : 0.35) + w + (s.abnormal !== null ? Math.abs(s.abnormal) * 2 : 0)),
          notable: true,
          facts: book.facts.filter((f) => [wId, when, mv].includes(f.id)),
          key: mv ?? when,
          draft: { title: `News on ${t} this week`, body: `"${s.headline}"${mv ? ` Since then ${t} has ${up ? "outpaced" : "trailed"} its sector by {${mv}}.` : ""} ${t} is {${wId}} of your portfolio.` },
          sources: [{ kind: "story", label: `${s.headline}${s.publisher ? ` (${s.publisher})` : ""}`, ...(s.url ? { url: s.url } : {}), asOf: iso(s.atMs) }],
          quotes: [s.headline],
          analysis: [
            `Read the stories Falcon processed on your holdings in the last ${NEWS_DAYS} days with their impact rating.`,
            `This one was rated ${s.impact} impact${s.whatIsNew ? `; what is new: ${s.whatIsNew}` : ""}.`,
            ...(mv ? [`Measured ${t}'s move against its sector ETF since the story: {${mv}} ${up ? "ahead" : "behind"}.`] : []),
          ],
          test: `Shown for a high-impact story on a holding in the last ${NEWS_DAYS} days, or a mid-impact one with a move of ${NEWS_MID_MOVE * 100}% or more against the sector.`,
        };
      }
      const f = p.filing!;
      const when = book.add(`${t} filing date`, dayName(ymd(f.publishedMs)), "date", "SEC EDGAR", iso(f.publishedMs));
      const form = `${f.form}${f.items.length ? ` (items ${f.items.join(", ")})` : ""}`;
      return {
        id: next(),
        kind: "news" as const,
        tickers: [t],
        score: Math.min(1, 0.45 + w),
        notable: true,
        facts: book.facts.filter((x) => [wId, when].includes(x.id)),
        key: when,
        draft: { title: `${t} filed a ${f.form} this week`, body: `"${f.headline}" ${t} is {${wId}} of your portfolio.` },
        sources: [{ kind: "filing", label: `${t} ${form}: ${f.headline}`, url: f.url, asOf: iso(f.publishedMs) }],
        quotes: [f.headline, f.form, ...f.items],
        analysis: [`Read the SEC filings of your holdings in the last ${NEWS_DAYS} days.`, `${t} filed a ${form} on {${when}}, a form or item Falcon treats as a material event.`],
        test: `Shown for an 8-K with a material item, a Schedule 13D, a tender offer or a merger filing on a holding in the last ${NEWS_DAYS} days.`,
      };
    });
}

/* ------------------------------------------------------------------ all */

/** Every candidate, the notable ones first by score. Fact ids are unique across them. Pure. */
export function computeCandidates(inputs: CandidateInputs): Candidate[] {
  const book = new FactBook("F");
  let n = 0;
  const next = () => `c${++n}`;
  const all: Candidate[] = [
    ...overlapCandidates(inputs, book, next),
    ...[returnCandidate(inputs, book, next)].filter((c): c is Candidate => c !== null),
    ...eventCandidates(inputs, book, next),
    ...concentrationCandidates(inputs, book, next),
    ...newsCandidates(inputs, book, next),
  ];
  return all.sort((a, b) => Number(b.notable) - Number(a.notable) || b.score - a.score);
}

/** The closing question about the largest holding, figures rendered. Null without a valued holding. Pure. */
export function questionFor(brief: SetupBrief): { ticker: string; text: string } | null {
  const top = weighted(brief)[0];
  if (!top) return null;
  const pct = formatFact({ value: r4(top.w), unit: "pct" });
  return { ticker: label(top), text: `${label(top)} is ${pct} of your portfolio. Why do you hold it? I'll watch for what matters to you.` };
}
