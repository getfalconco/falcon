/**
 * Falcon AI's tools on Falcon's own data and app (server-only, read-only):
 * the filing graph, implied volatility (lib/desk/tools/iv.ts: the daily
 * options snapshot, or one capped on-demand OPRA snapshot) and a company's
 * profile, plus the app actions (lib/desk/app-actions.ts) that operate the
 * member's workspace. Same sources as /api/graph and /api/options, read
 * directly (no HTTP to ourselves).
 *
 * runFalconTool never throws: failures come back as `{ error }` with ok false.
 */

import fs from "node:fs";
import path from "node:path";
import type Anthropic from "@anthropic-ai/sdk";
import { ActionInputError, actionFromTool, actionLabel, actionTicker, isAppActionTool, type AppAction, type AppContext, type PortfolioWeight } from "../app-actions";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import type { DeskToolOutcome } from "./index";
import { IV_TOOL, IV_TOOL_NAME, ivTool, ivToolLabel } from "./iv";
import { ToolError, ToolPending, type ToolProgress } from "./util";
import { knownAsOf, parseAsOf, type PitShardEdge } from "@/lib/workspace/graph-pit";
import companySic from "../../../../../packages/engine/data/company-sic.json";
import { dottedTicker, linkIdOf } from "../../../../../packages/engine/src/news/link-learning";

const ticker = { type: "string", description: "US stock ticker, e.g. NVDA, BRK.B.", minLength: 1, maxLength: 10 } as const;
const SECTORS = ["Communication Services", "Consumer Discretionary", "Consumer Staples", "Energy", "Financials", "Health Care", "Industrials", "Information Technology", "Materials", "Real Estate", "Utilities"];
const RELATIONS = ["customer", "supplier", "competitor", "partner"] as const;

export const FALCON_DATA_TOOLS = [
  {
    name: "falcon_graph",
    description:
      "A company's neighbours in Falcon's market-wide filing graph: its customers, suppliers, competitors and partners as disclosed in SEC filings, each with the relationship (what the neighbour is to this company), strength (critical / important / marginal), disclosed revenue share when given, the filing quote, form and date, and first_seen (the filing date of the first annual report since 2014 that states the link, when its history was read). Strongest first. Free, fast. Use for supply chain, exposure, ripple paths or 'who is connected to X'. Each neighbour also carries scored_record: Falcon's own earlier news claims and hypotheses on that link, scored after their window (n, hit rate, Wilson 95% lower bound, mean abnormal return; measured at n >= 10, null when none). " +
      "Point in time: give as_of (YYYY-MM-DD) for the links known on that date (first annual report filed on or before it, not dropped by a later one), with the first report's quote; use it for any question about a past date and for every ripple or link backtest, never today's graph for a past event.",
    input_schema: {
      type: "object",
      properties: {
        ticker,
        relation: { type: "string", enum: [...RELATIONS], description: "Only neighbours that are this to the company." },
        strength: { type: "string", enum: ["critical", "important", "marginal"], description: "Only links of this strength or stronger." },
        limit: { type: "integer", minimum: 1, maximum: 40, description: "Neighbours to return (default 20)." },
        as_of: { type: "string", maxLength: 10, description: "Point in time: only links known on this date, YYYY-MM-DD (YYYY-MM or YYYY mean the period's last day)." },
        include_ended: { type: "boolean", description: "With as_of: also links a later annual report (filed by as_of) stopped naming." },
      },
      required: ["ticker"],
      additionalProperties: false,
    },
  },
  IV_TOOL,
  {
    name: "falcon_company",
    description:
      "A company's profile in Falcon: name, sector, SEC SIC industry code, how many filing links it has in the graph and its strongest neighbours, and whether it is in the member's portfolio. Free, fast. Use to check a ticker's sector, or for a quick overview.",
    input_schema: { type: "object", properties: { ticker }, required: ["ticker"], additionalProperties: false },
  },
] satisfies Anthropic.Beta.BetaTool[];

export const FALCON_ACTION_TOOLS = [
  {
    name: "open_ticker",
    description: "Opens the company's page in the member's Falcon app (a tab; beside the Falcon AI chat when it is open). App action: read-only navigation.",
    input_schema: { type: "object", properties: { ticker }, required: ["ticker"], additionalProperties: false },
  },
  {
    name: "open_dashboard",
    description: "Opens the member's Dashboard (Today). App action.",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
  },
] satisfies Anthropic.Beta.BetaTool[];

export const FALCON_TOOLS = [...FALCON_DATA_TOOLS, ...FALCON_ACTION_TOOLS];
const DATA_NAMES = new Set<string>(FALCON_DATA_TOOLS.map((t) => t.name));
export const isFalconTool = (name: string) => DATA_NAMES.has(name) || isAppActionTool(name);

/** `pending`: the tool's work is still running (ToolPending; the route waits on it in the next request); `content` then tells the model what to do if it cannot. */
export type FalconOutcome = DeskToolOutcome & { action?: AppAction; pending?: ToolProgress };
type Input = Record<string, unknown>;

/* ------------------------------------------------------------------ labels */

function tickerOf(i: Input): string {
  try {
    return actionTicker(i.ticker);
  } catch {
    return typeof i.ticker === "string" ? i.ticker.slice(0, 10).toUpperCase() : "?";
  }
}

export function falconToolLabel(name: string, input: unknown, phase: "running" | "done" = "done"): string {
  const i = (input && typeof input === "object" ? input : {}) as Input;
  const run = phase === "running";
  switch (name) {
    case "falcon_graph":
      return `${run ? "Walking" : "Walked"} ${tickerOf(i)} graph links${typeof i.as_of === "string" && i.as_of ? ` as of ${i.as_of.slice(0, 10)}` : ""}`;
    case IV_TOOL_NAME:
      return ivToolLabel(i, phase);
    case "falcon_company":
      return `${run ? "Loading" : "Loaded"} ${tickerOf(i)} profile`;
    default:
      if (run) return "Updating the app";
      try {
        return actionLabel(actionFromTool(name, i));
      } catch {
        return run ? `Running ${name}` : `Ran ${name}`;
      }
  }
}

/* ------------------------------------------------------------------ data */

class FalconError extends Error {}

const GRAPH_DIR = [path.join(process.cwd(), "data", "graph"), path.join(process.cwd(), "apps", "web", "data", "graph")].find((d) => fs.existsSync(path.join(d, "_names.json")));

type ShardEdge = { from: string; to: string; category: string; tier: string; disclosedSharePct: number | null; quote: string; form: string; filedAt: string; url: string };
type AllGraph = { n: [string, string, number, string?][]; e: [number, number, number, number][] };

let allGraph: { data: AllGraph; byTicker: Map<string, number> } | null = null;
function wholeGraph() {
  if (!allGraph) {
    let data: AllGraph = { n: [], e: [] };
    try {
      if (GRAPH_DIR) data = JSON.parse(fs.readFileSync(path.join(GRAPH_DIR, "_all.json"), "utf8")) as AllGraph;
    } catch {
      // not built: empty
    }
    allGraph = { data, byTicker: new Map(data.n.map((n, i) => [n[0], i])) };
  }
  return allGraph;
}

const shards = new Map<string, ShardEdge[]>();
function shard(t: string): ShardEdge[] {
  const known = shards.get(t);
  if (known) return known;
  let edges: ShardEdge[] = [];
  try {
    if (GRAPH_DIR && /^[A-Z][A-Z0-9.-]{0,9}$/.test(t)) edges = (JSON.parse(fs.readFileSync(path.join(GRAPH_DIR, `${t}.json`), "utf8")) as { edges: ShardEdge[] }).edges;
  } catch {
    edges = [];
  }
  if (shards.size > 500) shards.clear();
  shards.set(t, edges);
  return edges;
}

const pitShards = new Map<string, PitShardEdge[]>();
/** A ticker's point-in-time links (data/graph/_pit/, lib/workspace/graph-pit.ts); none when not built. */
function pitShard(t: string): PitShardEdge[] {
  const known = pitShards.get(t);
  if (known) return known;
  let edges: PitShardEdge[] = [];
  try {
    if (GRAPH_DIR && /^[A-Z][A-Z0-9.-]{0,9}$/.test(t)) edges = (JSON.parse(fs.readFileSync(path.join(GRAPH_DIR, "_pit", `${t}.json`), "utf8")) as { edges: PitShardEdge[] }).edges;
  } catch {
    edges = [];
  }
  if (pitShards.size > 500) pitShards.clear();
  pitShards.set(t, edges);
  return edges;
}
const pitBuilt = () => !!GRAPH_DIR && fs.existsSync(path.join(GRAPH_DIR, "_pit", "_all.json"));

/** SEC SIC code by ticker (scripts/graph-sic.mjs), bundled into the function at build time. */
const SIC: Record<string, number> = (companySic as { sic: Record<string, number> }).sic ?? {};
function sicOf(t: string): number | null {
  return SIC[t] ?? SIC[t.replace("-", ".")] ?? null;
}

const INVERSE: Record<string, string> = { customer: "supplier", supplier: "customer", competitor: "competitor", partner: "partner" };
const TIER_RANK: Record<string, number> = { critical: 0, important: 1, marginal: 2 };
const clip = (s: string | undefined | null, n: number) => (!s ? "" : s.length > n ? `${s.slice(0, n - 1)}…` : s);

type Neighbour = {
  ticker: string;
  name: string;
  relation: string;
  strength: string;
  sharePct: number | null;
  quote: string;
  form: string;
  filedAt: string;
  url: string;
  first_seen?: string;
  last_seen?: string;
  ended?: string | null;
  seen_in?: string;
};

/**
 * A company's links from its own shard, as neighbours (relation = what the neighbour is to `t`), strongest first.
 * With `asOf`: the point-in-time shard's links known on that date, the first report as evidence.
 */
export function neighbours(t: string, asOf: string | null = null, includeEnded = false): Neighbour[] {
  const g = wholeGraph();
  const out = new Map<string, Neighbour>();
  const pit = pitShard(t);
  const pitKey = (e: { from: string; to: string; category: string }) => `${e.from}|${e.to}|${e.category}`;
  const pitBy = new Map(pit.map((e) => [pitKey(e), e]));
  const list: Array<ShardEdge & Partial<PitShardEdge>> = asOf ? pit.filter((e) => knownAsOf(e, asOf, includeEnded)) : shard(t).map((e) => ({ ...e, ...pickPit(pitBy.get(pitKey(e))) }));
  for (const e of list) {
    const other = e.from === t ? e.to : e.from;
    if (other === t) continue;
    const relation = e.from === t ? e.category : INVERSE[e.category] ?? e.category;
    const prev = out.get(other);
    if (prev && (TIER_RANK[prev.strength] ?? 3) <= (TIER_RANK[e.tier] ?? 3)) continue;
    const i = g.byTicker.get(other);
    out.set(other, {
      ticker: other,
      name: i !== undefined ? g.data.n[i][1] : other,
      relation,
      strength: e.tier,
      sharePct: e.disclosedSharePct ?? null,
      quote: clip(e.quote, 220),
      form: e.form,
      filedAt: e.filedAt,
      url: e.url,
      ...(e.firstSeen ? { first_seen: e.basis === "history" ? e.firstSeen : `${e.firstSeen} (only this report read)`, last_seen: e.lastSeen, ended: e.endedAt ?? null, seen_in: `${e.seenIn} of ${e.checkedIn} annual reports` } : {}),
    });
  }
  return Array.from(out.values()).sort((a, b) => (TIER_RANK[a.strength] ?? 3) - (TIER_RANK[b.strength] ?? 3) || (b.sharePct ?? 0) - (a.sharePct ?? 0));
}

/** The point-in-time fields of a live edge (first, last and ended), when its history is built. */
function pickPit(p: PitShardEdge | undefined): Partial<PitShardEdge> {
  return p ? { firstSeen: p.firstSeen, lastSeen: p.lastSeen, endedAt: p.endedAt, seenIn: p.seenIn, checkedIn: p.checkedIn, basis: p.basis } : {};
}

function graphTool(i: Input) {
  const t = actionTicker(i.ticker);
  const g = wholeGraph();
  const at = g.byTicker.get(t);
  const asOfRaw = typeof i.as_of === "string" && i.as_of.trim() ? i.as_of : null;
  const asOf = asOfRaw ? parseAsOf(asOfRaw) : null;
  if (asOfRaw && !asOf) throw new FalconError("as_of must be a date: YYYY-MM-DD (or YYYY-MM, YYYY).");
  if (asOf && !pitBuilt()) throw new FalconError("Falcon's point-in-time graph is not built here, so links cannot be dated. Say so; do not use today's links for a past date.");
  const includeEnded = asOf ? i.include_ended === true : false;
  let list = neighbours(t, asOf, includeEnded);
  if (asOf) {
    const all = neighbours(t, asOf, true);
    const pit = pitShard(t);
    const history = pit.filter((e) => e.from === t && e.basis === "history").length > 0;
    const later = pit.filter((e) => e.firstSeen > asOf).length;
    const total = list.length;
    if (typeof i.relation === "string") list = list.filter((n) => n.relation === i.relation);
    if (typeof i.strength === "string") list = list.filter((n) => (TIER_RANK[n.strength] ?? 3) <= (TIER_RANK[i.strength as string] ?? 3));
    const limit = Math.min(40, Math.max(1, Number(i.limit) || 20));
    const counts: Record<string, number> = {};
    for (const n of neighbours(t, asOf, includeEnded)) counts[n.relation] = (counts[n.relation] ?? 0) + 1;
    return {
      ticker: t,
      name: at !== undefined ? g.data.n[at][1] : t,
      as_of: asOf,
      source: "Falcon point-in-time filing graph: links stated in annual reports (10-K, 20-F, 40-F and amendments) filed on or before as_of, read with the live graph's own extraction",
      links: total,
      byRelation: counts,
      ...(includeEnded ? {} : { ended_by_then: all.length - total }),
      not_yet_known: later,
      notes: [
        "Each neighbour's quote, form and filedAt are from the FIRST annual report that states the link (first_seen); last_seen is the latest report naming it; ended is when a later annual report stopped naming it.",
        history
          ? `${t}'s own annual reports since 2014 were read. Links stated in other companies' reports are dated by those companies' reports (first_seen marked 'only this report read' when that filer's history is not read yet: then the link is known only from that recent report).`
          : `${t}'s own annual reports before its latest were not read yet: its own links are dated by that latest report only, so before it they are not known. Say so.`,
        "The extraction reads annual reports only (not 10-Qs or 8-Ks) and can miss a link in a given year; first_seen is the earliest annual report where it was found.",
      ],
      neighbours: list.slice(0, limit).map(({ url, ...n }) => ({ ...n, url: clip(url, 160) })),
      shown: Math.min(limit, list.length),
    };
  }
  if (!list.length && at === undefined) throw new FalconError(`${t} is not in Falcon's filing graph (no disclosed links).`);
  const total = list.length;
  if (typeof i.relation === "string") list = list.filter((n) => n.relation === i.relation);
  if (typeof i.strength === "string") list = list.filter((n) => (TIER_RANK[n.strength] ?? 3) <= (TIER_RANK[i.strength as string] ?? 3));
  const limit = Math.min(40, Math.max(1, Number(i.limit) || 20));
  const counts: Record<string, number> = {};
  for (const n of neighbours(t)) counts[n.relation] = (counts[n.relation] ?? 0) + 1;
  return {
    ticker: t,
    name: at !== undefined ? g.data.n[at][1] : t,
    sector: at !== undefined ? g.data.n[at][3] || null : null,
    source: "Falcon filing graph (relationships disclosed in SEC filings: 10-K, 10-Q, 8-K)",
    links: total,
    byRelation: counts,
    neighbours: list.slice(0, limit).map(({ url, ...n }) => ({ ...n, url: clip(url, 160) })),
    shown: Math.min(limit, list.length),
  };
}

/**
 * Each neighbour's scored record: Falcon's own earlier news claims and
 * hypotheses on the link from this company to the neighbour, scored after
 * their 5-session window (public.news_link_stats, the engine's news-score
 * job). Point in time: with as_of only scores completed before that day;
 * otherwise before now. A separate measure from the filing evidence; null
 * when the link has no scored event. Never throws: on a read error the
 * records are left out with a note.
 */
async function withScoredRecords<T extends { ticker: string; as_of?: string | null; neighbours: { ticker: string; relation: string }[]; notes?: string[] }>(r: T): Promise<T> {
  const asOf = r.as_of ? `${r.as_of}T00:00:00Z` : new Date().toISOString();
  const note = "scored_record: Falcon's own earlier news claims and hypotheses on this link (a story at this company, the neighbour in the stated relation), each scored after a 5-session window as the neighbour's return minus its SPDR sector ETF; n independent events, hit_rate, wilson_lower_95 (Wilson 95% lower bound), mean_abnormal and mean_aligned (abnormal times the claimed sign), status measured at n >= 10; only scores completed before as_of (or now). Null: no scored event yet. Report n with any rate; never call an unmeasured record evidence.";
  try {
    const { data, error } = await getSupabaseAdmin().rpc("news_link_stats", { as_of: asOf, p_primary: dottedTicker(r.ticker) });
    if (error) throw error;
    const by = new Map(((data ?? []) as { link_id: string; n: number; hit_rate: number | null; wilson_lower: number | null; mean_abnormal: number | null; mean_aligned: number | null; status: string }[]).map((x) => [x.link_id, x]));
    const round = (x: number | null) => (x === null ? null : Math.round(x * 10_000) / 10_000);
    return {
      ...r,
      notes: [...(r.notes ?? []), note],
      neighbours: r.neighbours.map((n) => {
        const x = by.get(linkIdOf(r.ticker, n.ticker, n.relation));
        return { ...n, scored_record: x ? { n: x.n, hit_rate: round(x.hit_rate), wilson_lower_95: round(x.wilson_lower), mean_abnormal: round(x.mean_abnormal), mean_aligned: round(x.mean_aligned), status: x.status } : null };
      }),
    };
  } catch {
    return { ...r, notes: [...(r.notes ?? []), "Scored records (Falcon's own past news claims on these links) could not be read just now; say so if asked about them."] };
  }
}

/** Sizes per ticker, read on the server by user id (lib/portfolio-store.ts portfolioForAi): whole percents only. */
export type Weights = ReadonlyMap<string, PortfolioWeight>;

/** `weightPct` and `unrealisedPct` for a held ticker, when the member's sizes are stored; nothing otherwise. */
function sizeOf(weights: Weights | undefined, t: string): { weightPct?: number | null; unrealisedPct?: number | null } {
  const w = weights?.get(t) ?? weights?.get(t.replace("-", "."));
  return w ? { weightPct: w.weightPct, unrealisedPct: w.unrealisedPct } : {};
}

/* ------------------------------------------------------------------ company */

async function companyTool(i: Input, app: AppContext | null, weights?: Weights) {
  const t = actionTicker(i.ticker);
  const g = wholeGraph();
  const at = g.byTicker.get(t);
  const near = neighbours(t);
  const code = sicOf(t);
  if (at === undefined && code === null) throw new FalconError(`Falcon has no profile for ${t}. Check the symbol.`);
  return {
    ticker: t,
    name: at !== undefined ? g.data.n[at][1] : null,
    sector: at !== undefined ? g.data.n[at][3] || null : null,
    sic: code,
    graphLinks: near.length,
    topNeighbours: near.slice(0, 6).map((n) => `${n.ticker} (${n.relation}, ${n.strength})`),
    inPortfolio: (app?.focus?.includes(t) ?? false) || weights?.has(t) === true,
    ...sizeOf(weights, t),
  };
}

/* ------------------------------------------------------------------ run */

/**
 * Runs a falcon_* data tool or an app action. `app` is the request's app context (the portfolio);
 * `admin` is whether the request carries a valid founder admin session (OPTIONS_DISPLAY=admin).
 * `signal` and `timeoutMs` bound falcon_options (lib/desk/tools/iv.ts), which may buy one options snapshot;
 * `onProgress` reports a history pull's points as they load.
 */
export async function runFalconTool(
  name: string,
  input: unknown,
  opts: { app?: AppContext | null; weights?: Weights; admin?: boolean; signal?: AbortSignal; timeoutMs?: number; onProgress?: (p: ToolProgress) => void } = {},
): Promise<FalconOutcome> {
  const admin = opts.admin === true;
  const started = Date.now();
  const i = (input && typeof input === "object" && !Array.isArray(input) ? input : {}) as Input;
  const label = falconToolLabel(name, i, "done");
  const ok = (content: unknown, action?: AppAction): FalconOutcome => ({ name, ok: true, content: JSON.stringify(content), label, ms: Date.now() - started, ...(action ? { action } : {}) });
  try {
    if (isAppActionTool(name)) {
      const action = actionFromTool(name, i);
      return ok({ done: true, inApp: actionLabel(action), note: "Done in the member's Falcon app; they can see it now. Mention it in a few words, do not repeat it." }, action);
    }
    switch (name) {
      case "falcon_graph":
        return ok(await withScoredRecords(graphTool(i)));
      case IV_TOOL_NAME:
        return ok(await ivTool(i, { admin, signal: opts.signal, timeoutMs: opts.timeoutMs, onProgress: opts.onProgress }));
      case "falcon_company":
        return ok(await companyTool(i, opts.app ?? null, opts.weights));
      default:
        throw new FalconError(`Unknown tool "${name}".`);
    }
  } catch (err) {
    if (err instanceof ToolPending) return { name, ok: false, content: JSON.stringify({ error: err.message }), label, ms: Date.now() - started, pending: err.progress };
    const known = err instanceof FalconError || err instanceof ActionInputError || err instanceof ToolError;
    if (!known) console.error("[desk/falcon]", JSON.stringify({ tool: name, error: err instanceof Error ? err.message : String(err) }));
    const message = known ? (err as Error).message : "Falcon's data is unavailable right now. Answer without it and say so.";
    return { name, ok: false, content: JSON.stringify({ error: message }), label, ms: Date.now() - started };
  }
}
