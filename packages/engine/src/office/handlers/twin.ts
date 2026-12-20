/**
 * The Twin (spec section 7F, roadmap stage 3; members see it as Falcon
 * Duo): a paper copy of one member's portfolio that Falcon improves in the
 * member's own style (the same kinds of assets, a similar level of risk,
 * their reasons for each stock) and then manages, so the member can compare
 * the two. Off until the member starts it; pause stops its rounds.
 *
 * The first round (once, while the book is not built; README "Build round"):
 *   1. Inputs: the copy (weights, kinds and sectors, never amounts), the
 *      candidates code computed in the member's kinds of assets
 *      (twin-candidates.ts: US stocks and funds with returns, volatility,
 *      valuation, sector), and the last two weeks of cleared shared research.
 *   2. One Opus call picks the improved portfolio: 5 to 20 names each with a
 *      weight word and a reason, and a cash word; figures in reasons only as
 *      fact tokens.
 *   3. Code turns the words into target weights under the caps, keeps the
 *      names the member gave a reason for (unless their sell rule fired),
 *      scales the plan back toward the copy where it would move the risk or
 *      the sector mix too far (twin-build.ts styledTargets), and sizes the
 *      orders; the round claims its day (one a day) and is exempt from the
 *      daily and weekly trade counts.
 *
 * A decision round (at most one a day, after the first):
 *   1. Inputs: the book, its research (today's cleared event_note and
 *      test_report on a name it holds; the weekly review reads the last 7
 *      days), today's macro_view, the member's latest risk_brief, and the
 *      candidates it may buy (the member's kinds of assets).
 *   2. One Sonnet call proposes changes (trim, exit, add to a held name, or
 *      buy a candidate), each with a size word and a reason.
 *   3. Code sizes and clips them to the fixed limits and the style (risk
 *      band around the copy's, kept names never sold in full; twin-plan.ts).
 *
 * Both then fill the same way (fillTwinRound): per order a fresh quote that
 * passes the quote check; a twin_trade document (user scope, figures as
 * facts, "paper, not advice") that Compliance clears; the paper fill, written
 * to the immutable twin_trades. A refused fill blocks its document. One feed
 * post per trade (a decision round) or one for the whole first round, every
 * figure from code, carrying PAPER_LABEL. The model sees weights and tickers,
 * never the member's dollar amounts, accounts or theses (the kept names are
 * code's rule, not in any prompt).
 *
 * Decide and fill are two queue steps (the plan rides in the job's payload).
 * Every step reads and writes through a TwinStore, so the same round runs on
 * the database (dbTwinStore) and in memory (memoryTwinStore: tests and the
 * admin CLI's fixture). Runs: packages/engine/src/cli/office-twin.ts (admin,
 * runTwinRound: both in one go) and the queue (`twin`, refused while
 * Falcon Duo is off; queued by triggers.ts when a test report clears, for
 * a book's first round, and for the weekly review, only for books that are on).
 *
 * Settings: everything above that is a number, a switch, a model or a prompt
 * comes from Falcon Duo's editable settings (duo-config.ts DuoConfig, stored
 * in office_config and edited from the admin's Falcon Duo page), passed as
 * `TwinDeps.config`; the defaults are what this file did before the settings
 * existed, so no stored row changes nothing.
 */

import { cleanCopy } from "../../fund/copy.ts";
import { FactBook, renderFacts } from "../../fund/facts.ts";
import type { ModelClient } from "../../fund/llm.ts";
import type { Quote } from "../../fund/paper.ts";
import { MODEL_OPUS, MODEL_SONNET, type AgentSpec } from "../../fund/roster.ts";
import { DEFAULT_DUO_CONFIG, duoMasterOn, loadDuoConfig, pctWord, renderDuoTemplate, type DuoAgentConfig, type DuoConfig } from "../duo-config.ts";
import { ZERO_USAGE, type Fact, type Usage } from "../../fund/types.ts";
import { officeCodeCompliance } from "./compliance.ts";
import { codeOnlyCompliance, codeReview, docQuerySql, draftProblems, finalVerdict, reviewDoc, setDocStatus, writeDraft, type ComplianceHook, type ComplianceVerdict } from "../docs.ts";
import type { Db } from "../db.ts";
import { feedPostProblems, postFeedItem, type FeedPost } from "../feed.ts";
import { newId, nyDay } from "../keys.ts";
import type { JobHandler } from "../queue.ts";
import { docFromRow, type Row } from "../rows.ts";
import { finishRun, startRun, type RunFinish, type RunStart } from "../runs.ts";
import { officeConfig } from "../budget.ts";
import { applyFill, buildAllowed, claimBuild, duoOn, getBook, markBuilt, markRound, needsBuild, recordTwinTrade, roundAllowed, tradesLeft, type FillInput } from "../twin.ts";
import { buildOrders, buildTargets, candidateLines, citedFromReasons, inStyle, parseBuild, portfolioRisk, remapReason, styleClasses, styledTargets, tradableSet, volLookup, type AssetClass, type TwinCandidate } from "../twin-build.ts";
import { clipDecisions, parseDecisions, twinFill, twinQuoteProblem, twinSectorOf, valueTwin, type TwinDecision, type TwinDropped, type TwinOrder } from "../twin-plan.ts";
import { PAPER_LABEL, type DocDraft, type DocKind, type InputRef, type OfficeDoc, type RunTrigger, type TwinBook, type TwinTrade } from "../types.ts";

/* ------------------------------------------------------------------ the agents */

/** The Twin's name wherever a member reads it (the default; the settings' copy.displayName). */
export const DUO = DEFAULT_DUO_CONFIG.copy.displayName;

export const TWIN_AGENT: AgentSpec = {
  id: "twin",
  name: "Twin",
  department: "pm",
  title: "Runs Falcon Duo, a paper copy of a member's portfolio improved in their style",
  model: MODEL_SONNET,
  effort: "low",
  maxTokens: 4000,
  bio: "Manages Falcon Duo, a paper copy of a member's portfolio improved in their style: at most one change a day, on new research or the weekly review. On paper, not advice.",
};

/** The build round's agent: the important call, on Opus. */
export const TWIN_BUILD_AGENT: AgentSpec = {
  ...TWIN_AGENT,
  model: MODEL_OPUS,
  effort: "medium",
  maxTokens: 12_000,
  bio: "Improves the paper copy of a member's portfolio once, in their style, from the candidates and recent research. On paper, not advice.",
};

/** An agent with the settings' model, effort and output ceiling. Pure. */
export function twinAgentSpec(base: AgentSpec, a: Pick<DuoAgentConfig, "model" | "effort" | "maxTokens">): AgentSpec {
  return { ...base, model: a.model, effort: a.effort, maxTokens: a.maxTokens };
}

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
          reason: { type: "string", description: "Two or three sentences in the first person. Figures only as fact ids like {F12}; no digits." },
        },
      },
    },
  },
} as const;

export const TWIN_BUILD_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["view", "cash", "picks"],
  properties: {
    view: { type: "string", description: "Two or three plain sentences on the portfolio as a whole, no figures." },
    cash: { type: "string", enum: ["low", "medium", "high"] },
    picks: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["ticker", "weight", "reason"],
        properties: {
          ticker: { type: "string" },
          weight: { type: "string", enum: ["small", "standard", "core"] },
          reason: { type: "string", description: "Two or three sentences in the first person. Figures only as fact ids like {F12}; no digits." },
        },
      },
    },
  },
} as const;

const CLASS_WORDS: Record<AssetClass, string> = { stock: "single stocks", stock_fund: "stock funds", bond_fund: "bond funds", commodity_fund: "gold and commodity funds" };

/** The member's kinds of assets in words ("single stocks, stock funds"), or "any". Pure. */
export const assetKindsWords = (classes: readonly AssetClass[]) => (classes.length ? classes.map((c) => CLASS_WORDS[c]).join(", ") : "any");

/** The placeholders every Twin prompt may use (duo-config.ts DUO_PLACEHOLDERS), from the settings and the round. Pure. */
export function twinPromptVars(cfg: DuoConfig, classes: readonly AssetClass[], extra: Record<string, string | number> = {}): Record<string, string | number> {
  const duo = cfg.copy.displayName;
  const asset_kinds = assetKindsWords(classes);
  const base = { duo, asset_kinds, risk_band_pct: pctWord(cfg.style.riskBand) };
  return {
    ...base,
    style_rule: renderDuoTemplate(cfg.prompts.styleRule, base),
    reason_rule: renderDuoTemplate(cfg.prompts.reasonRule, { duo }),
    max_position_pct: pctWord(cfg.limits.maxPositionPct),
    max_sector_pct: pctWord(cfg.limits.maxSectorPct),
    trades_per_day: cfg.limits.tradesPerDay,
    trades_per_week: cfg.limits.tradesPerWeek,
    build_min_names: cfg.limits.buildMinNames,
    build_max_names: cfg.limits.buildMaxNames,
    ...extra,
  };
}

/** The decision round's system prompt: the settings' agents.decision.system rendered for the round (the defaults give the prompt as it was before the settings). Pure. */
export function twinSystemPrompt(left: number, classes: readonly AssetClass[] = [], cfg: DuoConfig = DEFAULT_DUO_CONFIG, mode: TwinRoundMode = "event"): string {
  return renderDuoTemplate(cfg.agents.decision.system, twinPromptVars(cfg, classes, { trades_left: `${left} trade${left === 1 ? "" : "s"}`, mode }));
}

/** The build round's system prompt: the settings' agents.build.system rendered. Pure. */
export function twinBuildSystemPrompt(classes: readonly AssetClass[] = [], cfg: DuoConfig = DEFAULT_DUO_CONFIG): string {
  return renderDuoTemplate(cfg.agents.build.system, twinPromptVars(cfg, classes));
}

/** The settings' extra instructions under the material (nothing when empty). Pure. */
export function withExtraInstructions(material: string, extra: string): string {
  return extra.trim() ? `${material}\n\nADDITIONAL INSTRUCTIONS:\n${extra.trim()}` : material;
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}...` : s);
const pct = (w: number | null) => (w === null ? "unknown" : `${(w * 100).toFixed(1)}%`);

/**
 * Documents for the model: each one's text with its figures rendered, then
 * its facts under round ids (added to `facts`) so a reason can cite them.
 * Pure apart from the fact book.
 */
export function docLines(docs: readonly OfficeDoc[], facts: FactBook, chars = 1800, factsPerDoc = 12): string[] {
  return docs.map((d) => {
    const text = clip(renderFacts(`${d.summary}\n${typeof d.body.text === "string" ? d.body.text : ""}`, d.facts).text.trim(), chars);
    const own = d.facts
      .filter((f) => typeof f.value === "number" || f.unit === "text" || f.unit === "date")
      .slice(0, factsPerDoc)
      .map((f) => {
        const id = facts.add(f.label, f.value, f.unit, f.source, f.asOf);
        return `  ${id}  ${f.label}: ${renderFacts(`{${f.id}}`, d.facts).text}`;
      });
    return [`[${d.kind} ${d.id} on ${d.tickers.join(", ") || "the market"}] ${renderFacts(d.title, d.facts).text}`, text, ...(own.length ? ["  Facts you may cite:", ...own] : [])].join("\n");
  });
}

/** A decision round's material: weights and sectors (no dollar amounts), the candidates and the documents. Pure apart from the fact book. */
export function twinMaterial(x: {
  day: string;
  rows: { ticker: string; weight: number | null; sector: string | null }[];
  cashWeight: number;
  candidates?: readonly TwinCandidate[];
  left: number;
  events: readonly OfficeDoc[];
  macro: OfficeDoc | null;
  risk: OfficeDoc | null;
  review?: boolean;
  facts?: FactBook;
  /** The settings' inputs (characters, facts per document, which sections show); the defaults by default. */
  inputs?: Pick<DuoConfig["inputs"], "decisionDocChars" | "factsPerDoc" | "decisionMacro" | "decisionRiskBrief" | "decisionResearch">;
}): string {
  const facts = x.facts ?? new FactBook();
  const ip = x.inputs ?? DEFAULT_DUO_CONFIG.inputs;
  const lines = (docs: readonly OfficeDoc[]) => docLines(docs, facts, ip.decisionDocChars, ip.factsPerDoc);
  return [
    `DAY: ${x.day}${x.review ? " (the weekly review)" : ""}`,
    "",
    "THE PORTFOLIO (share of its value):",
    ...(x.rows.length ? x.rows.map((r) => `- ${r.ticker}: ${pct(r.weight)}${r.sector ? `, ${r.sector}` : ", no single sector"}`) : ["- nothing held"]),
    `- Cash: ${pct(x.cashWeight)}`,
    `Trades left today: ${x.left}.`,
    "",
    "HELD NAMES AND CANDIDATES (figures with fact ids):",
    ...(x.candidates?.length ? candidateLines(x.candidates, facts) : ["- none"]),
    ...(ip.decisionResearch ? ["", x.review ? "THIS WEEK'S RESEARCH ON ITS NAMES:" : "TODAY'S RESEARCH ON ITS NAMES:", ...(x.events.length ? lines(x.events) : ["- none"])] : []),
    ...(ip.decisionMacro ? ["", x.macro ? `MACRO VIEW:\n${lines([x.macro]).join("\n")}` : "MACRO VIEW: none today."] : []),
    ...(ip.decisionRiskBrief ? ["", x.risk ? `THE MEMBER'S RISK BRIEF (their real portfolio, for context):\n${lines([x.risk]).join("\n")}` : "THE MEMBER'S RISK BRIEF: none yet."] : []),
  ].join("\n");
}

/** The first round's material: the copy (weights and sectors only), the candidates and recent research. Pure apart from the fact book. */
export function buildMaterial(x: {
  day: string;
  rows: { ticker: string; weight: number | null; sector?: string | null }[];
  cashWeight: number;
  candidates: readonly TwinCandidate[];
  docs: readonly OfficeDoc[];
  macro: OfficeDoc | null;
  facts: FactBook;
  /** The settings' inputs; the defaults by default. */
  inputs?: Pick<DuoConfig["inputs"], "buildDocChars" | "buildMacroChars" | "factsPerDoc" | "buildMacro" | "buildResearch">;
}): string {
  const ip = x.inputs ?? DEFAULT_DUO_CONFIG.inputs;
  return [
    `DAY: ${x.day}`,
    "",
    "THE COPY OF THE MEMBER'S PORTFOLIO (share of its value):",
    ...(x.rows.length ? x.rows.map((r) => `- ${r.ticker}: ${pct(r.weight)}${r.sector ? `, ${r.sector}` : ""}`) : ["- nothing held"]),
    `- Cash: ${pct(x.cashWeight)}`,
    "Anything held that you do not pick is sold.",
    "",
    "CANDIDATES (figures with fact ids; returns are price returns):",
    ...candidateLines(x.candidates, x.facts),
    ...(ip.buildResearch ? ["", "RECENT RESEARCH BY FALCON'S ANALYSTS (cleared):", ...(x.docs.length ? docLines(x.docs, x.facts, ip.buildDocChars, ip.factsPerDoc) : ["- none"])] : []),
    ...(ip.buildMacro ? ["", x.macro ? `MACRO VIEW:\n${docLines([x.macro], x.facts, ip.buildMacroChars, ip.factsPerDoc).join("\n")}` : "MACRO VIEW: none recently."] : []),
  ].join("\n");
}

/* ------------------------------------------------------------------ the store */

export type TwinStore = {
  getBook(userId: string): Promise<TwinBook | null>;
  /** The days of the book's trades in the last 8 days, one entry per trade, build fills left out. */
  tradeDays(userId: string): Promise<string[]>;
  /** Tickers the book already traded in this round (a fill step run again after a crash). */
  roundTrades(userId: string, roundId: string): Promise<string[]>;
  /** Cleared shared documents of these kinds on `day`, or from `sinceDay` on (on any of `tickers`; all tickers when empty), newest first. */
  sharedDocs(q: { tickers: string[]; kinds: DocKind[]; day?: string; sinceDay?: string; limit?: number }): Promise<OfficeDoc[]>;
  /** The member's newest cleared risk_brief on or after `sinceDay`. */
  riskBrief(userId: string, sinceDay: string): Promise<OfficeDoc | null>;
  startRun(s: RunStart): Promise<{ id: string; startedAt: string }>;
  finishRun(id: string, f: RunFinish): Promise<void>;
  writeDoc(d: DocDraft): Promise<OfficeDoc>;
  review(doc: OfficeDoc, at: string, hook: ComplianceHook): Promise<{ doc: OfficeDoc; verdict: ComplianceVerdict }>;
  block(docId: string, reason: string): Promise<void>;
  recordTrade(book: TwinBook, f: FillInput): Promise<{ trade: TwinTrade; book: TwinBook }>;
  markRound(bookId: string, day: string): Promise<void>;
  /** Names the member gave a reason for (an active thesis) whose sell rule has not fired: code never sells them in full. */
  keptNames(userId: string): Promise<string[]>;
  /** Claims the build round for `day` (false when a build or round already ran that day). */
  claimBuild(bookId: string, day: string): Promise<boolean>;
  markBuilt(bookId: string): Promise<void>;
  post(p: FeedPost): Promise<{ id: string; created: boolean }>;
};

/** The store on the office's database (the library's functions). */
export function dbTwinStore(db: Db): TwinStore {
  return {
    getBook: (userId) => getBook(db, userId),
    async tradeDays(userId) {
      const r = await db.query<{ d: string }>(
        "select to_char(t.day, 'YYYY-MM-DD') as d from public.twin_trades t join public.twin_books b on b.id = t.book_id and b.status <> 'archived' where t.user_id = $1 and not t.build and t.day > (now() at time zone 'America/New_York')::date - 8",
        [userId],
      );
      return r.rows.map((x) => x.d);
    },
    async roundTrades(userId, roundId) {
      const r = await db.query<{ ticker: string }>("select ticker from public.twin_trades where user_id = $1 and round_id = $2", [userId, roundId]);
      return r.rows.map((x) => x.ticker);
    },
    async sharedDocs(q) {
      const { where, values } = docQuerySql({ viewer: { userId: null, system: true }, statuses: ["cleared"], tickers: q.tickers, kinds: q.kinds, day: q.day, from: q.sinceDay ? `${q.sinceDay}T00:00:00Z` : undefined });
      const limit = Math.max(1, Math.min(50, q.limit ?? 20));
      const r = await db.query<{ r: Row }>(`select to_jsonb(x) as r from public.office_doc_index x where ${where} and scope = 'shared' order by created_at desc limit ${limit}`, values);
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
    async keptNames(userId) {
      try {
        const r = await db.query<{ ticker: string }>(
          `select distinct t.ticker from public.user_theses t
            where t.user_id = $1 and t.status = 'active'
              and not exists (select 1 from public.watch_rules w where w.thesis_id = t.id and w.kind = 'thesis_rule' and w.active and w.state = 'triggered')`,
          [userId],
        );
        return r.rows.map((x) => x.ticker);
      } catch (err) {
        if ((err as { code?: string }).code === "42P01") return [];
        throw err;
      }
    },
    claimBuild: (bookId, day) => claimBuild(db, bookId, day),
    markBuilt: (bookId) => markBuilt(db, bookId),
    async post(p) {
      const r = await postFeedItem(db, p);
      return { id: r.item.id, created: r.created };
    },
  };
}

export type MemoryTwinState = {
  books: TwinBook[];
  /** Names each member gave a reason for whose sell rule has not fired (keptNames). */
  kept?: { userId: string; ticker: string }[];
  trades: TwinTrade[];
  docs: OfficeDoc[];
  runs: ({ id: string; startedAt: string; start: RunStart; finish?: RunFinish })[];
  feed: (FeedPost & { id: string })[];
};

/**
 * The store in memory: tests and the admin CLI's fixture. It holds the
 * database's Twin rules too (3 trades a day, 10 in 7 days by default, the
 * settings' limits when `limits` is given; build fills only on the build day
 * and outside those counts, no sell beyond what the book holds, no buy
 * beyond its cash) and reviews documents with the same code checks.
 */
export function memoryTwinStore(state: MemoryTwinState, nowMs: () => number = Date.now, limits: Pick<DuoConfig["limits"], "tradesPerDay" | "tradesPerWeek"> = DEFAULT_DUO_CONFIG.limits): TwinStore {
  const iso = () => new Date(nowMs()).toISOString();
  const setBook = (id: string, patch: Partial<TwinBook>) => {
    state.books = state.books.map((b) => (b.id === id ? { ...b, ...patch } : b));
    return state.books.find((b) => b.id === id) ?? null;
  };
  return {
    async getBook(userId) {
      return state.books.find((b) => b.userId === userId && b.status !== "archived") ?? null;
    },
    async tradeDays(userId) {
      const live = state.books.find((b) => b.userId === userId && b.status !== "archived");
      return state.trades.filter((t) => t.userId === userId && t.bookId === live?.id && !t.build).map((t) => t.day);
    },
    async roundTrades(userId, roundId) {
      return state.trades.filter((t) => t.userId === userId && t.roundId === roundId).map((t) => t.ticker);
    },
    async sharedDocs(q) {
      return state.docs
        .filter((d) => d.scope === "shared" && d.status === "cleared" && q.kinds.includes(d.kind) && (q.day ? d.day === q.day : true) && (q.sinceDay ? d.day >= q.sinceDay : true) && (!q.tickers.length || d.tickers.some((t) => q.tickers.includes(t))))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, q.limit ?? 20);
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
      const current = state.books.find((b) => b.id === book.id) ?? book;
      if (f.build) {
        if (current.lastBuildDay !== day) throw new Error(`twin_trades: no build round ran for this book on ${day}`);
      } else {
        if (mine.filter((t) => t.day === day && !t.build).length >= limits.tradesPerDay) throw new Error(`twin_trades: the copy already made ${limits.tradesPerDay} trades on ${day}`);
        if (tradesLeft(mine.filter((t) => !t.build).map((t) => t.day), day, limits) <= 0) throw new Error(`twin_trades: the copy already made ${limits.tradesPerWeek} trades in the 7 days to ${day}`);
      }
      const positions = applyFill(book.positions, f);
      const notional = f.shares * f.fillPrice;
      const cash = book.cash + (f.side === "sell" ? notional : -notional);
      if (cash < -1e-6) throw new Error("the copy has no leverage: not enough cash for this buy");
      const { build, ...rest } = f;
      const trade: TwinTrade = { ...rest, id: newId("tt", Date.parse(at)), bookId: book.id, userId: book.userId, day, at, notional, knownAt: f.quoteAt, build: build === true };
      state.trades.push(trade);
      const next = setBook(book.id, { cash, positions, updatedAt: at })!;
      return { trade, book: next };
    },
    async markRound(bookId, day) {
      setBook(bookId, { lastRoundDay: day });
    },
    async keptNames(userId) {
      return [...new Set((state.kept ?? []).filter((k) => k.userId === userId).map((k) => k.ticker))];
    },
    async claimBuild(bookId, day) {
      const b = state.books.find((x) => x.id === bookId);
      if (!b || !duoOn(b) || b.lastBuildDay === day || b.lastRoundDay === day) return false;
      setBook(bookId, { lastBuildDay: day, lastRoundDay: day });
      return true;
    },
    async markBuilt(bookId) {
      const b = state.books.find((x) => x.id === bookId);
      if (b && !b.builtAt) setBook(bookId, { builtAt: iso() });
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
  /** The candidate universe (held names included); absent: only held names (no new buys, no build). `coreFunds`: the settings' funds always offered. Never throws. */
  candidates?: (q: { held: string[]; stocks: number; asOf: string; coreFunds?: readonly string[] }) => Promise<TwinCandidate[]>;
  now?: () => number;
  /** Quote age allowed at the fill (default: the settings' execution.maxQuoteAgeMin, 20 minutes; the CLI fixture may allow the last close). */
  maxQuoteAgeMs?: number;
  log?: (line: string) => void;
  /** Falcon Duo's settings (duo-config.ts); DEFAULT_DUO_CONFIG when absent. */
  config?: DuoConfig;
  /** The stored settings' version (loadDuoConfig), written in the round's run notes ("config v3"). */
  configVersion?: number;
  /** The OFFICE_TWIN flag (officeConfig().twinOn) for the settings' master switch (duoMasterOn): when given and Duo is off, decideTwinRound stops with `switched_off` before any spend. Absent: no master check (tests, the admin CLI's --force). */
  envTwinOn?: boolean;
};

/** How many stocks each kind of round offers the model by default (funds and held names come on top; the settings' candidates.buildStocks and roundStocks). */
export const BUILD_STOCKS = DEFAULT_DUO_CONFIG.candidates.buildStocks;
export const ROUND_STOCKS = DEFAULT_DUO_CONFIG.candidates.roundStocks;

export type TwinRoundMode = "event" | "review";
export type TwinRoundInput = {
  userId: string;
  trigger: RunTrigger;
  triggerRef?: string | null;
  jobId?: string | null;
  day?: string;
  mode?: TwinRoundMode;
  /** The step's deadline (epoch ms), when it has one: a build needs TWIN_BUILD_STEP_MS of it. */
  deadlineMs?: number | null;
};

/** Time a build's decision step needs by default (the Opus call over the candidates; the settings' execution.buildStepMs); a shorter step leaves the build for a runner with longer steps, before any spend. */
export const TWIN_BUILD_STEP_MS = DEFAULT_DUO_CONFIG.execution.buildStepMs;

/** `switched_off`: the settings switch this kind of round off (or Duo as a whole); nothing spent. */
export type TwinRoundStatus = "no_book" | "off" | "paused" | "switched_off" | "already_ran" | "no_event" | "no_trades_left" | "no_prices" | "no_model" | "no_candidates" | "too_few_names" | "needs_long_step" | "decided" | "failed";

export type TwinRoundResult = {
  status: TwinRoundStatus;
  kind: TwinPlan["kind"];
  day: string;
  roundId: string | null;
  runId: string | null;
  /** The documents that made the round (a decision round's research; the build's recent research). */
  events: string[];
  view: string | null;
  decisions: TwinDecision[];
  orders: TwinOrder[];
  dropped: TwinDropped[];
  /** Orders not filled: quote check, compliance or the database refused. */
  skipped: { ticker: string; why: string }[];
  trades: TwinTrade[];
  docIds: string[];
  feedItemIds: string[];
  model: string | null;
  costUsd: number;
  error: string | null;
};

const docInput = (d: OfficeDoc): InputRef => ({ kind: "doc", id: d.id, label: clip(d.title, 120), asOf: d.knownAt });
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Money as the post's title and lead show it: $850, $1.2k, $14k, $1.3M. Pure. */
export function compactMoney(v: number): string {
  const a = Math.abs(v);
  const s = a >= 1e6 ? `${(a / 1e6).toFixed(a >= 1e7 ? 0 : 1)}M` : a >= 1000 ? `${(a / 1000).toFixed(a >= 10_000 ? 0 : 1)}k` : a.toFixed(0);
  return `${v < 0 ? "-" : ""}$${s.replace(/\.0(?=[kM])/, "")}`;
}

/** A trade's title, from code: "Putting $14k into KKR", "Adding $2k to XAR", "Trimming MP", "Selling all of MP"; `money` the amount as shown (or a fact token in the document). Pure. */
export function tradeTitle(o: Pick<TwinOrder, "action" | "ticker" | "heldBefore">, money: string): string {
  if (o.action === "exit") return `Selling all of ${o.ticker}`;
  if (o.action === "trim") return `Trimming ${o.ticker}`;
  return o.heldBefore ? `Adding ${money} to ${o.ticker}` : `Putting ${money} into ${o.ticker}`;
}

/**
 * The trade document's text, figures as fact tokens: code's opening line
 * ("I put {F6} into KKR, now {F2} of Falcon Duo.") and the reason. Pure.
 */
export function tradeSentence(o: Pick<TwinOrder, "action" | "ticker" | "heldBefore">, ids: { before: string; after: string; amount: string }, reason: string, duo = DUO): string {
  const lead =
    o.action === "exit"
      ? `I sold all of ${o.ticker}, which was {${ids.before}} of ${duo}.`
      : o.action === "trim"
        ? `I sold {${ids.amount}} of ${o.ticker}, from {${ids.before}} to {${ids.after}} of ${duo}.`
        : o.heldBefore
          ? `I added {${ids.amount}} to ${o.ticker}, from {${ids.before}} to {${ids.after}} of ${duo}.`
          : `I put {${ids.amount}} into ${o.ticker}, now {${ids.after}} of ${duo}.`;
  return `${lead} ${reason}`.trim();
}

/**
 * What the decision step hands the fill step: the job's payload between the
 * two queue steps (plain JSON), so a slow model answer and the fills never
 * share one step's time.
 */
export type TwinPlan = {
  /** A build round (exempt from the trade counts) or a decision round. */
  kind: "build" | "event" | "review";
  /** The book the round decided for (a Reset in between makes a new one: the fills stop). */
  bookId?: string;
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
  /** The round's prices and the book's value at them (the fallback value at a fill). */
  prices: Record<string, number>;
  value: number;
  /** The book's start value (its return in the post). */
  startValue: number;
  /** The facts the orders' reasons cite (round ids). */
  facts: Fact[];
  /** Company names the candidates carried, for the post. */
  names: Record<string, string>;
  /** The member's style in this round (the run's notes). */
  style?: TwinStyleNote;
  /** The settings' version the round decided on (the run's notes). */
  configVersion?: number;
  model: string | null;
  usage: Usage;
};

/** One filled order's line for the feed post. */
export type TwinSentence = {
  text: string;
  title: string;
  docId: string;
  tradeId: string;
  ticker: string;
  side: TwinOrder["side"];
  action: TwinOrder["action"];
  at: string;
  before: number;
  after: number;
  shares: number;
  fillPrice: number;
  notional: number;
  /** The book's return against its start value right after this fill (fraction). */
  bookReturn: number | null;
};

/** The fill step's progress, kept in the payload when a fill step runs out of time. */
export type TwinFillProgress = {
  /** Index of the next order to fill. */
  next: number;
  skipped: { ticker: string; why: string }[];
  docIds: string[];
  trades: TwinTrade[];
  sentences: TwinSentence[];
  feedItemIds: string[];
  /** Quotes read at the fills (the run's closing inputs). */
  quotes: InputRef[];
};

const emptyResult = (day: string): TwinRoundResult => ({ status: "failed", kind: "event", day, roundId: null, runId: null, events: [], view: null, decisions: [], orders: [], dropped: [], skipped: [], trades: [], docIds: [], feedItemIds: [], model: null, costUsd: 0, error: null });

type Decided = { result: TwinRoundResult; plan: TwinPlan | null };

/** The member's style for a round: the kinds of assets of the copy the book started from, its weights at today's prices, each name's volatility and the copy's risk (null without a priced copy: books made before 2026-12-19). */
export function styleOfBook(book: Pick<TwinBook, "seed" | "seedCash">, cands: readonly TwinCandidate[], prices: ReadonlyMap<string, number>) {
  const seed = book.seed.filter((p) => p.shares > 0);
  const kind = new Map(cands.map((c) => [c.ticker, c.kind]));
  const classes = styleClasses(seed.map((p) => ({ ticker: p.ticker, kind: kind.get(p.ticker) ?? "stock" })));
  const v = valueTwin(seed, book.seedCash ?? 0, prices);
  const copy = new Map(v.value && v.value > 0 ? v.rows.filter((r) => r.weight !== null).map((r) => [r.ticker, r.weight!] as const) : []);
  const volOf = volLookup(cands, [...copy.keys()]);
  return { classes, copy, volOf, anchor: copy.size ? portfolioRisk(copy, volOf) : null };
}

/** The style's numbers for the run's notes. */
export type TwinStyleNote = { classes: AssetClass[]; k: number | null; riskCopy: number | null; riskPlan: number | null; riskAfter: number | null; shiftPlan: number | null; kept: string[] };

/**
 * The decision step: the build round while the book is not built, else a
 * decision round (an event on a held name, or the weekly review). Inputs,
 * one model call, code's sizing, the day claimed. Returns the plan for
 * fillTwinRound, or null when the round stopped.
 */
export async function decideTwinRound(deps: TwinDeps, input: TwinRoundInput): Promise<Decided> {
  const now = deps.now ?? Date.now;
  const log = deps.log ?? (() => undefined);
  const t0 = now();
  const day = input.day ?? nyDay(t0);
  const result = emptyResult(day);
  const stop = (status: TwinRoundStatus, why?: string): Decided => {
    if (why) log(`${status}: ${why}`);
    return { result: { ...result, status }, plan: null };
  };
  const cfg = deps.config ?? DEFAULT_DUO_CONFIG;
  if (deps.envTwinOn !== undefined && !duoMasterOn(cfg, deps.envTwinOn)) return stop("switched_off", "Falcon Duo is switched off (the settings' master switch over OFFICE_TWIN)");
  const book = await deps.store.getBook(input.userId);
  if (!book) return stop("no_book");
  if (!duoOn(book)) return stop(book.enabledAt === null ? "off" : "paused");
  if (needsBuild(book)) {
    if (!cfg.switches.builds) {
      log("switched_off: first rounds are switched off in the settings");
      return { result: { ...result, kind: "build", status: "switched_off" }, plan: null };
    }
    return decideBuildRound(deps, input, book, t0, day);
  }
  const mode: TwinRoundMode = input.mode ?? "event";
  if (mode === "review" ? !cfg.switches.weeklyReview : !cfg.switches.eventRounds) {
    log(`switched_off: ${mode === "review" ? "weekly reviews" : "event rounds"} are switched off in the settings`);
    return { result: { ...result, kind: mode, status: "switched_off" }, plan: null };
  }
  return decideManageRound(deps, input, book, t0, day);
}

async function decideManageRound(deps: TwinDeps, input: TwinRoundInput, book: TwinBook, t0: number, day: string): Promise<Decided> {
  const log = deps.log ?? (() => undefined);
  const startedAt = new Date(t0).toISOString();
  const mode: TwinRoundMode = input.mode ?? "event";
  const result: TwinRoundResult = { ...emptyResult(day), kind: mode };
  const stop = (status: TwinRoundStatus, why?: string): Decided => {
    if (why) log(`${status}: ${why}`);
    return { result: { ...result, status }, plan: null };
  };
  const { store } = deps;
  const cfg = deps.config ?? DEFAULT_DUO_CONFIG;
  const ip = cfg.inputs;
  if (book.lastRoundDay === day) return stop("already_ran", `a round already ran on ${day}`);
  const held = book.positions.filter((p) => p.shares > 0).map((p) => p.ticker).sort();
  if (!held.length && mode === "event") return stop("no_event", "the book holds nothing");

  // Research on the held names, known before this round started (no look-ahead): today's, or the week's in the review.
  const known = (d: OfficeDoc) => Date.parse(d.knownAt) <= t0 + 60_000;
  const kinds = cfg.schedule.researchKinds as DocKind[];
  const events = held.length && kinds.length ? (await store.sharedDocs(mode === "review" ? { tickers: held, kinds, sinceDay: addDays(day, -ip.reviewLookbackDays), limit: ip.reviewDocLimit } : { tickers: held, kinds, day })).filter(known) : [];
  result.events = events.map((d) => d.id);
  if (!roundAllowed(book, day, mode === "review" || events.length > 0)) return stop("no_event", `no cleared ${kinds.join(" or ") || "research"} on ${held.join(", ")} on ${day}`);
  const left = tradesLeft(await store.tradeDays(input.userId), day, cfg.limits);
  if (left <= 0) return stop("no_trades_left", `${cfg.limits.tradesPerDay} trades today or ${cfg.limits.tradesPerWeek} this week already`);
  const macro = ip.decisionMacro ? ((await store.sharedDocs({ tickers: [], kinds: ["macro_view"], day })).filter(known)[0] ?? null) : null;
  const risk = ip.decisionRiskBrief ? await store.riskBrief(input.userId, addDays(day, -ip.riskBriefDays)) : null;

  // The copy's names come along for the style's figures (kinds of assets, volatility); only held names read "held".
  const seedNames = book.seed.filter((p) => p.shares > 0).map((p) => p.ticker);
  const heldSet = new Set(held);
  const raw = deps.candidates ? await deps.candidates({ held: [...new Set([...held, ...seedNames])], stocks: cfg.candidates.roundStocks, asOf: startedAt, coreFunds: cfg.candidates.coreFunds }) : [];
  const candidates = raw.map((c) => ({ ...c, held: heldSet.has(c.ticker) }));
  const quotes = await deps.quotes([...new Set([...held, ...candidates.map((c) => c.ticker)])], false);
  const prices = new Map([...quotes].map(([t, q]) => [t, q.price]));
  const val = valueTwin(book.positions, book.cash, prices);
  if (val.value === null || !(val.value > 0)) return stop("no_prices", val.value === null ? `no price for ${val.missing.join(", ")}` : "the book is worth nothing");
  if (!deps.model) return stop("no_model", "no ANTHROPIC_API_KEY");
  const sectorOf = (t: string) => twinSectorOf(t, deps.sectorLookup);
  const style = styleOfBook(book, candidates, prices);
  // New buys off: only held names are offered (and tradable).
  const offered = candidates.filter((c) => prices.has(c.ticker) && (c.held || (cfg.switches.newBuys && inStyle(c, style.classes))));
  const universe = tradableSet(offered, held, prices);
  const kept = cfg.switches.keepThesisNames ? await store.keptNames(input.userId) : [];

  const inputs: InputRef[] = [
    ...events.map(docInput),
    ...(macro ? [docInput(macro)] : []),
    ...(risk ? [docInput(risk)] : []),
    { kind: "portfolio", id: `twin_book:${book.id}`, label: "Falcon's paper portfolio", asOf: book.updatedAt },
    ...[...quotes.values()].filter((q) => Date.parse(q.at) <= t0 + 60_000).slice(0, 80).map((q): InputRef => ({ kind: "quote", id: `quote:${q.symbol}`, label: `${q.symbol} quote`, asOf: q.at })),
  ];
  let run: { id: string; startedAt: string };
  try {
    run = await store.startRun({ agent: TWIN_AGENT.id, layer: "user", trigger: input.trigger, triggerRef: input.triggerRef ?? null, userId: input.userId, jobId: input.jobId ?? null, tickers: held, inputs, startedAt });
  } catch (err) {
    return { result: { ...result, status: "failed", error: err instanceof Error ? err.message.slice(0, 300) : "run start failed" }, plan: null };
  }
  result.runId = run.id;
  const roundId = newId("rd", t0);
  result.roundId = roundId;

  const facts = new FactBook();
  const material = twinMaterial({
    day,
    rows: val.rows.map((r) => ({ ticker: r.ticker, weight: r.weight, sector: sectorOf(r.ticker) })),
    cashWeight: val.cash / val.value,
    candidates: offered,
    left,
    events,
    macro,
    risk,
    review: mode === "review",
    facts,
    inputs: ip,
  });
  const agent = twinAgentSpec(TWIN_AGENT, cfg.agents.decision);
  let usage: Usage = { ...ZERO_USAGE };
  let json: unknown;
  try {
    const answer = await deps.model.call({ agent, system: twinSystemPrompt(left, style.classes, cfg, mode), user: withExtraInstructions(material, cfg.agents.decision.extraInstructions), schema: TWIN_SCHEMA as unknown as Record<string, unknown>, mock: () => ({ view: "Nothing in the research calls for a change.", decisions: [] }) });
    usage = answer.usage;
    json = answer.json;
    result.model = answer.model;
    result.costUsd = usage.costUsd;
    log(`model ${answer.model}: ${usage.inputTokens} in, ${usage.outputTokens} out, $${usage.costUsd.toFixed(4)}`);
  } catch (err) {
    const error = err instanceof Error ? err.message.slice(0, 300) : "model call failed";
    await store.finishRun(run.id, { status: /credit|billing/i.test(error) ? "no_credit" : "failed", model: agent.model, error, notes: configNotes(deps) }).catch(() => undefined);
    return { result: { ...result, status: "failed", error }, plan: null };
  }
  result.view = typeof (json as { view?: unknown } | null)?.view === "string" ? (json as { view: string }).view.slice(0, 600) : null;
  result.decisions = parseDecisions(json);
  const ids = new Set(facts.facts.map((f) => f.id));
  const { orders, dropped } = clipDecisions({
    positions: book.positions,
    cash: book.cash,
    prices,
    decisions: result.decisions,
    left,
    universe,
    sectorOf,
    facts: ids,
    keep: new Set(kept),
    risk: style.anchor && cfg.switches.riskBandInRounds ? { volOf: style.volOf, anchor: style.anchor, band: cfg.style.riskBand } : undefined,
    limits: cfg.limits,
    sizePct: cfg.sizing.decision,
  });
  result.orders = orders;
  result.dropped = dropped;
  // The round has run: one a day, whatever the fills do next.
  await store.markRound(book.id, day);
  const plan: TwinPlan = {
    kind: mode,
    bookId: book.id,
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
    prices: Object.fromEntries([...prices].filter(([t]) => held.includes(t) || orders.some((o) => o.ticker === t))),
    value: val.value,
    startValue: book.startValue,
    facts: citedFromReasons(orders.map((o) => o.reason), facts.facts),
    names: Object.fromEntries(offered.filter((c) => c.name && orders.some((o) => o.ticker === c.ticker)).map((c) => [c.ticker, c.name!])),
    style: { classes: style.classes, k: null, riskCopy: style.anchor, riskPlan: null, riskAfter: null, shiftPlan: null, kept },
    ...(deps.configVersion !== undefined ? { configVersion: deps.configVersion } : {}),
    model: result.model,
    usage,
  };
  return { result: { ...result, status: "decided" }, plan };
}

/**
 * The first round's decision: the improved copy from the copy's names and
 * the candidates in the member's kinds of assets (one Opus call), target
 * weights by code in the member's style (kept names, risk band, sector
 * move), the orders, the build day claimed (one a day; the claim also counts
 * as the day's round).
 */
async function decideBuildRound(deps: TwinDeps, input: TwinRoundInput, bookIn: TwinBook, t0: number, day: string): Promise<Decided> {
  const log = deps.log ?? (() => undefined);
  const startedAt = new Date(t0).toISOString();
  const result: TwinRoundResult = { ...emptyResult(day), kind: "build" };
  const stop = (status: TwinRoundStatus, why?: string): Decided => {
    if (why) log(`${status}: ${why}`);
    return { result: { ...result, status }, plan: null };
  };
  const { store } = deps;
  const cfg = deps.config ?? DEFAULT_DUO_CONFIG;
  const ip = cfg.inputs;
  const stepMs = cfg.execution.buildStepMs;
  if (!buildAllowed(bookIn, day)) return stop("already_ran", `a build or round already ran on ${day}`);
  if (input.deadlineMs != null && input.deadlineMs - t0 < stepMs) return stop("needs_long_step", `a build needs a step of ${stepMs / 1000} s`);
  const book = bookIn;
  const held = book.positions.filter((p) => p.shares > 0).map((p) => p.ticker).sort();
  const candidates = deps.candidates ? await deps.candidates({ held, stocks: cfg.candidates.buildStocks, asOf: startedAt, coreFunds: cfg.candidates.coreFunds }) : [];
  if (candidates.filter((c) => !c.held).length < cfg.limits.buildMinNames) return stop("no_candidates", "no candidate data");
  const quotes = await deps.quotes([...new Set([...held, ...candidates.map((c) => c.ticker)])], false);
  const prices = new Map([...quotes].filter(([, q]) => !q.currency || q.currency === "USD").map(([t, q]) => [t, q.price]));
  const val = valueTwin(book.positions, book.cash, prices);
  if (val.value === null || !(val.value > 0)) return stop("no_prices", val.value === null ? `no price for ${val.missing.join(", ")}` : "the book is worth nothing");
  if (!deps.model) return stop("no_model", "no ANTHROPIC_API_KEY");
  const sectorOf = (t: string) => twinSectorOf(t, deps.sectorLookup);
  // The style: the copy's kinds of assets (from the book's seed, or what it holds when the seed is empty) and its weights now.
  const kindOf = new Map(candidates.map((c) => [c.ticker, c.kind]));
  const classes = styleClasses((book.seed.length ? book.seed : book.positions).filter((p) => p.shares > 0).map((p) => ({ ticker: p.ticker, kind: kindOf.get(p.ticker) ?? "stock" })));
  const offered = candidates.filter((c) => prices.has(c.ticker) && (c.held || inStyle(c, classes)));
  const universe = tradableSet(offered, held, prices);
  const copy = new Map(val.rows.filter((r) => r.weight !== null).map((r) => [r.ticker, r.weight!] as const));
  const volOf = volLookup(candidates, [...copy.keys()]);
  const kept = cfg.switches.keepThesisNames ? await store.keptNames(input.userId) : [];
  const known = (d: OfficeDoc) => Date.parse(d.knownAt) <= t0 + 60_000;
  const researchKinds = cfg.schedule.researchKinds as DocKind[];
  const docs = ip.buildResearch && researchKinds.length ? (await store.sharedDocs({ tickers: [], kinds: researchKinds, sinceDay: addDays(day, -ip.buildResearchDays), limit: ip.buildDocLimit })).filter(known) : [];
  const macro = ip.buildMacro ? ((await store.sharedDocs({ tickers: [], kinds: ["macro_view"], sinceDay: addDays(day, -ip.buildMacroDays), limit: 1 })).filter(known)[0] ?? null) : null;
  result.events = docs.map((d) => d.id);

  const inputs: InputRef[] = [
    ...docs.map(docInput),
    ...(macro ? [docInput(macro)] : []),
    { kind: "portfolio", id: `twin_book:${book.id}`, label: "Falcon's paper portfolio", asOf: book.updatedAt },
    { kind: "prices", id: "prices_daily:twin_candidates", label: `Daily prices of ${offered.length} candidates`, asOf: startedAt },
  ];
  let run: { id: string; startedAt: string };
  try {
    run = await store.startRun({ agent: TWIN_AGENT.id, layer: "user", trigger: input.trigger, triggerRef: input.triggerRef ?? null, userId: input.userId, jobId: input.jobId ?? null, tickers: held, inputs, startedAt });
  } catch (err) {
    return { result: { ...result, status: "failed", error: err instanceof Error ? err.message.slice(0, 300) : "run start failed" }, plan: null };
  }
  result.runId = run.id;
  const roundId = newId("rd", t0);
  result.roundId = roundId;
  const facts = new FactBook();
  const material = buildMaterial({ day, rows: val.rows.map((r) => ({ ticker: r.ticker, weight: r.weight, sector: sectorOf(r.ticker) })), cashWeight: val.cash / val.value, candidates: offered, docs, macro, facts, inputs: ip });
  const agent = twinAgentSpec(TWIN_BUILD_AGENT, cfg.agents.build);
  let usage: Usage = { ...ZERO_USAGE };
  let json: unknown;
  try {
    const answer = await deps.model.call({
      agent,
      system: twinBuildSystemPrompt(classes, cfg),
      user: withExtraInstructions(material, cfg.agents.build.extraInstructions),
      schema: TWIN_BUILD_SCHEMA as unknown as Record<string, unknown>,
      mock: () => ({
        view: "The same kinds of names as yours, spread a little wider.",
        cash: "low",
        picks: [...offered.filter((c) => c.held), ...offered.filter((c) => !c.held).slice(0, Math.max(3, cfg.limits.buildMinNames - held.length))].map((c) => ({
          ticker: c.ticker,
          weight: c.kind === "fund" ? "core" : "standard",
          reason: c.held ? "It is one of yours and still fits the portfolio." : "It adds a large, liquid name of the same kind as yours.",
        })),
      }),
    });
    usage = answer.usage;
    json = answer.json;
    result.model = answer.model;
    result.costUsd = usage.costUsd;
    log(`model ${answer.model}: ${usage.inputTokens} in, ${usage.outputTokens} out, $${usage.costUsd.toFixed(4)}`);
  } catch (err) {
    const error = err instanceof Error ? err.message.slice(0, 300) : "model call failed";
    await store.finishRun(run.id, { status: /credit|billing/i.test(error) ? "no_credit" : "failed", model: agent.model, error, notes: configNotes(deps) }).catch(() => undefined);
    return { result: { ...result, status: "failed", error }, plan: null };
  }
  const answer = parseBuild(json);
  result.view = answer.view;
  const ids = new Set(facts.facts.map((f) => f.id));
  const t = buildTargets(answer, { allowed: universe, sectorOf, facts: ids, limits: cfg.limits, units: cfg.sizing.buildUnits, cashShare: cfg.sizing.cash });
  result.decisions = t.targets.map((x) => ({ ticker: x.ticker, action: "add", size: x.word === "core" ? "large" : x.word === "standard" ? "medium" : "small", reason: x.reason }));
  if (t.targets.length < cfg.limits.buildMinNames) {
    const error = `the build picked ${t.targets.length} usable names (at least ${cfg.limits.buildMinNames})`;
    await store.finishRun(run.id, { status: "failed", model: result.model, usage, error, notes: [...configNotes(deps), ...t.dropped.map((d) => `dropped ${d.ticker}: ${d.why}`)] }).catch(() => undefined);
    return { result: { ...result, status: "too_few_names", dropped: t.dropped, error }, plan: null };
  }
  const styled = styledTargets({ plan: t.targets, copy, kept: new Set(kept), volOf, sectorOf, band: cfg.style.riskBand, shift: cfg.style.sectorShift, blend: cfg.switches.styleBlend, caps: cfg.limits, coreFunds: cfg.candidates.coreFunds });
  log(`style: ${classes.join(", ") || "any"}; risk ${styled.blend.riskCopy.toFixed(3)} to ${styled.blend.riskPlan.toFixed(3)}, kept ${(styled.blend.k * 100).toFixed(0)}% of the move`);
  const o = buildOrders({ positions: book.positions, cash: book.cash, prices, targets: styled.targets, minTrade: cfg.limits, maxFills: cfg.limits.buildMaxFills });
  result.orders = o.orders;
  result.dropped = [...t.dropped, ...o.dropped];
  if (!(await store.claimBuild(book.id, day))) {
    await store.finishRun(run.id, { status: "failed", model: result.model, usage, error: `a build or round already ran on ${day}`, notes: configNotes(deps) }).catch(() => undefined);
    return { result: { ...result, status: "already_ran" }, plan: null };
  }
  const plan: TwinPlan = {
    kind: "build",
    bookId: book.id,
    day,
    t0,
    runId: run.id,
    roundId,
    view: result.view,
    decisions: result.decisions,
    orders: o.orders,
    dropped: result.dropped,
    events: docs.map((d) => ({ id: d.id, tickers: d.tickers })),
    riskId: null,
    prices: Object.fromEntries([...prices].filter(([tk]) => held.includes(tk) || o.orders.some((x) => x.ticker === tk))),
    value: val.value,
    startValue: book.startValue,
    facts: citedFromReasons(o.orders.map((x) => x.reason), facts.facts),
    names: Object.fromEntries(offered.filter((c) => c.name && o.orders.some((x) => x.ticker === c.ticker)).map((c) => [c.ticker, c.name!])),
    style: { classes, k: styled.blend.k, riskCopy: styled.blend.riskCopy, riskPlan: styled.blend.riskPlan, riskAfter: styled.blend.riskAfter, shiftPlan: styled.blend.shiftPlan, kept },
    ...(deps.configVersion !== undefined ? { configVersion: deps.configVersion } : {}),
    model: result.model,
    usage,
  };
  return { result: { ...result, status: "decided" }, plan };
}

/** A fill step needs this much time left to start another order (a document, a Compliance review, the fill); the default, the settings' execution.fillMinMs. */
export const TWIN_FILL_MIN_MS = DEFAULT_DUO_CONFIG.execution.fillMinMs;

/** The run note naming the settings' version a round ran on (none without a version). Pure. */
function configNotes(deps: Pick<TwinDeps, "configVersion">, version = deps.configVersion): string[] {
  return version !== undefined ? [`config v${version}`] : [];
}

/**
 * The fill step: per order, a fresh checked quote, a twin_trade document
 * that Compliance clears, the paper fill and (a decision round) the trade's
 * feed post; then the build's one post and the book marked built (a build),
 * and the run closed. With `deadlineMs` it stops between orders when less
 * than TWIN_FILL_MIN_MS is left (always after at least one) and returns its
 * progress for the next step. Safe to run again after a crash: an order
 * already filled in this round (twin_trades.round_id) is not filled twice.
 */
export async function fillTwinRound(
  deps: TwinDeps,
  input: TwinRoundInput,
  planIn: TwinPlan,
  progress: TwinFillProgress | null = null,
  deadlineMs: number | null = null,
): Promise<{ result: TwinRoundResult; progress: TwinFillProgress; finished: boolean }> {
  const now = deps.now ?? Date.now;
  const log = deps.log ?? (() => undefined);
  const { store } = deps;
  const cfg = deps.config ?? DEFAULT_DUO_CONFIG;
  const duo = cfg.copy.displayName;
  const fillMinMs = cfg.execution.fillMinMs;
  // Plans written before the build existed carry none of the newer fields.
  const plan: TwinPlan = { ...planIn, kind: planIn.kind ?? "event", facts: planIn.facts ?? [], names: planIn.names ?? {}, startValue: planIn.startValue ?? planIn.value };
  const build = plan.kind === "build";
  const p: TwinFillProgress = progress
    ? { ...progress, skipped: [...progress.skipped], docIds: [...progress.docIds], trades: [...progress.trades], sentences: [...progress.sentences], feedItemIds: [...(progress.feedItemIds ?? [])], quotes: [...progress.quotes] }
    : { next: 0, skipped: [], docIds: [], trades: [], sentences: [], feedItemIds: [], quotes: [] };
  const base: TwinRoundResult = { ...emptyResult(plan.day), kind: plan.kind, status: "decided", roundId: plan.roundId, runId: plan.runId, events: plan.events.map((e) => e.id), view: plan.view, decisions: plan.decisions, orders: plan.orders, dropped: plan.dropped, model: plan.model, costUsd: plan.usage.costUsd };
  const view = (finished: boolean, extra: Partial<TwinRoundResult> = {}) => ({ result: { ...base, skipped: p.skipped, trades: p.trades, docIds: p.docIds, feedItemIds: p.feedItemIds, ...extra }, progress: p, finished });

  let book = await store.getBook(input.userId);
  if (!book || (plan.bookId && book.id !== plan.bookId)) {
    await store.finishRun(plan.runId, { status: "failed", model: plan.model, usage: plan.usage, error: book ? "the book was reset" : "the book is gone" }).catch(() => undefined);
    return view(true, { status: "no_book" });
  }
  if (!duoOn(book)) {
    await store.finishRun(plan.runId, { status: "failed", model: plan.model, usage: plan.usage, error: "Falcon Duo was paused or switched off" }).catch(() => undefined);
    return view(true, { status: book.enabledAt === null ? "off" : "paused" });
  }
  const prices = new Map(Object.entries(plan.prices));
  const eventIds = plan.events.map((e) => e.id);
  const pending = plan.orders.slice(p.next);
  const filledBefore = new Set(pending.length ? await store.roundTrades(input.userId, plan.roundId) : []);
  const fresh = pending.length ? await deps.quotes([...new Set(pending.map((o) => o.ticker))], true) : new Map<string, Quote>();
  for (const q of fresh.values()) p.quotes.push({ kind: "quote", id: `quote:${q.symbol}`, label: `${q.symbol} quote at the fill`, asOf: q.at });
  for (const [t, q] of fresh) prices.set(t, q.price);

  for (let i = p.next; i < plan.orders.length; i++) {
    if (deadlineMs !== null && i > p.next && deadlineMs - now() < fillMinMs) {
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
    const problem = twinQuoteProblem(q, at, deps.maxQuoteAgeMs ?? cfg.execution.maxQuoteAgeMin * 60_000);
    if (problem || !q) {
      p.skipped.push({ ticker: o.ticker, why: `quote check: ${problem ?? "no quote"}` });
      continue;
    }
    const fill = twinFill(o, q, book.cash);
    if (!fill) {
      p.skipped.push({ ticker: o.ticker, why: "no cash left at the fill price" });
      continue;
    }
    // Weights at the checked quote, from the book as it stands now (earlier fills of this round included).
    const v = valueTwin(book.positions, book.cash, prices).value ?? plan.value;
    const heldNow = book.positions.find((x) => x.ticker === o.ticker)?.shares ?? 0;
    const shares = o.side === "sell" && o.action === "exit" ? Math.min(fill.shares, heldNow) : fill.shares;
    const after = Math.max(0, o.side === "buy" ? heldNow + shares : heldNow - shares);
    const notional = shares * fill.fillPrice;
    const facts = new FactBook();
    const fBefore = facts.add(`${o.ticker} share of Falcon's portfolio before the trade`, (heldNow * q.price) / v, "pct", "Falcon's paper portfolio (code)", q.at);
    const fAfter = facts.add(`${o.ticker} share of Falcon's portfolio after the trade`, (after * q.price) / v, "pct", "Falcon's paper portfolio (code)", q.at);
    const fAmount = facts.add(`${o.ticker} paper trade amount`, compactMoney(notional), "text", "Falcon's paper portfolio (code)", q.at);
    facts.add(`${o.ticker} last price`, q.price, "usd", q.source, q.at);
    facts.add(`${o.ticker} paper fill price`, fill.fillPrice, "usd", "fill model (code)", q.at);
    facts.add(`${o.ticker} shares traded on paper`, shares, "text", "Falcon's paper portfolio (code)", q.at);
    const reason = remapReason(o.reason, plan.facts, facts);
    const text = tradeSentence(o, { before: fBefore, after: fAfter, amount: fAmount }, reason, duo);
    const title = tradeTitle(o, `{${fAmount}}`);
    const reviewAt = new Date(now()).toISOString();
    const onName = plan.events.filter((e) => e.tickers.includes(o.ticker)).map((e) => e.id);
    let doc: OfficeDoc;
    try {
      const drafted = await store.writeDoc({
        kind: "twin_trade",
        scope: "user",
        userId: input.userId,
        tickers: [o.ticker],
        inputs: [...(onName.length ? onName : eventIds.slice(0, 20)), ...(plan.riskId ? [plan.riskId] : [])],
        facts: facts.facts,
        title,
        summary: text,
        body: {
          text,
          reason,
          ticker: o.ticker,
          side: o.side,
          action: o.action,
          size: o.size,
          ...(build ? { build: true, targetWeight: o.weightAfter } : { sizeShare: cfg.sizing.decision[o.size] }),
          clippedBy: o.clippedBy,
          roundId: plan.roundId,
          paperNotAdvice: true,
          label: PAPER_LABEL,
        },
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
      const r = await store.recordTrade(book, { ticker: o.ticker, side: o.side, shares, quotePrice: q.price, quoteAt: q.at, quoteSource: q.source, bid: q.bid, ask: q.ask, fillPrice: fill.fillPrice, slippageBps: fill.slippageBps, roundId: plan.roundId, docId: doc.id, at: new Date(now()).toISOString(), build });
      book = r.book;
      p.trades.push(r.trade);
      const valueAfter = valueTwin(book.positions, book.cash, prices).value;
      const sentence: TwinSentence = {
        text: renderFacts(text, facts.facts).text,
        title: tradeTitle(o, compactMoney(notional)),
        docId: doc.id,
        tradeId: r.trade.id,
        ticker: o.ticker,
        side: o.side,
        action: o.action,
        at: r.trade.at,
        before: (heldNow * q.price) / v,
        after: (after * q.price) / v,
        shares,
        fillPrice: fill.fillPrice,
        notional,
        bookReturn: valueAfter !== null && plan.startValue > 0 ? valueAfter / plan.startValue - 1 : null,
      };
      p.sentences.push(sentence);
      if (!build && cfg.switches.feedPosts) {
        const id = await postTrade(store, input, plan, sentence, log);
        if (id) p.feedItemIds.push(id);
      }
    } catch (err) {
      const why = err instanceof Error ? err.message.slice(0, 200) : "fill refused";
      await store.block(doc.id, `the paper fill was refused: ${why}`).catch(() => undefined);
      p.skipped.push({ ticker: o.ticker, why: `fill refused: ${why}` });
    }
  }
  p.next = plan.orders.length;

  if (build && p.sentences.length) {
    await store.markBuilt(book.id).catch((err: unknown) => log(`mark built failed: ${err instanceof Error ? err.message : "unknown"}`));
    if (cfg.switches.feedPosts) {
      const id = await postBuild(store, input, plan, book, p.sentences, prices, log, cfg);
      if (id) p.feedItemIds.push(id);
    }
  }

  const st = plan.style;
  const r3 = (x: number | null) => (x === null ? "none" : x.toFixed(3));
  const notes = [
    `kind: ${plan.kind}`,
    ...configNotes(deps, plan.configVersion ?? deps.configVersion),
    ...(st ? [`style: ${st.classes.join(", ") || "any"}; risk copy ${r3(st.riskCopy)}, plan ${r3(st.riskPlan)}, after ${r3(st.riskAfter)}; sector move ${r3(st.shiftPlan)}; share of the move kept ${r3(st.k)}; kept names ${st.kept.length}`] : []),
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
  return view(true);
}

/** The feed data of one fill (every figure from code). */
function tradeData(s: TwinSentence, plan: TwinPlan) {
  return { tradeId: s.tradeId, docId: s.docId, ticker: s.ticker, name: plan.names[s.ticker] ?? null, side: s.side, action: s.action, shares: s.shares, fillPrice: s.fillPrice, notional: s.notional, weightBefore: s.before, weightAfter: s.after, at: s.at };
}

/** One post for one trade of a decision round: title and lead from code, the reason, the trade's figures in data. */
async function postTrade(store: TwinStore, input: TwinRoundInput, plan: TwinPlan, s: TwinSentence, log: (l: string) => void): Promise<string | null> {
  try {
    const posted = await store.post({
      userId: input.userId,
      kind: "twin_trade",
      title: s.title,
      body: s.text,
      docId: s.docId,
      jobId: input.jobId ?? null,
      dedupeKey: `twin_trade:${plan.day}:${s.ticker}`,
      data: { label: PAPER_LABEL, kind: "trade", roundId: plan.roundId, bookReturn: s.bookReturn, trade: tradeData(s, plan), trades: [tradeData(s, plan)] },
    });
    return posted.id;
  } catch (err) {
    log(`feed post failed: ${err instanceof Error ? err.message : "unknown"}`);
    return null;
  }
}

/** The first round's one post: what Falcon changed in the copy, its largest names, every fill in data. */
async function postBuild(store: TwinStore, input: TwinRoundInput, plan: TwinPlan, book: TwinBook, ss: readonly TwinSentence[], prices: ReadonlyMap<string, number>, log: (l: string) => void, cfg: DuoConfig = DEFAULT_DUO_CONFIG): Promise<string | null> {
  const duo = cfg.copy.displayName;
  const val = valueTwin(book.positions, book.cash, prices);
  const rows = [...val.rows].filter((r) => r.weight !== null).sort((a, b) => b.weight! - a.weight!);
  const cashPct = val.value ? val.cash / val.value : null;
  const w = (x: number) => `${(x * 100).toFixed(1)}%`;
  const top = rows.slice(0, 3).map((r) => `${r.ticker} ${w(r.weight!)}`);
  const list = top.length > 1 ? `${top.slice(0, -1).join(", ")} and ${top[top.length - 1]}` : top[0] ?? "";
  const body = [
    `I made ${duo} from a paper copy of your portfolio and improved it in your style: ${rows.length} name${rows.length === 1 ? "" : "s"}${cashPct !== null && cashPct >= 0.005 ? ` and ${w(cashPct)} in cash` : ""}.${list ? ` The largest are ${list}.` : ""}`,
    // The model's view of the whole, only when it carries no figure (it never may).
    plan.view && !/\d/.test(plan.view) ? cleanCopy(plan.view) : "",
    cfg.copy.buildPostOutro.trim(),
  ]
    .filter(Boolean)
    .join("\n\n");
  try {
    const posted = await store.post({
      userId: input.userId,
      kind: "twin_trade",
      title: renderDuoTemplate(cfg.copy.buildPostTitle, { duo }),
      body,
      docId: ss[0]?.docId ?? null,
      jobId: input.jobId ?? null,
      dedupeKey: `twin_build:${plan.day}`,
      data: { label: PAPER_LABEL, kind: "build", roundId: plan.roundId, bookReturn: ss[ss.length - 1]?.bookReturn ?? null, trades: ss.map((s) => tradeData(s, plan)) },
    });
    return posted.id;
  } catch (err) {
    log(`feed post failed: ${err instanceof Error ? err.message : "unknown"}`);
    return null;
  }
}

/** One whole round for one member (the admin CLI and tests): the decision, then every fill. Never throws for a member's state; a failed model call or store write returns `failed`. */
export async function runTwinRound(deps: TwinDeps, input: TwinRoundInput): Promise<TwinRoundResult> {
  const d = await decideTwinRound(deps, input);
  if (!d.plan) return d.result;
  return (await fillTwinRound(deps, input, d.plan)).result;
}

/* ------------------------------------------------------------------ wiring */

/** The production dependencies: the database store, the model when ANTHROPIC_API_KEY is set, Yahoo quotes, the SIC sector table, the candidates from stored prices and Yahoo. */
export async function defaultTwinDeps(db: Db, o: { compliance?: ComplianceHook; log?: (line: string) => void; config?: DuoConfig; configVersion?: number; envTwinOn?: boolean } = {}): Promise<TwinDeps> {
  const [{ yahooQuotes }, { sectorOfTicker }, { anthropicModel }, { env }, { officeDeps }, { loadTwinCandidates }, { yahooQuoteFields }] = await Promise.all([
    import("../../fund/market.ts"),
    import("../../fund/sectors.ts"),
    import("../../fund/llm.ts"),
    import("../../env.ts"),
    import("./deps.ts"),
    import("./twin-candidates.ts"),
    import("./yahoo.ts"),
  ]);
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
    candidates: (q) => loadTwinCandidates({ data: officeDeps().data(), quoteFields: (s) => yahooQuoteFields(s), sectorOf: (t) => twinSectorOf(t, sectorOfTicker) }, q),
    log: o.log,
    config: o.config,
    configVersion: o.configVersion,
    envTwinOn: o.envTwinOn,
  };
}

const TRIGGER: Record<string, RunTrigger> = { user: "user", alert: "alert", schedule: "schedule" };

/** Builds the Compliance hook for one round (the Sonnet hook needs the round's database, member and job, and the settings' compliance agent) and reports what it spent. */
export type TwinComplianceFactory = (c: { db: Db; userId: string; jobId: string | null; trigger: RunTrigger; signal: AbortSignal; config: DuoConfig }) => { hook: ComplianceHook; costUsd: () => number };

/**
 * The trade documents' Compliance hook for one round, by the settings'
 * switches.compliance: "code" is officeCodeCompliance (no model call, the
 * factory is not asked); "model" is the factory's hook (the registry's
 * officeCompliance with agents.compliance), or null without one.
 */
export function twinCompliance(config: DuoConfig, c: Omit<Parameters<TwinComplianceFactory>[0], "config">, factory?: TwinComplianceFactory): { hook: ComplianceHook; costUsd: () => number } | null {
  if (config.switches.compliance === "code") return { hook: officeCodeCompliance(), costUsd: () => 0 };
  return factory?.({ ...c, config }) ?? null;
}

/**
 * The `twin` queue's handler, two steps: 0 decides (the build while the book
 * is not built, else a decision round: `payload.mode` "review" for the
 * weekly review, an event otherwise) and hands the plan on in the payload; 1
 * fills (a fresh quote, the document, Compliance, the paper fill and post
 * per order), and runs again while orders are left when its time ran short.
 * A round without orders ends in step 0. The queue refuses twin jobs while
 * Falcon Duo is off, and a step that finds it off (the settings' master
 * switch over OFFICE_TWIN) ends the job done without spending. Each step
 * reads the settings (loadDuoConfig, cached 30 s). `compliance`: the hook
 * for the trade documents (the registry passes B2's Sonnet officeCompliance;
 * code checks alone without, or when the settings say "code").
 */
export function twinHandler(o: { compliance?: TwinComplianceFactory } = {}): JobHandler {
  return {
    queue: "twin",
    async step(ctx) {
      const userId = ctx.job.userId;
      if (!userId) return { kind: "fail", error: "a twin job needs its member", retryable: false };
      const trigger = TRIGGER[ctx.job.source] ?? "system";
      const stored = await loadDuoConfig(ctx.db);
      const envTwinOn = officeConfig().twinOn;
      if (!duoMasterOn(stored.config, envTwinOn)) {
        if (ctx.job.payload.twinPlan) {
          const plan = ctx.job.payload.twinPlan as TwinPlan;
          await dbTwinStore(ctx.db).finishRun(plan.runId, { status: "failed", model: plan.model, usage: plan.usage, error: "Falcon Duo was switched off in the settings" }).catch(() => undefined);
        }
        return { kind: "done", resultDocId: null, docIds: [], costUsd: 0 };
      }
      const comp = twinCompliance(stored.config, { db: ctx.db, userId, jobId: ctx.job.id, trigger, signal: ctx.signal }, o.compliance);
      const deps = await defaultTwinDeps(ctx.db, { compliance: comp?.hook, config: stored.config, configVersion: stored.version, envTwinOn });
      const mode: TwinRoundMode = ctx.job.payload.mode === "review" ? "review" : "event";
      const input: TwinRoundInput = { userId, trigger, triggerRef: ctx.job.eventRef, jobId: ctx.job.id, day: ctx.job.day, mode, deadlineMs: ctx.deadlineMs };
      const reviewUsd = () => comp?.costUsd() ?? 0;
      const plan = ctx.job.payload.twinPlan as TwinPlan | undefined;
      if (!plan) {
        const d = await decideTwinRound(deps, input);
        if (!d.plan) {
          const noCredit = /credit|billing/i.test(d.result.error ?? "");
          if (d.result.status === "failed") return { kind: "fail", error: d.result.error ?? "twin round failed", retryable: !noCredit, noCredit, costUsd: d.result.costUsd };
          // Nothing spent: the build waits for a runner whose steps are long enough (the worker with --step-ms 180000, or the admin CLI).
          if (d.result.status === "needs_long_step") return { kind: "fail", error: `the build needs a step of at least ${stored.config.execution.buildStepMs / 1000} s (worker --step-ms 180000 or the admin CLI)`, retryable: false };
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
