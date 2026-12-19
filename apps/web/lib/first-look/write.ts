/**
 * Writing Falcon's first message (./shared.ts) from code's candidates
 * (./candidates.ts): the one model call's prompt and schema, the checks on
 * what it wrote, and the card's payload. Pure; ./server.ts makes the call.
 *
 * The model picks up to three notable candidates and writes a title and one
 * or two sentences for each. It sees only computed facts (tickers,
 * percentages, dates, event facts, sources), never amounts or accounts, and
 * may cite a figure only as a fact token of that candidate ({F3}). Code then
 * checks each written finding (Falcon Fund's checks, packages/engine/src/fund):
 *   - its candidate exists and is used once;
 *   - every fact token is one of that candidate's facts, and no figure is
 *     left that is not a fact token, an identifier (a form, a date, an index
 *     name) or a word-for-word quote of the candidate's source text
 *     (compliance.ts textIssues, copy.ts unsourcedNumbers);
 *   - no buy or sell advice and no price direction (ADVICE, DIRECTION);
 *   - the copy rules (dashes, middle dots, emojis fixed by cleanCopy).
 * A finding that fails is shown in code's own wording instead, and its
 * lineage says so.
 */

import { formatFact, renderFacts, citedFacts, factLines } from "../../../../packages/engine/src/fund/facts.ts";
import { textIssues } from "../../../../packages/engine/src/fund/compliance.ts";
import { cleanCopy } from "../../../../packages/engine/src/fund/copy.ts";
import type { Fact } from "../../../../packages/engine/src/fund/types.ts";
import type { Candidate, LookSetup } from "./candidates";
import type { Finding, FirstLook, LineageCheck } from "./shared";

/** At most this many findings, and this many candidates offered to the model. */
export const MAX_FINDINGS = 3;
export const MAX_OFFERED = 8;
const TITLE_MAX = 90;
const BODY_MAX = 320;

/** Advice words: buying, selling, trimming, targets, valuation calls. */
export const ADVICE =
  /\b(buy|sell|trim|accumulate|rebalance|diversify|take profits?|lock in|price target|upside|downside|bullish|bearish|undervalued|overvalued|cheap|expensive|recommend\w*|you should|we suggest|consider (selling|buying|trimming|adding|reducing)|add (to|more)|reduce (your|the) (position|stake|exposure))\b/i;
/** A price direction: a forecast of where a stock or the market goes. */
export const DIRECTION =
  /\b(will|could|should|may|might|likely to|expected to|set to|poised to|is going to|are going to|bound to)\s+(rise|fall|drop|climb|rally|surge|soar|plunge|slide|go up|go down|gain|decline|recover|rebound|outperform|underperform|move (higher|lower|up|down))\b/i;

/** Problems a written text has against the advice and direction rules. Pure. */
export function adviceProblems(text: string): string[] {
  const out: string[] = [];
  const a = text.match(ADVICE);
  if (a) out.push(`advice wording ("${a[0]}")`);
  const d = text.match(DIRECTION);
  if (d) out.push(`a price direction ("${d[0]}")`);
  return out;
}

export type Written = { candidate: string; title: string; body: string };

export const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["findings"],
  properties: {
    findings: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["candidate", "title", "body"],
        properties: { candidate: { type: "string" }, title: { type: "string" }, body: { type: "string" } },
      },
    },
  },
} as const;

export const SYSTEM = `You write Falcon's first message to a member who has just connected their portfolio. Falcon is an investment research app. Code has already computed candidate findings from Falcon's own data, each with numbered facts. Pick at most ${MAX_FINDINGS} that this member most likely did not know and would care about, given their settings, and write each one. Fewer is better than padding: leave out a candidate that is weak, routine or obvious, and return an empty list if none is worth saying.

Rules:
- Every number must be a fact token like {F3} from that candidate's own facts. Never write a digit yourself and never spell a number out in words. Tickers, form names like 8-K and the index name S&P 500 are fine.
- A fact token renders with its own unit (%, points, pp). Never put a unit word or sign right after or before it.
- Quote outside text (a headline) only word for word, in double quotes.
- No buy, sell, trim or hold advice, no recommendation, no valuation call, and nothing about where a price will go. Say what is, never what to do or what will happen.
- Plain English, short words, calm tone. No em dashes, en dashes, middle dots, emojis, exclamation marks or hype words.
- title: one line of at most 70 characters that states the finding itself.
- body: one or two sentences of at most 240 characters on what it means for this portfolio. Do not repeat the title.
- Speak to the member as "you".
- candidate: the candidate's id (c1, c2, ...). Use each candidate at most once.`;

const HOLDING: Record<string, string> = { days_weeks: "days or weeks", months: "months", years: "years" };
const BENCH_NAME: Record<string, string> = { sp500: "S&P 500", bist100: "BIST 100", gold: "Gold", try_inflation: "Inflation in TRY", usd_cash: "USD cash" };
const TOPIC: Record<string, string> = { earnings: "earnings and guidance", filings: "SEC filings and insider trades", macro: "Fed and macro", options: "options activity", supply_chain: "suppliers and competitors", alt_data: "alternative data" };

/** The member's settings as the prompt reads them (no amounts, no accounts). Pure. */
export function settingsLines(raw: unknown, setup: LookSetup): string[] {
  const o = (v: unknown) => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
  const inv = o(o(raw).investing);
  const watching = o(o(raw).watching);
  const topics = Array.isArray(watching.topics) ? watching.topics.map((t) => TOPIC[String(t)]).filter(Boolean) : [];
  const instruments = Array.isArray(inv.instruments) ? inv.instruments.filter((x) => typeof x === "string").join(", ") : "";
  return [
    HOLDING[String(inv.holding)] ? `Holding period: ${HOLDING[String(inv.holding)]}` : "",
    instruments ? `Trades: ${instruments}` : "",
    `Benchmark: ${BENCH_NAME[setup.benchmark]}`,
    `Returns in: ${setup.currency}`,
    topics.length ? `Topics they follow: ${topics.join(", ")}` : "",
  ].filter(Boolean);
}

/** The user message: settings, then each offered candidate with its facts. Pure. */
export function userPrompt(offered: readonly Candidate[], settings: readonly string[]): string {
  const blocks = offered.map((c) =>
    [
      `${c.id} [${c.kind}] holdings: ${c.tickers.join(", ")}`,
      `What code found: ${c.draft.title}. ${c.draft.body}`,
      "Facts:",
      factLines(c.facts),
      ...(c.quotes.length ? [`Text you may quote word for word: ${c.quotes.map((q) => `"${q}"`).join(" ")}`] : []),
    ].join("\n"),
  );
  return [`Member settings:\n${settings.map((s) => `- ${s}`).join("\n")}`, `Candidates, most notable first by code's score:\n\n${blocks.join("\n\n")}`, `Answer with the findings you pick, at most ${MAX_FINDINGS}.`].join("\n\n");
}

/** The model's answer as written findings (anything malformed dropped). Pure. */
export function parseWritten(json: unknown): Written[] {
  const list = json && typeof json === "object" && Array.isArray((json as { findings?: unknown }).findings) ? (json as { findings: unknown[] }).findings : [];
  return list.flatMap((x) => {
    const f = x && typeof x === "object" ? (x as Record<string, unknown>) : {};
    return typeof f.candidate === "string" && typeof f.title === "string" && typeof f.body === "string" && f.title.trim() && f.body.trim() ? [{ candidate: f.candidate.trim(), title: f.title.trim(), body: f.body.trim() }] : [];
  });
}

/** Why a written finding cannot be shown as written (empty when it passes). Pure. */
/** Benchmark names a finding may carry (candidates.ts BENCH) whose digits are part of the name. */
const INDEX_NAMES = ["BIST 100", "S&P 500"];

export function checkWritten(w: Written, c: Candidate): string[] {
  const text = `${w.title}\n${w.body}`;
  const own = new Set(c.facts.map((f) => f.id));
  const out: string[] = [];
  const foreign = citedFacts(text).filter((id) => !own.has(id));
  if (foreign.length) out.push(`cites ${foreign.map((id) => `{${id}}`).join(", ")}, not a fact of this finding`);
  // Holding symbols and index names with digits are names, not figures.
  const names = [...c.tickers.filter((t) => /\d/.test(t)), ...INDEX_NAMES];
  const scrubbed = names.reduce((s, t) => s.split(t).join("the name"), text);
  for (const i of textIssues(scrubbed, c.facts, c.quotes, c.id)) if (i.rule !== "copy") out.push(i.detail);
  out.push(...adviceProblems(text));
  if (/\{[A-Z]+\d+\}\s*(%|percent|per cent|points?|pp|bps)\b|\{[A-Z]+\d+\}\s*%|[+$-]\{[A-Z]+\d+\}/i.test(text)) out.push("a unit or sign is written next to a fact token");
  if (w.title.length > TITLE_MAX) out.push("the title is too long");
  if (w.body.length > BODY_MAX) out.push("the text is too long");
  return out;
}

/** Facts in, copy rules applied. Pure. */
export function show(text: string, facts: readonly Fact[]): string {
  return cleanCopy(renderFacts(text, facts).text);
}

function lineageFacts(c: Candidate) {
  return c.facts.map((f) => ({ label: f.label, value: formatFact(f), source: f.source, asOf: f.asOf }));
}

function findingOf(c: Candidate, title: string, body: string, checks: LineageCheck[]): Finding {
  const key = c.facts.find((f) => f.id === c.key) ?? c.facts[0]!;
  return {
    id: c.id,
    kind: c.kind,
    tickers: c.tickers,
    title: show(title, c.facts).replace(/[.\s]+$/, ""),
    body: show(body, c.facts),
    key: { label: key.label, value: formatFact(key), source: key.source, asOf: key.asOf },
    lineage: { sources: c.sources, facts: lineageFacts(c), analysis: c.analysis.map((a) => show(a, c.facts)), test: c.test, checks },
  };
}

/**
 * The card's findings: what the model wrote, checked; a finding that fails
 * is shown in code's wording. Without a model answer (`written` null): the
 * top notable candidates in code's wording. Pure.
 */
export function assemble(candidates: readonly Candidate[], written: Written[] | null, model: string | null): { findings: Finding[]; byModel: number } {
  const notable = candidates.filter((c) => c.notable);
  const used = new Set<string>();
  const out: Finding[] = [];
  let byModel = 0;
  const codeChecks = (why: string): LineageCheck[] => [
    { ok: true, text: "Every figure is a fact code computed, with its source and time." },
    { ok: true, text: "No buy or sell wording and no price direction." },
    { ok: true, text: why },
  ];
  if (written === null) {
    for (const c of notable.slice(0, MAX_FINDINGS)) out.push(findingOf(c, c.draft.title, c.draft.body, codeChecks("Written by code from its own template (no model call).")));
    return { findings: out, byModel };
  }
  for (const w of written) {
    if (out.length >= MAX_FINDINGS) break;
    const c = notable.find((x) => x.id === w.candidate);
    if (!c || used.has(c.id)) continue;
    used.add(c.id);
    const problems = checkWritten(w, c);
    if (problems.length) {
      out.push(findingOf(c, c.draft.title, c.draft.body, [...codeChecks(`Shown in code's wording: the model's text failed a check (${problems.slice(0, 3).join("; ")}).`)]));
      continue;
    }
    byModel++;
    out.push(
      findingOf(c, w.title, w.body, [
        { ok: true, text: "Every figure in the text cites a fact code computed for this finding; no other figure is in it." },
        { ok: true, text: "No buy or sell wording and no price direction." },
        { ok: true, text: "Copy rules hold (no dashes, middle dots or emojis)." },
        { ok: true, text: `Picked and written by ${model ?? "the model"} from code's candidates.` },
      ]),
    );
  }
  return { findings: out, byModel };
}

/** The payload for the card. Pure. */
export function firstLookOf(x: { candidates: readonly Candidate[]; written: Written[] | null; model: string | null; costUsd: number; question: FirstLook["question"]; morningNote: string; nowMs: number }): FirstLook {
  const { findings, byModel } = assemble(x.candidates, x.written, x.model);
  return { version: 1, at: new Date(x.nowMs).toISOString(), findings, question: x.question, morningNote: x.morningNote, written: byModel > 0 ? "model" : "code", model: x.model, costUsd: x.costUsd };
}
