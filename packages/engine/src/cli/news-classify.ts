/**
 * News classification v1 (src/news): label every news article and SEC filing
 * in the news store with Claude Haiku, then measure each label against
 * prices.
 *
 *   pnpm --filter @falcon/engine run news-classify -- prefilter [--since 2026-11-01 | --date 2026-12-02]
 *       Dedupe and pre-filter counts over the store; writes nothing.
 *   pnpm --filter @falcon/engine run news-classify -- estimate [--sample 60] [--date 2026-12-02]
 *       Backfill cost: stories for the model, token counts (count_tokens) of
 *       an evenly spread sample, list and batch price. Writes estimate.json
 *       (estimate-<date>.json with --date).
 *       --date D: only the stories of New York day D, those whose earliest
 *       timestamp (the earlier of event_at and published_at) falls on D in
 *       America/New_York time; rows up to 72 hours earlier are read so
 *       dedupe matches the live job's.
 *   pnpm --filter @falcon/engine run news-classify -- day --date 2026-12-02 [--budget 3] [--max-minutes 10] [--concurrency 4] [--once]
 *       Labels the stories of New York day D with live calls and writes
 *       them to the database (idempotent: stories already labeled under
 *       this prompt version are skipped; rows already in a story are not
 *       read again). Stops at --budget dollars or --max-minutes; the next
 *       run continues. --once skips a day whose run already finished with
 *       nothing left.
 *   pnpm --filter @falcon/engine run news-classify -- sample [--n 80] [--out DIR]
 *       Live labels for a small sample (the Marvell Dec 1 stories plus a
 *       seeded random draw) into JSON-lines files (no database writes;
 *       default .cache/news-classify/sample, kept out of git because it holds
 *       publishers' text), then outcomes and the report.
 *   pnpm --filter @falcon/engine run news-classify -- live [--hours 36] [--budget 1] [--daily-cap 2] [--floor 2026-12-02]
 *       The live job: store rows fetched in the last --hours and not yet in
 *       a story become stories, labeled and written to the database, then
 *       pending outcomes. Every run looks back the full --hours, so rows
 *       that missed or stopped runs left behind heal on the next run. Never reaches before
 *       the New York day --floor (LIVE_FLOOR_DAY) or, for rows fetched
 *       again, more than a day before its window (liveWindow): no backfill.
 *       Stories a stopped run left unlabeled (budget, cap) are picked up by
 *       the next runs. Spends at most --budget per run and --daily-cap in
 *       any 24 hours (live runs only); at the cap it logs a warning and
 *       labels nothing. Runs only with NEWS_CLASSIFY_LIVE=1. With
 *       NEWS_IMPACT_RULE=impact-rule-v2 (and migration 20261216_news_impact_rule.sql
 *       applied) new labels pass the impact rule (src/news/impact-rule.ts) and
 *       are stored under news-v1.1+impact-rule-v2, the model's impact kept in
 *       model_impact; off by default.
 *   pnpm --filter @falcon/engine run news-classify -- reclassify [--days 3] [--budget 3] [--max-minutes 15] [--dry-run]
 *       After a new prompt version: labels, under it, the stories of the
 *       last --days (measure time) and every story a member has processed
 *       (news_processing, or the development file store), that have no label
 *       under it yet. Old labels are never touched; feeds show the newest.
 *       Live calls, at most --budget dollars per run (the day run's cap);
 *       the next run continues. --dry-run counts and estimates only.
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
import { buildStories, measureAt, nyDayBounds, storiesOnDay, storyCounts, type PrefilterCounts, type Story } from "../news/stories.ts";
import { CLASSIFIER_MODEL, PROMPT_VERSION, haikuClassifier, type ClassificationRecord, type Usage } from "../news/classify.ts";
import { IMPACT_RULE_VERSION, RULED_PROMPT_VERSION, impactRuleEnabled, impactRuleNote, reactionDayOf, reactionWindow, ruleImpact, type EarningsReport } from "../news/impact-rule.ts";
import { classifyLive, contexts, estimateCost, liveWindow, measurePending, prefilterLine, prepareStories, runBackfillBatches, withCurrentPrefilter, type CostEstimate } from "../news/pipeline.ts";
import {
  createPool,
  dayDone,
  FileSink,
  finishRun,
  firstLiveRunStart,
  liveSpendLast24h,
  PgSink,
  readKnownStories,
  readProcessedStoryIds,
  readSourceRows,
  readUnclassifiedStories,
  readUniverse,
  startRun,
  storyTimesSource,
  type LabelSink,
  type StoredClassification,
} from "../news/store.ts";
import { measurementMarkdown, observations } from "../news/report.ts";
import type { OutcomeRow } from "../news/measure.ts";
import { officeConfig } from "../office/budget.ts";
import { queueStoryAlerts } from "../office/handlers/triggers.ts";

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

/**
 * The one past day the user chose to label (2026-12-02, New York time: stories
 * whose earliest timestamp falls on it). Every other stored story from
 * before the live job is left unlabeled.
 */
export const DAY_SEED = "2026-12-02";
/** The live job never labels a story that starts before this New York day. */
export const LIVE_FLOOR_DAY = DAY_SEED;
/** Each live run reads rows fetched this many hours back, so gaps from missed runs heal (the daily cap still bounds spend). */
export const LIVE_LOOKBACK_HOURS = 36;
/** Dedupe reaches this far back (stories.ts windows are at most 72 hours). */
const DEDUPE_REACH_MS = 72 * 3_600_000;
const isoMinus = (iso: string, ms: number) => new Date(Date.parse(iso) - ms).toISOString();

/** Every stored row as stories, or (with `day`) the stories of that New York day. */
async function allStories(pool: ReturnType<typeof createPool>, day?: string) {
  const universe = await readUniverse(pool);
  if (!day) return { universe, ...prepareStories(await readSourceRows(pool), [], universe) };
  const { start, end } = nyDayBounds(day);
  const built = prepareStories(await readSourceRows(pool, { since: isoMinus(start, DEDUPE_REACH_MS), until: end }), [], universe);
  const stories = storiesOnDay(built.stories, day);
  return { universe, stories, links: built.links, counts: storyCounts(stories) };
}

// ---------------------------------------------------------------- commands

async function cmdPrefilter() {
  const pool = createPool(dbUrl());
  try {
    await pool.query("set default_transaction_read_only = on");
    const day = arg("date");
    if (day) {
      const { counts } = await allStories(pool, day);
      log(`${day} (New York): ${prefilterLine(counts)}`);
      return;
    }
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
    const day = arg("date");
    const { universe, stories, counts } = await allStories(pool, day);
    log(`${day ? `${day} (New York): ` : ""}${prefilterLine(counts)}`);
    const est = await estimateCost(stories, contexts(universe), anthropic(), { sample: Number(arg("sample") ?? 60), assumedOutputTokens: Number(arg("output-tokens") ?? 400), log });
    fs.mkdirSync(RESEARCH, { recursive: true });
    fs.writeFileSync(path.join(RESEARCH, day ? `estimate-${day}.json` : "estimate.json"), `${JSON.stringify({ at: new Date().toISOString(), day: day ?? null, model: CLASSIFIER_MODEL, promptVersion: PROMPT_VERSION, counts, ...est }, null, 1)}\n`);
    if (day) log(`${day}: ${est.toModel} stories for the model; live calls about $${est.liveUsd.toFixed(2)}, batch about $${est.batchUsdNoCache.toFixed(2)}. Run it with: day --date ${day}`);
    else if (est.batchUsdNoCache > 50) log(`STOP: the backfill estimate is over $50 ($${est.batchUsdNoCache.toFixed(2)}); ask before running it.`);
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

/** Prints ready=1 when this migration's tables are in the database (the workflow migrates only when not). */
async function cmdReady() {
  const pool = createPool(dbUrl());
  try {
    const { rows } = await pool.query<{ ok: boolean }>(
      `select to_regclass('public.news_classify_runs') is not null
          and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'news_classifications' and column_name = 'run_id') as ok`,
    );
    log(`ready=${rows[0]?.ok ? 1 : 0}`);
  } finally {
    await pool.end();
  }
}

async function cmdDay() {
  const day = arg("date");
  if (!day) throw new Error("day needs --date YYYY-MM-DD (a New York day)");
  const { start, end } = nyDayBounds(day);
  const budget = Number(arg("budget") ?? 3);
  const deadline = Date.now() + Number(arg("max-minutes") ?? 10) * 60_000;
  const pool = createPool(dbUrl(), 6);
  try {
    if (flag("once") && (await dayDone(pool, day))) {
      log(`day ${day}: already labeled (a finished run left nothing); skipping`);
      return;
    }
    const run = await startRun(pool, "day", day);
    const sink = new PgSink(pool, run.id);
    const universe = await readUniverse(pool);
    // Rows not yet in a story from the day and the 72 hours before it (dedupe reach); stories that start on the day are kept.
    const from = isoMinus(start, DEDUPE_REACH_MS);
    const rows = await readSourceRows(pool, { since: from, until: end, unlinkedOnly: true });
    const known = await readKnownStories(pool, isoMinus(from, DEDUPE_REACH_MS));
    const built = prepareStories(rows, known, universe);
    const stories = storiesOnDay(built.stories, day);
    log(`day ${day} (New York, ${start} to ${end}): ${prefilterLine(storyCounts(stories))}`);
    await sink.writeStories(stories);
    await sink.writeLinks(built.links);
    const pending = await readUnclassifiedStories(pool, { model: CLASSIFIER_MODEL, promptVersion: PROMPT_VERSION, from: start, to: end });
    const ctx = contexts(universe);
    const { usage, records, halted } = await classifyLive(pending, { classifier: haikuClassifier(anthropic()), universe, ctx, sink, budgetUsd: budget, concurrency: Number(arg("concurrency") ?? 4), deadline, log });
    const remaining = pending.length - records.length;
    const stopped = remaining ? (halted ? `account: ${halted}` : usage.costUsd >= budget ? "budget" : Date.now() >= deadline ? "time" : "unanswered") : null;
    if (halted) accountWarning(halted, remaining);
    await finishRun(pool, run.id, { stories: stories.length, classified: records.length, remaining, costUsd: usage.costUsd, stopped });
    log(`day ${day}: ${records.length} labeled, ${remaining} left${stopped ? ` (stopped: ${stopped}; the next run continues)` : ""}; $${usage.costUsd.toFixed(4)}`);
  } finally {
    await pool.end().catch(() => undefined);
  }
}

async function cmdLive() {
  if (env("NEWS_CLASSIFY_LIVE") !== "1") {
    log("live: off (set NEWS_CLASSIFY_LIVE=1 to run)");
    return;
  }
  const cap = Number(arg("daily-cap") ?? 2);
  const perRun = Number(arg("budget") ?? 1);
  const pool = createPool(dbUrl());
  try {
    const run = await startRun(pool, "live");
    const sink = new PgSink(pool, run.id);
    const universe = await readUniverse(pool);
    const now = Date.now();
    const floor = nyDayBounds(arg("floor") ?? LIVE_FLOOR_DAY).start;
    const w = liveWindow({ now, floor, hours: Number(arg("hours") ?? LIVE_LOOKBACK_HOURS), graceHours: 24 });
    // Rows published before keepFrom could only make stories that are left out; skipping them keeps the read small (refetched old articles).
    const rows = await readSourceRows(pool, { since: w.keepFrom, fetchedSince: w.fetchedSince, unlinkedOnly: true });
    // Stories a late row may join: the dedupe windows reach 72 hours back from the row's own time.
    const oldest = rows.reduce((m, r) => (r.publishedAt < m ? r.publishedAt : m), w.fetchedSince);
    const known = await readKnownStories(pool, isoMinus(oldest, DEDUPE_REACH_MS));
    const { stories, links, counts } = prepareStories(rows, known, universe);
    const fresh = stories.filter((s) => Date.parse(measureAt(s)) >= Date.parse(w.keepFrom));
    log(`live: rows fetched since ${w.fetchedSince}; ${prefilterLine(counts)}; ${fresh.length} new stories from ${w.keepFrom} on (${stories.length - fresh.length} older left out)`);
    await sink.writeStories(fresh);
    await sink.writeLinks(links);
    // The impact rule (IMPACT_RULE_VERSION): on only with NEWS_IMPACT_RULE set to it and its migration applied; labels then go under RULED_PROMPT_VERSION.
    const rule = impactRuleEnabled(env("NEWS_IMPACT_RULE")) && (await impactRuleReady(pool));
    const promptVersion = rule ? RULED_PROMPT_VERSION : PROMPT_VERSION;
    log(`live: impact rule ${rule ? `on (${IMPACT_RULE_VERSION}; labels under ${RULED_PROMPT_VERSION})` : "off"}`);
    // This run's stories and any a stopped live run left unlabeled (the last 72 hours; day runs' stories are theirs).
    // A story labeled under the other version (before or after the rule was switched) is never labeled again.
    const pending = await readUnclassifiedStories(pool, {
      model: CLASSIFIER_MODEL,
      promptVersion,
      orVersions: [PROMPT_VERSION, RULED_PROMPT_VERSION].filter((v) => v !== promptVersion),
      from: new Date(Math.max(Date.parse(floor), now - 72 * 3_600_000)).toISOString(),
      ingestedSince: (await firstLiveRunStart(pool)) ?? run.startedAt,
    });
    const spent = await liveSpendLast24h(pool);
    const budget = Math.min(perRun, cap - spent);
    let classified = 0;
    let cost = 0;
    let stopped: string | null = null;
    if (budget <= 0) {
      stopped = "daily_cap";
      log(`::warning title=News classify daily cap::The live job spent $${spent.toFixed(2)} in the last 24 hours (cap $${cap}); ${pending.length} stories wait for the next runs.`);
    } else {
      const classifier = { ...haikuClassifier(anthropic()), promptVersion };
      const adjust = rule ? impactRuleAdjuster(pool) : undefined;
      const res = await classifyLive(pending, { classifier, universe, ctx: contexts(universe), sink, budgetUsd: budget, concurrency: 4, deadline: now + 8 * 60_000, log, adjust });
      classified = res.records.length;
      cost = res.usage.costUsd;
      await officeAlerts(pool, res.records);
      if (classified < pending.length) {
        stopped = res.halted ? `account: ${res.halted}` : spent + cost >= cap ? "daily_cap" : cost >= budget ? "budget" : Date.now() >= now + 8 * 60_000 ? "time" : "unanswered";
        if (res.halted) accountWarning(res.halted, pending.length - classified);
        if (stopped === "daily_cap") log(`::warning title=News classify daily cap::Reached the $${cap} daily cap ($${(spent + cost).toFixed(2)} in the last 24 hours); ${pending.length - classified} stories wait for the next runs.`);
      }
    }
    await measurePending(pool, sink, { log });
    await finishRun(pool, run.id, { stories: fresh.length, classified, remaining: pending.length - classified, costUsd: cost, stopped });
  } finally {
    await pool.end().catch(() => undefined);
  }
}

/**
 * The Analyst Office's alert jobs for stories this run labeled high impact
 * (office/handlers/triggers.ts queueStoryAlerts): only while OFFICE_SCHEDULES
 * is on (the workflow passes the repo variable), only on tickers a member
 * holds. Never stops the labeling.
 */
async function officeAlerts(pool: ReturnType<typeof createPool>, records: readonly ClassificationRecord[]): Promise<void> {
  const config = officeConfig(process.env);
  if (!config.schedulesOn) return;
  const high = records.filter((r) => r.status === "ok" && r.label?.impact === "high").map((r) => ({ storyId: r.storyId, tickers: (r.label?.affected ?? []).map((a) => a.ticker) }));
  if (!high.length) return;
  const q = await queueStoryAlerts(pool, high, config);
  log(`office alerts: ${high.length} high impact; ${q.queued} queued, ${q.existing} already queued, ${q.refused} refused, ${q.skipped} not held by a member`);
}

/** The Actions annotation for a run the Anthropic account stopped (no credit, a refused key): nothing is labeled until someone fixes the account. */
function accountWarning(why: string, left: number) {
  log(`::error title=News classify: Anthropic account::${why}. ${left} stories wait; no story is labeled until the account is fixed (console.anthropic.com).`);
}

/** Whether the impact rule's columns (migration 20261216_news_impact_rule.sql) exist; logs a warning when they do not. */
async function impactRuleReady(pool: ReturnType<typeof createPool>): Promise<boolean> {
  const { rows } = await pool.query<{ n: number }>(
    `select count(*)::int as n from information_schema.columns where table_schema = 'public' and table_name = 'news_classifications' and column_name in ('model_impact', 'impact_rule')`,
  );
  if (rows[0]?.n === 2) return true;
  log("::warning title=News impact rule::NEWS_IMPACT_RULE is set but migration 20261216_news_impact_rule.sql is not applied; labeling without the rule.");
  return false;
}

/** Market caps (USD billions) by ticker, company-industry.json. */
function marketCaps(): Map<string, number | null> {
  const file = JSON.parse(fs.readFileSync(path.join(ENGINE_ROOT, "data", "company-industry.json"), "utf8")) as { companies: Record<string, [number, number | null]> };
  return new Map(Object.entries(file.companies).map(([t, v]) => [t.replace(/-/g, "."), v[1]]));
}

/**
 * The live job's impact rule step (impact-rule.ts ruleImpact): reads what the
 * rule needs (the primary's earnings report dates, and whether a story about
 * the same primary and reaction day is already high) and returns the label
 * with the rule's impact, the model's in modelImpact.
 */
function impactRuleAdjuster(pool: ReturnType<typeof createPool>): (s: Story, rec: ClassificationRecord) => Promise<ClassificationRecord> {
  const caps = marketCaps();
  return async (s, rec) => {
    if (rec.status !== "ok" || !rec.label) return rec;
    const label = rec.label;
    const primary = (label.affected.find((a) => a.role === "primary")?.ticker ?? s.primary ?? null)?.toUpperCase().replace(/-/g, ".") ?? null;
    const at = measureAt(s);
    const reactionDay = reactionDayOf(at);
    let reports: EarningsReport[] = [];
    let earlierHigh = false;
    if (label.impact === "high" && primary && reactionDay) {
      const variants = [primary, primary.replace(/\./g, "-")];
      const { rows: dates } = await pool.query<{ d: string; t: string | null }>(`select report_date::text as d, report_time as t from public.earnings_calendar where ticker = any($1::text[])`, [variants]);
      reports = dates.map((r) => ({ date: r.d, time: r.t }));
      const w = reactionWindow(reactionDay);
      // Measure times as corrected (storyTimesSource), like this story's own.
      const times = await storyTimesSource(pool);
      const { rows: high } = await pool.query<{ n: number }>(
        `select count(*)::int as n from public.news_stories s
           join ${times} t on t.story_id = s.id
           join lateral (select c.impact, c.affected from public.news_classifications c where c.story_id = s.id and c.status in ('ok', 'prefiltered') order by c.created_at desc, c.id desc limit 1) c on true
          where s.id <> $1 and t.measure_at > $2::timestamptz and t.measure_at <= $3::timestamptz and t.measure_at <= $4::timestamptz and c.impact = 'high'
            and (c.affected @> jsonb_build_array(jsonb_build_object('ticker', $5::text, 'role', 'primary')) or (s.primary_ticker = $5 and not exists (select 1 from jsonb_array_elements(c.affected) e where e->>'role' = 'primary')))`,
        [s.id, w.after, w.until, at, primary],
      );
      earlierHigh = (high[0]?.n ?? 0) > 0;
    }
    const r = ruleImpact({ impact: label.impact, eventType: label.event_type, confidence: label.confidence, primary, marketCapUsdBn: primary ? (caps.get(primary) ?? null) : null, reports, reactionDay, earlierHigh });
    return { ...rec, label: { ...label, impact: r.impact }, modelImpact: label.impact, impactRule: impactRuleNote(r.reason) };
  };
}

/** Where the development server keeps processed stories when news_processing is missing (apps/web/lib/news/process/store.ts). */
const PROCESS_FILE_DIR = path.join(ENGINE_ROOT, ".cache", "news-process");

async function cmdReclassify() {
  const days = Number(arg("days") ?? 3);
  const budget = Number(arg("budget") ?? 3);
  const deadline = Date.now() + Number(arg("max-minutes") ?? 15) * 60_000;
  const pool = createPool(dbUrl(), 6);
  try {
    if (flag("dry-run")) await pool.query("set default_transaction_read_only = on");
    const from = new Date(Date.now() - days * 86_400_000).toISOString();
    const recent = await readUnclassifiedStories(pool, { model: CLASSIFIER_MODEL, promptVersion: PROMPT_VERSION, from });
    const processedIds = await readProcessedStoryIds(pool, PROCESS_FILE_DIR);
    const processed = processedIds.length ? await readUnclassifiedStories(pool, { model: CLASSIFIER_MODEL, promptVersion: PROMPT_VERSION, from, ids: processedIds }) : [];
    const seen = new Set(recent.map((s) => s.id));
    const stories = [...processed.filter((s) => !seen.has(s.id)), ...recent].map(withCurrentPrefilter);
    const byRule = tally(stories.flatMap((s) => (s.prefilter ? [s.prefilter] : [])));
    const toModel = stories.filter((s) => !s.prefilter).length;
    const { rows } = await pool.query<{ usd: number | null }>(`select avg(cost_usd) as usd from public.news_classifications where status = 'ok' and created_at >= now() - interval '7 days'`);
    const perStory = Number(rows[0]?.usd ?? 0.00025);
    log(
      `reclassify under ${PROMPT_VERSION}: ${stories.length} stories without a ${PROMPT_VERSION} label (${recent.length} from the last ${days} days, ${stories.length - recent.length} more of the ${processedIds.length} processed); ` +
        `impact none by rule: ${tallyLine(byRule) || "none"}; ${toModel} for the model, about $${(toModel * perStory).toFixed(2)} at $${perStory.toFixed(5)} a story`,
    );
    if (flag("dry-run")) return;
    const universe = await readUniverse(pool);
    const { usage, records } = await classifyLive(stories, { classifier: haikuClassifier(anthropic()), universe, ctx: contexts(universe), sink: new PgSink(pool), budgetUsd: budget, concurrency: Number(arg("concurrency") ?? 4), deadline, log });
    const left = stories.length - records.length;
    log(`reclassify: ${records.length} labeled (${tallyLine(tally(records.map((r) => (r.label ? `${r.status}:${r.label.impact}` : r.status))))}), ${left} left${left ? " (the next run continues)" : ""}; $${usage.costUsd.toFixed(4)}`);
  } finally {
    await pool.end().catch(() => undefined);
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

  const dayEst = readJson<CostEstimate & { at: string; counts: PrefilterCounts }>(path.join(RESEARCH, `estimate-${DAY_SEED}.json`));
  L.push("## What is labeled in production", "");
  L.push(
    `The full backfill is not run. Of the stories stored before the live job, only those of ${DAY_SEED} are labeled; the rest stay unlabeled. A story belongs to ${DAY_SEED} when its earliest timestamp (the earlier of event_at and published_at, the measure time) falls on that day in America/New_York time (${nyDayBounds(DAY_SEED).start} to ${nyDayBounds(DAY_SEED).end}). Rows from the 72 hours before are read too, so a ${DAY_SEED} row that repeats an earlier story joins that story (and stays unlabeled with it) instead of starting a new one.`,
    "",
  );
  if (dayEst)
    L.push(
      `- Counted ${dayEst.at}: ${dayEst.counts.rows} rows make ${dayEst.stories} stories (${dayEst.counts.exactDuplicates} exact and ${dayEst.counts.nearDuplicates} near duplicates linked); ${dayEst.toModel} go to the model (${dayEst.toModelNews} articles, ${dayEst.toModelFilings} filings), ${dayEst.stories - dayEst.toModel} are labeled by rule. Expected cost with live calls: $${dayEst.liveUsd.toFixed(2)} (batch would be $${dayEst.batchUsdNoCache.toFixed(2)}; too small to be worth the batch wait). The day was still in progress when counted: the day run takes every row of the day stored by the time it runs, and the live job any that arrive after.`,
    );
  L.push(
    `- How it runs: the first run of the News classify workflow after the migration (\`news-classify -- day --date ${DAY_SEED} --once\`, live calls, 4 at a time, at most $3 and 10 minutes per run) labels the day; when a run stops early the next scheduled run continues, and once a finished run leaves nothing it is skipped (news_classify_runs). A call that gets no answer at all (rate limit, outage) is not stored, so a later run tries it again.`,
    `- From then on the live job (every 15 minutes) labels rows fetched in the last 36 hours that are not yet in a story (so missed runs heal), never stories that start before ${LIVE_FLOOR_DAY} or more than a day before its window (rows a news sweep fetches again keep their old time), at most $1 a run and $2 in any 24 hours of live spend; at the cap it logs a warning and labels nothing until the trailing 24 hours fall under it again. Stories a stopped run left unlabeled are picked up by later runs within 72 hours.`,
    "",
  );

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
  ready: cmdReady,
  day: cmdDay,
  live: cmdLive,
  reclassify: cmdReclassify,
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
