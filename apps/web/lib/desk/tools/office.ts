/**
 * Falcon AI's seven Analyst Office tools (spec section 6,
 * Falcon_Analist_Ofisi_Sema.pdf; library: packages/engine/src/office, door:
 * apps/web/lib/office/server.ts):
 *
 *   office_docs       search the office's documents (summaries and ids); free, the first place Falcon looks
 *   office_doc        one document whole: rendered text, its figures with sources, its input chain
 *   office_portfolio  the member's own positions as weights and returns, latest risk brief, theses and watch rules
 *   office_twin       Falcon Duo (a paper copy of the member's portfolio Falcon improves in their style; off until started) as weights, its trades and reasons, against the real one
 *
 * The member's own money never reaches the model: office_portfolio and
 * office_twin return weights, percent returns, tickers, theses and rules, never
 * a dollar value, total, cash amount, cost, share count or account number.
 * (The UI shows those itself, on the Falcon vs Yours card.)
 *   office_run        start research, a quant test, a risk check or a macro view (paid, daily limit, same-day repeat free)
 *   office_job        a job's state and, once done, its document
 *   thesis_save       keep the member's thesis and sell rule, once they confirmed the rule (one on
 *                     Meet Falcon's ticker shows as the answer under that question on Today)
 *
 * Every member read takes the member id the route verified (ctx.userId),
 * never one from the model. runOfficeTool never throws: failures come back
 * as { error } with ok false. Relative imports only, so the shaping is
 * testable outside Next (office.test.ts).
 */

import type Anthropic from "@anthropic-ai/sdk";
import { formatFact } from "../../../../../packages/engine/src/fund/facts.ts";
import { docFromRow, type Row } from "../../../../../packages/engine/src/office/rows.ts";
import { readDoc, renderDoc, searchDocs, visibleTo, type DocWithChain } from "../../../../../packages/engine/src/office/docs.ts";
import { enqueueJob, getJob, jobView, memberUsage, type MemberUsage } from "../../../../../packages/engine/src/office/queue.ts";
import { MEMBER_JOB_MINUTES, MEMBER_QUEUES, memberJobSteps, type MemberQueue } from "../../../../../packages/engine/src/office/steps.ts";
import { listTheses, listWatchRules, saveThesis, MAX_RULE_CHARS, MAX_THESIS_CHARS } from "../../../../../packages/engine/src/office/theses.ts";
import { postFeedItem, replyToFeedItem } from "../../../../../packages/engine/src/office/feed.ts";
import { saveConfirmedThesis, savedLine } from "../../../../../packages/engine/src/office/handlers/thesis.ts";
import { memberMeta, noteSettingsOf } from "../../../../../packages/engine/src/office/handlers/notes.ts";
import { getBook, listTwinTrades } from "../../../../../packages/engine/src/office/twin.ts";
import { nyDay } from "../../../../../packages/engine/src/office/keys.ts";
import type { MemberPlan, OfficeConfig } from "../../../../../packages/engine/src/office/budget.ts";
import type { Db } from "../../../../../packages/engine/src/office/db.ts";
import { DOC_KINDS, PAPER_LABEL, type DocKind, type DocSummary, type Job, type OfficeDoc, type Thesis, type TwinBook, type TwinTrade, type Viewer, type WatchRule } from "../../../../../packages/engine/src/office/types.ts";
import type { OfficeDocRef, OfficeJobRef } from "../../office/job-card";
import type { DeskToolOutcome } from "./index";
import { meetRecordOf } from "../../today/meet";
import { ToolError, fitResult } from "./util";

/* ------------------------------------------------------------------ the member's data (supplied by the route) */

/** One of the member's positions as office_portfolio returns it (lib/office/member.ts builds these from the stored portfolio and live quotes). */
export type OfficePosition = {
  ticker: string;
  name: string;
  kind: string;
  /** Units held; negative for a short; null when the import did not show it. */
  shares: number | null;
  avgCost: number | null;
  costBasis: number | null;
  price: number | null;
  /** "live" (Yahoo, may be delayed), "close" (Falcon's stored close) or "import". */
  priceSource: string | null;
  value: number | null;
  weightPct: number | null;
  gain: number | null;
  gainPct: number | null;
  /** Today's price change, %, when the quote has it. */
  dayChangePct?: number | null;
  currency: string;
  option?: { type: string | null; strike: number | null; expiry: string | null };
};

export type OfficeHoldings = {
  /** The member's paper portfolio (Falcon Paper), not real money. */
  paper: boolean;
  positions: OfficePosition[];
  totals: { currency: string; value: number; cost: number | null; gain: number | null }[];
  cash: number | null;
  /** When the prices were read. */
  asOf: string;
};

export type OfficeToolContext = {
  /** null without DATABASE_URL: every tool answers that the office is unavailable. */
  db: Db | null;
  /** The verified member; null in the dev preview (shared documents only). */
  userId: string | null;
  config: OfficeConfig;
  /** The member's plan for the daily job limit (asked only by office_run). */
  plan: () => Promise<MemberPlan>;
  /** The member's holdings with live prices; null when nothing is stored. */
  holdings: () => Promise<OfficeHoldings | null>;
  /** Last prices for tickers the member does not hold (the Twin's copy). */
  prices?: (tickers: string[]) => Promise<Record<string, number>>;
  now?: () => number;
};

export type OfficeToolOutcome = DeskToolOutcome & {
  /** office_run: the job card the chat shows (lab/OfficeJobCard.tsx). */
  job?: OfficeJobRef;
  /** office_doc, and office_job once done: the "How I found this" link under the reply. */
  doc?: OfficeDocRef;
};

/* ------------------------------------------------------------------ definitions */

const ticker = { type: "string", description: "US stock ticker, e.g. MP, NVDA, BRK.B.", minLength: 1, maxLength: 10 } as const;

export const OFFICE_TOOLS = [
  {
    name: "office_docs",
    description:
      "Searches the Analyst Office's documents: what Falcon's office of analysts already wrote, each cleared by Compliance. Kinds: event_note (an analyst's note on a company event), test_report (a quant test of similar past events), macro_view (the day's macro view), data_pack, and the member's own risk_brief, thesis_check, twin_trade, morning_note, alert and answer. " +
      "Filter by tickers, kinds, a date range, today only, words in the title or summary, or the member's own holdings (my_tickers). Returns summaries and ids, newest first; read one whole with office_doc. Free and fast: check it first for any question about a stock, the market or the member's portfolio.",
    input_schema: {
      type: "object",
      properties: {
        tickers: { type: "array", items: ticker, maxItems: 10, description: "Only documents on any of these tickers." },
        my_tickers: { type: "boolean", description: "Only documents on the member's own holdings." },
        kinds: { type: "array", items: { type: "string", enum: [...DOC_KINDS] }, maxItems: 10, description: "Only these kinds." },
        today: { type: "boolean", description: "Only documents written today (New York date)." },
        from: { type: "string", maxLength: 10, description: "Written on or after this date, YYYY-MM-DD." },
        to: { type: "string", maxLength: 10, description: "Written on or before this date, YYYY-MM-DD." },
        text: { type: "string", maxLength: 100, description: "Words in the title or summary." },
        own_only: { type: "boolean", description: "Only the member's own documents (risk brief, thesis checks, paper trades, notes)." },
        limit: { type: "integer", minimum: 1, maximum: 20, description: "Documents to return (default 8)." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "office_doc",
    description:
      "Reads one office document whole by its id (from office_docs, office_run or office_job): its text with every figure in place, each figure with its source and as-of time, the structured parts (thesis, what would prove it wrong, test results), and its input chain: the documents it rests on, nearest first. The member gets a \"How I found this\" link to the same chain under your reply. Free.",
    input_schema: {
      type: "object",
      properties: {
        id: { type: "string", minLength: 3, maxLength: 80, description: "The document's id, e.g. od_20261219_9f1c2a7b3e or doc_20261218_9818763c." },
        depth: { type: "integer", minimum: 1, maximum: 4, description: "How far back the input chain goes (default 2)." },
      },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "office_portfolio",
    description:
      "The member's own portfolio as Falcon stores it, read for this member only: each position's weight (% of the portfolio), return since cost (%) and today's change (%); cash as a % of the account; the whole portfolio's return since cost (%); their latest risk brief from the office; the theses they told Falcon (why they hold a stock and what would make them sell); and the rules Falcon watches for them. It never gives dollar amounts, share counts or cost in dollars. Use it for questions about their holdings, concentration or returns, and before asking about or saving a thesis.",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "office_twin",
    description:
      "Falcon Duo, a paper copy of the member's portfolio that Falcon improves in the member's own style (the same kinds of assets, a similar level of risk, their reasons for each stock) and manages: whether it is off, on or paused, what it holds now as weights, every paper trade (what it did, its size as a % of Falcon Duo, Falcon's reason), and how it compares with the member's real portfolio (weights side by side, Falcon Duo's change since it started, %). It never gives dollar amounts or share counts. Every trade is on paper and labelled \"On paper, not advice\". It is off until the member starts it on Today; until Falcon's first changes it is the plain copy.",
    input_schema: {
      type: "object",
      properties: { trades: { type: "integer", minimum: 0, maximum: 30, description: "Recent paper trades to include (default 10)." } },
      additionalProperties: false,
    },
  },
  {
    name: "office_run",
    description:
      "Starts work in the Analyst Office and shows the member a live card for it: research (an analyst reads the company's latest filings and news and writes a note; a quant test of similar events follows on its own), quant (tests the latest research note on a ticker against similar past events; it needs a note from the last 10 days), risk (the member's portfolio risk brief) or macro (today's macro view). Paid: it uses one of the member's daily jobs. " +
      "It first returns a document the office already wrote today on the same ticker (free) unless use_existing is false, and the same question on the same ticker the same day returns the job already done or running (free). Returns the job's id, state and how long it should take. Call it only after the member said yes to starting it.",
    input_schema: {
      type: "object",
      properties: {
        queue: { type: "string", enum: [...MEMBER_QUEUES], description: "research, quant, risk or macro." },
        ticker: { ...ticker, description: "The company (research and quant)." },
        question: { type: "string", maxLength: 500, description: "What the member wants found out, in one sentence (their words)." },
        use_existing: { type: "boolean", description: "Default true: return today's document on the ticker instead of starting a job. False when that document does not answer the member's question." },
      },
      required: ["queue", "question"],
      additionalProperties: false,
    },
  },
  {
    name: "office_job",
    description:
      "A job's state (queued, running, done, failed, no_credit, refused) and its steps; once done, the result document's summary and id. Use it when the member asks how a job is going and when a job finished, to summarize its result.",
    input_schema: {
      type: "object",
      properties: { id: { type: "string", minLength: 36, maxLength: 36, description: "The job id from office_run." } },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "thesis_save",
    description:
      "Saves the member's thesis on one of their stocks (why they hold it) and, once they confirmed it, the rule for what would make them sell. Before saving a rule, say it back in one sentence and ask if it is right (\"I'll watch this: if data center revenue falls two quarters in a row, I'll tell you. Right?\"); call this only after they said yes, with member_confirmed true. A thesis without a rule can be saved right away. Saving the same thesis again changes nothing; a new one replaces the old.",
    input_schema: {
      type: "object",
      properties: {
        ticker,
        thesis: { type: "string", minLength: 1, maxLength: MAX_THESIS_CHARS, description: "Why they hold it, in their own words, plainly." },
        sell_rule: { type: "string", maxLength: MAX_RULE_CHARS, description: "What would make them sell, as the one sentence they confirmed." },
        member_confirmed: { type: "boolean", description: "True only after the member said yes to the rule as you said it back." },
        source: { type: "string", enum: ["chat", "meet", "first_look"], description: "Where they said it: this chat (default), their reply to Meet Falcon, or to the first look." },
      },
      required: ["ticker", "thesis"],
      additionalProperties: false,
    },
  },
] satisfies Anthropic.Beta.BetaTool[];

export type OfficeToolName = (typeof OFFICE_TOOLS)[number]["name"];
const NAMES = new Set<string>(OFFICE_TOOLS.map((t) => t.name));
export const isOfficeTool = (name: string) => NAMES.has(name);

/* ------------------------------------------------------------------ labels */

type Input = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const int = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.round(v) : typeof v === "string" && /^\d+$/.test(v.trim()) ? Number(v) : undefined);

function symbol(v: unknown): string | null {
  const s = typeof v === "string" ? v.trim().toUpperCase().replace(/^\$/, "") : "";
  return /^[A-Z0-9][A-Z0-9.\-]{0,9}$/.test(s) ? s : null;
}

const QUEUE_RUNNING: Record<MemberQueue, [string, string]> = {
  research: ["Starting research", "Started research"],
  quant: ["Starting a test", "Started a test"],
  risk: ["Starting a risk check", "Started a risk check"],
  macro: ["Starting the macro view", "Started the macro view"],
};

/** A short line for the chat's tool row. Pure. */
export function officeToolLabel(name: string, input: unknown, phase: "running" | "done" = "done"): string {
  const i = (input && typeof input === "object" ? input : {}) as Input;
  const run = phase === "running";
  const t = symbol(i.ticker);
  switch (name) {
    case "office_docs": {
      const list = Array.isArray(i.tickers) ? i.tickers.map(symbol).filter(Boolean) : [];
      const on = list.length ? ` on ${list.slice(0, 3).join(", ")}` : i.my_tickers === true ? " on your holdings" : "";
      return `${run ? "Checking" : "Checked"} the office's documents${on}`;
    }
    case "office_doc":
      return `${run ? "Reading" : "Read"} an office document`;
    case "office_portfolio":
      return `${run ? "Reading" : "Read"} your portfolio and theses`;
    case "office_twin":
      return `${run ? "Reading" : "Read"} Falcon Duo`;
    case "office_run": {
      const q = (MEMBER_QUEUES as readonly string[]).includes(String(i.queue)) ? (i.queue as MemberQueue) : "research";
      const [a, b] = QUEUE_RUNNING[q];
      return `${run ? a : b}${t && (q === "research" || q === "quant") ? ` on ${t}` : ""}`;
    }
    case "office_job":
      return `${run ? "Checking" : "Checked"} the office job`;
    case "thesis_save":
      return `${run ? "Saving" : "Saved"} your thesis${t ? ` on ${t}` : ""}`;
    default:
      return run ? `Running ${name}` : `Ran ${name}`;
  }
}

/* ------------------------------------------------------------------ shaping (pure) */

/** Body keys that are the fund's internal plumbing, never shown (run ids, the PM's decision, who wrote what). */
const INTERNAL_KEYS = /^(pmRunId|pmDecision|byAgent|ideaId|triggerStoryId|runId|jobId|costUsd|cost_usd|userId|user_id|codeVerdict)$/;

const round = (n: number | null | undefined, d = 2): number | null => (n === null || n === undefined || !Number.isFinite(n) ? null : Math.round(n * 10 ** d) / 10 ** d);

/** A rendered document's body without the internal keys, long strings cut. Pure. */
export function memberBody(body: Record<string, unknown>, maxString = 2_500): Record<string, unknown> {
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") return v.length > maxString ? `${v.slice(0, maxString)} [cut]` : v;
    if (Array.isArray(v)) return v.slice(0, 30).map(walk);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v as Record<string, unknown>).filter(([k]) => !INTERNAL_KEYS.test(k)).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return walk(body) as Record<string, unknown>;
}

/** A search hit for the model. Pure. */
export function docHit(d: DocSummary & { summary: string }) {
  return {
    id: d.id,
    kind: d.kind,
    tickers: d.tickers,
    title: d.title,
    summary: d.summary.length > 600 ? `${d.summary.slice(0, 600)}...` : d.summary,
    day: d.day,
    knownAt: d.knownAt,
    ...(d.own ? { yours: true } : {}),
    ...(d.status === "superseded" ? { superseded: true } : {}),
  };
}

/**
 * A figure in the member's own document that is about their money (a dollar amount other than a market price, a share
 * count): left out of what the model reads. Market prices, weights and returns stay. Pure.
 */
export function memberMoneyFact(f: { label: string; unit: string }): boolean {
  if (f.unit === "shares") return true;
  if (/\bshares\b|\bcash\b|\bcost\b|\bnotional\b|\baccount\b|\bvalue\b/i.test(f.label)) return true;
  return f.unit === "usd" && !/\bprice\b/i.test(f.label);
}

/** office_doc's result from the stored document and chain. Pure. */
export function docResult(found: DocWithChain) {
  const d = renderDoc(found.doc);
  return {
    id: d.id,
    kind: d.kind,
    tickers: d.tickers,
    title: d.title,
    summary: d.summary,
    body: memberBody(d.body),
    figures: d.facts.filter((f) => d.scope !== "user" || !memberMoneyFact(f)).slice(0, 40).map((f) => ({ id: f.id, label: f.label, value: formatFact(f), source: f.source, asOf: f.asOf })),
    day: d.day,
    knownAt: d.knownAt,
    ...(d.scope === "user" ? { yours: true } : {}),
    ...(d.status === "superseded" ? { superseded: true, note: "A later document corrects this one." } : {}),
    ...(d.kind === "twin_trade" ? { label: PAPER_LABEL } : {}),
    inputs: found.chain.map((c) => ({ id: c.id, kind: c.kind, title: c.title, day: c.day, depth: c.depth })),
    ...(found.hidden ? { inputsNotShown: found.hidden } : {}),
  };
}

/** a / b as a percent, or null. Pure. */
const pctOf = (a: number | null | undefined, b: number | null | undefined, d = 1): number | null => (a === null || a === undefined || !b || !Number.isFinite(a) || !Number.isFinite(b) ? null : round((a / b) * 100, d));

/** office_portfolio's result: weights, percent returns, theses and rules; never a dollar amount, share count or account number. Pure. */
export function portfolioResult(h: OfficeHoldings | null, riskBrief: (DocSummary & { summary: string }) | null, theses: Thesis[], rules: WatchRule[]) {
  const positions = (h?.positions ?? []).slice(0, 60).map((p) => ({
    ticker: p.ticker,
    name: p.name,
    ...(p.kind !== "stock" ? { kind: p.kind } : {}),
    weightPct: round(p.weightPct, 1),
    returnSinceCostPct: p.costBasis ? round(p.gainPct, 1) : null,
    ...(p.dayChangePct !== undefined && p.dayChangePct !== null ? { dayChangePct: round(p.dayChangePct, 2) } : {}),
    ...(p.currency !== "USD" ? { currency: p.currency } : {}),
    ...(p.option ? { option: p.option } : {}),
  }));
  const main = h?.totals[0];
  const cashPct = h && h.cash !== null && main ? pctOf(h.cash, main.value + h.cash) : null;
  return {
    stored: Boolean(h && h.positions.length),
    ...(h?.paper ? { paper: true, note: "This is the member's paper portfolio (not real money)." } : {}),
    positions,
    ...(main && main.cost && main.gain !== null ? { returnSinceCostPct: pctOf(main.gain, main.cost) } : {}),
    ...(cashPct !== null ? { cashPct } : {}),
    ...(h ? { pricesAsOf: h.asOf } : {}),
    riskBrief: riskBrief ? { id: riskBrief.id, title: riskBrief.title, summary: riskBrief.summary, day: riskBrief.day } : null,
    theses: theses.map((t) => ({
      ticker: t.ticker,
      thesis: t.thesis,
      sellRule: t.sellRule,
      ruleConfirmed: Boolean(t.confirmedAt),
      savedAt: t.createdAt,
      ...(t.lastCheckState ? { lastCheck: t.lastCheckState, lastCheckedAt: t.lastCheckedAt } : {}),
    })),
    watchRules: rules.slice(0, 30).map((r) => ({ ticker: r.ticker, rule: r.ruleText, kind: r.kind, state: r.state, ...(r.lastTriggeredAt ? { lastTriggeredAt: r.lastTriggeredAt } : {}) })),
    money: "Weights and percent returns only. Falcon never shares the member's dollar amounts with you; for what the portfolio is worth, point them to the Falcon vs Yours card.",
    source: "The member's portfolio as stored in Falcon (their import or paper portfolio), weighted with live or last-close prices; theses and rules are what they told Falcon.",
  };
}

type TwinHolding = { ticker: string; shares: number };

/** One paper trade as office_twin reads it: the action word, its size as a share of Falcon Duo, Falcon's reason. */
export type TwinTradeIn = Pick<TwinTrade, "day" | "at" | "ticker" | "side" | "docId"> & { reason?: string | null; action?: string | null; sizePct?: number | null; weightAfterPct?: number | null };

const ACTION_WORDS: Record<string, string> = { buy: "bought", add: "added to", trim: "trimmed", exit: "sold all of" };

/** A twin_trade document's action and size (its before and after weights in the copy, fractions). Pure. */
export function twinTradeFacts(d: Pick<OfficeDoc, "facts" | "body">): { action: string | null; sizePct: number | null; weightAfterPct: number | null } {
  const w = (end: string) => {
    const f = d.facts.find((x) => x.unit === "pct" && typeof x.value === "number" && x.label.endsWith(end));
    return f ? (f.value as number) : null;
  };
  const before = w("before the trade");
  const after = w("after the trade");
  const action = typeof d.body.action === "string" ? d.body.action : null;
  return { action, sizePct: before !== null && after !== null ? round(Math.abs(after - before) * 100, 1) : null, weightAfterPct: after !== null ? round(after * 100, 1) : null };
}

/** office_twin's result: the copy (the book, or the member's holdings when no book exists yet) as weights, trades and the comparison; never a dollar amount or share count. Pure. */
export function twinResult(
  book: Pick<TwinBook, "status" | "enabledAt" | "seededAt" | "startValue" | "cash" | "positions" | "currency"> | null,
  trades: TwinTradeIn[],
  h: OfficeHoldings | null,
  prices: Record<string, number>,
) {
  const yours = new Map<string, { shares: number; weight: number | null }>();
  for (const p of h?.positions ?? []) {
    if (!p.ticker || p.kind === "option" || p.shares === null) continue;
    const cur = yours.get(p.ticker) ?? { shares: 0, weight: 0 };
    cur.shares += p.shares;
    cur.weight = cur.weight === null || p.weightPct === null ? null : cur.weight + p.weightPct;
    yours.set(p.ticker, cur);
  }
  const copy: TwinHolding[] = book ? book.positions.map((p) => ({ ticker: p.ticker, shares: p.shares })) : [...yours].map(([ticker, y]) => ({ ticker, shares: y.shares }));
  const price = (t: string) => prices[t] ?? null;
  let twinValue: number | null = null;
  if (book) {
    twinValue = book.cash;
    for (const r of copy) {
      const p = price(r.ticker);
      if (p === null) {
        twinValue = null;
        break;
      }
      twinValue += r.shares * p;
    }
  }
  const twinWeight = (t: string): number | null => {
    if (!book) return round(yours.get(t)?.weight ?? 0, 1);
    const c = copy.find((x) => x.ticker === t);
    if (!c) return 0;
    const p = price(t);
    return p === null ? null : pctOf(c.shares * p, twinValue);
  };
  const tickers = [...new Set([...copy.map((c) => c.ticker), ...yours.keys()])].sort();
  return {
    label: PAPER_LABEL,
    status: !book ? "copy" : book.enabledAt === null ? "off" : book.status,
    ...(book
      ? {
          startedAt: book.seededAt,
          ...(twinValue !== null ? { cashPct: pctOf(book.cash, twinValue) } : {}),
          ...(twinValue !== null && book.startValue > 0 ? { twinChangePct: round(((twinValue - book.startValue) / book.startValue) * 100, 2) } : {}),
        }
      : { note: "Falcon Duo is off: the member has not started it. Once started it is a paper copy of their portfolio that Falcon improves in their style. The weights shown are the member's own." }),
    ...(book && !trades.length
      ? { note: book.enabledAt === null ? "Falcon Duo is off: the member has not started it (the Activate card on Today, or Start Duo on the Falcon vs Yours card)." : "Falcon has not made its first changes yet: Falcon Duo is still the paper copy of the member's portfolio." }
      : {}),
    holdings: tickers.slice(0, 60).map((t) => ({ ticker: t, twinWeightPct: twinWeight(t), yourWeightPct: yours.has(t) ? round(yours.get(t)!.weight, 1) : 0 })),
    trades: trades.map((t) => ({
      day: t.day,
      at: t.at,
      ticker: t.ticker,
      action: (t.action && ACTION_WORDS[t.action]) || (t.side === "buy" ? "bought" : "sold"),
      ...(t.sizePct !== undefined && t.sizePct !== null ? { sizePctOfDuo: t.sizePct } : {}),
      ...(t.weightAfterPct !== undefined && t.weightAfterPct !== null ? { weightAfterPct: t.weightAfterPct } : {}),
      reason: t.reason ?? null,
      ...(t.docId ? { docId: t.docId } : {}),
      label: PAPER_LABEL,
    })),
    money: "Weights and percent changes only. Falcon never shares dollar amounts or share counts of the member's portfolio or Falcon Duo with you; for what either is worth, point them to the Falcon vs Yours card.",
    source: "Falcon Duo, Falcon's paper portfolio (twin_books, twin_trades), weighted with live quotes or the last close.",
  };
}

/** How old a research note a member's quant test may test. */
const QUANT_NOTE_DAYS = 10;

/** Parsed office_run input, or the error for the model. Pure. */
export function parseRunInput(i: Input): { queue: MemberQueue; ticker: string | null; question: string; useExisting: boolean } {
  const queue = String(i.queue ?? "");
  if (!(MEMBER_QUEUES as readonly string[]).includes(queue)) throw new ToolError(`queue must be one of ${MEMBER_QUEUES.join(", ")}.`);
  const q = queue as MemberQueue;
  const t = i.ticker === undefined || i.ticker === null || i.ticker === "" ? null : symbol(i.ticker);
  if (i.ticker && !t) throw new ToolError("ticker must be a US stock symbol, e.g. MP.");
  if ((q === "research" || q === "quant") && !t) throw new ToolError(`${q} needs the company's ticker.`);
  const question = str(i.question)?.slice(0, 500);
  if (!question) throw new ToolError("question is required: what the member wants found out, in one sentence.");
  return { queue: q, ticker: q === "research" || q === "quant" ? t : null, question, useExisting: i.use_existing !== false };
}

/** Parsed thesis_save input, or the error for the model. Pure. */
export function parseThesisInput(i: Input): { ticker: string; thesis: string; sellRule: string | null; confirmed: boolean; source: "chat" | "meet" | "first_look" } {
  const t = symbol(i.ticker);
  if (!t) throw new ToolError("ticker must be a US stock symbol, e.g. MP.");
  const thesis = str(i.thesis);
  if (!thesis) throw new ToolError("thesis is empty: write why the member holds it, in their words.");
  if (thesis.length > MAX_THESIS_CHARS) throw new ToolError(`thesis is over ${MAX_THESIS_CHARS} characters; shorten it.`);
  const sellRule = str(i.sell_rule) ?? null;
  if (sellRule && sellRule.length > MAX_RULE_CHARS) throw new ToolError(`sell_rule is over ${MAX_RULE_CHARS} characters; keep it to one sentence.`);
  const confirmed = i.member_confirmed === true;
  if (sellRule && !confirmed)
    throw new ToolError("Not saved. Say the rule back to the member in one sentence and ask if it is right; call thesis_save again with member_confirmed true after they agree. Or save the thesis alone, without sell_rule.");
  const source = i.source === "meet" || i.source === "first_look" ? i.source : "chat";
  return { ticker: t, thesis, sellRule, confirmed, source };
}

/** Which of today's documents answer a member-started job on its own (free). */
const EXISTING_KINDS: Record<MemberQueue, DocKind[]> = {
  research: ["event_note", "test_report"],
  quant: ["test_report"],
  risk: ["risk_brief"],
  macro: ["macro_view"],
};

/** The job as the chat card shows it. Pure. */
export function jobRef(job: Job, existing: boolean): OfficeJobRef {
  const v = jobView(job);
  const minutes = (MEMBER_QUEUES as readonly string[]).includes(job.queue) ? MEMBER_JOB_MINUTES[job.queue as MemberQueue] : null;
  return { ...v, expectedMinutes: minutes, ...(existing ? { existing: true } : {}) };
}

/** The job for the model: no owner, payload or cost (jobView), plus the plain duration. Pure. */
function jobForModel(ref: OfficeJobRef) {
  return {
    id: ref.id,
    queue: ref.queue,
    tickers: ref.tickers,
    state: ref.state,
    steps: ref.steps.map((s) => ({ label: s.label, state: s.state })),
    ...(ref.resultDocId ? { resultDocId: ref.resultDocId } : {}),
    ...(ref.note ? { note: ref.note } : {}),
  };
}

/* ------------------------------------------------------------------ the runner */

/** Rendered titles and summaries for search hits or a chain (fund documents come rendered; office ones cite {F3}). */
export async function renderedHits<T extends DocSummary>(db: Db, hits: T[], viewer: Viewer): Promise<T[]> {
  const need = hits.filter((h) => /\{F\d+\}/.test(`${h.title} ${h.summary}`)).map((h) => h.id);
  if (!need.length) return hits;
  const r = await db.query<{ r: Row }>("select to_jsonb(x) as r from public.office_doc_index x where id = any($1::text[])", [need]);
  const byId = new Map<string, OfficeDoc>();
  for (const row of r.rows) {
    const d = docFromRow(row.r);
    if (visibleTo(d, viewer)) byId.set(d.id, renderDoc(d));
  }
  return hits.map((h) => {
    const d = byId.get(h.id);
    return d ? { ...h, title: d.title, summary: d.summary } : h;
  });
}

/** Today's documents that already answer a member-started job. */
async function existingDocs(db: Db, viewer: Viewer, queue: MemberQueue, ticker: string | null, day: string): Promise<DocSummary[]> {
  if (queue === "risk") return searchDocs(db, { viewer, kinds: EXISTING_KINDS.risk, ownOnly: true, day, limit: 3 });
  if (queue === "macro") return searchDocs(db, { viewer, kinds: EXISTING_KINDS.macro, day, limit: 3 });
  return ticker ? searchDocs(db, { viewer, tickers: [ticker], kinds: EXISTING_KINDS[queue], day, limit: 5 }) : [];
}

const SIGN_IN = "The member is not signed in, so their portfolio, theses and jobs cannot be read. Say so in one line.";

function needMember(ctx: OfficeToolContext): string {
  if (!ctx.userId) throw new ToolError(SIGN_IN);
  return ctx.userId;
}

async function dispatch(name: string, i: Input, ctx: OfficeToolContext): Promise<{ result: unknown; job?: OfficeJobRef; doc?: OfficeDocRef; label?: string }> {
  const db = ctx.db;
  if (!db) throw new ToolError("The analyst office is unavailable on this server right now. Answer with your other tools and say so.");
  const viewer: Viewer = { userId: ctx.userId };
  const nowMs = ctx.now?.() ?? Date.now();
  const today = nyDay(nowMs);
  switch (name) {
    case "office_docs": {
      let tickers = Array.isArray(i.tickers) ? i.tickers.map(symbol).filter((t): t is string => !!t) : [];
      if (i.my_tickers === true) {
        needMember(ctx);
        const h = await ctx.holdings();
        const mine = [...new Set((h?.positions ?? []).map((p) => p.ticker).filter(Boolean))];
        if (!mine.length) return { result: { count: 0, docs: [], note: "The member has no holdings stored in Falcon." } };
        tickers = tickers.length ? tickers.filter((t) => mine.includes(t)) : mine;
      }
      const kinds = Array.isArray(i.kinds) ? i.kinds.filter((k): k is DocKind => (DOC_KINDS as readonly string[]).includes(String(k))) : undefined;
      const date = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
      if (i.own_only === true) needMember(ctx);
      const hits = await searchDocs(db, {
        viewer,
        tickers: tickers.length ? tickers : undefined,
        kinds: kinds?.length ? kinds : undefined,
        day: i.today === true ? today : undefined,
        from: date(i.from),
        to: date(i.to),
        text: str(i.text),
        ownOnly: i.own_only === true,
        limit: Math.max(1, Math.min(20, int(i.limit) ?? 8)),
      });
      const docs = (await renderedHits(db, hits, viewer)).map(docHit);
      return {
        result: {
          count: docs.length,
          today,
          docs,
          ...(docs.length ? {} : { note: "Nothing in the office matches. Answer with your other tools, or offer office_run for deeper work." }),
          source: "Falcon's Analyst Office (each document cleared by Compliance before members see it).",
        },
      };
    }
    case "office_doc": {
      const id = str(i.id);
      if (!id || !/^[A-Za-z0-9_\-]{3,80}$/.test(id)) throw new ToolError("id must be a document id from office_docs.");
      const found = await readDoc(db, id, viewer, Math.max(1, Math.min(4, int(i.depth) ?? 2)));
      if (!found) throw new ToolError("No document with this id that the member may read (it does not exist, is not cleared, or is another member's).");
      const r = docResult({ ...found, chain: await renderedHits(db, found.chain, viewer) });
      return { result: { ...r, source: "Falcon's Analyst Office" }, doc: { id: r.id, title: r.title, kind: r.kind }, label: `Read ${r.title.length > 60 ? `${r.title.slice(0, 60)}...` : r.title}` };
    }
    case "office_portfolio": {
      const userId = needMember(ctx);
      const [h, brief, theses, rules] = await Promise.all([
        ctx.holdings(),
        searchDocs(db, { viewer, kinds: ["risk_brief"], ownOnly: true, limit: 1 }),
        listTheses(db, userId),
        listWatchRules(db, userId),
      ]);
      const [b] = brief.length ? await renderedHits(db, brief, viewer) : [];
      return { result: portfolioResult(h, b ?? null, theses, rules) };
    }
    case "office_twin": {
      const userId = needMember(ctx);
      const n = Math.max(0, Math.min(30, int(i.trades) ?? 10));
      const [book, h] = await Promise.all([getBook(db, userId), ctx.holdings()]);
      // The live book's trades only: a Reset leaves the old book's on record.
      const trades = book && n ? await listTwinTrades(db, userId, n, book.id) : [];
      // The reasons: each trade's twin_trade document (the member's own), rendered.
      const ids = trades.map((t) => t.docId).filter((d): d is string => !!d);
      const reasons = new Map<string, { reason: string } & ReturnType<typeof twinTradeFacts>>();
      if (ids.length) {
        const r = await db.query<{ r: Row }>("select to_jsonb(x) as r from public.office_doc_index x where id = any($1::text[])", [ids]);
        for (const row of r.rows) {
          const d = docFromRow(row.r);
          if (visibleTo(d, viewer)) reasons.set(d.id, { reason: renderDoc(d).summary, ...twinTradeFacts(d) });
        }
      }
      const prices: Record<string, number> = {};
      for (const p of h?.positions ?? []) if (p.ticker && p.price !== null && p.kind !== "option") prices[p.ticker] = p.price;
      const missing = (book?.positions ?? []).map((p) => p.ticker).filter((t) => prices[t] === undefined);
      if (missing.length && ctx.prices) Object.assign(prices, await ctx.prices(missing).catch(() => ({})));
      return { result: twinResult(book, trades.map((t) => ({ day: t.day, at: t.at, ticker: t.ticker, side: t.side, docId: t.docId, ...(t.docId ? reasons.get(t.docId) : undefined) })), h, prices) };
    }
    case "office_run": {
      const p = parseRunInput(i);
      if (!ctx.config.requestedOn) throw new ToolError("Starting new office work is switched off right now. Answer with your other tools and say so.");
      if (p.queue === "risk") needMember(ctx);
      if (p.useExisting) {
        const have = await existingDocs(db, viewer, p.queue, p.ticker, today);
        if (have.length) {
          const docs = (await renderedHits(db, have, viewer)).map(docHit);
          return {
            result: {
              started: false,
              alreadyDoneToday: true,
              docs,
              note: "The office already wrote this today: free, no job started. Read it with office_doc and answer from it. If it does not answer the member's question, call office_run again with use_existing false.",
            },
            label: `Found today's ${p.queue === "macro" ? "macro view" : p.queue === "risk" ? "risk brief" : `work on ${p.ticker}`}`,
          };
        }
      }
      // A quant test tests a research note's read: the latest note on the ticker the member may read (handlers/quant.ts needs its id).
      let eventRef: string | null = null;
      if (p.queue === "quant") {
        const [note] = await searchDocs(db, { viewer, tickers: [p.ticker!], kinds: ["event_note"], from: new Date(nowMs - QUANT_NOTE_DAYS * 86_400_000).toISOString(), limit: 1 });
        if (!note)
          return {
            result: { started: false, needsResearch: true, message: `A quant test checks a research note on ${p.ticker}, and there is none from the last ${QUANT_NOTE_DAYS} days. Offer research instead: it writes the note and queues the test on its own.` },
            label: `No research note on ${p.ticker} to test`,
          };
        eventRef = note.id;
      }
      const plan = ctx.userId ? await ctx.plan() : undefined;
      const layer = p.queue === "risk" ? "user" : "requested";
      const out = await enqueueJob(
        db,
        { queue: p.queue, source: "user", layer, userId: ctx.userId, tickers: p.ticker ? [p.ticker] : [], question: p.question, eventRef, steps: memberJobSteps(p.queue, p.ticker) },
        { config: ctx.config, plan, estimate: { withFollowUps: p.queue === "research" }, nowMs },
      );
      if (out.outcome === "refused") {
        const ref = out.job ? jobRef(out.job, false) : undefined;
        const message =
          out.reason === "member_limit"
            ? "The member has used today's research jobs; they reset at midnight New York time. Say so plainly and answer with your other tools."
            : out.reason === "system_cap"
              ? "The office has reached today's limit for this kind of work. Say so plainly, suggest tomorrow, and answer with your other tools."
              : "Starting new office work is switched off right now. Answer with your other tools and say so.";
        return { result: { started: false, refused: out.reason, message, ...(out.used !== null ? { usedToday: out.used } : {}) }, job: ref, label: "Could not start the job" };
      }
      const ref = jobRef(out.job, out.outcome === "existing");
      let usage: MemberUsage | null = null;
      if (ctx.userId && plan && layer === "requested") usage = await memberUsage(db, ctx.userId, plan, ctx.config, nowMs).catch(() => null);
      const done = ref.state === "done" && ref.resultDocId ? await readDoc(db, ref.resultDocId, viewer, 1) : null;
      return {
        result: {
          started: out.outcome === "queued",
          ...(out.outcome === "existing" ? { existing: true, note: "The same work on this ticker is already done or running today: free, nothing new was charged." } : {}),
          job: jobForModel(ref),
          expectedMinutes: ref.expectedMinutes,
          ...(usage ? { jobsLeftToday: usage.remaining, dailyLimit: usage.limit } : {}),
          ...(done ? { result: { id: done.doc.id, title: renderDoc(done.doc).title, summary: renderDoc(done.doc).summary } } : {}),
          card: "The member sees a live card with this job's steps. Tell them in one or two lines that it started and about how long it takes; do not wait for it and do not invent its findings. When it finishes the chat tells you, and you summarize it with office_job.",
        },
        job: ref,
        ...(done ? { doc: { id: done.doc.id, title: renderDoc(done.doc).title, kind: done.doc.kind } } : {}),
        label: out.outcome === "existing" ? `Found the same work ${ref.state === "done" ? "done" : "running"} today` : undefined,
      };
    }
    case "office_job": {
      const id = str(i.id);
      if (!id || !/^[0-9a-f-]{36}$/i.test(id)) throw new ToolError("id must be a job id from office_run.");
      const job = await getJob(db, id);
      // The member's own jobs, and shared work (a requested or company job carries nothing of another member in its view).
      if (!job || (job.layer === "user" && job.userId !== ctx.userId)) throw new ToolError("No such job for this member.");
      const ref = jobRef(job, false);
      const found = ref.state === "done" && ref.resultDocId ? await readDoc(db, ref.resultDocId, viewer, 2) : null;
      const doc = found ? docResult({ ...found, chain: await renderedHits(db, found.chain, viewer) }) : null;
      return {
        result: {
          job: jobForModel(ref),
          ...(doc ? { result: doc } : ref.state === "done" ? { note: "The job finished without a document the member may read." } : {}),
        },
        ...(doc ? { doc: { id: doc.id, title: doc.title, kind: doc.kind } } : {}),
      };
    }
    case "thesis_save": {
      const userId = needMember(ctx);
      const p = parseThesisInput(i);
      // A confirmed rule also becomes a watch rule (as the thesis talk saves it), so the thesis watcher checks it.
      const { thesis, rule, changed } = p.sellRule
        ? await saveConfirmedThesis(db, userId, { ticker: p.ticker, thesis: p.thesis, condition: p.sellRule, from: "member" }, p.source, null)
        : { ...(await saveThesis(db, { userId, ticker: p.ticker, thesis: p.thesis, sellRule: null, source: p.source, sourceRef: null, confirmedAt: null })), rule: null };
      if (changed) {
        await answerMeetQuestion(db, userId, thesis, rule?.id ?? null).catch((err) =>
          console.error("[desk/office]", JSON.stringify({ tool: name, step: "meet_thread", error: err instanceof Error ? err.name : "unknown" })),
        );
      }
      return {
        result: {
          saved: true,
          changed,
          ticker: thesis.ticker,
          thesis: thesis.thesis,
          sellRule: thesis.sellRule,
          note: changed
            ? `Saved. ${thesis.sellRule ? "From now on the office checks every new document on this stock against the rule. " : ""}Tell the member in one short line what you will watch.`
            : "This thesis was already saved as it is; nothing changed.",
        },
        label: `Saved your thesis on ${thesis.ticker}`,
      };
    }
    default:
      throw new ToolError(`Unknown office tool "${name}".`);
  }
}

/**
 * A saved thesis on the ticker of Meet Falcon's question answers it on Today:
 * the reason (as the member's reply) and Falcon's saved line go under the
 * question, in the thread the feed shows (GET /api/today/feed meet), as the
 * old reply box's talk did. Nothing when the question is about another ticker
 * or there is none.
 */
async function answerMeetQuestion(db: Db, userId: string, thesis: Thesis, ruleId: string | null): Promise<boolean> {
  const meta = await memberMeta(db, userId);
  const question = meetRecordOf(meta?.analyst_meet_v1)?.question;
  if (!question || question.ticker.trim().toUpperCase() !== thesis.ticker) return false;
  const lang = noteSettingsOf(meta).language;
  const { item } = await postFeedItem(db, { userId, kind: "first_message", title: "Meet Falcon", body: question.text, data: { ticker: thesis.ticker }, dedupeKey: "first_message" });
  await replyToFeedItem(db, userId, item.id, "member", thesis.thesis, { ticker: thesis.ticker, from: "chat" });
  await replyToFeedItem(db, userId, item.id, "falcon", savedLine({ ticker: thesis.ticker, condition: thesis.sellRule }, lang), { thesisSaved: { ticker: thesis.ticker, thesisId: thesis.id, ruleId } });
  return true;
}

/** Runs one office tool call. Never throws. */
export async function runOfficeTool(name: string, input: unknown, ctx: OfficeToolContext): Promise<OfficeToolOutcome> {
  const started = Date.now();
  const args = (input && typeof input === "object" && !Array.isArray(input) ? input : {}) as Input;
  const label = officeToolLabel(name, args, "done");
  try {
    const r = await dispatch(name, args, ctx);
    return { name, ok: true, content: fitResult(r.result), label: r.label ?? label, ms: Date.now() - started, ...(r.job ? { job: r.job } : {}), ...(r.doc ? { doc: r.doc } : {}) };
  } catch (err) {
    const message = err instanceof ToolError ? err.message : "The analyst office is unavailable right now. Answer with your other tools and say so.";
    // No member data in logs: the tool and the error only.
    if (!(err instanceof ToolError)) console.error("[desk/office]", JSON.stringify({ tool: name, error: err instanceof Error ? `${err.name}: ${err.message.slice(0, 200)}` : "unknown", ms: Date.now() - started }));
    return { name, ok: false, content: JSON.stringify({ error: message }), label, ms: Date.now() - started };
  }
}
