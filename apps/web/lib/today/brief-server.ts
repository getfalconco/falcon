/**
 * The Today brief's server side (./brief.ts is the pure part):
 *
 *   loadBriefInputs   the index quotes (Yahoo), the processed stories of the
 *                     window (public.news_processing, with the latest
 *                     classification's impact), the related companies of the
 *                     top stories (related.ts, the processing's own source)
 *                     with their moves, the market wrap headlines since the
 *                     last close (news_items, for a large move's driver) and
 *                     the calendar ahead
 *                     (lib/calendar/server.ts loadCalendar: earnings with
 *                     Falcon's expected and the options-implied move, macro
 *                     releases, lock-ups, index changes). `replay` reads the
 *                     same sources as of a past instant (Yahoo charts instead
 *                     of quotes; stories processed by then), for examples.
 *   runBriefJob       facts, then the model only when the signature (the
 *                     market version and the shared top stories) differs from
 *                     the latest stored brief, then one immutable row in
 *                     public.today_briefs (migration 20261215_today_briefs.sql)
 *                     with its facts, the model's raw answer and the problems.
 *                     Its engine CLI (today-brief) was removed on 2026-12-22;
 *                     never on a page load.
 *   servedBrief       what GET /api/today/brief returns: the latest stored
 *                     brief, or, while the table is missing or the job has not
 *                     run for a while, the code template built here (no model
 *                     call), kept in memory for TEMPLATE_TTL_MS.
 *
 * Server only.
 */

import type Anthropic from "@anthropic-ai/sdk";
import type pg from "pg";
import { addDays, isNyseSession, sessionCloseMs } from "../../../../packages/engine/src/study/abnormal.ts";
import { sp500 } from "../../../../packages/engine/src/calendar/scope.ts";
import { loadCalendar } from "../calendar/server";
import { yahooChart, yahooQuotes } from "../desk/tools/yahoo";
import { canSeeOptions, optionsDisplayMode } from "../sightings-options";
import { tnxScale } from "../workspace/market-strip";
import {
  BRIEF_PROMPT_VERSION,
  BRIEF_SCHEMA,
  BRIEF_SYSTEM,
  DRIVER_MIN_MOVE,
  INDEX_SYMBOL,
  CANDIDATES,
  assembleBrief,
  briefSignature,
  buildFacts,
  groupStories,
  rankStories,
  sharedEligible,
  modelFacts,
  type Brief,
  type BriefFacts,
  type BriefInputs,
  type CalendarEntry,
  type IndexKey,
  type MacroRelease,
  type MarketInput,
  type ModelOutput,
  type ProcessedStory,
  type RelatedMove,
  type Returns,
  type WrapHeadline,
} from "./brief.ts";
import { lastCloseBefore, mondayOf, nyDateOf, resolveEdition, tradedSince, type EditionInfo } from "./market-session.ts";
import { dotted, type PitEdge } from "../news/process/links.ts";
import { relatedAsOf } from "../news/process/related.ts";
import { etfOf } from "../news/process/sector-etf.ts";
import { FIRST_FINISHED, NEWEST_DONE } from "../news/process/current.ts";
import type { IssuerInfo } from "../../../../packages/engine/src/news/issuer.ts";
import pitGraph from "../../../../packages/engine/data/graph-pit.json";

/** Short writing with placeholders: the repo's small model for titles and the origin check. */
export const BRIEF_MODEL = "claude-haiku-5-5";
/** Claude Haiku 5.5 list prices, US dollars per million tokens (prompts under 100K tokens). */
export const BRIEF_PRICE = { input: 0.1, output: 0.5 } as const;
/** A stored brief older than this is not served (the job stopped); the template is. */
export const STORED_MAX_AGE_MS = 20 * 3_600_000;
export const TEMPLATE_TTL_MS = 5 * 60_000;

const msg = (err: unknown) => (err instanceof Error ? err.message : String(err)).replace(/postgres(ql)?:\/\/\S+/g, "postgres://***").slice(0, 200);

/* ------------------------------------------------------------------ market */

const SYMBOLS: Record<IndexKey | "tnx" | "vix", string> = { ...INDEX_SYMBOL, tnx: "^TNX", vix: "^VIX" };
const fin = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

function sessionBefore(ymd: string): string {
  let d = addDays(ymd, -1);
  while (!isNyseSession(d)) d = addDays(d, -1);
  return d;
}

/** Daily closes by New York date (a 3-month chart). */
async function dailyCloses(symbol: string, signal?: AbortSignal): Promise<Map<string, number>> {
  const c = await yahooChart(symbol, "3mo", "1d", signal);
  const out = new Map<string, number>();
  const ts = c?.timestamp ?? [];
  const close = c?.indicators?.quote?.[0]?.close ?? [];
  ts.forEach((s, i) => {
    const v = close[i];
    if (typeof v === "number" && Number.isFinite(v)) out.set(nyDateOf(s * 1000), v);
  });
  return out;
}

/** The last completed 5-minute bar at or before an instant (a 5-day chart). */
async function intradayAt(symbol: string, atMs: number, signal?: AbortSignal): Promise<{ price: number; timeMs: number } | null> {
  const c = await yahooChart(symbol, "5d", "5m", signal);
  const ts = c?.timestamp ?? [];
  const close = c?.indicators?.quote?.[0]?.close ?? [];
  let best: { price: number; timeMs: number } | null = null;
  ts.forEach((s, i) => {
    const end = (s + 300) * 1000;
    const v = close[i];
    if (end <= atMs && typeof v === "number" && Number.isFinite(v)) best = { price: v, timeMs: end };
  });
  return best;
}

type Level = { level: number; base: number; timeMs: number };

/** Each symbol's level and the close it is compared with, per edition and mode. */
async function levels(edition: EditionInfo, nowMs: number, mode: "live" | "replay", signal?: AbortSignal): Promise<{ basis: MarketInput["basis"]; rows: Partial<Record<keyof typeof SYMBOLS, Level>> }> {
  const keys = Object.keys(SYMBOLS) as (keyof typeof SYMBOLS)[];
  const rows: Partial<Record<keyof typeof SYMBOLS, Level>> = {};
  const weekly = edition.edition === "weekend" || edition.edition === "holiday";
  const basis: MarketInput["basis"] = weekly ? "week" : edition.edition === "premarket" ? "previous_close" : edition.edition === "open" ? "live" : "close";

  if (mode === "live" && !weekly) {
    const quotes = await yahooQuotes(keys.map((k) => SYMBOLS[k]), signal);
    for (const k of keys) {
      const q = quotes.find((r) => String(r.symbol).toUpperCase() === SYMBOLS[k]);
      const price = fin(q?.regularMarketPrice);
      const prev = fin(q?.regularMarketPreviousClose);
      const time = fin(q?.regularMarketTime);
      if (price === null || prev === null || price <= 0 || prev <= 0) continue;
      rows[k] = { level: price, base: prev, timeMs: time === null ? nowMs : time * 1000 };
    }
    return { basis, rows };
  }

  await Promise.all(
    keys.map(async (k) => {
      try {
        const closes = await dailyCloses(SYMBOLS[k], signal);
        let level: number | undefined;
        let base: number | undefined;
        let timeMs: number;
        if (weekly) {
          level = closes.get(edition.session);
          base = closes.get(edition.prevSession);
          timeMs = sessionCloseMs(edition.session);
        } else if (edition.edition === "premarket") {
          level = closes.get(edition.prevSession);
          base = closes.get(sessionBefore(edition.prevSession));
          timeMs = sessionCloseMs(edition.prevSession);
        } else if (edition.edition === "open") {
          const bar = await intradayAt(SYMBOLS[k], nowMs, signal);
          level = bar?.price;
          base = closes.get(edition.prevSession);
          timeMs = bar?.timeMs ?? nowMs;
        } else {
          level = closes.get(edition.today);
          base = closes.get(edition.prevSession);
          timeMs = sessionCloseMs(edition.today);
        }
        if (level && base) rows[k] = { level, base, timeMs };
      } catch {
        // left out; the line names what it has
      }
    }),
  );
  return { basis, rows };
}

/** The market line's input, or null when Yahoo gave nothing. */
export async function loadMarket(edition: EditionInfo, nowMs: number, mode: "live" | "replay", signal?: AbortSignal): Promise<MarketInput | null> {
  const { basis, rows } = await levels(edition, nowMs, mode, signal);
  const indexes: MarketInput["indexes"] = {};
  for (const k of ["spx", "ndx", "rut"] as const) {
    const r = rows[k];
    if (r) indexes[k] = { level: r.level, changePct: (r.level / r.base - 1) * 100 };
  }
  const tnx = rows.tnx;
  const tenYear = tnx ? { level: tnx.level / tnxScale(tnx.level), changeBp: ((tnx.level - tnx.base) / tnxScale(tnx.level)) * 100 } : null;
  const vix = rows.vix ? { level: rows.vix.level, change: rows.vix.level - rows.vix.base } : null;
  const times = Object.values(rows).map((r) => r!.timeMs);
  if (!times.length) return null;
  return { basis, asOfMs: Math.max(...times), indexes, tenYear, vix, source: mode === "live" && basis !== "week" ? "Yahoo Finance quote" : "Yahoo Finance chart" };
}

/* ------------------------------------------------------------------ stories */

type StoryRow = {
  story_id: string;
  finished_at: Date;
  story: { headline?: string; primary?: string | null; eventAt?: string; publishedAt?: string } | null;
  event_type: string | null;
  what_is_new: string | null;
  verdict: string | null;
  follow_up: { storyId?: string | null; at?: string } | null;
  measured_from: string | null;
  sessions: number | null;
  moves: { ticker?: string; etf?: string | null; abnormalReturn?: number | null; stockReturn?: number | null; etfReturn?: number | null; status?: string }[] | null;
  affected: { ticker?: string; name?: string | null; link?: string; role?: string; direction?: string; history?: { status?: string } | null; scored?: { status?: string } | null }[] | null;
  impact: string | null;
  facts: { kind?: string; label?: string; value?: string; status?: string }[] | null;
  consensus: { epsActual?: number | null; epsEstimate?: number | null } | null;
};

/** Facts the brief may state: verified by the citation check (the number or the quote is in the source). */
const MAX_FACTS = 24;

/** A news_processing row as the brief reads it. Pure. */
export function storyOfRow(r: StoryRow): ProcessedStory | null {
  const s = r.story ?? {};
  const eventAtMs = Date.parse(r.measured_from ?? s.eventAt ?? s.publishedAt ?? "");
  if (!Number.isFinite(eventAtMs)) return null;
  const moves: Record<string, number> = {};
  const returns: Record<string, Returns> = {};
  for (const m of r.moves ?? []) {
    if (!m.ticker || m.status !== "ok") continue;
    if (typeof m.abnormalReturn === "number" && Number.isFinite(m.abnormalReturn)) moves[m.ticker] = m.abnormalReturn;
    const stock = fin(m.stockReturn);
    const etf = fin(m.etfReturn);
    if (stock !== null && etf !== null) returns[m.ticker] = { stock, etf };
  }
  const affected = r.affected ?? [];
  const primary = s.primary ?? affected.find((a) => a.link === "primary")?.ticker ?? null;
  const fu = r.follow_up && typeof r.follow_up === "object" && r.follow_up.at ? { storyId: r.follow_up.storyId ?? null, atMs: Date.parse(r.follow_up.at) } : null;
  const impact = r.impact === "high" || r.impact === "mid" || r.impact === "low" || r.impact === "none" ? r.impact : null;
  return {
    storyId: r.story_id,
    finishedAtMs: new Date(r.finished_at).getTime(),
    eventAtMs,
    headline: s.headline ?? "",
    primary,
    primaryName: affected.find((a) => a.link === "primary")?.name ?? null,
    eventType: r.event_type ?? "other",
    whatIsNew: r.what_is_new,
    verdict: r.verdict ?? "no_expectation",
    followUp: fu && Number.isFinite(fu.atMs) ? fu : null,
    sessionsSinceNews: typeof r.sessions === "number" ? r.sessions : null,
    moves,
    returns,
    etf: (primary && (r.moves ?? []).find((m) => m.ticker === primary)?.etf) || null,
    affected: affected
      .filter((a) => a.link !== "primary" && a.ticker && a.ticker !== primary)
      .map((a) => ({ ticker: a.ticker!, role: a.role ?? "other", direction: a.direction ?? "unclear", measured: a.history?.status === "measured" || a.scored?.status === "measured", name: a.name ?? null, link: a.link })),
    impact,
    facts: (Array.isArray(r.facts) ? r.facts : [])
      .filter((f) => f && f.status === "verified" && typeof f.label === "string" && typeof f.value === "string")
      .slice(0, MAX_FACTS)
      .map((f) => ({ kind: f.kind === "text" ? ("text" as const) : ("number" as const), label: f.label!, value: f.value! })),
    consensus: r.consensus && typeof r.consensus === "object" ? { epsActual: fin(r.consensus.epsActual), epsEstimate: fin(r.consensus.epsEstimate) } : null,
  };
}

/** Processed stories finished in [fromMs, nowMs] (an event in the window is processed after it). */
export async function loadStories(pool: pg.Pool, fromMs: number, nowMs: number): Promise<ProcessedStory[]> {
  const res = await pool.query<StoryRow>(
    `select p.story_id, ${FIRST_FINISHED("p")} as finished_at,
            p.result->'story' as story, p.result->>'eventType' as event_type,
            p.result->'brief'->>'whatIsNew' as what_is_new, p.result->'surprise'->>'verdict' as verdict,
            case when jsonb_typeof(p.result->'followUp') = 'object' then p.result->'followUp' end as follow_up,
            p.result->'market'->>'measuredFrom' as measured_from,
            case when jsonb_typeof(p.result->'market'->'sessionsSinceNews') = 'number' then (p.result->'market'->>'sessionsSinceNews')::int end as sessions,
            p.result->'market'->'moves' as moves, p.result->'affected' as affected, c.impact,
            p.result->'facts' as facts, p.result->'expectations'->'consensus' as consensus
       from public.news_processing p
       left join lateral (select impact from public.news_classifications c where c.story_id = p.story_id order by c.created_at desc limit 1) c on true
      where p.status = 'done' and ${NEWEST_DONE("p")} and ${FIRST_FINISHED("p")} between $1 and $2`,
    [new Date(fromMs).toISOString(), new Date(nowMs).toISOString()],
  );
  return res.rows.map(storyOfRow).filter((s): s is ProcessedStory => !!s);
}

/* ------------------------------------------------------------------ reactions now */

/** Stories whose reaction is measured again per run (most recent high impact first). */
export const MAX_REACTIONS = 30;
/** Stories whose related companies are measured (the top of the ranking: the shown ones and the reader's promotions). */
export const RELATED_STORIES = CANDIDATES + 2;
/** Related companies measured per story (related.ts' order: graph links, value chain, then industry peers). */
export const RELATED_PER_STORY = 12;

type MoveAsk = { key: string; ticker: string; etf: string; ref: string };
/** A Yahoo symbol: BRK-B for BRK.B. */
const ySym = (t: string) => t.toUpperCase().replace(/\./g, "-");

/**
 * Each ask's own return and its ETF's from the close of `ref` (the last
 * close before the event) to now (open), today's close (after the close) or
 * the week's last close. Live: one quote call when the reference is the
 * previous session; charts otherwise, unless `charts` is false (then the ask
 * is left out). A symbol Yahoo does not price is left out.
 */
async function measureMoves(asks: readonly MoveAsk[], edition: EditionInfo, nowMs: number, mode: "live" | "replay", opts: { charts: boolean; signal?: AbortSignal }): Promise<Map<string, Returns>> {
  const out = new Map<string, Returns>();
  if (!asks.length || edition.edition === "premarket") return out;
  const symbols = [...new Set(asks.flatMap((a) => [ySym(a.ticker), ySym(a.etf)]))];
  const liveOpen = mode === "live" && (edition.edition === "open" || edition.edition === "afterclose");
  // Quotes: the price now and the previous close (the reference of overnight and today's news).
  const quote = new Map<string, { price: number; prev: number }>();
  if (liveOpen) {
    for (let i = 0; i < symbols.length; i += 150) {
      const rows = await yahooQuotes(symbols.slice(i, i + 150), opts.signal).catch(() => []);
      for (const r of rows) {
        const price = fin(r.regularMarketPrice);
        const prev = fin(r.regularMarketPreviousClose);
        if (price && prev) quote.set(String(r.symbol).toUpperCase(), { price, prev });
      }
    }
  }
  // Charts for the rest: daily closes (references, closes) and, replaying the open, the 5-minute bar.
  const closes = new Map<string, Map<string, number>>();
  const bars = new Map<string, number | null>();
  const chartSyms = opts.charts ? [...new Set(asks.filter((a) => !liveOpen || a.ref !== edition.prevSession).flatMap((a) => [ySym(a.ticker), ySym(a.etf)]))] : [];
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(6, chartSyms.length) }, async () => {
      while (i < chartSyms.length) {
        const sym = chartSyms[i++]!;
        closes.set(sym, await dailyCloses(sym, opts.signal).catch(() => new Map()));
        if (mode === "replay" && edition.edition === "open") bars.set(sym, (await intradayAt(sym, nowMs, opts.signal).catch(() => null))?.price ?? null);
      }
    }),
  );
  const endDate = edition.edition === "open" ? null : edition.session;
  const priceOf = (sym: string, ref: string): { end: number; ref: number } | null => {
    const q = quote.get(sym);
    if (q && ref === edition.prevSession) return { end: q.price, ref: q.prev };
    const c = closes.get(sym);
    const r = c?.get(ref);
    const e = endDate ? c?.get(endDate) : mode === "replay" ? bars.get(sym) : q?.price;
    return r && e ? { end: e, ref: r } : null;
  };
  for (const a of asks) {
    const s = priceOf(ySym(a.ticker), a.ref);
    const e = priceOf(ySym(a.etf), a.ref);
    if (s && e) out.set(a.key, { stock: s.end / s.ref - 1, etf: e.end / e.ref - 1 });
  }
  return out;
}

/**
 * The primary's move and its sector ETF's (the analysis' own benchmark) from
 * the last close before the event to now (open), today's close (after the
 * close) or the week's last close, for the shared universe's stories of the
 * window that have traded since. Keyed by story id: `abnormal` (stock minus
 * ETF) and `returns` (each on its own).
 */
export async function measureReactions(stories: readonly ProcessedStory[], edition: EditionInfo, nowMs: number, mode: "live" | "replay", universe: ReadonlySet<string>, signal?: AbortSignal): Promise<{ abnormal: Record<string, number>; returns: Record<string, Returns> }> {
  const abnormal: Record<string, number> = {};
  const returns: Record<string, Returns> = {};
  if (edition.edition === "premarket") return { abnormal, returns };
  const eligible = sharedEligible(universe);
  const reps = groupStories(stories, { fromMs: edition.storiesFromMs, nowMs })
    .map((g) => ({ rep: g.rep, high: g.members.some((m) => m.impact === "high") }))
    .filter(({ rep }) => eligible(rep) && rep.primary && rep.etf && tradedSince(rep.eventAtMs, nowMs))
    .sort((a, b) => Number(b.high) - Number(a.high) || b.rep.eventAtMs - a.rep.eventAtMs)
    .slice(0, MAX_REACTIONS)
    .map((x) => x.rep);
  const got = await measureMoves(
    reps.map((r) => ({ key: r.storyId, ticker: r.primary!, etf: r.etf!, ref: lastCloseBefore(r.eventAtMs) })),
    edition,
    nowMs,
    mode,
    { charts: true, signal },
  );
  for (const [k, v] of got) {
    returns[k] = v;
    abnormal[k] = v.stock - v.etf;
  }
  return { abnormal, returns };
}

const PIT_EDGES = (pitGraph as unknown as { edges: PitEdge[] }).edges;

/** The news universe and ticker -> CIK and SEC name (news_sweep_state, filing_sweep_state), as the processing reads them. */
async function readUniverse(pool: pg.Pool): Promise<{ tickers: Set<string> | null; issuer: IssuerInfo | undefined }> {
  const u = await pool.query<{ universe: string[] }>(`select universe from public.news_sweep_state where id = 1`).catch(() => null);
  const c = await pool.query<{ ciks: Record<string, [string, string[]]> }>(`select ciks from public.filing_sweep_state where id = 1`).catch(() => null);
  const names = new Map<string, string>();
  const cikOf = new Map<string, string>();
  for (const [cik, [name, tickers]] of Object.entries(c?.rows[0]?.ciks ?? {})) {
    for (const t of tickers ?? []) {
      const d = dotted(t);
      if (!names.has(d)) names.set(d, name);
      if (!cikOf.has(d)) cikOf.set(d, cik);
    }
  }
  const list = u?.rows[0]?.universe ?? [];
  return { tickers: list.length ? new Set(list.map(dotted)) : null, issuer: cikOf.size ? { cikOf: (t) => cikOf.get(dotted(t)) ?? null, nameOf: (t) => names.get(dotted(t)) ?? null } : undefined };
}

/**
 * The related companies (related.ts: filing-graph links, curated value-chain
 * neighbours and industry peers checked against the graph, the same source
 * the processing uses) of the top RELATED_STORIES ranked stories, each with
 * its move and its sector ETF's since the last close before the event. Keyed
 * by the story group's representative. `charts` false: live quotes only.
 */
export async function measureRelated(
  pool: pg.Pool | null,
  inputs: Pick<BriefInputs, "edition" | "nowMs" | "stories" | "sharedUniverse" | "reactions" | "reactionReturns">,
  mode: "live" | "replay",
  opts: { charts: boolean; signal?: AbortSignal },
): Promise<Record<string, RelatedMove[]>> {
  const { edition, nowMs } = inputs;
  if (edition.edition === "premarket") return {};
  const ranked = rankStories(inputs.stories, { fromMs: edition.storiesFromMs, nowMs, eligible: sharedEligible(inputs.sharedUniverse), reactions: inputs.reactions, reactionReturns: inputs.reactionReturns })
    .filter((r) => r.ticker && r.traded)
    .slice(0, RELATED_STORIES);
  if (!ranked.length) return {};
  const u = pool ? await readUniverse(pool) : { tickers: null, issuer: undefined };
  const asks: (MoveAsk & { storyId: string; role: string })[] = [];
  for (const r of ranked) {
    const eventMs = Date.parse(r.eventAt);
    const links = relatedAsOf(PIT_EDGES, r.ticker!, nyDateOf(eventMs), { ...(u.tickers ? { universe: u.tickers } : {}), ...(u.issuer ? { issuer: u.issuer } : {}) }).slice(0, RELATED_PER_STORY);
    for (const l of links) asks.push({ key: `${r.storyId}|${l.ticker}`, storyId: r.storyId, ticker: l.ticker, etf: etfOf(l.ticker), ref: lastCloseBefore(eventMs), role: l.relation === "peer" || l.relation === "supplier" || l.relation === "customer" || l.relation === "competitor" || l.relation === "partner" ? l.relation : "related" });
  }
  const got = await measureMoves(asks, edition, nowMs, mode, opts);
  const out: Record<string, RelatedMove[]> = {};
  for (const a of asks) {
    const m = got.get(a.key);
    (out[a.storyId] ??= []).push(...(m ? [{ ticker: a.ticker, role: a.role, stock: m.stock, etf: m.etf }] : []));
  }
  return out;
}

/** News_items headlines that report on the whole market, from `fromMs` to `nowMs` (a coarse filter here; brief.ts isMarketWrap decides). */
export async function loadWraps(pool: pg.Pool, fromMs: number, nowMs: number): Promise<WrapHeadline[]> {
  const r = await pool.query<{ headline: string; published_at: Date }>(
    `select headline, published_at from public.news_items
      where published_at >= $1 and published_at <= $2
        and headline ~* '(futures|wall street|stock market|stocks|s&p 500|nasdaq|dow jones|markets?|closing bell)'
      order by published_at limit 2000`,
    [new Date(fromMs).toISOString(), new Date(nowMs).toISOString()],
  );
  return r.rows.map((x) => ({ headline: x.headline, atMs: new Date(x.published_at).getTime() }));
}

/* ------------------------------------------------------------------ calendar */

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/**
 * A macro calendar event as a release; values only when the calendar carries
 * them (details.actual, consensus, prior, unit and, for the jobs report,
 * unemploymentRate; the calendar sync does not fill them today, so a past
 * report is left out of the market line). Pure.
 */
export function releaseOf(e: CalendarEntry & { id?: string }): MacroRelease {
  const d = e.details;
  return {
    id: e.id ?? `${e.type}:${e.date}:${e.title}`,
    name: e.title,
    release: typeof d.release === "string" ? d.release : "other",
    date: e.date,
    atMs: e.allDay ? null : Date.parse(e.start),
    timeLabel: e.timeLabel,
    actual: num(d.actual),
    consensus: num(d.consensus),
    prior: num(d.prior),
    unit: typeof d.unit === "string" ? d.unit : "",
    unemployment: num(d.unemploymentRate),
  };
}

/** Everything the facts are built from. Never throws for a source: a source that fails is left out and named in notes. */
export async function loadBriefInputs(pool: pg.Pool | null, nowMs: number, mode: "live" | "replay", signal?: AbortSignal, opts: { reactions?: boolean } = {}): Promise<BriefInputs> {
  const edition = resolveEdition(nowMs);
  const notes: string[] = [];
  const weekly = edition.edition === "weekend" || edition.edition === "holiday";
  const recapFrom = weekly ? mondayOf(edition.session) : edition.today;

  const [market, stories, calendar] = await Promise.all([
    loadMarket(edition, nowMs, mode, signal).catch((err) => {
      notes.push(`Index quotes failed (${msg(err)}).`);
      return null;
    }),
    pool
      ? loadStories(pool, edition.storiesFromMs, nowMs).catch((err) => {
          notes.push(`Processed stories could not be read (${msg(err)}).`);
          return [] as ProcessedStory[];
        })
      : Promise.resolve([] as ProcessedStory[]),
    loadCalendar({
      from: recapFrom,
      to: edition.calendarTo,
      types: ["earnings", "macro", "lockup", "index"],
      tickers: [],
      weeklies: false,
      scope: "default",
      expectedMoves: canSeeOptions(optionsDisplayMode(), false),
      nowMs,
      signal,
    })
      .then((r) => {
        for (const n of r.notes.slice(0, 3)) notes.push(`Calendar: ${n}`);
        return r.events as (CalendarEntry & { id: string })[];
      })
      .catch((err) => {
        notes.push(`The calendar could not be read (${msg(err)}).`);
        return [] as (CalendarEntry & { id: string })[];
      }),
  ]);
  if (!pool) notes.push("DATABASE_URL is not set: no processed stories.");

  const macro = calendar.filter((e) => e.type === "macro" && (weekly ? e.date >= recapFrom && e.date <= edition.session : e.date === edition.today)).map(releaseOf);
  const universe = sp500();
  let reactions: Record<string, number> = {};
  let reactionReturns: Record<string, Returns> = {};
  if (opts.reactions !== false) {
    const got = await measureReactions(stories, edition, nowMs, mode, universe, signal).catch((err) => {
      notes.push(`Reactions could not be measured now (${msg(err)}); the analyses' own measures stand.`);
      return { abnormal: {}, returns: {} };
    });
    reactions = got.abnormal;
    reactionReturns = got.returns;
  }
  // Related companies' moves (charts only where the reactions are measured too; the page's template reads quotes alone).
  const related = await measureRelated(pool, { edition, nowMs, stories, sharedUniverse: universe, reactions, reactionReturns }, mode, { charts: opts.reactions !== false, signal }).catch((err) => {
    notes.push(`Related companies could not be measured (${msg(err)}).`);
    return {} as Record<string, RelatedMove[]>;
  });
  // Market wrap headlines since the last close: a large move's driver (read only when the S&P 500 moved that much).
  const spx = market?.indexes.spx?.changePct;
  const wraps =
    pool && (edition.edition === "open" || edition.edition === "afterclose") && typeof spx === "number" && Math.abs(spx) >= DRIVER_MIN_MOVE
      ? await loadWraps(pool, edition.storiesFromMs, nowMs).catch((err) => {
          notes.push(`Market wrap headlines could not be read (${msg(err)}).`);
          return [] as WrapHeadline[];
        })
      : [];
  return { edition, nowMs, market, macro, stories, calendar, sharedUniverse: universe, reactions, reactionReturns, related, wraps, notes };
}

/* ------------------------------------------------------------------ the model */

export type Usage = { inputTokens: number; outputTokens: number; costUsd: number };
export type BriefWriter = (facts: BriefFacts) => Promise<{ output: ModelOutput | null; raw: string; usage: Usage; model: string; error?: string }>;

export const costUsd = (inputTokens: number, outputTokens: number) => (inputTokens * BRIEF_PRICE.input + outputTokens * BRIEF_PRICE.output) / 1e6;

/** The model's answer as ModelOutput, or null when it is not one. Pure. */
export function parseOutput(raw: string): ModelOutput | null {
  try {
    const j = JSON.parse(raw) as Record<string, unknown>;
    if (typeof j.market !== "string" || !Array.isArray(j.stories)) return null;
    const stories = j.stories.filter((s): s is { id: string; text: string } => !!s && typeof (s as { id?: unknown }).id === "string" && typeof (s as { text?: unknown }).text === "string");
    return { market: j.market, stories };
  } catch {
    return null;
  }
}

/** One Claude Haiku 5.5 call with structured output: the facts in, sentences with placeholders out. */
export function haikuWriter(client: Anthropic): BriefWriter {
  return async (facts) => {
    const res = await client.messages.create({
      model: BRIEF_MODEL,
      max_tokens: 2_000,
      // No thinking: adaptive thinking spent the whole budget on one test call (3,000 tokens, no answer); the
      // placeholder map and the validator carry the rules, and a rejected section falls back to the template.
      thinking: { type: "disabled" },
      output_config: { effort: "low", format: { type: "json_schema", schema: BRIEF_SCHEMA as unknown as Record<string, unknown> } },
      system: BRIEF_SYSTEM,
      messages: [{ role: "user", content: `Facts:\n${JSON.stringify(modelFacts(facts), null, 1)}` }],
    });
    const usage = { inputTokens: res.usage.input_tokens, outputTokens: res.usage.output_tokens, costUsd: costUsd(res.usage.input_tokens, res.usage.output_tokens) };
    const raw = res.content.flatMap((c) => (c.type === "text" ? [c.text] : [])).join("");
    if (res.stop_reason === "refusal" || res.stop_reason === "max_tokens") return { output: null, raw, usage, model: BRIEF_MODEL, error: `stopped: ${res.stop_reason}` };
    const output = parseOutput(raw);
    return { output, raw, usage, model: BRIEF_MODEL, ...(output ? {} : { error: "not the schema" }) };
  };
}

/* ------------------------------------------------------------------ storage */

export type StoredBrief = { id: number; brief: Brief; generatedAt: string };

const isMissing = (err: unknown) => (err as { code?: string })?.code === "42P01";

/** Whether public.today_briefs exists (migration 20261215 applied). */
export async function briefTableExists(pool: pg.Pool): Promise<boolean> {
  const r = await pool.query<{ t: string | null }>(`select to_regclass('public.today_briefs')::text as t`);
  return !!r.rows[0]?.t;
}

/** The latest stored brief; null when none or the table is missing. */
export async function latestBrief(pool: pg.Pool): Promise<StoredBrief | null> {
  try {
    const r = await pool.query<{ id: string; brief: Brief; generated_at: Date }>(`select id, brief, generated_at from public.today_briefs order by generated_at desc, id desc limit 1`);
    const row = r.rows[0];
    return row ? { id: Number(row.id), brief: row.brief, generatedAt: new Date(row.generated_at).toISOString() } : null;
  } catch (err) {
    if (isMissing(err)) return null;
    throw err;
  }
}

export type BriefRow = { brief: Brief; facts: BriefFacts; modelOutput: unknown; raw: string | null; model: string | null; usage: Usage };

/** Appends one brief (the table refuses updates and deletes). Returns its id, or null when the table is missing. */
export async function insertBrief(pool: pg.Pool, row: BriefRow): Promise<number | null> {
  try {
    const r = await pool.query<{ id: string }>(
      `insert into public.today_briefs (edition, edition_key, signature, as_of, generated_at, source, model, prompt_version, facts, model_output, model_raw, problems, brief, input_tokens, output_tokens, cost_usd)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16) returning id`,
      [
        row.brief.edition,
        row.brief.key,
        row.brief.signature,
        row.brief.asOf,
        row.brief.generatedAt,
        row.brief.source,
        row.model,
        BRIEF_PROMPT_VERSION,
        JSON.stringify(row.facts),
        row.modelOutput === null || row.modelOutput === undefined ? null : JSON.stringify(row.modelOutput),
        row.raw,
        JSON.stringify(row.brief.problems),
        JSON.stringify(row.brief),
        row.usage.inputTokens,
        row.usage.outputTokens,
        row.usage.costUsd,
      ],
    );
    return Number(r.rows[0]!.id);
  } catch (err) {
    if (isMissing(err)) return null;
    throw err;
  }
}

/* ------------------------------------------------------------------ the job */

export type JobResult = {
  skipped: boolean;
  reason: string;
  brief: Brief;
  facts: BriefFacts;
  raw: string | null;
  usage: Usage;
  storedId: number | null;
};

const ZERO: Usage = { inputTokens: 0, outputTokens: 0, costUsd: 0 };

/**
 * One run: facts now; the model only when the signature differs from the
 * latest stored brief (or `force`); one stored row unless `store` is false.
 * A model failure falls back to the template (and is stored as such).
 */
export async function runBriefJob(opts: { pool: pg.Pool | null; nowMs: number; mode: "live" | "replay"; writer: BriefWriter | null; store: boolean; force?: boolean; log?: (l: string) => void }): Promise<JobResult> {
  const log = opts.log ?? (() => undefined);
  const inputs = await loadBriefInputs(opts.pool, opts.nowMs, opts.mode);
  const facts = buildFacts(inputs);
  const signature = briefSignature(facts);
  const generatedAtMs = opts.mode === "replay" ? opts.nowMs : Date.now();
  if (opts.store && opts.pool && !opts.force) {
    const latest = await latestBrief(opts.pool);
    if (latest && latest.brief.signature === signature) {
      log(`[today-brief] unchanged (${signature}); latest #${latest.id} stays`);
      return { skipped: true, reason: "unchanged", brief: latest.brief, facts, raw: null, usage: ZERO, storedId: latest.id };
    }
  }
  let output: ModelOutput | null = null;
  let raw: string | null = null;
  let usage = ZERO;
  let model: string | null = null;
  if (opts.writer) {
    try {
      const w = await opts.writer(facts);
      output = w.output;
      raw = w.raw;
      usage = w.usage;
      model = w.model;
      if (w.error) facts.notes.push(`Model: ${w.error}; the template stands in.`);
    } catch (err) {
      facts.notes.push(`Model call failed (${msg(err)}); the template stands in.`);
    }
  }
  const brief = assembleBrief(facts, output, generatedAtMs);
  let storedId: number | null = null;
  if (opts.store && opts.pool) {
    storedId = await insertBrief(opts.pool, { brief, facts, modelOutput: output, raw, model, usage });
    if (storedId === null) log("[today-brief] public.today_briefs is missing (migration 20261215 not applied): not stored");
  }
  log(`[today-brief] ${brief.key}: ${brief.source}, ${brief.words} words, ${brief.problems.length} problems, $${usage.costUsd.toFixed(5)}${storedId ? `, stored #${storedId}` : ""}`);
  return { skipped: false, reason: "generated", brief, facts, raw, usage, storedId };
}

/* ------------------------------------------------------------------ serving */

let templateCache: { brief: Brief; at: number } | null = null;
let templateLoading: Promise<Brief> | null = null;

/**
 * Development only: the code template as it would have read at a past instant
 * (replayed against the database, read-only; nothing stored, no model), for
 * checking the page's states. The route serves it under `next dev` only.
 */
export async function replayedBrief(pool: pg.Pool | null, atMs: number): Promise<Brief> {
  const inputs = await loadBriefInputs(pool, atMs, "replay", AbortSignal.timeout(60_000));
  return assembleBrief(buildFacts(inputs), null, atMs);
}

/**
 * GET /api/today/brief: the latest stored brief while it is fresh, else the
 * code template built now (no model call), held for TEMPLATE_TTL_MS. When the
 * template cannot be built (a source or the database failing), the last one
 * built here or the latest stored brief, however old, is served rather than
 * nothing; its Updated time says how old it is. Throws only when there is
 * neither.
 */
export async function servedBrief(pool: pg.Pool | null, nowMs: number): Promise<{ brief: Brief; stored: boolean }> {
  let stale: Brief | null = null;
  if (pool) {
    try {
      const latest = await latestBrief(pool);
      if (latest && nowMs - Date.parse(latest.generatedAt) < STORED_MAX_AGE_MS) return { brief: latest.brief, stored: true };
      stale = latest?.brief ?? null;
    } catch (err) {
      console.warn("[today-brief] stored brief", msg(err));
    }
  }
  if (templateCache && nowMs - templateCache.at < TEMPLATE_TTL_MS && templateCache.brief.key === resolveEdition(nowMs).key) return { brief: templateCache.brief, stored: false };
  templateLoading ??= (async () => {
    // No reaction refresh here (it reads dozens of quotes and charts); stories processed before the market traded show no reaction.
    const inputs = await loadBriefInputs(pool, nowMs, "live", AbortSignal.timeout(20_000), { reactions: false });
    return assembleBrief(buildFacts(inputs), null, nowMs);
  })().finally(() => {
    templateLoading = null;
  });
  try {
    const brief = await templateLoading;
    templateCache = { brief, at: nowMs };
    return { brief, stored: false };
  } catch (err) {
    const fallback = templateCache?.brief ?? stale;
    if (!fallback) throw err;
    console.warn("[today-brief] template failed, serving an older brief", msg(err));
    return { brief: fallback, stored: fallback === stale };
  }
}
