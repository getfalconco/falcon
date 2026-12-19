/**
 * The Twin's decision round (spec section 7F, roadmap stage 3): Falcon's
 * paper copy of one member's portfolio, changed at most once a day and only
 * when today's research touched its holdings.
 *
 *   1. Inputs: the copy (twin_books), today's cleared shared event_note and
 *      test_report documents on its names, today's macro_view, and the
 *      member's latest risk_brief. No event on its names: no round.
 *   2. One Sonnet call proposes changes (trim, exit, add, hold), each with a
 *      size word and a plain reason; the model never writes a figure. The
 *      model sees weights and tickers, never dollar amounts.
 *   3. Code sizes and clips them to the fixed limits (twin-plan.ts).
 *   4. Per order: a fresh quote that passes the quote check; a twin_trade
 *      document (user scope, figures as facts, "paper, not advice") that
 *      Compliance clears; then the paper fill, written to the immutable
 *      twin_trades. A refused fill blocks its document.
 *   5. One feed post for the round ("In my copy I trimmed MP, because ..."),
 *      carrying PAPER_LABEL, once per member per day.
 *
 * Steps 1 to 3 are decideTwinRound and 4 to 5 fillTwinRound: two queue
 * steps (the plan rides in the job's payload), so a slow Sonnet answer and
 * the fills, each with its own Compliance review, never share one step's
 * time. Every step reads and writes through a TwinStore, so the same round
 * runs on the database (dbTwinStore) and in memory (memoryTwinStore: tests
 * and the admin CLI's fixture). Runs: packages/engine/src/cli/office-twin.ts
 * (admin, on demand, runTwinRound: both in one go) and the queue (`twin`,
 * refused while OFFICE_TWIN is off; queued by triggers.ts when a test
 * report clears). Member data stays in the member's rows and the model call.
 */

import { FactBook, renderFacts } from "../../fund/facts.ts";
import type { ModelClient } from "../../fund/llm.ts";
import type { Quote } from "../../fund/paper.ts";
import type { AgentSpec } from "../../fund/roster.ts";
import { ZERO_USAGE, type Usage } from "../../fund/types.ts";
import { codeOnlyCompliance, codeReview, docQuerySql, draftProblems, finalVerdict, reviewDoc, setDocStatus, writeDraft, type ComplianceHook, type ComplianceVerdict } from "../docs.ts";
import type { Db } from "../db.ts";
import { feedPostProblems, postFeedItem, type FeedPost } from "../feed.ts";
import { newId, nyDay } from "../keys.ts";
import type { JobHandler } from "../queue.ts";
import { docFromRow, type Row } from "../rows.ts";
import { finishRun, startRun, type RunFinish, type RunStart } from "../runs.ts";
import { applyFill, getBook, markRound, recordTwinTrade, roundAllowed, tradesLeft, TWIN_LIMITS, type FillInput } from "../twin.ts";
import { clipDecisions, orderVerb, parseDecisions, twinFill, twinQuoteProblem, twinSectorOf, valueTwin, TWIN_SIZE_PCT, type TwinDecision, type TwinDropped, type TwinOrder } from "../twin-plan.ts";
import { PAPER_LABEL, type DocDraft, type DocKind, type InputRef, type OfficeDoc, type RunTrigger, type TwinBook, type TwinTrade } from "../types.ts";

/* ------------------------------------------------------------------ the agent */

export const TWIN_AGENT: AgentSpec = {
  id: "twin",
  name: "Twin",
  department: "pm",
  title: "Runs Falcon's paper copy of a member's portfolio",
  model: "claude-sonnet-5-5",
  effort: "low",
  maxTokens: 4000,
  bio: "Changes Falcon's paper copy of a portfolio at most once a day, only on new research about its holdings. On paper, not advice.",
};

export const TWIN_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["view", "decisions"],
  properties: {
    view: { type: "string", description: "One or two plain sentences on the round, no figures." },
    decisions: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["ticker", "action", "size", "reason"],
        properties: {
          ticker: { type: "string" },
          action: { type: "string", enum: ["trim", "exit", "add", "hold"] },
          size: { type: "string", enum: ["small", "medium", "large"] },
          reason: { type: "string", description: "Completes: In my copy I trimmed MP, because ... No figures or digits." },
        },
      },
    },
  },
} as const;

export function twinSystemPrompt(left: number): string {
  return [
    "You are the Twin, one of Falcon's analysts. Falcon keeps a paper copy of a member's portfolio. Once a day at most, when new research touched its holdings, you decide whether to change that copy.",
    "The copy is on paper only. No real money moves, and nothing you write is advice for the member's real portfolio. Never tell anyone to buy or sell.",
    "",
    "Rules:",
    "- Work only from the documents given. Change the copy only when a document gives a clear, specific reason. Holding everything is a good answer and the usual one.",
    "- Actions: trim (sell part of a position), exit (sell all of it), add (buy more of a name the copy started with or holds), hold. No shorts, no borrowing, no names outside the copy.",
    `- Size is a word: small, medium or large. Code turns it into an amount and clips it to the limits: one position at most ${Math.round(TWIN_LIMITS.maxPositionPct * 100)}% of the copy, one sector at most ${Math.round(TWIN_LIMITS.maxSectorPct * 100)}%, and ${left} trade${left === 1 ? "" : "s"} left today. Do not compute amounts.`,
    "- Reason: one plain sentence that completes \"In my copy I trimmed MP, because ...\". At most 25 words. No figures or digits of any kind, no jargon, no dashes, no emojis. Name what in the research drove it.",
    "- view: one or two plain sentences about the round as a whole, no figures.",
    "- Only list names you want to change; leave the rest out (or mark them hold).",
  ].join("\n");
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}...` : s);
const pct = (w: number | null) => (w === null ? "unknown" : `${(w * 100).toFixed(1)}%`);

/** The round's material for the model: weights and sectors (no dollar amounts), then the documents. Pure. */
export function twinMaterial(x: {
  day: string;
  rows: { ticker: string; weight: number | null; sector: string | null }[];
  cashWeight: number;
  universe: readonly string[];
  left: number;
  events: readonly OfficeDoc[];
  macro: OfficeDoc | null;
  risk: OfficeDoc | null;
}): string {
  const text = (d: OfficeDoc) => {
    const r = renderFacts(`${d.summary}\n${typeof d.body.text === "string" ? d.body.text : ""}`, d.facts).text.trim();
    return clip(r, 1800);
  };
  const doc = (d: OfficeDoc) => `[${d.kind} ${d.id} on ${d.tickers.join(", ") || "the market"}] ${renderFacts(d.title, d.facts).text}\n${text(d)}`;
  return [
    `DAY: ${x.day}`,
    "",
    "THE COPY (share of its value):",
    ...x.rows.map((r) => `- ${r.ticker}: ${pct(r.weight)}${r.sector ? `, ${r.sector}` : ", no single sector"}`),
    `- Cash: ${pct(x.cashWeight)}`,
    `Names the copy may trade: ${x.universe.join(", ")}.`,
    `Trades left today: ${x.left}.`,
    "",
    "TODAY'S RESEARCH ON ITS NAMES:",
    ...x.events.map(doc),
    "",
    x.macro ? `MACRO VIEW:\n${doc(x.macro)}` : "MACRO VIEW: none today.",
    "",
    x.risk ? `THE MEMBER'S RISK BRIEF:\n${doc(x.risk)}` : "THE MEMBER'S RISK BRIEF: none yet.",
  ].join("\n");
}

/* ------------------------------------------------------------------ the store */

export type TwinStore = {
  getBook(userId: string): Promise<TwinBook | null>;
  /** The days of the copy's trades in the last 8 days, one entry per trade. */
  tradeDays(userId: string): Promise<string[]>;
  /** Tickers the copy already traded in this round (a fill step run again after a crash). */
  roundTrades(userId: string, roundId: string): Promise<string[]>;
  /** Cleared shared documents of these kinds on `day` (on any of `tickers`; all tickers when empty), newest first. */
  sharedDocs(q: { tickers: string[]; kinds: DocKind[]; day: string }): Promise<OfficeDoc[]>;
  /** The member's newest cleared risk_brief on or after `sinceDay`. */
  riskBrief(userId: string, sinceDay: string): Promise<OfficeDoc | null>;
  startRun(s: RunStart): Promise<{ id: string; startedAt: string }>;
  finishRun(id: string, f: RunFinish): Promise<void>;
  writeDoc(d: DocDraft): Promise<OfficeDoc>;
  review(doc: OfficeDoc, at: string, hook: ComplianceHook): Promise<{ doc: OfficeDoc; verdict: ComplianceVerdict }>;
  block(docId: string, reason: string): Promise<void>;
  recordTrade(book: TwinBook, f: FillInput): Promise<{ trade: TwinTrade; book: TwinBook }>;
  markRound(bookId: string, day: string): Promise<void>;
  post(p: FeedPost): Promise<{ id: string; created: boolean }>;
};

/** The store on the office's database (the library's functions). */
export function dbTwinStore(db: Db): TwinStore {
  return {
    getBook: (userId) => getBook(db, userId),
    async tradeDays(userId) {
      const r = await db.query<{ d: string }>("select to_char(day, 'YYYY-MM-DD') as d from public.twin_trades where user_id = $1 and day > (now() at time zone 'America/New_York')::date - 8", [userId]);
      return r.rows.map((x) => x.d);
    },
    async roundTrades(userId, roundId) {
      const r = await db.query<{ ticker: string }>("select ticker from public.twin_trades where user_id = $1 and round_id = $2", [userId, roundId]);
      return r.rows.map((x) => x.ticker);
    },
    async sharedDocs(q) {
      const { where, values } = docQuerySql({ viewer: { userId: null, system: true }, statuses: ["cleared"], tickers: q.tickers, kinds: q.kinds, day: q.day });
      const r = await db.query<{ r: Row }>(`select to_jsonb(x) as r from public.office_doc_index x where ${where} and scope = 'shared' order by created_at desc limit 20`, values);
      return r.rows.map((x) => docFromRow(x.r));
    },
    async riskBrief(userId, sinceDay) {
      const r = await db.query<{ r: Row }>(
        "select to_jsonb(d) || jsonb_build_object('origin', 'office') as r from public.office_docs d where d.user_id = $1 and d.kind = 'risk_brief' and d.status = 'cleared' and d.day >= $2::date order by d.created_at desc limit 1",
        [userId, sinceDay],
      );
      return r.rows[0] ? docFromRow(r.rows[0].r) : null;
    },
    async startRun(s) {
      const run = await startRun(db, s);
      return { id: run.id, startedAt: run.startedAt };
    },
    async finishRun(id, f) {
      await finishRun(db, id, f);
    },
    writeDoc: (d) => writeDraft(db, d),
    review: (doc, at, hook) => reviewDoc(db, doc, at, hook),
    async block(docId, reason) {
      await setDocStatus(db, docId, "blocked", reason);
    },
    recordTrade: (book, f) => recordTwinTrade(db, book, f),
    markRound: (bookId, day) => markRound(db, bookId, day),
    async post(p) {
      const r = await postFeedItem(db, p);
      return { id: r.item.id, created: r.created };
    },
  };
}

export type MemoryTwinState = {
  books: TwinBook[];
  trades: TwinTrade[];
  docs: OfficeDoc[];
  runs: ({ id: string; startedAt: string; start: RunStart; finish?: RunFinish })[];
  feed: (FeedPost & { id: string })[];
};

/**
 * The store in memory: tests and the admin CLI's fixture. It holds the
 * database's Twin rules too (3 trades a day, 10 in 7 days, no sell beyond
 * what the copy holds, no buy beyond its cash) and reviews documents with the
 * same code checks.
 */
export function memoryTwinStore(state: MemoryTwinState, nowMs: () => number = Date.now): TwinStore {
  const iso = () => new Date(nowMs()).toISOString();
  return {
    async getBook(userId) {
      return state.books.find((b) => b.userId === userId) ?? null;
    },
    async tradeDays(userId) {
      return state.trades.filter((t) => t.userId === userId).map((t) => t.day);
    },
    async roundTrades(userId, roundId) {
      return state.trades.filter((t) => t.userId === userId && t.roundId === roundId).map((t) => t.ticker);
    },
    async sharedDocs(q) {
      return state.docs
        .filter((d) => d.scope === "shared" && d.status === "cleared" && q.kinds.includes(d.kind) && d.day === q.day && (!q.tickers.length || d.tickers.some((t) => q.tickers.includes(t))))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },
    async riskBrief(userId, sinceDay) {
      return state.docs.filter((d) => d.userId === userId && d.kind === "risk_brief" && d.status === "cleared" && d.day >= sinceDay).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null;
    },
    async startRun(s) {
      const run = { id: newId("or", nowMs()), startedAt: s.startedAt ?? iso(), start: s };
      state.runs.push(run);
      return { id: run.id, startedAt: run.startedAt };
    },
    async finishRun(id, f) {
      const run = state.runs.find((r) => r.id === id);
      if (!run || run.finish) throw new Error(`office run ${id} not open`);
      run.finish = f;
    },
    async writeDoc(d) {
      const problems = draftProblems(d);
      if (problems.length) throw new Error(`office draft refused: ${problems.join("; ")}`);
      const doc: OfficeDoc = {
        id: d.id ?? newId("od", nowMs()),
        origin: "office",
        kind: d.kind,
        scope: d.scope,
        userId: d.scope === "user" ? d.userId ?? null : null,
        tickers: d.tickers ?? [],
        inputs: d.inputs ?? [],
        facts: d.facts ?? [],
        title: d.title,
        summary: d.summary ?? "",
        body: d.body ?? {},
        status: "draft",
        statusAt: null,
        supersededBy: null,
        agent: d.agent,
        runId: d.runId ?? null,
        jobId: d.jobId ?? null,
        costUsd: d.costUsd ?? 0,
        day: d.day ?? nyDay(nowMs()),
        knownAt: d.knownAt,
        createdAt: iso(),
      };
      state.docs.push(doc);
      return doc;
    },
    async review(doc, at, hook) {
      const code = codeReview(doc, at);
      const verdict = finalVerdict(code, await hook(doc, code));
      const stored = state.docs.find((d) => d.id === doc.id)!;
      stored.status = verdict.status;
      stored.statusAt = iso();
      return { doc: { ...stored }, verdict };
    },
    async block(docId) {
      const d = state.docs.find((x) => x.id === docId);
      if (d) (d.status = "blocked"), (d.statusAt = iso());
    },
    async recordTrade(book, f) {
      const at = f.at ?? iso();
      const day = nyDay(Date.parse(at));
      const mine = state.trades.filter((t) => t.bookId === book.id);
      if (mine.filter((t) => t.day === day).length >= TWIN_LIMITS.tradesPerDay) throw new Error(`twin_trades: the copy already made 3 trades on ${day}`);
      if (tradesLeft(mine.map((t) => t.day), day) <= 0) throw new Error(`twin_trades: the copy already made 10 trades in the 7 days to ${day}`);
      const positions = applyFill(book.positions, f);
      const notional = f.shares * f.fillPrice;
      const cash = book.cash + (f.side === "sell" ? notional : -notional);
      if (cash < -1e-6) throw new Error("the copy has no leverage: not enough cash for this buy");
      const trade: TwinTrade = { ...f, id: newId("tt", Date.parse(at)), bookId: book.id, userId: book.userId, day, at, notional, knownAt: f.quoteAt };
      state.trades.push(trade);
      const next = { ...(state.books.find((b) => b.id === book.id) ?? book), cash, positions, updatedAt: at };
      state.books = state.books.map((b) => (b.id === book.id ? next : b));
      return { trade, book: next };
    },
    async markRound(bookId, day) {
      state.books = state.books.map((b) => (b.id === bookId ? { ...b, lastRoundDay: day } : b));
    },
    async post(p) {
      const seen = p.dedupeKey ? state.feed.find((f) => f.userId === p.userId && f.dedupeKey === p.dedupeKey) : undefined;
      if (seen) return { id: seen.id, created: false };
      const problems = feedPostProblems(p);
      if (problems.length) throw new Error(`feed post refused: ${problems.join("; ")}`);
      const item = { ...p, id: `feed_${state.feed.length + 1}` };
      state.feed.push(item);
      return { id: item.id, created: true };
    },
  };
}

/* ------------------------------------------------------------------ the round */

export type TwinDeps = {
  store: TwinStore;
  /** Null: no model (no ANTHROPIC_API_KEY); the round stops before the call. */
  model: ModelClient | null;
  compliance: ComplianceHook;
  /** Live quotes for symbols (absent when unknown); `fresh` skips any cache. Never throws. */
  quotes: (symbols: string[], fresh: boolean) => Promise<Map<string, Quote>>;
  /** A stock's sector from the SIC table (null when unknown); funds are mapped in twin-plan.ts. */
  sectorLookup: (ticker: string) => string | null;
  now?: () => number;
  /** Quote age allowed at the fill (default 20 minutes; the CLI fixture may allow the last close). */
  maxQuoteAgeMs?: number;
  log?: (line: string) => void;
};

export type TwinRoundInput = { userId: string; trigger: RunTrigger; triggerRef?: string | null; jobId?: string | null; day?: string };

export type TwinRoundStatus = "no_book" | "paused" | "already_ran" | "no_event" | "no_trades_left" | "no_prices" | "no_model" | "decided" | "failed";

export type TwinRoundResult = {
  status: TwinRoundStatus;
  day: string;
  roundId: string | null;
  runId: string | null;
  /** Today's documents on the copy's names that made the round. */
  events: string[];
  view: string | null;
  decisions: TwinDecision[];
  orders: TwinOrder[];
  dropped: TwinDropped[];
  /** Orders not filled: quote check, compliance or the database refused. */
  skipped: { ticker: string; why: string }[];
  trades: TwinTrade[];
  docIds: string[];
  feedItemId: string | null;
  model: string | null;
  costUsd: number;
  error: string | null;
};

const docInput = (d: OfficeDoc): InputRef => ({ kind: "doc", id: d.id, label: clip(d.title, 120), asOf: d.knownAt });
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** The member-facing sentence of one trade, figures as fact tokens. Pure. */
export function tradeSentence(o: Pick<TwinOrder, "action" | "ticker" | "heldBefore" | "reason">, before: string, after: string): string {
  const verb = orderVerb(o);
  if (o.action === "exit") return `In my copy I ${verb}, which was {${before}} of the portfolio, because ${o.reason}.`;
  if (o.action === "add" && !o.heldBefore) return `In my copy I ${verb}, now {${after}} of the portfolio, because ${o.reason}.`;
  return `In my copy I ${verb} from {${before}} to {${after}} of the portfolio, because ${o.reason}.`;
}

/**
 * What the decision step hands the fill step: the job's payload between the
 * two queue steps (plain JSON), so a slow Sonnet answer and the fills never
 * share one step's time.
 */
export type TwinPlan = {
  day: string;
  /** When the round started (epoch ms): the look-ahead line for its documents. */
  t0: number;
  runId: string;
  roundId: string;
  view: string | null;
  decisions: TwinDecision[];
  orders: TwinOrder[];
  dropped: TwinDropped[];
  events: { id: string; tickers: string[] }[];
  riskId: string | null;
  /** The round's prices and the copy's value at them (the fallback value at a fill). */
  prices: Record<string, number>;
  value: number;
  model: string | null;
  usage: Usage;
};

/** One filled order's line for the feed post. */
export type TwinSentence = { text: string; docId: string; tradeId: string; ticker: string; side: TwinOrder["side"]; action: TwinOrder["action"]; at: string; before: number; after: number };

/** The fill step's progress, kept in the payload when a fill step runs out of time. */
export type TwinFillProgress = {
  /** Index of the next order to fill. */
  next: number;
  skipped: { ticker: string; why: string }[];
  docIds: string[];
  trades: TwinTrade[];
  sentences: TwinSentence[];
  /** Quotes read at the fills (the run's closing inputs). */
  quotes: InputRef[];
};

const emptyResult = (day: string): TwinRoundResult => ({ status: "failed", day, roundId: null, runId: null, events: [], view: null, decisions: [], orders: [], dropped: [], skipped: [], trades: [], docIds: [], feedItemId: null, model: null, costUsd: 0, error: null });

/**
 * The decision step: inputs, one Sonnet call, code's sizing and clipping,
 * and the round marked as run (one a day, whatever the fills do next).
 * Returns the plan for fillTwinRound, or null when the round stopped
 * (no book, no event, no trades left, no prices, no model, a failed call).
 */
export async function decideTwinRound(deps: TwinDeps, input: TwinRoundInput): Promise<{ result: TwinRoundResult; plan: TwinPlan | null }> {
  const now = deps.now ?? Date.now;
  const log = deps.log ?? (() => undefined);
  const t0 = now();
  const startedAt = new Date(t0).toISOString();
  const day = input.day ?? nyDay(t0);
  const result = emptyResult(day);
  const stop = (status: TwinRoundStatus, why?: string) => {
    if (why) log(`${status}: ${why}`);
    return { result: { ...result, status }, plan: null };
  };
  const { store } = deps;

  const book = await store.getBook(input.userId);
  if (!book) return stop("no_book");
  if (book.status !== "active") return stop("paused");
  if (book.lastRoundDay === day) return stop("already_ran", `a round already ran on ${day}`);
  const held = book.positions.filter((p) => p.shares > 0).map((p) => p.ticker);
  const universe = [...new Set([...book.seed.map((p) => p.ticker), ...held])].sort();
  if (!universe.length) return stop("no_event", "the copy holds nothing");

  // Today's cleared shared research on the copy's names, known before this round started (no look-ahead).
  const known = (d: OfficeDoc) => Date.parse(d.knownAt) <= t0 + 60_000;
  const events = (await store.sharedDocs({ tickers: universe, kinds: ["event_note", "test_report"], day })).filter(known);
  result.events = events.map((d) => d.id);
  if (!roundAllowed(book, day, events.length > 0)) return stop("no_event", `no cleared event_note or test_report on ${universe.join(", ")} on ${day}`);
  const left = tradesLeft(await store.tradeDays(input.userId), day);
  if (left <= 0) return stop("no_trades_left", "3 trades today or 10 this week already");
  const macro = (await store.sharedDocs({ tickers: [], kinds: ["macro_view"], day })).filter(known)[0] ?? null;
  const risk = await store.riskBrief(input.userId, addDays(day, -7));

  const quotes = await deps.quotes(universe, false);
  const prices = new Map([...quotes].map(([t, q]) => [t, q.price]));
  const val = valueTwin(book.positions, book.cash, prices);
  if (val.value === null || !(val.value > 0)) return stop("no_prices", val.value === null ? `no price for ${val.missing.join(", ")}` : "the copy is worth nothing");
  if (!deps.model) return stop("no_model", "no ANTHROPIC_API_KEY");
  const sectorOf = (t: string) => twinSectorOf(t, deps.sectorLookup);

  const inputs: InputRef[] = [
    ...events.map(docInput),
    ...(macro ? [docInput(macro)] : []),
    ...(risk ? [docInput(risk)] : []),
    { kind: "portfolio", id: `twin_book:${book.id}`, label: "Falcon's paper copy", asOf: book.updatedAt },
    ...[...quotes.values()].filter((q) => Date.parse(q.at) <= t0 + 60_000).map((q): InputRef => ({ kind: "quote", id: `quote:${q.symbol}`, label: `${q.symbol} quote`, asOf: q.at })),
  ];
  let run: { id: string; startedAt: string };
  try {
    run = await store.startRun({ agent: TWIN_AGENT.id, layer: "user", trigger: input.trigger, triggerRef: input.triggerRef ?? null, userId: input.userId, jobId: input.jobId ?? null, tickers: universe, inputs, startedAt });
  } catch (err) {
    return { result: { ...result, status: "failed", error: err instanceof Error ? err.message.slice(0, 300) : "run start failed" }, plan: null };
  }
  result.runId = run.id;
  const roundId = newId("rd", t0);
  result.roundId = roundId;

  const material = twinMaterial({
    day,
    rows: val.rows.map((r) => ({ ticker: r.ticker, weight: r.weight, sector: sectorOf(r.ticker) })),
    cashWeight: val.cash / val.value,
    universe,
    left,
    events,
    macro,
    risk,
  });
  let usage: Usage = { ...ZERO_USAGE };
  let json: unknown;
  try {
    const answer = await deps.model.call({ agent: TWIN_AGENT, system: twinSystemPrompt(left), user: material, schema: TWIN_SCHEMA as unknown as Record<string, unknown>, mock: () => ({ view: "Nothing in today's research calls for a change.", decisions: [] }) });
    usage = answer.usage;
    json = answer.json;
    result.model = answer.model;
    result.costUsd = usage.costUsd;
    log(`model ${answer.model}: ${usage.inputTokens} in, ${usage.outputTokens} out, $${usage.costUsd.toFixed(4)}`);
  } catch (err) {
    const error = err instanceof Error ? err.message.slice(0, 300) : "model call failed";
    await store.finishRun(run.id, { status: /credit|billing/i.test(error) ? "no_credit" : "failed", model: TWIN_AGENT.model, error }).catch(() => undefined);
    return { result: { ...result, status: "failed", error }, plan: null };
  }
  result.view = typeof (json as { view?: unknown } | null)?.view === "string" ? (json as { view: string }).view.slice(0, 600) : null;
  result.decisions = parseDecisions(json);
  const { orders, dropped } = clipDecisions({ positions: book.positions, cash: book.cash, prices, decisions: result.decisions, left, universe: new Set(universe), sectorOf });
  result.orders = orders;
  result.dropped = dropped;
  // The round has run: one a day, whatever the fills do next.
  await store.markRound(book.id, day);
  const plan: TwinPlan = {
    day,
    t0,
    runId: run.id,
    roundId,
    view: result.view,
    decisions: result.decisions,
    orders,
    dropped,
    events: events.map((d) => ({ id: d.id, tickers: d.tickers })),
    riskId: risk?.id ?? null,
    prices: Object.fromEntries(prices),
    value: val.value,
    model: result.model,
    usage,
  };
  return { result: { ...result, status: "decided" }, plan };
}

/** A fill step needs this much time left to start another order (a document, a Compliance review, the fill). */
export const TWIN_FILL_MIN_MS = 20_000;

/**
 * The fill step: per order, a fresh checked quote, a twin_trade document
 * that Compliance clears, the paper fill; then one feed post and the run
 * closed. With `deadlineMs` it stops between orders when less than
 * TWIN_FILL_MIN_MS is left (always after at least one) and returns its
 * progress for the next step. Safe to run again after a crash: an order
 * already filled in this round (twin_trades.round_id) is not filled twice.
 */
export async function fillTwinRound(
  deps: TwinDeps,
  input: TwinRoundInput,
  plan: TwinPlan,
  progress: TwinFillProgress | null = null,
  deadlineMs: number | null = null,
): Promise<{ result: TwinRoundResult; progress: TwinFillProgress; finished: boolean }> {
  const now = deps.now ?? Date.now;
  const log = deps.log ?? (() => undefined);
  const { store } = deps;
  const p: TwinFillProgress = progress ? { ...progress, skipped: [...progress.skipped], docIds: [...progress.docIds], trades: [...progress.trades], sentences: [...progress.sentences], quotes: [...progress.quotes] } : { next: 0, skipped: [], docIds: [], trades: [], sentences: [], quotes: [] };
  const base: TwinRoundResult = { ...emptyResult(plan.day), status: "decided", roundId: plan.roundId, runId: plan.runId, events: plan.events.map((e) => e.id), view: plan.view, decisions: plan.decisions, orders: plan.orders, dropped: plan.dropped, model: plan.model, costUsd: plan.usage.costUsd };
  const view = (finished: boolean, extra: Partial<TwinRoundResult> = {}) => ({ result: { ...base, skipped: p.skipped, trades: p.trades, docIds: p.docIds, ...extra }, progress: p, finished });

  let book = await store.getBook(input.userId);
  if (!book) {
    await store.finishRun(plan.runId, { status: "failed", model: plan.model, usage: plan.usage, error: "the copy is gone" }).catch(() => undefined);
    return view(true, { status: "no_book" });
  }
  const prices = new Map(Object.entries(plan.prices));
  const eventIds = plan.events.map((e) => e.id);
  const pending = plan.orders.slice(p.next);
  const filledBefore = new Set(pending.length ? await store.roundTrades(input.userId, plan.roundId) : []);
  const fresh = pending.length ? await deps.quotes([...new Set(pending.map((o) => o.ticker))], true) : new Map<string, Quote>();
  for (const q of fresh.values()) p.quotes.push({ kind: "quote", id: `quote:${q.symbol}`, label: `${q.symbol} quote at the fill`, asOf: q.at });

  for (let i = p.next; i < plan.orders.length; i++) {
    if (deadlineMs !== null && i > p.next && deadlineMs - now() < TWIN_FILL_MIN_MS) {
      p.next = i;
      return view(false);
    }
    const o = plan.orders[i]!;
    if (filledBefore.has(o.ticker) && !p.trades.some((t) => t.ticker === o.ticker)) {
      p.skipped.push({ ticker: o.ticker, why: "already filled in an earlier attempt of this round" });
      continue;
    }
    const q = fresh.get(o.ticker) ?? null;
    const at = now();
    const problem = twinQuoteProblem(q, at, deps.maxQuoteAgeMs);
    if (problem || !q) {
      p.skipped.push({ ticker: o.ticker, why: `quote check: ${problem ?? "no quote"}` });
      continue;
    }
    const fill = twinFill(o, q, book.cash);
    if (!fill) {
      p.skipped.push({ ticker: o.ticker, why: "no cash left at the fill price" });
      continue;
    }
    // Weights at the checked quote, from the copy as it stands now (earlier fills of this round included).
    const nowPrices = new Map(prices);
    nowPrices.set(o.ticker, q.price);
    const v = valueTwin(book.positions, book.cash, nowPrices).value ?? plan.value;
    const heldNow = book.positions.find((x) => x.ticker === o.ticker)?.shares ?? 0;
    const after = Math.max(0, o.side === "buy" ? heldNow + fill.shares : heldNow - fill.shares);
    const facts = new FactBook();
    const fBefore = facts.add(`${o.ticker} share of Falcon's copy before the trade`, (heldNow * q.price) / v, "pct", "Falcon's paper copy (code)", q.at);
    const fAfter = facts.add(`${o.ticker} share of Falcon's copy after the trade`, (after * q.price) / v, "pct", "Falcon's paper copy (code)", q.at);
    facts.add(`${o.ticker} last price`, q.price, "usd", q.source, q.at);
    facts.add(`${o.ticker} paper fill price`, fill.fillPrice, "usd", "fill model (code)", q.at);
    facts.add(`${o.ticker} shares traded on paper`, fill.shares, "text", "Falcon's paper copy (code)", q.at);
    const text = tradeSentence(o, fBefore, fAfter);
    const title = `In my copy I ${orderVerb(o)}`;
    const reviewAt = new Date(now()).toISOString();
    const onName = plan.events.filter((e) => e.tickers.includes(o.ticker)).map((e) => e.id);
    let doc: OfficeDoc;
    try {
      const drafted = await store.writeDoc({
        kind: "twin_trade",
        scope: "user",
        userId: input.userId,
        tickers: [o.ticker],
        inputs: [...(onName.length ? onName : eventIds), ...(plan.riskId ? [plan.riskId] : [])],
        facts: facts.facts,
        title,
        summary: text,
        body: { text, reason: o.reason, ticker: o.ticker, side: o.side, action: o.action, size: o.size, sizeShare: TWIN_SIZE_PCT[o.size], clippedBy: o.clippedBy, roundId: plan.roundId, paperNotAdvice: true, label: PAPER_LABEL },
        agent: TWIN_AGENT.id,
        runId: plan.runId,
        jobId: input.jobId ?? null,
        costUsd: p.docIds.length === 0 ? plan.usage.costUsd : 0,
        day: plan.day,
        knownAt: new Date(Math.min(Date.parse(q.at), Date.parse(reviewAt))).toISOString(),
      });
      const reviewed = await store.review(drafted, reviewAt, deps.compliance);
      if (reviewed.verdict.status !== "cleared") {
        p.skipped.push({ ticker: o.ticker, why: `compliance blocked it: ${reviewed.verdict.reason ?? "no reason given"}` });
        p.docIds.push(drafted.id);
        continue;
      }
      doc = reviewed.doc;
    } catch (err) {
      p.skipped.push({ ticker: o.ticker, why: `document refused: ${err instanceof Error ? err.message.slice(0, 200) : "write failed"}` });
      continue;
    }
    p.docIds.push(doc.id);
    try {
      const r = await store.recordTrade(book, { ticker: o.ticker, side: o.side, shares: fill.shares, quotePrice: q.price, quoteAt: q.at, quoteSource: q.source, bid: q.bid, ask: q.ask, fillPrice: fill.fillPrice, slippageBps: fill.slippageBps, roundId: plan.roundId, docId: doc.id, at: new Date(now()).toISOString() });
      book = r.book;
      p.trades.push(r.trade);
      p.sentences.push({ text: renderFacts(text, facts.facts).text, docId: doc.id, tradeId: r.trade.id, ticker: o.ticker, side: o.side, action: o.action, at: r.trade.at, before: (heldNow * q.price) / v, after: (after * q.price) / v });
    } catch (err) {
      const why = err instanceof Error ? err.message.slice(0, 200) : "fill refused";
      await store.block(doc.id, `the paper fill was refused: ${why}`).catch(() => undefined);
      p.skipped.push({ ticker: o.ticker, why: `fill refused: ${why}` });
    }
  }
  p.next = plan.orders.length;

  let feedItemId: string | null = null;
  if (p.sentences.length) {
    try {
      const posted = await store.post({
        userId: input.userId,
        kind: "twin_trade",
        title: null,
        body: p.sentences.map((s) => s.text).join("\n\n"),
        docId: p.sentences[0]!.docId,
        jobId: input.jobId ?? null,
        dedupeKey: `twin_trade:${plan.day}`,
        data: {
          label: PAPER_LABEL,
          roundId: plan.roundId,
          trades: p.sentences.map((s) => ({ tradeId: s.tradeId, docId: s.docId, ticker: s.ticker, side: s.side, action: s.action, weightBefore: s.before, weightAfter: s.after, at: s.at })),
        },
      });
      feedItemId = posted.id;
    } catch (err) {
      log(`feed post failed: ${err instanceof Error ? err.message : "unknown"}`);
    }
  }

  const notes = [
    plan.view ? `view: ${plan.view}` : "view: none",
    `decisions: ${plan.decisions.map((d) => `${d.action} ${d.ticker} (${d.size})`).join(", ") || "none"}`,
    ...plan.dropped.map((d) => `dropped ${d.action} ${d.ticker}: ${d.why}`),
    ...plan.orders.map((o) => `order ${o.side} ${o.ticker}${o.clippedBy.length ? `, clipped by ${o.clippedBy.join(", ")}` : ""}`),
    ...p.skipped.map((s) => `not filled ${s.ticker}: ${s.why}`),
    `trades: ${p.trades.length}`,
  ];
  await store
    .finishRun(plan.runId, { status: "ok", model: plan.model, usage: plan.usage, notes, inputs: p.quotes })
    .catch((err: unknown) => log(`run close failed: ${err instanceof Error ? err.message : "unknown"}`));
  return view(true, { feedItemId });
}

/** One whole decision round for one member (the admin CLI and tests): the decision, then every fill. Never throws for a member's state; a failed model call or store write returns `failed`. */
export async function runTwinRound(deps: TwinDeps, input: TwinRoundInput): Promise<TwinRoundResult> {
  const d = await decideTwinRound(deps, input);
  if (!d.plan) return d.result;
  return (await fillTwinRound(deps, input, d.plan)).result;
}

/* ------------------------------------------------------------------ wiring */

/** The production dependencies: the database store, Sonnet when ANTHROPIC_API_KEY is set, Yahoo quotes, the SIC sector table. */
export async function defaultTwinDeps(db: Db, o: { compliance?: ComplianceHook; log?: (line: string) => void } = {}): Promise<TwinDeps> {
  const [{ yahooQuotes }, { sectorOfTicker }, { anthropicModel }, { env }] = await Promise.all([import("../../fund/market.ts"), import("../../fund/sectors.ts"), import("../../fund/llm.ts"), import("../../env.ts")]);
  const key = env("ANTHROPIC_API_KEY");
  return {
    store: dbTwinStore(db),
    model: key ? anthropicModel(key) : null,
    compliance: o.compliance ?? codeOnlyCompliance,
    quotes: async (symbols, fresh) => {
      try {
        return await yahooQuotes(symbols, { fresh });
      } catch {
        return new Map();
      }
    },
    sectorLookup: sectorOfTicker,
    log: o.log,
  };
}

const TRIGGER: Record<string, RunTrigger> = { user: "user", alert: "alert", schedule: "schedule" };

/** Builds the Compliance hook for one round (the Sonnet hook needs the round's database, member and job) and reports what it spent. */
export type TwinComplianceFactory = (c: { db: Db; userId: string; jobId: string | null; trigger: RunTrigger; signal: AbortSignal }) => { hook: ComplianceHook; costUsd: () => number };

/**
 * The `twin` queue's handler, two steps: 0 decides (inputs, one Sonnet
 * call, sizing, the round marked) and hands the plan on in the payload; 1
 * fills (a fresh quote, the document, Compliance, the paper fill per order;
 * the post), and runs again while orders are left when its time ran short.
 * A round without orders ends in step 0. The queue refuses twin jobs while
 * OFFICE_TWIN is off. `compliance`: the hook for the trade documents (the
 * registry passes B2's Sonnet officeCompliance; code checks alone without).
 */
export function twinHandler(o: { compliance?: TwinComplianceFactory } = {}): JobHandler {
  return {
    queue: "twin",
    async step(ctx) {
      const userId = ctx.job.userId;
      if (!userId) return { kind: "fail", error: "a twin job needs its member", retryable: false };
      const trigger = TRIGGER[ctx.job.source] ?? "system";
      const comp = o.compliance?.({ db: ctx.db, userId, jobId: ctx.job.id, trigger, signal: ctx.signal }) ?? null;
      const deps = await defaultTwinDeps(ctx.db, { compliance: comp?.hook });
      const input: TwinRoundInput = { userId, trigger, triggerRef: ctx.job.eventRef, jobId: ctx.job.id, day: ctx.job.day };
      const reviewUsd = () => comp?.costUsd() ?? 0;
      const plan = ctx.job.payload.twinPlan as TwinPlan | undefined;
      if (!plan) {
        const d = await decideTwinRound(deps, input);
        if (!d.plan) {
          const noCredit = /credit|billing/i.test(d.result.error ?? "");
          if (d.result.status === "failed") return { kind: "fail", error: d.result.error ?? "twin round failed", retryable: !noCredit, noCredit, costUsd: d.result.costUsd };
          return { kind: "done", resultDocId: null, docIds: [], costUsd: d.result.costUsd };
        }
        if (!d.plan.orders.length) {
          const f = await fillTwinRound(deps, input, d.plan);
          return { kind: "done", resultDocId: f.result.docIds[0] ?? null, docIds: f.result.docIds, costUsd: d.result.costUsd };
        }
        return { kind: "continue", step: 1, payload: { ...ctx.job.payload, twinPlan: d.plan }, costUsd: d.result.costUsd };
      }
      const before = (ctx.job.payload.twinFill as TwinFillProgress | undefined) ?? null;
      const f = await fillTwinRound(deps, input, plan, before, ctx.deadlineMs);
      const newDocs = f.progress.docIds.slice(before?.docIds.length ?? 0);
      if (!f.finished) return { kind: "continue", step: 1, payload: { ...ctx.job.payload, twinFill: f.progress }, docIds: newDocs, costUsd: reviewUsd() };
      return { kind: "done", resultDocId: f.progress.docIds[0] ?? null, docIds: newDocs, costUsd: reviewUsd() };
    },
  };
}

export const TWIN_HANDLER: JobHandler = twinHandler();
