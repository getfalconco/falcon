/**
 * Server side of Meet Falcon (./meet.ts): loads what its findings read and
 * makes the one model call that names the shared story.
 *
 *   profiles  Yahoo quoteSummary (lib/desk/tools/yahoo.ts): assetProfile
 *             (sector, industry, the business summary's first sentences) for
 *             stocks and funds; topHoldings and fundProfile
 *             (each fund's top ten holdings with their weight in the fund,
 *             its category) for ETFs and funds. The look-through finding
 *             reads the top holdings.
 *   first look  lib/first-look/server.ts loadInputs and
 *             lib/first-look/candidates.ts computeCandidates over the same
 *             holdings (weights only): the past year's return against the
 *             benchmark, events in the next 14 days, material stories and
 *             filings of the last 7 days, shared key suppliers. They fill
 *             the post when the story and look-through leave room, in
 *             Falcon's own words (extrasOf: a story is told by its "what is
 *             new" line, never its headline; figures rounded), and the
 *             stories' headlines ground the model.
 *
 * The model (Sonnet, the first look's writer, one call per member and set of
 * positions) sees tickers, names, kinds, weights, sectors, industries, what
 * each business does, fund categories, the funds' top holdings and recent
 * headlines; never an amount
 * or an account. It may only name which two to four holdings share one story
 * and the story in a short phrase; ./meet-check.ts checks both. Every number
 * in the post is computed in ./meet.ts. Server only.
 */

import type { ModelClient } from "../../../../packages/engine/src/fund/llm.ts";
import { yahooSummary } from "../desk/tools/yahoo";
import { computeCandidates, lookSetupOf, type Candidate, type StoryInput } from "../first-look/candidates";
import { WRITER, loadInputs } from "../first-look/server";
import { show } from "../first-look/write";
import type { SetupBrief } from "../office-setup/shared";
import { checkStory } from "./meet-check";
import { copyProblems } from "../../../../packages/engine/src/fund/copy.ts";
import { buildMeetRecord, isFund, STORY_MIN_SHARE, type FundLine, type MeetExtra, type MeetFacts, type MeetHolding, type MeetRecord } from "./meet";

const PROFILE_MS = 8_000;
/** Holdings the model and the profiles read (the largest). */
const MAX_READ = 15;
/** Headlines per holding in the prompt. */
const MAX_HEADLINES = 2;
/** Characters of each business summary in the prompt. */
const SUMMARY_MAX = 320;

const msg = (err: unknown) => (err instanceof Error ? err.message : String(err)).replace(/postgres(ql)?:\/\/\S+/g, "postgres://***").slice(0, 160);
const yahooSymbol = (t: string) => t.toUpperCase().replace(/\./g, "-");
const norm = (t: string) => t.trim().toUpperCase().replace(/-/g, ".");

export type Profile = { sector: string | null; industry: string | null; category: string | null; top: FundLine[]; summary: string | null };

type Raw = { assetProfile?: { sector?: string; industry?: string; longBusinessSummary?: string }; fundProfile?: { categoryName?: string }; topHoldings?: { holdings?: { symbol?: string; holdingPercent?: { raw?: number } | number }[] } };

/** A business summary's first sentences, up to SUMMARY_MAX characters. Pure. */
export function summaryOf(text: unknown): string | null {
  if (typeof text !== "string" || !text.trim()) return null;
  // A sentence ends at . ! or ? followed by a space and a capital ("Corp., together" is not an end).
  const sentences = text.replace(/\s+/g, " ").trim().split(/(?<=[.!?])\s+(?=[A-Z])/);
  let out = "";
  for (const x of sentences) {
    if (out && out.length + 1 + x.length > SUMMARY_MAX) break;
    out = out ? `${out} ${x}` : x;
  }
  return out.slice(0, SUMMARY_MAX).trim();
}

/** A quoteSummary answer as a profile. Pure. */
export function profileOf(raw: unknown): Profile {
  const r = (raw ?? {}) as Raw;
  const top = (r.topHoldings?.holdings ?? []).flatMap((h): FundLine[] => {
    const p = typeof h.holdingPercent === "number" ? h.holdingPercent : h.holdingPercent?.raw;
    return typeof h.symbol === "string" && typeof p === "number" && p > 0 && p <= 1 ? [{ symbol: norm(h.symbol), pct: p * 100 }] : [];
  });
  const s = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 60) : null);
  return { sector: s(r.assetProfile?.sector), industry: s(r.assetProfile?.industry), category: s(r.fundProfile?.categoryName), top, summary: summaryOf(r.assetProfile?.longBusinessSummary) };
}

/** Each holding's profile; one that cannot be read is left out and noted. */
async function loadProfiles(holdings: readonly MeetHolding[], notes: string[]): Promise<Record<string, Profile>> {
  const signal = AbortSignal.timeout(PROFILE_MS);
  const out: Record<string, Profile> = {};
  await Promise.all(
    holdings.slice(0, MAX_READ).map(async (h) => {
      if (h.kind === "crypto") return;
      try {
        out[h.ticker] = profileOf(await yahooSummary(yahooSymbol(h.ticker), isFund(h) ? "assetProfile,topHoldings,fundProfile" : "assetProfile", signal));
      } catch (e) {
        notes.push(`${h.ticker} profile: ${msg(e)}`);
      }
    }),
  );
  return out;
}

/**
 * The holdings as a first-look brief: each position's weight stands in for
 * its value (the candidates only read weights), the rest of the portfolio as
 * cash, so a weight comes out the same as Meet Falcon's (cash included). Pure.
 */
export function briefOf(holdings: readonly MeetHolding[], nowMs: number): SetupBrief {
  const cash = Math.max(0, 100 - holdings.reduce((s, h) => s + h.weight, 0));
  return {
    accounts: [{ name: "Portfolio", broker: null, cash: null, currency: "USD" }],
    positions: [
      ...holdings.map((h) => ({ ticker: h.ticker, symbol: h.ticker, name: h.name, kind: h.kind, value: h.weight, dayChangePct: null, unrealizedPct: h.sinceCost, currency: "USD" })),
      ...(cash > 0.05 ? [{ ticker: null, symbol: "CASH", name: "Cash", kind: "cash", value: cash, dayChangePct: null, unrealizedPct: null, currency: "USD" }] : []),
    ],
    benchmark: null,
    asOf: new Date(nowMs).toISOString(),
  };
}

/** Extras handed to the post at most (it shows what room is left, a news line last). */
const MAX_EXTRAS = 4;

/** Percentages and points rounded for prose: whole numbers from 1 up ("7.63%" -> "8%"), one decimal below. Pure. */
export function roundFigures(text: string): string {
  return text.replace(/(\d+\.\d+)(%| points| pp)/g, (_, num: string, unit: string) => {
    const v = Number(num);
    return `${v >= 1 ? Math.round(v) : v.toFixed(1)}${unit}`;
  });
}

/**
 * A story's "what is new" line (Falcon's news processing) when it reads as a
 * plain sentence Falcon can say: no digits (figures come from code), no
 * quotes, no copy rule breaks. Null otherwise: the story is then left out
 * rather than its headline pasted. Pure.
 */
export function plainNews(text: string | null | undefined): string | null {
  const t = (text ?? "").replace(/\s+/g, " ").trim();
  if (t.length < 20 || t.length > 240 || /\d/.test(t) || /["\u201c\u201d\u00ab\u00bb]/.test(t) || copyProblems(t).length) return null;
  return /[.!?]$/.test(t) ? t : `${t}.`;
}

/** A news candidate in Falcon's words: what happened (the story's "what is new"), the move against the sector rounded, or the filing's form. Pure. */
function newsExtra(c: Candidate, stories: readonly StoryInput[], sectors: Readonly<Record<string, string>>): MeetExtra | null {
  const t = c.tickers[0];
  if (!t) return null;
  if (c.sources[0]?.kind === "filing") {
    const form = c.quotes[1];
    return form ? { kind: "news", text: `${t} filed ${/^(8|11|18|[AEIOU])/i.test(form) ? "an" : "a"} ${form} with the SEC this week, a kind of filing Falcon treats as a material event.`, weightOf: t } : null;
  }
  const s = stories.find((x) => norm(x.ticker) === norm(t) && x.headline === c.quotes[0]);
  const what = plainNews(s?.whatIsNew);
  if (!s || !what) return null;
  const n = s.abnormal === null ? 0 : Math.round(Math.abs(s.abnormal) * 100);
  const sector = sectors[t] ?? sectors[norm(t)];
  const move = n >= 1 ? ` Since then ${t} has done about ${n}% ${s.abnormal! >= 0 ? "better" : "worse"} than ${sector ? `other ${sector} stocks` : "similar stocks"}.` : "";
  return { kind: "news", text: `This week's news on ${t}: ${what}${move}`, weightOf: t };
}

/** The notable first-look candidates in Falcon's own words, figures rendered and rounded; a holding's weight is left for the post to add once. Pure. */
export function extrasOf(candidates: readonly Candidate[], stories: readonly StoryInput[] = [], sectors: Readonly<Record<string, string>> = {}): MeetExtra[] {
  const out: MeetExtra[] = [];
  for (const c of candidates) {
    if (!c.notable || out.length >= MAX_EXTRAS) continue;
    if (c.kind === "news") {
      const x = newsExtra(c, stories, sectors);
      if (x) out.push(x);
    } else if (c.kind === "event") {
      const t = c.tickers[0];
      out.push({ kind: "event", text: roundFigures(show(c.draft.body, c.facts).replace(/\s*It is [\d.,]+% of your portfolio\./, "")), ...(t ? { weightOf: t } : {}) });
    } else if (c.kind === "overlap" || c.kind === "return") out.push({ kind: c.kind, text: roundFigures(show(c.draft.body, c.facts)) });
  }
  return out;
}

/* ------------------------------------------------------------------ the model */

export const STORY_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["found", "tickers", "phrase"],
  properties: { found: { type: "boolean" }, tickers: { type: "array", items: { type: "string" } }, phrase: { type: "string" } },
} as const;

export const STORY_SYSTEM = `You help Falcon, an investment research app, write its first note to a member about their portfolio. Code gives you the member's holdings with their weights (percent of the portfolio), what each company or fund is, and recent news Falcon processed on them.

Decide whether two to four of these holdings ride on one shared story: one specific driver that would likely hit all of them at the same time, such as a government budget, a trade fight, a commodity, a technology wave or one group of customers. Their weights must add up to at least ${STORY_MIN_SHARE}. Use the facts given and what is widely known about these businesses: what they sell, who buys it, and which governments and policies they depend on. Be concrete: when each holding is tied to that driver through something specific, such as a material, a product or a program, name it rather than a vague umbrella. Name a story only when it is specific to these holdings and clearly true of each of them. A broad label like technology, growth stocks or the stock market does not count, and neither does a fund that simply tracks the whole market. If there is no such story, answer found false with no tickers and an empty phrase.

phrase: a noun phrase of four to twelve words that completes the sentence "they ride on the same story: ...". Plain English, lower case except names of countries, governments and agencies. No digits and no numbers in words, no tickers, no company names, no punctuation other than commas, no dashes, no advice and nothing about where prices will go.
tickers: the tickers in that story, exactly as given.`;

/** The prompt: each holding with its weight and what it is, then recent headlines. No amounts, no accounts. Pure. */
export function storyPrompt(holdings: readonly MeetHolding[], profiles: Readonly<Record<string, Profile>>, stories: readonly StoryInput[]): string {
  const lines = holdings.slice(0, MAX_READ).map((h) => {
    const p = profiles[h.ticker];
    const what = [
      p?.sector ? `sector ${p.sector}` : "",
      p?.industry ? `industry ${p.industry}` : "",
      p?.category ? `fund category ${p.category}` : "",
      p?.top.length ? `largest holdings ${p.top.slice(0, 6).map((l) => l.symbol).join(", ")}` : "",
      p?.summary ? `what it is: ${p.summary}` : "",
    ].filter(Boolean);
    return `- ${h.ticker}${h.name ? ` (${h.name})` : ""}, ${h.kind}, ${h.weight.toFixed(1)}% of the portfolio${what.length ? `; ${what.join("; ")}` : ""}`;
  });
  const by = new Map<string, StoryInput[]>();
  for (const s of [...stories].sort((a, b) => b.atMs - a.atMs)) {
    const t = norm(s.ticker);
    if ((by.get(t)?.length ?? 0) >= MAX_HEADLINES) continue;
    by.set(t, [...(by.get(t) ?? []), s]);
  }
  const news = [...by.entries()].flatMap(([t, list]) => list.map((s) => `- ${t}: "${s.headline}"${s.whatIsNew ? ` What is new: ${s.whatIsNew.slice(0, 240)}` : ""}`));
  return [`Holdings, largest first:\n${lines.join("\n")}`, news.length ? `Recent news Falcon processed on them:\n${news.join("\n")}` : "No recent news on them.", "Answer with the story, or found false."].join("\n\n");
}

/** Some two to four holdings could reach the story's share at all. Pure. */
export function storyPossible(holdings: readonly MeetHolding[]): boolean {
  const w = holdings.map((h) => h.weight).sort((a, b) => b - a);
  return w.length >= 2 && w.slice(0, 4).reduce((s, x) => s + x, 0) >= STORY_MIN_SHARE;
}

export type MeetRun = { record: MeetRecord; notes: string[]; facts: MeetFacts; usage: { inputTokens: number; outputTokens: number; thinkingTokens: number } | null; rejected: string[] };

/**
 * Meet Falcon's middle and question for these holdings. `model` null: no
 * call (the preview, tests); the story then comes from code's sector rule.
 */
export async function runMeet(x: { holdings: MeetHolding[]; rawSetup: unknown; nowMs: number; model: ModelClient | null; log?: (line: string) => void }): Promise<MeetRun> {
  const notes: string[] = [];
  const brief = briefOf(x.holdings, x.nowMs);
  const [profiles, first] = await Promise.all([
    loadProfiles(x.holdings, notes),
    loadInputs(brief, lookSetupOf(x.rawSetup), x.nowMs).catch((e) => {
      notes.push(`first look inputs: ${msg(e)}`);
      return null;
    }),
  ]);
  if (first) notes.push(...first.notes);
  const candidates = first ? computeCandidates(first.inputs) : [];
  const funds: Record<string, FundLine[]> = {};
  const sectors: Record<string, string> = {};
  for (const h of x.holdings) {
    const p = profiles[h.ticker];
    if (!p) continue;
    if (isFund(h) && p.top.length) funds[h.ticker] = p.top;
    if (!isFund(h) && p.sector) sectors[h.ticker] = p.sector;
  }
  let story: MeetFacts["story"] = null;
  let model: string | null = null;
  let costUsd = 0;
  let usage: MeetRun["usage"] = null;
  const rejected: string[] = [];
  if (x.model && storyPossible(x.holdings)) {
    const started = Date.now();
    try {
      const a = await x.model.call({
        agent: WRITER,
        system: STORY_SYSTEM,
        user: storyPrompt(x.holdings, profiles, first?.inputs.stories ?? []),
        schema: STORY_SCHEMA as unknown as Record<string, unknown>,
        mock: () => ({ found: false, tickers: [], phrase: "" }),
      });
      model = a.model;
      costUsd = a.usage.costUsd;
      usage = { inputTokens: a.usage.inputTokens, outputTokens: a.usage.outputTokens, thinkingTokens: a.usage.thinkingTokens };
      const j = (a.json ?? {}) as { found?: unknown; tickers?: unknown; phrase?: unknown };
      if (j.found === true) {
        const checked = checkStory({ tickers: j.tickers, phrase: j.phrase }, x.holdings);
        if ("problems" in checked) rejected.push(`${JSON.stringify(j.phrase)}: ${checked.problems.join("; ")}`);
        else story = checked;
      }
      x.log?.(JSON.stringify({ model, stop: a.stopReason, costUsd, ...usage, found: j.found === true, story: story?.phrase ?? null, rejected, ms: Date.now() - started }));
    } catch (e) {
      notes.push(`model call failed: ${msg(e)}`);
      x.log?.(JSON.stringify({ model: WRITER.model, failed: msg(e), ms: Date.now() - started }));
    }
  }
  const facts: MeetFacts = { story, funds, sectors, extras: extrasOf(candidates, first?.inputs.stories ?? [], sectors) };
  const record = buildMeetRecord({ holdings: x.holdings, facts, model, costUsd, nowMs: x.nowMs });
  return { record, notes, facts, usage, rejected };
}
