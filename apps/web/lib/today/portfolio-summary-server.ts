/**
 * The Daily summary's server side (./portfolio-summary.ts is the pure part):
 *
 *   loadSummaryInputs  the period's price moves (Yahoo Finance: quotes while
 *                      the period ends today, daily closes otherwise) for the
 *                      holdings, their sector funds, the benchmark, USD/TRY and
 *                      the S&P 500, with each holding's usual daily move and
 *                      its sessions in the period (historyOf); the holdings'
 *                      processed stories of the
 *                      period (public.news_processing, the shared company
 *                      notes) and their calendar for the next 7 days
 *                      (lib/calendar/server.ts: earnings with the options
 *                      straddle's move, lock-ups, index changes)
 *   buildPortfolioSummary
 *                      facts, then the kept wording (one Claude Haiku 5.5 call
 *                      writes it; at most MAX_BUILDS_PER_DAY a trading day,
 *                      HARD_BUILDS_PER_DAY counting holdings changes), then the
 *                      summary. The wording is kept by the caller: a
 *                      signed-in member's user_metadata.today_summary_v1
 *                      (words with placeholders only, no amounts), or memory
 *                      for the development preview.
 *   storedHoldings     the member's stored portfolio, valued with live
 *                      quotes, as the summary's holdings
 *
 * Cost: every call's tokens and dollars are logged ([today-summary]), added
 * to the member's day in public.desk_usage (as the chat's title calls are,
 * no request counted; skipped under `next dev`, like the chat) and kept in
 * the member's record.
 *
 * Server only.
 */

import Anthropic from "@anthropic-ai/sdk";
import type pg from "pg";
import { loadCalendar } from "../calendar/server";
import { recordUsage, limitsOff } from "../desk/limits";
import { yahooChart, yahooQuotes } from "../desk/tools/yahoo";
import { etfOf } from "../news/process/sector-etf";
import { FIRST_FINISHED, NEWEST_DONE } from "../news/process/current";
import { STOCK_LIKE, valuePortfolio } from "../portfolio-holdings";
import { quotesFor, readPortfolio } from "../portfolio-store";
import { canSeeOptions, optionsDisplayMode } from "../sightings-options";
import { storyOfRow } from "./brief-server";
import {
  BENCH,
  FX_SYMBOL,
  MARKET_SYMBOL,
  NEXT_DAYS,
  SUMMARY_PROMPT_VERSION,
  SUMMARY_SCHEMA,
  SUMMARY_SYSTEM,
  assembleSummary,
  buildSummaryFacts,
  holdingsSignature,
  modelView,
  noPortfolioSummary,
  parseSummaryOutput,
  shouldBuild,
  periodOf,
  staleSections,
  wordingOf,
  ySym,
  type CalendarRow,
  type HoldingStory,
  type Period,
  type PortfolioSummary,
  type PriceMove,
  type SummaryFacts,
  type SummaryHolding,
  type SummaryInputs,
  type SummaryOutput,
  type SummaryRecord,
  type SummarySetup,
} from "./portfolio-summary.ts";

/** Short writing around placeholders, as the shared brief: the repo's cheap model. */
export const SUMMARY_MODEL = "claude-haiku-5-5";
/** Claude Haiku 5.5 list prices, US dollars per million tokens (prompts under 100K tokens). */
export const SUMMARY_PRICE = { input: 0.1, output: 0.5 } as const;
/** Holdings priced per summary (largest first). */
const MAX_PRICED = 40;

const msg = (err: unknown) => (err instanceof Error ? err.message : String(err)).replace(/postgres(ql)?:\/\/\S+/g, "postgres://***").slice(0, 200);
const fin = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/* ------------------------------------------------------------------ prices */

/** Daily closes by exchange-local date, from a 3-month chart (the exchange's own day: FX and Istanbul bars keep theirs). */
async function dailyCloses(symbol: string, signal?: AbortSignal): Promise<Map<string, number>> {
  const c = await yahooChart(symbol, "3mo", "1d", signal);
  const out = new Map<string, number>();
  const off = fin(c?.meta?.gmtoffset) ? (c!.meta.gmtoffset as number) : 0;
  const ts = c?.timestamp ?? [];
  const close = c?.indicators?.quote?.[0]?.close ?? [];
  ts.forEach((s, i) => {
    const v = close[i];
    if (fin(v) && v > 0) out.set(new Date((s + off) * 1000).toISOString().slice(0, 10), v);
  });
  return out;
}

/** The close on a date, or the last one before it (a market closed that day). */
function closeOnOrBefore(closes: Map<string, number>, date: string): number | null {
  let best: [string, number] | null = null;
  for (const [d, v] of closes) if (d <= date && (!best || d > best[0])) best = [d, v];
  return best && Date.parse(`${date}T12:00:00Z`) - Date.parse(`${best[0]}T12:00:00Z`) <= 6 * 86_400_000 ? best[1] : null;
}

const sessionEndMs = (ymd: string) => Date.parse(`${ymd}T21:00:00Z`);

/** Sessions of daily history the usual move is measured over (about three months), and the fewest that make one. */
const VOL_SESSIONS = 60;
const VOL_MIN_SESSIONS = 20;

/**
 * A symbol's usual daily move (sample standard deviation of daily returns
 * over the VOL_SESSIONS sessions up to `base`, so the period's own move does
 * not count), and each session's move after `base` up to `session`. Pure.
 */
export function historyOf(closes: Map<string, number>, base: string, session: string): { vol: number | null; days: { date: string; r: number }[] } {
  const rows = [...closes.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  const rets: number[] = [];
  const days: { date: string; r: number }[] = [];
  for (let i = 1; i < rows.length; i++) {
    const [d, v] = rows[i]!;
    const r = v / rows[i - 1]![1] - 1;
    if (d <= base) rets.push(r);
    else if (d <= session) days.push({ date: d, r });
  }
  const last = rets.slice(-VOL_SESSIONS);
  if (last.length < VOL_MIN_SESSIONS) return { vol: null, days };
  const mean = last.reduce((s, x) => s + x, 0) / last.length;
  return { vol: Math.sqrt(last.reduce((s, x) => s + (x - mean) ** 2, 0) / (last.length - 1)), days };
}

/**
 * Each symbol's move over the period: quotes (price against the previous
 * close) while the period ends today, daily closes from the base session to
 * the period's session otherwise. A symbol Yahoo does not price is left out.
 * The symbols in `history` (the holdings) also get their usual daily move
 * and, from daily closes, each session's move inside the period (from one
 * more chart each while the period ends today).
 */
export async function loadMoves(symbols: readonly string[], p: Period, nowMs: number, signal?: AbortSignal, history: readonly string[] = []): Promise<Record<string, PriceMove>> {
  const out: Record<string, PriceMove> = {};
  const list = [...new Set(symbols)];
  const wantHistory = new Set(history.map((s) => s.toUpperCase()));
  const pool = async (items: string[], run: (sym: string) => Promise<void>) => {
    let i = 0;
    await Promise.all(Array.from({ length: Math.min(6, items.length) }, async () => {
      while (i < items.length) await run(items[i++]!);
    }));
  };
  if (p.kind === "day" && p.session === p.today) {
    for (let i = 0; i < list.length; i += 100) {
      const rows = await yahooQuotes(list.slice(i, i + 100), signal).catch(() => []);
      for (const r of rows) {
        const price = r.regularMarketPrice;
        const prev = r.regularMarketPreviousClose;
        const time = r.regularMarketTime;
        if (fin(price) && fin(prev) && price > 0 && prev > 0) out[String(r.symbol).toUpperCase()] = { start: prev, end: price, endMs: fin(time) ? time * 1000 : nowMs, source: "quote" };
      }
    }
    await pool(list.filter((s) => wantHistory.has(s.toUpperCase()) && out[s.toUpperCase()]), async (sym) => {
      const closes = await dailyCloses(sym, signal).catch(() => new Map<string, number>());
      out[sym.toUpperCase()]!.vol = historyOf(closes, p.base, p.base).vol;
    });
    return out;
  }
  await pool(list, async (sym) => {
    const closes = await dailyCloses(sym, signal).catch(() => new Map<string, number>());
    const start = closeOnOrBefore(closes, p.base);
    const end = closeOnOrBefore(closes, p.session);
    if (!start || !end) return;
    const h = wantHistory.has(sym.toUpperCase()) ? historyOf(closes, p.base, p.session) : null;
    out[sym.toUpperCase()] = { start, end, endMs: sessionEndMs(p.session), source: "close", ...(h ? { vol: h.vol, days: h.days } : {}) };
  });
  return out;
}

/* ------------------------------------------------------------------ stories */

/** Processed stories (done; the newest done attempt per story) whose primary company is one of `tickers`, finished from `fromMs` (a week before for follow-ups) to now, with the analysis' summary. */
export async function loadHoldingStories(pool: pg.Pool, tickers: readonly string[], fromMs: number, nowMs: number): Promise<HoldingStory[]> {
  if (!tickers.length) return [];
  const res = await pool.query(
    `select p.story_id, ${FIRST_FINISHED("p")} as finished_at,
            p.result->'story' as story, p.result->>'eventType' as event_type,
            p.result->'brief'->>'whatIsNew' as what_is_new, p.result->'surprise'->>'verdict' as verdict,
            case when jsonb_typeof(p.result->'followUp') = 'object' then p.result->'followUp' end as follow_up,
            p.result->'market'->>'measuredFrom' as measured_from,
            case when jsonb_typeof(p.result->'market'->'sessionsSinceNews') = 'number' then (p.result->'market'->>'sessionsSinceNews')::int end as sessions,
            p.result->'market'->'moves' as moves, p.result->'affected' as affected, c.impact,
            p.result->'facts' as facts, p.result->'expectations'->'consensus' as consensus,
            p.result->>'summary' as summary
       from public.news_processing p
       left join lateral (select impact from public.news_classifications c where c.story_id = p.story_id order by c.created_at desc limit 1) c on true
      where p.status = 'done' and ${NEWEST_DONE("p")} and ${FIRST_FINISHED("p")} between $1 and $2
        and (p.result->'story'->>'primary' = any($3::text[])
             or exists (select 1 from jsonb_array_elements(case when jsonb_typeof(p.result->'affected') = 'array' then p.result->'affected' else '[]'::jsonb end) a
                         where a->>'link' = 'primary' and a->>'ticker' = any($3::text[])))
      limit 400`,
    [new Date(fromMs).toISOString(), new Date(nowMs).toISOString(), tickers],
  );
  return (res.rows as (Parameters<typeof storyOfRow>[0] & { summary?: string | null })[]).flatMap((r) => {
    const s = storyOfRow(r);
    return s ? [{ ...s, summary: typeof r.summary === "string" ? r.summary : null }] : [];
  });
}

/* ------------------------------------------------------------------ inputs */

const addDay = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Everything the facts are built from. A source that fails is left out and named in the notes. */
export async function loadSummaryInputs(
  pool: pg.Pool | null,
  holdings: readonly SummaryHolding[],
  setup: SummarySetup,
  nowMs: number,
  opts: { theses?: Record<string, string>; signal?: AbortSignal } = {},
): Promise<{ inputs: SummaryInputs; notes: string[] }> {
  const period = periodOf(nowMs);
  const notes: string[] = [];
  const top = [...holdings].sort((a, b) => b.value - a.value).slice(0, MAX_PRICED);
  const tickers = [...new Set(top.map((h) => h.ticker))];
  const etfs: Record<string, string> = {};
  for (const t of tickers) etfs[t] = etfOf(t);
  const bench = BENCH[setup.benchmark].symbol;
  const symbols = [...tickers.map(ySym), ...Object.values(etfs), FX_SYMBOL, MARKET_SYMBOL, ...(bench ? [bench] : [])];
  const [moves, stories, calendar] = await Promise.all([
    loadMoves(symbols, period, nowMs, opts.signal, tickers.map(ySym)).catch((err) => {
      notes.push(`Prices failed (${msg(err)}).`);
      return {} as Record<string, PriceMove>;
    }),
    pool
      ? loadHoldingStories(pool, tickers, period.fromMs - 7 * 86_400_000, nowMs).catch((err) => {
          notes.push(`Stories could not be read (${msg(err)}).`);
          return [] as HoldingStory[];
        })
      : Promise.resolve([] as HoldingStory[]),
    loadCalendar({
      from: period.today,
      to: addDay(period.today, NEXT_DAYS),
      types: ["earnings", "lockup", "index"],
      tickers,
      weeklies: false,
      scope: "default",
      expectedMoves: canSeeOptions(optionsDisplayMode(), false),
      nowMs,
      signal: opts.signal,
    })
      .then((r) => r.events as unknown as CalendarRow[])
      .catch((err) => {
        notes.push(`The calendar could not be read (${msg(err)}).`);
        return null;
      }),
  ]);
  if (!pool) notes.push("DATABASE_URL is not set: no stories.");
  return { inputs: { nowMs, period, setup, holdings: top, moves, etfOf: etfs, stories, calendar, theses: opts.theses }, notes };
}

/* ------------------------------------------------------------------ the model */

export type Usage = { inputTokens: number; outputTokens: number; costUsd: number };
export type SummaryWriter = (facts: SummaryFacts) => Promise<{ output: SummaryOutput | null; raw: string; usage: Usage; model: string; error?: string }>;

export const summaryCost = (inputTokens: number, outputTokens: number) => (inputTokens * SUMMARY_PRICE.input + outputTokens * SUMMARY_PRICE.output) / 1e6;

/** One Claude Haiku 5.5 call with structured output: the masked facts in, sections with placeholders out. */
export function haikuSummaryWriter(apiKey: string): SummaryWriter {
  const client = new Anthropic({ apiKey, maxRetries: 1 });
  return async (facts) => {
    const res = await client.messages.create(
      {
        model: SUMMARY_MODEL,
        max_tokens: 3_000,
        // As the shared brief: no thinking (short writing with the rules in the prompt and a checker behind it), low effort.
        thinking: { type: "disabled" },
        output_config: { effort: "low", format: { type: "json_schema", schema: SUMMARY_SCHEMA as unknown as Record<string, unknown> } },
        system: SUMMARY_SYSTEM,
        messages: [{ role: "user", content: `Summary facts:\n${JSON.stringify(modelView(facts), null, 1)}` }],
      },
      { timeout: 45_000 },
    );
    const usage = { inputTokens: res.usage.input_tokens, outputTokens: res.usage.output_tokens, costUsd: summaryCost(res.usage.input_tokens, res.usage.output_tokens) };
    const raw = res.content.flatMap((c) => (c.type === "text" ? [c.text] : [])).join("");
    if (res.stop_reason === "refusal" || res.stop_reason === "max_tokens") return { output: null, raw, usage, model: SUMMARY_MODEL, error: `stopped: ${res.stop_reason}` };
    const output = parseSummaryOutput(raw);
    return { output, raw, usage, model: SUMMARY_MODEL, ...(output ? {} : { error: "not the schema" }) };
  };
}

export type BuildResult = { summary: PortfolioSummary; record: SummaryRecord | null; changed: boolean; usage: Usage | null; raw: string | null; facts: SummaryFacts };

/**
 * One summary: facts now, the kept wording where its shape still fits, new
 * wording from one model call when shouldBuild says so (the record's day,
 * builds and cost updated; `changed` when the caller should store it).
 * A model failure falls back to the code templates.
 */
export async function buildPortfolioSummary(opts: {
  pool: pg.Pool | null;
  holdings: readonly SummaryHolding[];
  setup: SummarySetup;
  setupSaved: boolean;
  theses?: Record<string, string>;
  record: SummaryRecord | null;
  writer: SummaryWriter | null;
  nowMs: number;
  /** Who it is for, for the log and the usage line (a member id; "preview" or "dev:<id>" otherwise). */
  who: string;
  signal?: AbortSignal;
}): Promise<BuildResult> {
  const { inputs, notes } = await loadSummaryInputs(opts.pool, opts.holdings, opts.setup, opts.nowMs, { theses: opts.theses, signal: opts.signal });
  const facts = buildSummaryFacts(inputs);
  facts.notes.push(...notes);
  const holdings = holdingsSignature(opts.holdings);
  const day = facts.period.dayKey;
  const lang = facts.lang;
  const fresh = opts.record && opts.record.day === day && opts.record.lang === lang && opts.record.prompt === SUMMARY_PROMPT_VERSION && opts.record.holdings === holdings ? opts.record : null;
  const stale = staleSections(facts, fresh?.wording ?? null);
  let record = opts.record;
  let wording = fresh?.wording ?? null;
  let usage: Usage | null = null;
  let raw: string | null = null;
  let problems: string[] = [];
  let changed = false;
  if (shouldBuild(opts.record, { day, lang, holdings, stale: stale.length, writer: !!opts.writer })) {
    const sameDay = opts.record && opts.record.day === day && opts.record.lang === lang && opts.record.prompt === SUMMARY_PROMPT_VERSION;
    try {
      const w = await opts.writer!(facts);
      usage = w.usage;
      raw = w.raw;
      const got = wordingOf(facts, w.output);
      problems = w.error ? [`model: ${w.error}`, ...got.problems] : got.problems;
      // New wording over the kept (the kept stays for sections the new answer lost).
      wording = { ...(fresh?.wording ?? {}), ...got.wording };
      record = {
        v: 1,
        prompt: SUMMARY_PROMPT_VERSION,
        day,
        lang,
        holdings,
        builds: (sameDay ? opts.record!.builds : 0) + 1,
        costUsd: Number(((sameDay ? opts.record!.costUsd : 0) + w.usage.costUsd).toFixed(6)),
        model: w.model,
        at: new Date(opts.nowMs).toISOString(),
        wording,
      };
      changed = true;
      console.info("[today-summary]", JSON.stringify({ who: opts.who, model: w.model, inputTokens: w.usage.inputTokens, outputTokens: w.usage.outputTokens, costUsd: Number(w.usage.costUsd.toFixed(6)), sections: facts.sections.length, rejected: got.problems.length, build: record.builds }));
      if (!limitsOff() && /^[0-9a-f-]{36}$/i.test(opts.who)) void recordUsage(opts.who, w.usage.costUsd, 0).catch(() => undefined);
    } catch (err) {
      problems = [`model call failed (${msg(err)})`];
      console.warn("[today-summary] model call failed", msg(err));
    }
  }
  const summary = assembleSummary(facts, wording, { model: record?.model ?? null, setupSaved: opts.setupSaved, problems });
  return { summary, record, changed, usage, raw, facts };
}

/* ------------------------------------------------------------------ holdings */

/**
 * The member's stored stocks and funds valued with live quotes (one row per
 * ticker and currency, absolute values), and the ticker list. Null when the
 * portfolio tables are missing.
 */
export async function storedHoldings(userId: string): Promise<SummaryHolding[] | null> {
  const stored = await readPortfolio(userId);
  if (!stored.available) return null;
  const shares = stored.positions.filter((p) => STOCK_LIKE.has(p.kind) && p.ticker);
  if (!shares.length) return [];
  const quotes = await quotesFor(shares);
  const v = valuePortfolio(shares, quotes, stored.accounts);
  const by = new Map<string, SummaryHolding>();
  for (const p of v.positions) {
    if (!p.ticker || p.value === null) continue;
    const k = `${p.ticker}|${p.group}`;
    const row = by.get(k) ?? { ticker: p.ticker, name: p.name || null, kind: p.kind, value: 0, currency: p.group };
    row.value += Math.abs(p.value);
    by.set(k, row);
  }
  return [...by.values()];
}

/** A summary for a member without stored stocks or funds. */
export const emptySummary = noPortfolioSummary;
