/**
 * News classification: articles and filings in, one label per story out.
 *
 *   planClassification   groups the rows into stories, applies the clickbait
 *                        rules and prices the rest. Free, no network.
 *   classifyNews         the same, then asks the model for each label, inside
 *                        `maxUsd`.
 *
 * Nothing is kept between runs. `next` holds what a later run needs to join
 * new rows to these stories and to apply the impact rule: pass it back as
 * `previous`, or the same story can be labeled, and paid for, twice.
 */

import fs from "node:fs";
import { anthropicClient, worstCaseUsd } from "../../shared/anthropic.ts";
import { dataPath } from "../../shared/data.ts";
import { requireEnv, type Env } from "../../shared/env.ts";
import { NoServiceError, claudeOrFree } from "../../shared/fallback.ts";
import { BudgetError, SpendGuard } from "../../shared/spend.ts";
import { buildStories, EXACT_WINDOW_H, measureAt, prefilterRule, primaryTicker, type KnownStory, type PrefilterCounts, type SourceRow, type Story } from "./stories.ts";
import { indexNames, loadGraph, storyContext, type GraphIndex, type NameIndex, type StoryContext } from "./context.ts";
import { HAIKU_PRICE, ZERO_USAGE, accountProblem, classifyStory, haikuClassifier, messageParams, userPrompt, type ClassificationRecord, type Classifier, type Usage } from "./classify.ts";
import { RULED_PROMPT_VERSION, impactRuleNote, reactionDayOf, ruleImpact, type EarningsReport } from "./impact-rule.ts";

export type Log = (line: string) => void;

/** Tickers a label may keep, dotted ("BRK.B"), and their SEC company names. */
export type Universe = { tickers: Set<string>; names: Map<string, string> };

/** A collected article (sources/news NewsRow has these fields). */
export type ArticleInput = { id: number; symbols: string[]; headline: string; summary: string; source: string; url: string; publishedAt: string };
/** A collected filing (sources/filings FilingRow has these fields). */
export type FilingInput = { id: number; symbols: string[]; form: string; items: string[]; headline: string; summary: string; url: string; publishedAt: string };

/** Collected articles and filings as the rows stories are built from (`table` tells the two apart). Pure. */
export function sourceRows(articles: readonly ArticleInput[], filings: readonly FilingInput[] = []): SourceRow[] {
  return [
    ...articles.map((a) => ({ table: "news_items" as const, id: a.id, symbols: a.symbols, headline: a.headline, summary: a.summary, source: a.source, url: a.url, publishedAt: a.publishedAt })),
    ...filings.map((f) => ({ table: "news_filings" as const, id: f.id, symbols: f.symbols, headline: f.headline, summary: f.summary, source: "SEC EDGAR", url: f.url, publishedAt: f.publishedAt, form: f.form, items: f.items, enriched: true })),
  ];
}

/** Stories from source rows, each with its code-chosen primary ticker. */
export function prepareStories(rows: SourceRow[], known: KnownStory[], universe: Universe): { stories: Story[]; links: ReturnType<typeof buildStories>["links"]; counts: PrefilterCounts } {
  const built = buildStories(rows, known);
  for (const s of built.stories) s.primary = primaryTicker(s, universe.names);
  return built;
}

export type Contexts = { graph: GraphIndex; names: NameIndex };

export function contexts(universe: Universe): Contexts {
  return { graph: loadGraph(), names: indexNames(universe.names, universe.tickers) };
}

export function contextFor(story: Story, c: Contexts): StoryContext {
  return storyContext(story, c.graph, c.names);
}

/** The prefilter log line: rows in, duplicates linked, stories labeled by each rule, stories left for the model. Pure. */
export function prefilterLine(c: PrefilterCounts): string {
  const rules = Object.entries(c.byRule)
    .sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0))
    .map(([k, v]) => `${k} ${v}`)
    .join(", ");
  return `prefilter: ${c.rows} rows -> ${c.stories} stories (${c.exactDuplicates} exact and ${c.nearDuplicates} near duplicates linked); impact none by rule: ${rules || "none"}; ${c.toModel} stories for the model`;
}

/**
 * A story with the clickbait rules as they are now: a story from an
 * earlier run keeps the pre-filter of the rules it was built under, so a rule
 * added since still labels it by rule instead of a model call. Pure.
 */
export function withCurrentPrefilter(story: Story): Story {
  if (story.prefilter) return story;
  const rule = prefilterRule({ table: story.kind === "filing" ? "news_filings" : "news_items", headline: story.headline });
  return rule ? { ...story, prefilter: rule } : story;
}

// ---------------------------------------------------------------- price

export type ClassifyEstimate = {
  /** Stories the model would label (the rest are labeled by rule for free). */
  toModel: number;
  /** One answer each, the system prompt read from the cache after the first. */
  expectedUsd: number;
  /** Every request at its worst case, each with its one retry: a `maxUsd` this high never stops the run. */
  worstUsd: number;
};

/** Tokens of a label's JSON and the model's low-effort thinking, for the estimate. */
const ASSUMED_OUTPUT_TOKENS = 400;
const CHARS_PER_TOKEN = 4;

/** What labeling these stories would cost, from the length of each request. No call is made. Pure. */
export function estimateClassification(stories: readonly Story[], ctx: Contexts): ClassifyEstimate {
  const toModel = stories.filter((s) => !s.prefilter);
  let expected = 0;
  let worst = 0;
  toModel.forEach((s, i) => {
    const p = messageParams(userPrompt(s, contextFor(s, ctx)));
    const tokens = (x: unknown) => JSON.stringify(x).length / CHARS_PER_TOKEN;
    expected += (tokens([p.system, p.output_config]) * (i ? HAIKU_PRICE.cacheRead : HAIKU_PRICE.cacheWrite) + tokens(p.messages) * HAIKU_PRICE.input + ASSUMED_OUTPUT_TOKENS * HAIKU_PRICE.output) / 1e6;
    worst += 2 * worstCaseUsd(p, HAIKU_PRICE);
  });
  return { toModel: toModel.length, expectedUsd: expected, worstUsd: worst };
}

// ---------------------------------------------------------------- the impact rule

export type ImpactRuleInputs = {
  /** Earnings reports by ticker, for "are these results fresh?". Without them no earnings story stays high. */
  earnings?: ReadonlyMap<string, readonly EarningsReport[]>;
};

let caps: Map<string, number> | null = null;

/** Market value in US$ billion by dotted ticker (data/company-industry.json). */
export function marketCaps(): Map<string, number> {
  if (!caps) {
    const file = JSON.parse(fs.readFileSync(dataPath("company-industry.json"), "utf8")) as { companies: Record<string, [number, number | null]> };
    caps = new Map(Object.entries(file.companies).flatMap(([t, [, cap]]) => (typeof cap === "number" ? [[t.toUpperCase().replace(/-/g, "."), cap] as const] : [])));
  }
  return caps;
}

/** "PRIMARY|reaction day" -> the measure time of the earliest story that kept a high for it. */
export type Highs = Record<string, string>;

/**
 * The impact rule (impact-rule.ts) as a step after each label. `highs` grows
 * with every high it keeps, so a later story about the same company and
 * reaction day is a repeat. A high from a free model counts only against
 * other free models' labels: it must not lower one of Claude's, now or when
 * the story is labeled again.
 */
export function impactRuleAdjuster(earnings: ReadonlyMap<string, readonly EarningsReport[]>, highs: Highs, capOf: ReadonlyMap<string, number> = marketCaps()): (s: Story, rec: ClassificationRecord) => ClassificationRecord {
  const freeHighs: Highs = {};
  return (s, rec) => {
    if (rec.status !== "ok" || !rec.label) return rec;
    const label = rec.label;
    const primary = (label.affected.find((a) => a.role === "primary")?.ticker ?? s.primary ?? null)?.toUpperCase().replace(/-/g, ".") ?? null;
    const at = measureAt(s);
    const reactionDay = reactionDayOf(at);
    const key = `${primary}|${reactionDay}`;
    const reports = primary ? [...(earnings.get(primary) ?? []), ...(primary.includes(".") ? earnings.get(primary.replace(/\./g, "-")) ?? [] : [])] : [];
    const r = ruleImpact({ impact: label.impact, eventType: label.event_type, confidence: label.confidence, primary, marketCapUsdBn: primary ? (capOf.get(primary) ?? null) : null, reports, reactionDay, earlierHigh: (highs[key] ?? "9") <= at || (rec.service !== undefined && (freeHighs[key] ?? "9") <= at) });
    if (r.impact === "high") (rec.service ? freeHighs : highs)[key] = at;
    return { ...rec, promptVersion: RULED_PROMPT_VERSION, label: { ...label, impact: r.impact }, modelImpact: label.impact, impactRule: impactRuleNote(r.reason) };
  };
}

// ---------------------------------------------------------------- the run

export type LiveOptions = {
  classifier: Classifier;
  universe: Universe;
  ctx: Contexts;
  /** The guard the classifier spends from. */
  guard: SpendGuard;
  concurrency?: number;
  /** Epoch ms after which no new call starts. */
  deadline?: number;
  /** A last step on each label (the impact rule), one label at a time in the order they come back. */
  adjust?: (story: Story, rec: ClassificationRecord) => ClassificationRecord;
  /** Each label as it is ready. */
  onLabel?: (rec: ClassificationRecord) => void;
  log?: Log;
};

/**
 * Labels stories, `concurrency` at a time. Stops at the first request the
 * budget cannot cover, and at the first answer that says the Anthropic
 * account itself is refused (accountProblem: no credit, a bad key), since
 * every other call would fail the same way; `halted` then says why.
 */
export async function classifyLive(stories: Story[], opts: LiveOptions): Promise<{ usage: Usage; records: ClassificationRecord[]; halted: string | null }> {
  const log = opts.log ?? (() => undefined);
  const todo = stories.map(withCurrentPrefilter);
  let usage: Usage = { ...ZERO_USAGE };
  const records: ClassificationRecord[] = [];
  let next = 0;
  let unanswered = 0;
  let halted: string | null = null;
  const add = (u: Usage) => {
    usage = {
      inputTokens: usage.inputTokens + u.inputTokens,
      outputTokens: usage.outputTokens + u.outputTokens,
      cacheReadTokens: usage.cacheReadTokens + u.cacheReadTokens,
      cacheWriteTokens: usage.cacheWriteTokens + u.cacheWriteTokens,
      costUsd: usage.costUsd + u.costUsd,
    };
  };
  const worker = async () => {
    for (;;) {
      if (halted) return;
      if (opts.deadline && Date.now() >= opts.deadline) return;
      const s = todo[next++];
      if (!s) return;
      let got: ClassificationRecord;
      try {
        got = await classifyStory(s, { classifier: opts.classifier, universe: opts.universe.tickers, context: contextFor(s, opts.ctx) });
      } catch (err) {
        if (err instanceof NoServiceError) {
          unanswered++;
          add((err as NoServiceError & { usage?: Usage }).usage ?? ZERO_USAGE);
          if (!halted) log(`${s.id}: ${err.message}; ${err.stop ? "stopping" : "left for a later run"}`);
          if (!err.stop) continue;
          halted ??= err.stop;
          return;
        }
        if (!(err instanceof BudgetError)) throw err;
        if (!halted) log(`${s.id}: ${err.message}; stopping`);
        halted ??= "budget";
        return;
      }
      add(got.usage);
      // No answer came back at all (rate limits, outages): not a label.
      if (got.status === "failed" && got.usage.inputTokens === 0 && got.usage.outputTokens === 0 && got.usage.cacheReadTokens === 0) {
        unanswered++;
        const account = accountProblem(got.error);
        if (account) {
          if (!halted) log(`${s.id}: no answer; ${account}; stopping`);
          halted ??= account;
          return;
        }
        log(`${s.id}: no answer (${got.error}); left for a later run`);
        continue;
      }
      const rec = opts.adjust && got.status === "ok" ? opts.adjust(s, got) : got;
      records.push(rec);
      opts.onLabel?.(rec);
      if (rec.dropped.length) log(`${s.id}: dropped tickers ${rec.dropped.map((d) => `${d.ticker} (${d.reason})`).join(", ")}`);
      if (rec.status === "failed") log(`${s.id}: failed after ${rec.attempts} attempts: ${rec.error}`);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, opts.concurrency ?? 4) }, worker));
  log(`classified ${records.length} of ${todo.length} stories (${records.filter((r) => r.status === "ok").length} ok, ${records.filter((r) => r.status === "prefiltered").length} prefiltered, ${records.filter((r) => r.status === "failed").length} failed${unanswered ? `, ${unanswered} without an answer` : ""}); $${opts.guard.spentUsd.toFixed(4)}`);
  return { usage, records, halted };
}

/** What a run hands to the next one. */
export type ClassifyState = {
  /** Labeled stories of the last days: a new row about one of them joins it instead of becoming a story. */
  known: KnownStory[];
  highs: Highs;
};

export type PlanOptions = {
  universe: Universe;
  previous?: Partial<ClassifyState> | null;
  /** Only these stories, labeled before by a free model, again and by Claude alone. */
  redo?: ReadonlySet<string>;
  limit?: number;
  log?: Log;
};

/** Stories, duplicates and the price of labeling them. Free. */
export function planClassification(articles: readonly ArticleInput[], filings: readonly FilingInput[], opts: PlanOptions) {
  const { redo } = opts;
  const built = prepareStories(sourceRows(articles, filings), (opts.previous?.known ?? []).filter((k) => !redo?.has(k.id)), opts.universe);
  opts.log?.(prefilterLine(built.counts));
  const wanted = redo ? built.stories.filter((s) => redo.has(s.id)) : built.stories;
  if (redo) opts.log?.(`${wanted.length} of ${redo.size} stories to label again are in the input`);
  const stories = wanted.slice(0, opts.limit ?? Infinity);
  const ctx = contexts(opts.universe);
  return { ...built, stories, ctx, estimate: estimateClassification(stories, ctx) };
}

export type ClassifyOptions = PlanOptions & {
  env: Env;
  /** The most this run may spend, in US dollars. */
  maxUsd: number;
  /** Apply the impact rule to each label. Off when absent. */
  rule?: Pick<ImpactRuleInputs, "earnings"> | null;
  concurrency?: number;
  deadline?: number;
  onLabel?: (rec: ClassificationRecord) => void;
  /** Replaces the model in tests. */
  classifier?: (guard: SpendGuard) => Classifier;
};

/**
 * Groups the rows into stories and labels each one. Paid: at most `maxUsd`.
 * With OPENROUTER_API_KEY in `env`, a free model labels what Claude cannot be
 * had for; `fallback` in the result counts those requests.
 */
export async function classifyNews(articles: readonly ArticleInput[], filings: readonly FilingInput[], opts: ClassifyOptions) {
  const guard = new SpendGuard(opts.maxUsd);
  const plan = planClassification(articles, filings, opts);
  const fallback = opts.classifier || opts.redo ? null : claudeOrFree(opts.env, guard, opts.log);
  const classifier = opts.classifier ? opts.classifier(guard) : haikuClassifier(anthropicClient(requireEnv(opts.env, "ANTHROPIC_API_KEY"), 60_000), guard, fallback);
  const highs: Highs = { ...opts.previous?.highs };
  const run = await classifyLive(plan.stories, {
    classifier,
    universe: opts.universe,
    ctx: plan.ctx,
    guard,
    ...(opts.concurrency ? { concurrency: opts.concurrency } : {}),
    ...(opts.deadline ? { deadline: opts.deadline } : {}),
    ...(opts.rule ? { adjust: impactRuleAdjuster(opts.rule.earnings ?? new Map(), highs) } : {}),
    ...(opts.onLabel ? { onLabel: opts.onLabel } : {}),
    ...(opts.log ? { log: opts.log } : {}),
  });
  // Only labeled stories count as known: one the budget left out is a story again next time.
  const labeled = new Set(run.records.map((r) => r.storyId));
  const known: KnownStory[] = [
    ...(opts.previous?.known ?? []).filter((k) => !labeled.has(k.id)),
    ...plan.stories.filter((s) => labeled.has(s.id)).map((s) => ({ id: s.id, kind: s.kind, headline: s.headline, url: s.url, symbols: s.symbols, publishedAt: s.publishedAt })),
  ];
  const newest = Math.max(0, ...known.map((k) => Date.parse(k.publishedAt)));
  const next: ClassifyState = { known: known.filter((k) => newest - Date.parse(k.publishedAt) <= EXACT_WINDOW_H * 3_600_000), highs };
  return { stories: plan.stories, links: plan.links, counts: plan.counts, estimate: plan.estimate, labels: run.records, usage: run.usage, costUsd: guard.spentUsd, stoppedBy: run.halted, fallback: fallback?.free.stats ?? null, next };
}
