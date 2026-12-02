/**
 * News classification v1 (src/news): label every news article and SEC filing
 * in the news store with Claude Haiku, then measure each label against
 * prices.
 *
 *   pnpm --filter @falcon/engine run news-classify -- prefilter [--since 2026-11-01]
 *       Dedupe and pre-filter counts over the store; writes nothing.
 *   pnpm --filter @falcon/engine run news-classify -- estimate [--sample 60]
 *       Backfill cost: stories for the model, token counts (count_tokens) of
 *       an evenly spread sample, list and batch price. Writes estimate.json.
 *   pnpm --filter @falcon/engine run news-classify -- sample [--n 80] [--out DIR]
 *       Live labels for a small sample (the Marvell Dec 1 stories plus a
 *       seeded random draw) into JSON-lines files (no database writes;
 *       default .cache/news-classify/sample, kept out of git because it holds
 *       publishers' text), then outcomes and the report.
 *   pnpm --filter @falcon/engine run news-classify -- live [--hours 6] [--budget 1]
 *       The live job: store rows fetched in the last --hours and not yet in a
 *       story become stories,
 *       labeled and written to the database, then pending outcomes. Runs only
 *       with NEWS_CLASSIFY_LIVE=1 (built, not enabled).
 *   pnpm --filter @falcon/engine run news-classify -- backfill [--submit --approved-usd N]
 *       Every stored row through the Message Batches API. Without --submit it
 *       prints the estimate and stops; with it, it refuses unless the
 *       estimate is at most the approved dollars.
 *   pnpm --filter @falcon/engine run news-classify -- measure|report [--files DIR]
 *       Outcomes for labels without them, and research/news-classification/report.md,
 *       from the database or (with --files) a sample directory.
 *
 * Secrets (DATABASE_URL, ANTHROPIC_API_KEY) come from the environment or
 * apps/web/.env.local and are never printed. Not a Netlify function: model
 * calls would add wall time to the minute sweep.
 */

import fs from "node:fs";
import path from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { env } from "../env.ts";
import { ENGINE_ROOT } from "../http.ts";
import { seededRandom } from "../study/stats.ts";
import { buildStories, type Story } from "../news/stories.ts";
import { CLASSIFIER_MODEL, PROMPT_VERSION, haikuClassifier, type ClassificationRecord, type Usage } from "../news/classify.ts";
import { classifyLive, contexts, estimateCost, measurePending, prefilterLine, prepareStories, runBackfillBatches, type CostEstimate } from "../news/pipeline.ts";
import { createPool, FileSink, PgSink, readKnownStories, readSourceRows, readUniverse, type LabelSink, type StoredClassification } from "../news/store.ts";
import { measurementMarkdown, observations } from "../news/report.ts";
import type { OutcomeRow } from "../news/measure.ts";

const REPO = path.resolve(ENGINE_ROOT, "..", "..");
const RESEARCH = path.join(REPO, "research", "news-classification");
/** The sample's JSON-lines files hold news text from third-party publishers, so they stay out of the (public) repo. */
const SAMPLE_DIR = path.join(ENGINE_ROOT, ".cache", "news-classify", "sample");

const log = (l: string) => console.log(l);

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const flag = (name: string) => process.argv.includes(`--${name}`);

function anthropic(): Anthropic {
  const key = env("ANTHROPIC_API_KEY");
  if (!key) throw new Error("ANTHROPIC_API_KEY is not set (environment or apps/web/.env.local)");
  return new Anthropic({ apiKey: key, maxRetries: 4 });
}

function dbUrl(): string {
  const url = env("DATABASE_URL");
  if (!url) throw new Error("DATABASE_URL is not set (environment or apps/web/.env.local)");
  return url;
}

/** The Marvell Dec 1, 2026 earnings case: the 8-K, the two 425s, and the stories about the results and their spillover (store ids). */
export const MARVELL_CASE = [
  1110465926133339, 1110465926133342, 1110465926133394, 144270825, 144271222, 144271218, 144271150, 144274818, 144278634, 144296947, 144298207, 144297671, 144299957, 144299969,
];

async function allStories(pool: ReturnType<typeof createPool>) {
  const universe = await readUniverse(pool);
  const rows = await readSourceRows(pool);
  return { universe, ...prepareStories(rows, [], universe) };
}

// ---------------------------------------------------------------- commands

async function cmdPrefilter() {
  const pool = createPool(dbUrl());
  try {
    await pool.query("set default_transaction_read_only = on");
    const universe = await readUniverse(pool);
    const rows = await readSourceRows(pool, { since: arg("since") });
    const { counts } = prepareStories(rows, [], universe);
    log(prefilterLine(counts));
    const news = rows.filter((r) => r.table === "news_items").length;
    log(`rows: ${news} articles, ${rows.length - news} filings`);
  } finally {
    await pool.end();
  }
}

async function cmdEstimate(): Promise<CostEstimate> {
  const pool = createPool(dbUrl());
  try {
    await pool.query("set default_transaction_read_only = on");
    const { universe, stories, counts } = await allStories(pool);
    log(prefilterLine(counts));
    const est = await estimateCost(stories, contexts(universe), anthropic(), { sample: Number(arg("sample") ?? 60), assumedOutputTokens: Number(arg("output-tokens") ?? 400), log });
    fs.mkdirSync(RESEARCH, { recursive: true });
    fs.writeFileSync(path.join(RESEARCH, "estimate.json"), `${JSON.stringify({ at: new Date().toISOString(), model: CLASSIFIER_MODEL, promptVersion: PROMPT_VERSION, counts, ...est }, null, 1)}\n`);
    if (est.batchUsdNoCache > 50) log(`STOP: the backfill estimate is over $50 ($${est.batchUsdNoCache.toFixed(2)}); ask before running it.`);
    else log(`The backfill estimate is under $50. It still needs the user's approval: backfill --submit --approved-usd N.`);
    return est;
  } finally {
    await pool.end();
  }
}

/** The sample: the Marvell case stories and a seeded draw of others, oldest windows first so outcomes exist. Pure. */
export function pickSample(stories: Story[], n: number, seed = 20261202): Story[] {
  const caseIds = new Set(MARVELL_CASE);
  const isCase = (s: Story) => s.sources.some((x) => caseIds.has(x.id));
  const picked = stories.filter(isCase);
  const rnd = seededRandom(seed);
  const rest = stories.filter((s) => !isCase(s) && !s.prefilter);
  // Half articles, half filings; both from before 2026-11-24 so the 5-session window has prices.
  const pool = (kind: Story["kind"]) => rest.filter((s) => s.kind === kind && s.publishedAt < "2026-11-24T00:00:00Z").map((s) => ({ s, k: rnd() })).sort((a, b) => a.k - b.k).map((x) => x.s);
  const news = pool("news");
  const filings = pool("filing");
  const want = Math.max(0, n - picked.length);
  picked.push(...news.slice(0, Math.ceil(want / 2)), ...filings.slice(0, Math.floor(want / 2)));
  // A few pre-filtered stories, to show the rule path (no model call).
  picked.push(...stories.filter((s) => s.prefilter && !isCase(s)).slice(0, 5));
  return picked;
}

async function cmdSample() {
  const out = arg("out") ?? SAMPLE_DIR;
  const n = Number(arg("n") ?? 80);
  const pool = createPool(dbUrl());
  try {
    await pool.query("set default_transaction_read_only = on");
    const { universe, stories, counts } = await allStories(pool);
    log(prefilterLine(counts));
    const sample = pickSample(stories, n);
    const sink = new FileSink(out);
    await sink.writeStories(sample);
    const ctx = contexts(universe);
    const { usage, records } = await classifyLive(sample, { classifier: haikuClassifier(anthropic()), universe, ctx, sink, budgetUsd: Number(arg("budget") ?? 2), concurrency: 4, log });
    fs.writeFileSync(path.join(out, "run.json"), `${JSON.stringify({ at: new Date().toISOString(), model: CLASSIFIER_MODEL, promptVersion: PROMPT_VERSION, stories: sample.length, counts, usage, statuses: tally(records.map((r) => r.status)) }, null, 1)}\n`);
    await measurePending(pool, sink, { log });
    await writeReport(sink, out);
  } finally {
    await pool.end();
  }
}

async function cmdLive() {
  if (env("NEWS_CLASSIFY_LIVE") !== "1") {
    log("live: off (set NEWS_CLASSIFY_LIVE=1 to run; the job is built but not enabled)");
    return;
  }
  const hours = Number(arg("hours") ?? 6);
  const pool = createPool(dbUrl());
  const sink = new PgSink(pool);
  try {
    const universe = await readUniverse(pool);
    const since = new Date(Date.now() - hours * 3_600_000).toISOString();
    const rows = await readSourceRows(pool, { fetchedSince: since, unlinkedOnly: true });
    // Stories a late row may join: the dedupe windows reach 72 hours back from the row's own time.
    const oldest = rows.reduce((m, r) => (r.publishedAt < m ? r.publishedAt : m), since);
    const known = await readKnownStories(pool, new Date(Date.parse(oldest) - 72 * 3_600_000).toISOString());
    const { stories, links, counts } = prepareStories(rows, known, universe);
    log(prefilterLine(counts));
    await sink.writeStories(stories);
    await sink.writeLinks(links);
    await classifyLive(stories, { classifier: haikuClassifier(anthropic()), universe, ctx: contexts(universe), sink, budgetUsd: Number(arg("budget") ?? 1), concurrency: 4, log });
    await measurePending(pool, sink, { log });
  } finally {
    await sink.close();
  }
}

async function cmdBackfill() {
  const est = await cmdEstimate();
  if (!flag("submit")) {
    log("backfill: estimate only. To run it: backfill --submit --approved-usd N (N at least the estimate).");
    return;
  }
  const approved = Number(arg("approved-usd"));
  if (!(approved > 0)) throw new Error("backfill --submit needs --approved-usd N");
  const pool = createPool(dbUrl());
  const sink = new PgSink(pool);
  try {
    const { universe, stories } = await allStories(pool);
    await sink.writeStories(stories);
    const client = anthropic();
    await runBackfillBatches(stories, {
      client,
      classifier: haikuClassifier(client),
      universe,
      ctx: contexts(universe),
      sink,
      approvedUsd: approved,
      estimateUsd: est.batchUsdNoCache,
      stateFile: path.join(ENGINE_ROOT, ".cache", "news-classify", "batches.json"),
      log,
    });
    await measurePending(pool, sink, { log });
  } finally {
    await sink.close();
  }
}

function sinkFromArgs(pool: ReturnType<typeof createPool>): LabelSink {
  const files = arg("files");
  return files ? new FileSink(path.resolve(files)) : new PgSink(pool);
}

async function cmdMeasure() {
  const pool = createPool(dbUrl());
  try {
    if (arg("files")) await pool.query("set default_transaction_read_only = on");
    await measurePending(pool, sinkFromArgs(pool), { log });
  } finally {
    await pool.end();
  }
}

async function cmdReport() {
  const pool = createPool(dbUrl());
  try {
    await pool.query("set default_transaction_read_only = on");
    const files = arg("files");
    await writeReport(sinkFromArgs(pool), files ? path.resolve(files) : null);
  } finally {
    await pool.end();
  }
}

// ---------------------------------------------------------------- report

function tally(xs: string[]): Record<string, number> {
  return xs.reduce<Record<string, number>>((m, x) => ((m[x] = (m[x] ?? 0) + 1), m), {});
}

const tallyLine = (m: Record<string, number>) =>
  Object.entries(m)
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => `${k} ${v}`)
    .join(", ");

function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as T;
  } catch {
    return null;
  }
}

const usd = (x: number) => `$${x.toFixed(4)}`;

export const CHOICES = [
  "Universe: a ticker is kept when it is in Falcon's news universe (public.news_sweep_state.universe, Finnhub's US common stocks, ADRs and REITs). A ticker the model gives that is in the universe but neither named in the text, tagged by the feed nor among the primary company's graph links is dropped too (reason not_in_text_or_graph), so no affected company comes from the model's own knowledge.",
  "event_at for articles is the publisher's time (event_at_basis published_at): v1 has no reliable earlier estimate, and a model-made time would put a model number into measurement. Stories that report a move after it happened (\"X falls after Y's report\") therefore start measuring after the move; their labels are judged on what came next.",
  "event_at for filings is the EDGAR acceptance time (news_filings.published_at once the filing header was read; the feed time for the few not yet enriched, basis sec_feed).",
  "Windows follow the engine's DRIFT_L convention: [t, t+1 session] is t's open to t's close, [t, t+5 sessions] is t's open to the close four sessions later.",
  "Abnormal return is the stock's buy-and-hold return minus its SPDR sector ETF's (no beta), sector from the SIC code (company-sic.json, sic-sectors.mjs), SPY when unknown. Stock prices are prices_daily (unadjusted, splits applied between entry and exit, prices_listings cuts honored); ETF prices are Yahoo bars, split-adjusted only. Dividends are ignored on both sides (at most a few basis points over 5 sessions).",
  "Tickers missing from prices_daily (about 1,600 tickers are there) get status no_prices and are left out of the statistics; no other price source is mixed in.",
  "Dedupe: articles merge on the same normalized headline (sharing a ticker) or the same URL within 72 hours, or on headline word overlap (Jaccard) of at least 0.85 with the same numbers within 36 hours, sharing a ticker. The bar is high so two analysts' notes on one company stay two events. Filings never merge (two filings are two events), and an article never merges with a filing, even when it is the same press release.",
  "A company that is only a graph link of the primary (the text does not name it) is kept only with a direction; listed as unclear it is dropped (graph_link_without_direction), since the story gave no reason to list it.",
  "Filings are classified on the text the store keeps: the headline built from the form and items, and the press release's lead (or the main document's opening). The Marvell 8-K's stored text is one sentence, so its label is conservative (low, direction unclear); the articles carry the numbers.",
  "\"Key Takeaways\" is a clickbait pattern in headlines only. Yahoo's analysis pieces also open their summary with \"Key Takeaways\", and those carry real news (rating changes), so the summary is not checked.",
  "Clickbait is now stored by the news sweeper (it was dropped before storing) and hidden at read time; news-clean.ts no longer deletes it.",
  "Statistics keep one observation per ticker, entry session, window and impact level, because many stories about one event measure the same move. The gate is read on primary tickers; it needs every level to have at least two observations.",
  "Direction hits count positive and negative labels only; mixed and unclear are left out, and a zero abnormal return is a miss.",
  "Impact is defined for the model as new information at publication time, and it is told to pick the lower level when unsure.",
  "Thinking is left on at effort low (the default adaptive mode); max_tokens 2048 leaves room for it and the JSON.",
  "A batch answer that fails validation gets its one retry as a live call (full price), then is stored as failed.",
];

async function writeReport(sink: LabelSink, sampleDir: string | null) {
  const classifications = await sink.readClassifications();
  const outcomes = await sink.readOutcomes();
  const stories = new Map((await sink.readStories()).map((s) => [s.id, s]));
  const labels = new Map(classifications.filter((c) => c.status === "ok" && c.label).map((c) => [c.id, c.label!]));
  const run = sampleDir ? readJson<{ at: string; usage: Usage; stories: number; counts: ReturnType<typeof buildStories>["counts"]; statuses: Record<string, number> }>(path.join(sampleDir, "run.json")) : null;
  const est = readJson<CostEstimate & { at: string; counts: ReturnType<typeof buildStories>["counts"] }>(path.join(RESEARCH, "estimate.json"));
  const L: string[] = [];
  L.push("# News classification v1: report", "");
  L.push(`Generated ${new Date().toISOString()} by \`pnpm --filter @falcon/engine run news-classify -- report${sampleDir ? ` --files ${path.relative(ENGINE_ROOT, sampleDir).replace(/\\/g, "/")}` : ""}\`. Model \`${CLASSIFIER_MODEL}\`, prompt version \`${PROMPT_VERSION}\`. Source: ${sampleDir ? `the local sample files (${path.relative(REPO, sampleDir).replace(/\\/g, "/")}), not the database` : "the database tables"}.`, "");

  L.push("## Pre-filter (whole store, no model)", "");
  const counts = est?.counts ?? run?.counts;
  if (counts) {
    L.push(`- Source rows: ${counts.rows}. Stories after dedupe: ${counts.stories}.`);
    L.push(`- Linked as exact duplicates (same headline or URL): ${counts.exactDuplicates}. Linked as near duplicates: ${counts.nearDuplicates}.`);
    L.push(`- Labeled impact none by rule (no model call, kept and hidden from feeds): ${tallyLine(counts.byRule as Record<string, number>) || "none"}.`);
    L.push(`- Stories left for the model: ${counts.toModel}.`, "");
    L.push("The news sweeper dropped clickbait before storing until this change, so the stored rows hold only what slipped past the older rules; the counts above are what the new rule groups catch among them.", "");
  }

  if (run) {
    L.push("## Sample run", "");
    L.push(`- ${run.stories} stories (${tallyLine(run.statuses)}), run ${run.at}.`);
    L.push(`- Tokens: ${run.usage.inputTokens} input, ${run.usage.cacheReadTokens} cache read, ${run.usage.cacheWriteTokens} cache write, ${run.usage.outputTokens} output. Cost ${usd(run.usage.costUsd)} at list price.`);
    const ok = classifications.filter((c) => c.status === "ok" && c.label);
    L.push(`- Impact: ${tallyLine(tally(ok.map((c) => c.label!.impact)))}.`);
    L.push(`- Event type: ${tallyLine(tally(ok.map((c) => c.label!.event_type)))}.`);
    L.push(`- Confidence: ${tallyLine(tally(ok.map((c) => c.label!.confidence)))}.`);
    const dropped = classifications.flatMap((c) => c.dropped);
    L.push(`- Dropped tickers: ${dropped.length ? dropped.map((d) => `${d.ticker} (${d.reason})`).join(", ") : "none"}.`);
    const failed = classifications.filter((c) => c.status === "failed");
    if (failed.length) L.push(`- Failed: ${failed.map((c) => `${c.storyId} (${c.error})`).join("; ")}.`);
    L.push("");
  }

  const caseIds = new Set(MARVELL_CASE.map(String));
  const caseRows = classifications.filter((c) => {
    const s = stories.get(c.storyId);
    return s && (s.sources.length ? s.sources.some((x) => caseIds.has(String(x.id))) : caseIds.has(c.storyId.split(":")[1] ?? ""));
  });
  if (caseRows.length) {
    L.push("## Test case: Marvell's Dec 1, 2026 earnings", "");
    L.push("The 8-K (item 2.02), the two 425 filings on the Lumentum deal filed the same evening, and the articles about the results and the spillover to optics and interconnect names.", "");
    L.push("| story | published | headline | impact | event type | affected (role, direction, channel) |", "|---|---|---|---|---|---|");
    const union = new Map<string, Set<string>>();
    for (const c of caseRows.sort((a, b) => (stories.get(a.storyId)?.publishedAt ?? "").localeCompare(stories.get(b.storyId)?.publishedAt ?? ""))) {
      const s = stories.get(c.storyId)!;
      const aff = c.label ? c.label.affected.map((a) => `${a.ticker} (${a.role}, ${a.direction}, ${a.channel})`).join("; ") : `failed: ${c.error ?? ""}`;
      for (const a of c.label?.affected ?? []) {
        const set = union.get(a.ticker) ?? new Set<string>();
        set.add(`${a.role}/${a.direction}`);
        union.set(a.ticker, set);
      }
      L.push(`| ${c.storyId} | ${s.publishedAt.slice(0, 16).replace("T", " ")}Z | ${s.headline.replace(/\|/g, "/").slice(0, 110)} | ${c.label?.impact ?? "n/a"} | ${c.label?.event_type ?? "n/a"} | ${aff} |`);
    }
    L.push("", "Summaries:", "");
    for (const c of caseRows) if (c.label?.summary) L.push(`- ${c.storyId}: ${c.label.summary}`);
    L.push("", `Affected across the case (role/direction): ${[...union].map(([t, r]) => `${t} ${[...r].join(", ")}`).join("; ")}.`);
    const need = ["LITE", "AAOI", "COHR", "ALAB"];
    L.push(`Required tickers present: ${need.map((t) => `${t} ${union.has(t) ? "yes" : "NO"}`).join(", ")}.`, "");
  }

  L.push("## Measurement", "");
  const obs = observations(outcomes, labels);
  const status = tally(outcomes.map((o: OutcomeRow) => o.status));
  L.push(`Outcome rows: ${outcomes.length} (${tallyLine(status) || "none"}). Every number below comes from prices; none from the model.`, "");
  if (obs.length) L.push(measurementMarkdown(obs));
  else L.push("No outcomes with prices yet.");
  if (sampleDir) L.push("", "A sample this small cannot pass or fail the gate in a meaningful way; the numbers show the pipeline works end to end. The gate is meant for the backfill.");
  L.push("");

  if (est) {
    L.push("## Backfill cost estimate", "");
    L.push(`Counted ${est.at}: ${est.toModel} stories for the model out of ${est.stories} (the rest are labeled by rule). System prompt and output schema ${est.systemTokens} tokens (the same in every request); story and context ${est.meanUserTokens} tokens on average (count_tokens on ${est.sampled} stories spread over the store); output assumed ${est.assumedOutputTokens} tokens per story (JSON plus low-effort thinking).`, "");
    L.push(`- Live calls at list price (system prompt cached): $${est.liveUsd.toFixed(2)}.`);
    L.push(`- Message Batches API (half price), assuming no cache hits: $${est.batchUsdNoCache.toFixed(2)}; with cache hits on the system prompt: $${est.batchUsd.toFixed(2)}.`);
    L.push(`- By kind: ${est.toModelNews} article stories and ${est.toModelFilings} filing stories (the store holds about 26,000 articles, pruned after 14 days, and about 23,000 filings, kept 90 days). Articles alone would be about ${((est.batchUsdNoCache * est.toModelNews) / Math.max(1, est.toModel)).toFixed(2)} dollars at batch price without cache hits.`);
    L.push(`- ${est.batchUsdNoCache > 50 ? "Over $50: ask before running." : "Under $50."} Not run: the user approves it separately (\`news-classify -- backfill --submit --approved-usd N\`).`, "");
  }

  L.push("## Choices made (the conservative option where it was ambiguous)", "");
  for (const c of CHOICES) L.push(`- ${c}`);
  L.push("");
  fs.mkdirSync(RESEARCH, { recursive: true });
  const file = path.join(RESEARCH, "report.md");
  fs.writeFileSync(file, `${L.join("\n")}\n`);
  log(`report: ${path.relative(REPO, file)}`);
}

// ---------------------------------------------------------------- main

const COMMANDS: Record<string, () => Promise<unknown>> = {
  prefilter: cmdPrefilter,
  estimate: cmdEstimate,
  sample: cmdSample,
  live: cmdLive,
  backfill: cmdBackfill,
  measure: cmdMeasure,
  report: cmdReport,
};

const isMain = process.argv[1] && path.resolve(process.argv[1]).endsWith(path.join("cli", "news-classify.ts"));
if (isMain) {
  const cmd = process.argv.slice(2).find((a) => a !== "--") ?? "";
  const run = COMMANDS[cmd];
  if (!run) {
    console.error(`usage: news-classify ${Object.keys(COMMANDS).join("|")} [options]`);
    process.exit(2);
  }
  run().catch((err) => {
    const e = err as { message?: string };
    console.error(`news-classify ${cmd} failed: ${(e.message ?? String(err)).replace(/postgres(ql)?:\/\/\S+/g, "postgres://***")}`);
    process.exit(1);
  });
}

export type { StoredClassification, ClassificationRecord };
