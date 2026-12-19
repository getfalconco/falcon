/**
 * Server side of Falcon's first message (./shared.ts): loads what the
 * candidates read (./candidates.ts), makes the one Sonnet call that picks
 * and writes them (./write.ts) and logs its cost.
 *
 *   graph     packages/engine/data/graph-pit.json (bundled, as the Today
 *             brief and news processing read it)
 *   prices    Yahoo daily closes, the past year (lib/portfolio-history.ts
 *             historyBars), for the holdings, SPY, the BIST 100, gold and
 *             USD/TRY
 *   calendar  lib/calendar/server.ts loadCalendar for the holdings, next 14
 *             days (expected moves only where OPTIONS_DISPLAY allows them)
 *   news      public.news_processing done in the last 7 days whose primary is
 *             a holding, with the latest public.news_classifications impact
 *             and the public.news_items link; public.news_filings
 *
 * Each source that cannot be read is left out and named in `notes`; the
 * candidates that need it are simply not made. Server only.
 */

import pg from "pg";
import pitGraph from "../../../../packages/engine/data/graph-pit.json";
import { anthropicModel, type ModelClient } from "../../../../packages/engine/src/fund/llm.ts";
import { agentById, MODEL_SONNET, type AgentSpec } from "../../../../packages/engine/src/fund/roster.ts";
import type { MarketEvent } from "../../../../packages/engine/src/calendar/events.ts";
import type { PitEdge } from "../news/process/links";
import { FIRST_FINISHED, NEWEST_DONE } from "../news/process/current";
import { historyBars } from "../portfolio-history";
import { expectedMoveDetails, loadCalendar } from "../calendar/server";
import { loadEarningsMoveCard } from "../earnings-move-server";
import { canSeeOptions, optionsDisplayMode } from "../sightings-options";
import type { SetupBrief } from "../office-setup/shared";
import { BENCH_SYMBOLS, EVENT_DAYS, FX_SYMBOL, NEWS_DAYS, computeCandidates, lookSetupOf, questionFor, quoteSymbol, weighted, type CandidateInputs, type FilingInput, type LookSetup, type PriceSeries, type StoryInput } from "./candidates";
import { MAX_OFFERED, SCHEMA, SYSTEM, firstLookOf, parseWritten, settingsLines, userPrompt, type Written } from "./write";
import type { FirstLook } from "./shared";

const EDGES = (pitGraph as unknown as { edges: PitEdge[] }).edges;
const DAY_MS = 86_400_000;
const LOAD_MS = 12_000;

/**
 * The writer: Investor Relations' agent (Sonnet, the fund's member-facing
 * writer) at low effort with a small output budget, one call per member.
 */
export const WRITER: AgentSpec = { ...(agentById("clara-bennett") as AgentSpec), model: MODEL_SONNET, effort: "low", maxTokens: 6000 };

let pool: pg.Pool | null = null;
function db(): pg.Pool | null {
  const url = process.env.DATABASE_URL;
  if (!url) return null;
  if (!pool) {
    const local = /@(localhost|127\.0\.0\.1)(:|\/)/.test(url);
    pool = new pg.Pool({ connectionString: url, ssl: local ? false : { rejectUnauthorized: false }, max: 2, idleTimeoutMillis: 10_000, connectionTimeoutMillis: 8_000, statement_timeout: 10_000 });
    pool.on("error", () => undefined);
  }
  return pool;
}

const msg = (err: unknown) => (err instanceof Error ? err.message : String(err)).replace(/postgres(ql)?:\/\/\S+/g, "postgres://***").slice(0, 160);
const fin = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

async function loadStories(p: pg.Pool, tickers: string[], nowMs: number): Promise<StoryInput[]> {
  const res = await p.query(
    `select p.story_id, ${FIRST_FINISHED("p")} as finished_at, p.result->'story'->>'headline' as headline, p.result->'story'->>'primary' as primary_ticker,
            p.result->'story'->>'eventAt' as event_at, p.result->>'eventType' as event_type, p.result->'brief'->>'whatIsNew' as what_is_new,
            p.result->'market'->'moves' as moves, c.impact, n.url, n.source
       from public.news_processing p
       left join lateral (select impact from public.news_classifications c where c.story_id = p.story_id order by c.created_at desc limit 1) c on true
       left join public.news_items n on p.story_id = 'news:' || n.id::text
      where p.status = 'done' and ${NEWEST_DONE("p")} and ${FIRST_FINISHED("p")} between $1 and $2 and p.result->'story'->>'primary' = any($3::text[])
      order by p.finished_at desc limit 200`,
    [new Date(nowMs - NEWS_DAYS * DAY_MS).toISOString(), new Date(nowMs).toISOString(), tickers],
  );
  return res.rows.flatMap((r): StoryInput[] => {
    const ticker = String(r.primary_ticker ?? "");
    const headline = String(r.headline ?? "").trim();
    if (!ticker || !headline) return [];
    const moves = Array.isArray(r.moves) ? (r.moves as { ticker?: string; abnormalReturn?: number; status?: string }[]) : [];
    const own = moves.find((m) => m.ticker === ticker && m.status === "ok");
    const atMs = Date.parse(r.event_at ?? "") || new Date(r.finished_at).getTime();
    const impact = ["high", "mid", "low", "none"].includes(r.impact) ? (r.impact as StoryInput["impact"]) : null;
    return [{ storyId: String(r.story_id), ticker, headline, url: r.url ?? null, publisher: r.source || null, eventType: String(r.event_type ?? "other"), impact, whatIsNew: r.what_is_new ?? null, abnormal: fin(own?.abnormalReturn), atMs }];
  });
}

async function loadFilings(p: pg.Pool, tickers: string[], nowMs: number): Promise<FilingInput[]> {
  const res = await p.query(
    `select symbols, form, items, headline, url, published_at from public.news_filings
      where symbols && $1::text[] and published_at >= $2 order by published_at desc limit 100`,
    [tickers, new Date(nowMs - NEWS_DAYS * DAY_MS).toISOString()],
  );
  const want = new Set(tickers);
  return res.rows.flatMap((r) =>
    (r.symbols as string[])
      .filter((s) => want.has(s))
      .slice(0, 1)
      .map((ticker) => ({ ticker, form: String(r.form), items: (r.items as string[]) ?? [], headline: String(r.headline ?? ""), url: String(r.url), publishedMs: new Date(r.published_at).getTime() })),
  );
}

/**
 * Falcon's expected move on held earnings, where the ticker page's earnings
 * card shows one for that very report (calendar/server.ts does the same for
 * the whole calendar; here only the member's names are asked). Options-derived
 * figures only where OPTIONS_DISPLAY allows them.
 */
async function withExpectedMoves(events: MarketEvent[], nowMs: number, signal: AbortSignal, notes: string[]): Promise<MarketEvent[]> {
  if (!canSeeOptions(optionsDisplayMode(), false)) return events;
  await Promise.all(
    events
      .filter((e) => e.type === "earnings" && e.status === "confirmed")
      .slice(0, 6)
      .map(async (e) => {
        try {
          const r = await loadEarningsMoveCard(e.ticker!, nowMs, signal);
          if (r.card && r.card.date === e.date) e.details = { ...e.details, expectedMove: expectedMoveDetails(r.card) };
        } catch (err) {
          notes.push(`${e.ticker} expected move: ${msg(err)}`);
        }
      }),
  );
  return events;
}

/** Everything the candidates read, each source on its own (a failed one is noted and left empty). */
export async function loadInputs(brief: SetupBrief, setup: LookSetup, nowMs: number): Promise<{ inputs: CandidateInputs; notes: string[] }> {
  const notes: string[] = [];
  const rows = weighted(brief);
  const tickers = [...new Set(rows.filter((r) => r.ticker && r.kind !== "option").map((r) => r.ticker!.toUpperCase()))];
  const symbols = [...new Set([...rows.filter((r) => ["stock", "adr", "etf", "fund"].includes(r.kind)).map(quoteSymbol), ...BENCH_SYMBOLS, FX_SYMBOL])];
  const p = db();
  const signal = AbortSignal.timeout(LOAD_MS);
  const today = new Date(nowMs).toISOString().slice(0, 10);
  const last = new Date(nowMs + EVENT_DAYS * DAY_MS).toISOString().slice(0, 10);
  const [series, events, stories, filings] = await Promise.all([
    historyBars(symbols, { range: "1y", interval: "1d", freshMs: 30 * 60_000 }).catch((e) => {
      notes.push(`prices: ${msg(e)}`);
      return {} as Record<string, PriceSeries>;
    }),
    tickers.length
      ? loadCalendar({ from: today, to: last, types: ["earnings", "index", "lockup", "fda"], tickers, weeklies: false, scope: "default", expectedMoves: false, nowMs, signal })
          .then((r) => withExpectedMoves(r.events.filter((e) => e.ticker && tickers.includes(e.ticker.toUpperCase())), nowMs, signal, notes))
          .catch((e) => {
            notes.push(`calendar: ${msg(e)}`);
            return [] as MarketEvent[];
          })
      : Promise.resolve([] as MarketEvent[]),
    p && tickers.length
      ? loadStories(p, tickers, nowMs).catch((e) => {
          notes.push(`news: ${msg(e)}`);
          return [] as StoryInput[];
        })
      : Promise.resolve([] as StoryInput[]),
    p && tickers.length
      ? loadFilings(p, tickers, nowMs).catch((e) => {
          notes.push(`filings: ${msg(e)}`);
          return [] as FilingInput[];
        })
      : Promise.resolve([] as FilingInput[]),
  ]);
  if (!p) notes.push("news and filings: DATABASE_URL is not set");
  return { inputs: { brief, setup, nowMs, edges: EDGES, series, events, stories, filings }, notes };
}

export type LookRun = { look: FirstLook; notes: string[]; offered: number; usage: { inputTokens: number; outputTokens: number; thinkingTokens: number } | null };

/**
 * The whole first look: inputs, candidates, then (with notable candidates
 * and a model) the one call. `model` null: code's wording, no call (the
 * preview's sample run, tests).
 */
export async function runFirstLook(x: { brief: SetupBrief; rawSetup: unknown; nowMs: number; model: ModelClient | null; log?: (line: string) => void }): Promise<LookRun> {
  const setup = lookSetupOf(x.rawSetup);
  const { inputs, notes } = await loadInputs(x.brief, setup, x.nowMs);
  const candidates = computeCandidates(inputs);
  const offered = candidates.filter((c) => c.notable).slice(0, MAX_OFFERED);
  const question = questionFor(x.brief);
  let written: Written[] | null = null;
  let model: string | null = null;
  let costUsd = 0;
  let usage: LookRun["usage"] = null;
  if (offered.length && x.model) {
    const started = Date.now();
    try {
      const a = await x.model.call({ agent: WRITER, system: SYSTEM, user: userPrompt(offered, settingsLines(x.rawSetup, setup)), schema: SCHEMA as unknown as Record<string, unknown>, mock: () => ({ findings: [] }) });
      model = a.model;
      costUsd = a.usage.costUsd;
      usage = { inputTokens: a.usage.inputTokens, outputTokens: a.usage.outputTokens, thinkingTokens: a.usage.thinkingTokens };
      written = parseWritten(a.json);
      // An answer that could not be read falls back to code's wording.
      if (a.json === undefined) {
        notes.push(`model answer unreadable (stop: ${a.stopReason})`);
        written = null;
      }
      x.log?.(JSON.stringify({ model, stop: a.stopReason, costUsd, ...usage, offered: offered.length, written: written?.length ?? null, ms: Date.now() - started }));
    } catch (e) {
      notes.push(`model call failed: ${msg(e)}`);
      x.log?.(JSON.stringify({ model: WRITER.model, failed: msg(e), offered: offered.length, ms: Date.now() - started }));
    }
  }
  const look = firstLookOf({ candidates, written, model, costUsd, question, morningNote: setup.morningNote, nowMs: x.nowMs });
  return { look, notes, offered: offered.length, usage };
}

export function sonnet(apiKey: string): ModelClient {
  return anthropicModel(apiKey);
}
