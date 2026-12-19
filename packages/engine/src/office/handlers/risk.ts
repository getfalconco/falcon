/**
 * Risk (spec section 4: code + Haiku): one member's risk brief, their own
 * document only (never shared). Code computes everything from the member's
 * holdings as weights (never a dollar amount, never sent anywhere but this
 * member's own model call): concentration, what they hold through their
 * funds (each fund's top holdings from Yahoo, the source Meet Falcon reads:
 * a lower bound), sector weights (stocks by the office's sector map, funds
 * by Yahoo's sector split), and companies two or more holdings name as a
 * key supplier or customer in their own annual reports (Falcon's filing
 * graph, links known on the day). Haiku explains them, citing facts.
 */

import { sectorOfTicker } from "../../fund/sectors.ts";
import { FactBook } from "../../fund/facts.ts";
import type { InputRef } from "../../fund/types.ts";
import type { Db } from "../db.ts";
import type { GraphEdge } from "./deps.ts";
import type { OfficeAgent } from "./model.ts";
import { MODEL_HAIKU } from "../../fund/roster.ts";
import { knownAtOf, phasedHandler, reviewPhase, writePhase, type CardStep, type Material, type PhaseCtx } from "./pipeline.ts";
import { profileOfSummary, YAHOO_SECTOR_TO_GICS, type YahooProfile } from "./yahoo.ts";

export const RISK_AGENT: OfficeAgent = { id: "risk-desk", name: "Risk desk", title: "Portfolio Risk", model: MODEL_HAIKU, effort: "low", maxTokens: 4000 };

export const riskCard = (): CardStep[] => [
  { key: "collect", label: "Reading your holdings and what your funds hold" },
  { key: "write", label: "Writing your risk brief" },
  { key: "check", label: "Checking the brief's figures and wording" },
];

/* ------------------------------------------------------------------ pure math */

export type PositionRow = { kind: string; symbol: string; ticker: string | null; name: string; quantity: number | null; price: number | null; marketValue: number | null; at: string };
export type Holding = { ticker: string; kind: string; name: string; weight: number };

const FUND_KINDS = new Set(["etf", "fund"]);
const dotted = (t: string) => t.trim().toUpperCase().replace(/-/g, ".");

/** Positions as weights of the whole portfolio (cash included), one line per ticker, largest first. Pure. */
export function holdingsOf(rows: readonly PositionRow[], cash: number): { holdings: Holding[]; cashWeight: number } {
  const by = new Map<string, Holding & { value: number }>();
  for (const r of rows) {
    const value = r.marketValue ?? (r.quantity !== null && r.price !== null ? r.quantity * r.price : null);
    if (value === null || !Number.isFinite(value) || value === 0) continue;
    const key = r.kind === "option" ? `${dotted(r.ticker ?? r.symbol)} options` : dotted(r.ticker ?? r.symbol);
    const h = by.get(key) ?? { ticker: key, kind: r.kind, name: r.name, weight: 0, value: 0 };
    h.value += value;
    by.set(key, h);
  }
  const total = [...by.values()].reduce((s, h) => s + Math.max(0, h.value), 0) + Math.max(0, cash);
  if (!(total > 0)) return { holdings: [], cashWeight: 0 };
  const holdings = [...by.values()].map(({ value, ...h }) => ({ ...h, weight: value / total })).sort((a, b) => b.weight - a.weight);
  return { holdings, cashWeight: Math.max(0, cash) / total };
}

/** Largest weight, top three, count, and the effective number of positions (one over the sum of squared weights). Pure. */
export function concentration(holdings: readonly Holding[]): { largest: number; top3: number; count: number; effectiveN: number | null } {
  const w = holdings.map((h) => Math.abs(h.weight)).sort((a, b) => b - a);
  const sq = w.reduce((s, x) => s + x * x, 0);
  return { largest: w[0] ?? 0, top3: w.slice(0, 3).reduce((s, x) => s + x, 0), count: w.length, effectiveN: sq > 0 ? (w.reduce((s, x) => s + x, 0) ** 2) / sq : null };
}

export type Exposure = { ticker: string; direct: number; viaFunds: number; total: number; funds: string[] };

/** Each stock's weight held directly plus through funds' top holdings (a lower bound), where funds add to it. Pure. */
export function lookThrough(holdings: readonly Holding[], profiles: Readonly<Record<string, YahooProfile>>): Exposure[] {
  const by = new Map<string, Exposure>();
  const get = (t: string) => by.get(t) ?? { ticker: t, direct: 0, viaFunds: 0, total: 0, funds: [] };
  for (const h of holdings) {
    if (!FUND_KINDS.has(h.kind)) {
      const e = get(h.ticker);
      e.direct += h.weight;
      by.set(h.ticker, e);
    }
  }
  for (const h of holdings) {
    const p = profiles[h.ticker];
    if (!p?.top.length) continue;
    for (const line of p.top) {
      const e = get(dotted(line.symbol));
      e.viaFunds += h.weight * line.weight;
      if (!e.funds.includes(h.ticker)) e.funds.push(h.ticker);
      by.set(e.ticker, e);
    }
  }
  return [...by.values()].map((e) => ({ ...e, total: e.direct + e.viaFunds })).filter((e) => e.viaFunds > 0).sort((a, b) => b.total - a.total);
}

/** Sector weights: stocks by their sector, funds by their sector split (else "Funds, sector split unknown"). Pure. */
export function sectorWeights(holdings: readonly Holding[], profiles: Readonly<Record<string, YahooProfile>>, sectorOf: (t: string) => string | null): { sector: string; weight: number }[] {
  const out = new Map<string, number>();
  const add = (s: string, w: number) => out.set(s, (out.get(s) ?? 0) + w);
  for (const h of holdings) {
    const p = profiles[h.ticker];
    if (FUND_KINDS.has(h.kind)) {
      const split = Object.entries(p?.sectorWeights ?? {});
      const sum = split.reduce((s, [, w]) => s + w, 0);
      if (sum > 0) for (const [s, w] of split) add(s, (h.weight * w) / sum);
      else add("Funds, sector split unknown", h.weight);
    } else if (h.kind === "stock" || h.kind === "adr") {
      add(sectorOf(h.ticker) ?? (p?.sector ? YAHOO_SECTOR_TO_GICS[p.sector] ?? null : null) ?? "Sector unknown", h.weight);
    } else add("Other assets", h.weight);
  }
  return [...out.entries()].map(([sector, weight]) => ({ sector, weight })).sort((a, b) => b.weight - a.weight);
}

export type SharedLink = { company: string; name: string | null; relation: "supplier" | "customer"; holdings: string[]; weight: number; critical: number };

const firstSeenOf = (e: GraphEdge) => (typeof e.firstSeen === "string" ? e.firstSeen : e.firstSeen?.filedAt ?? "");

/** Companies two or more stock holdings name as a key supplier or customer, known on `asOf` (YYYY-MM-DD). Pure. */
export function sharedLinks(holdings: readonly Holding[], edges: readonly GraphEdge[], asOf: string): SharedLink[] {
  const stocks = new Map(holdings.filter((h) => h.kind === "stock" || h.kind === "adr").map((h) => [h.ticker, h.weight]));
  if (stocks.size < 2) return [];
  const by = new Map<string, SharedLink>();
  for (const e of edges) {
    if (!e.to || (e.category !== "supplier" && e.category !== "customer") || (e.tier !== "critical" && e.tier !== "important")) continue;
    const from = dotted(e.from);
    const to = dotted(e.to);
    const w = stocks.get(from);
    if (w === undefined || from === to) continue;
    const first = firstSeenOf(e);
    if (!first || first.slice(0, 10) > asOf || (e.endedAt && e.endedAt.slice(0, 10) <= asOf)) continue;
    const k = `${to}|${e.category}`;
    const g = by.get(k) ?? { company: to, name: e.toName ?? null, relation: e.category, holdings: [], weight: 0, critical: 0 };
    if (!g.holdings.includes(from)) {
      g.holdings.push(from);
      g.weight += w;
      if (e.tier === "critical") g.critical++;
    }
    by.set(k, g);
  }
  return [...by.values()].filter((g) => g.holdings.length >= 2).sort((a, b) => b.holdings.length - a.holdings.length || b.weight - a.weight).slice(0, 4);
}

/* ------------------------------------------------------------------ material */

async function positions(db: Db, userId: string): Promise<{ rows: PositionRow[]; cash: number }> {
  const [p, a] = await Promise.all([
    db.query<{ kind: string; symbol: string; ticker: string | null; name: string; q: number | null; price: number | null; mv: number | null; at: Date }>(
      "select kind, symbol, ticker, name, quantity::float8 as q, price::float8 as price, market_value::float8 as mv, greatest(coalesce(as_of, updated_at), updated_at) as at from public.portfolio_positions where user_id = $1",
      [userId],
    ),
    db.query<{ cash: number }>("select coalesce(sum(greatest(coalesce(cash, 0), 0)), 0)::float8 as cash from public.portfolio_accounts where user_id = $1", [userId]),
  ]);
  return {
    rows: p.rows.map((r) => ({ kind: r.kind, symbol: r.symbol, ticker: r.ticker, name: r.name ?? "", quantity: r.q, price: r.price, marketValue: r.mv, at: new Date(r.at).toISOString() })),
    cash: Number(a.rows[0]?.cash ?? 0),
  };
}

const pct = (book: FactBook, label: string, v: number, at: string) => `{${book.add(label, Math.round(v * 10_000) / 10_000, "pct", "Your portfolio in Falcon (weights)", at)}}`;

export async function riskMaterial(c: PhaseCtx): Promise<Material | { error: string }> {
  const userId = c.job.userId;
  if (!userId) return { error: "a risk job needs its member" };
  const t0 = c.deps.now().toISOString();
  const { rows, cash } = await positions(c.db, userId);
  const { holdings, cashWeight } = holdingsOf(rows, cash);
  if (!holdings.length) return { error: "no holdings to read" };
  const held = Math.min(Date.parse(t0), Math.max(...rows.map((r) => Date.parse(r.at)).filter(Number.isFinite)));
  const at = new Date(Number.isFinite(held) ? held : Date.parse(t0)).toISOString();
  const book = new FactBook();
  const inputs: InputRef[] = [{ kind: "portfolio", id: `portfolio:${c.job.id}`, label: "The member's holdings as weights", asOf: at }];

  const read = holdings.slice(0, 15).filter((h) => h.kind !== "option" && h.kind !== "crypto");
  const signal = AbortSignal.any([AbortSignal.timeout(8_000), c.signal]);
  const profiles: Record<string, YahooProfile> = {};
  await Promise.all(
    read.map(async (h) => {
      const fund = FUND_KINDS.has(h.kind);
      if (!fund && sectorOfTicker(h.ticker)) return;
      const raw = await c.deps.quoteSummary(h.ticker, fund ? "topHoldings,fundProfile,assetProfile" : "assetProfile", signal);
      if (raw) profiles[h.ticker] = profileOfSummary(raw);
    }),
  );
  if (Object.keys(profiles).length) inputs.push({ kind: "portfolio", id: `yahoo:profiles:${c.job.id}`, label: "Fund holdings and company profiles (Yahoo Finance)", asOf: t0 });
  const edges = await c.deps.graphEdges();
  if (edges.length) inputs.push({ kind: "doc", id: "graph:pit", label: "Falcon filing graph (annual reports)", asOf: t0 });

  const conc = concentration(holdings);
  const look = lookThrough(holdings, profiles).filter((e) => e.viaFunds >= 0.005).slice(0, 6);
  const sectors = sectorWeights(holdings, profiles, sectorOfTicker).slice(0, 8);
  const links = sharedLinks(holdings, edges, t0.slice(0, 10));

  const lines: string[] = [];
  lines.push(`HOLDINGS (share of the whole portfolio, cash included; largest first):\n${holdings.slice(0, 20).map((h) => `${h.ticker} (${h.kind}${h.name ? `, ${h.name}` : ""}): ${pct(book, `${h.ticker} weight in the portfolio`, h.weight, at)}`).join("\n")}${cashWeight > 0 ? `\nCash: ${pct(book, "Cash weight in the portfolio", cashWeight, at)}` : ""}`);
  const fCount = book.add("Holdings in the portfolio", conc.count, "count", "Your portfolio in Falcon", at);
  const fEff = conc.effectiveN !== null ? book.add("Effective number of positions (one over the sum of squared weights)", Math.round(conc.effectiveN * 10) / 10, "level", "Computed from your holdings", at) : null;
  lines.push(`CONCENTRATION: holdings {${fCount}}, largest ${pct(book, "Largest holding's weight", conc.largest, at)}, top three together ${pct(book, "Top three holdings together", conc.top3, at)}${fEff ? `, effective number of positions {${fEff}}` : ""}.`);
  lines.push(
    `LOOK-THROUGH (each fund's top ten holdings only, so a lower bound):\n${
      look.map((e) => `${e.ticker}: directly ${pct(book, `${e.ticker} held directly`, e.direct, at)}, through ${e.funds.join(", ")} ${pct(book, `${e.ticker} held through funds (top holdings)`, e.viaFunds, at)}, together ${pct(book, `${e.ticker} together, directly and through funds`, e.total, at)}`).join("\n") || "no fund adds to a holding, or no fund holdings could be read"
    }`,
  );
  lines.push(`SECTORS (stocks by sector, funds by their sector split):\n${sectors.map((s) => `${s.sector}: ${pct(book, `${s.sector} weight`, s.weight, at)}`).join("\n")}`);
  lines.push(
    `SHARED SUPPLIERS AND CUSTOMERS (named in the holdings' own annual reports):\n${
      links.map((l) => `${l.name ? `${l.name} (${l.company})` : l.company} is a key ${l.relation} of ${l.holdings.join(", ")}: {${book.add(`Holdings with ${l.company} as a key ${l.relation}`, l.holdings.length, "count", "Falcon filing graph", t0)}} holdings, together ${pct(book, `Combined weight of the holdings with ${l.company} as a key ${l.relation}`, l.weight, at)}${l.critical ? " (critical for at least one)" : ""}`).join("\n") || "none found"
    }`,
  );
  return {
    t0,
    knownAt: knownAtOf(t0, book.facts, inputs),
    user: lines.join("\n\n"),
    facts: book.facts,
    inputs,
    sourceTexts: [],
    docInputs: [],
    tickers: holdings.filter((h) => h.kind !== "option").slice(0, 20).map((h) => h.ticker),
    body: {
      exposures: look.map((e) => ({ ticker: e.ticker, direct: e.direct, viaFunds: e.viaFunds, total: e.total, funds: e.funds })),
      sectors,
      sharedLinks: links.map((l) => ({ company: l.company, relation: l.relation, tickers: l.holdings, weight: l.weight })),
      concentration: conc,
    },
  };
}

const str = { type: "string" } as const;
export const RISK_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["title", "summary", "points", "watch", "reasoning"],
  properties: {
    title: str,
    summary: str,
    points: { type: "array", items: { type: "object", additionalProperties: false, required: ["topic", "text"], properties: { topic: str, text: str } } },
    watch: { type: "array", items: str },
    reasoning: str,
  },
};

export const RISK_ROLE = `Code has computed one member's portfolio risks from their holdings as weights: how concentrated it is, what they also hold through their funds (look-through), sector weights, and companies several holdings depend on as a key supplier or customer. Explain plainly what each concentration means and which kind of event would hit several holdings at once. Describe exposure only: never suggest buying, selling, trimming, adding, rebalancing or diversifying. At most five points, each one or two sentences, most important first. Watch: up to three kinds of news that would matter most to this portfolio. Title: a plain headline without figures. Summary: two sentences.`;

export const riskHandler = phasedHandler("risk", {
  card: riskCard,
  phases: [
    {
      key: "collect",
      card: "collect",
      async run(c) {
        if (c.payload.riskMaterial) return { kind: "next" };
        const m = await riskMaterial(c);
        if ("error" in m) return { kind: "fail", error: m.error, retryable: false };
        return { kind: "next", payload: { riskMaterial: m } };
      },
    },
    writePhase({
      key: "brief_write",
      card: "write",
      material: "riskMaterial",
      docKey: "briefId",
      kind: "risk_brief",
      scope: "user",
      agent: () => RISK_AGENT,
      role: RISK_ROLE,
      schema: RISK_SCHEMA,
      toDraft: (a, m) => {
        const points = ((a.points as { topic: string; text: string }[]) ?? []).slice(0, 5);
        return { title: String(a.title ?? "Your risk brief"), summary: String(a.summary ?? ""), body: { ...m.body, text: points.map((p) => `${p.topic}: ${p.text}`).join("\n\n"), points, watch: ((a.watch as string[]) ?? []).slice(0, 3) } };
      },
      mock: () => ({ title: "Mock risk brief", summary: "Mock.", points: [], watch: [], reasoning: "Mock." }),
    }),
    reviewPhase({ key: "brief_review", card: "check", material: "riskMaterial", docKey: "briefId", rewrite: "brief_write" }),
    { key: "finish", card: "check", run: async (c) => ({ kind: "done", resultDocId: (c.payload.briefId as string) ?? null }) },
  ],
});
