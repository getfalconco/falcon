/**
 * Important-news alerts (spec 7B), queue "alert".
 *
 *   1. News classification marks a story high impact; enqueueStoryAlert
 *      queues one company-layer alert job keyed on the story alone (the same
 *      story never opens a second job).
 *   2. That job writes the story's shared alert document (code only: the
 *      headline and the classifier's summary, both quoted sources) and fans
 *      out one small job per member who holds an affected ticker.
 *   3. Each member job: one Haiku call matches the story to the member's
 *      alert level, thesis and rules. When it reaches their level, the alert
 *      (the member's own document) goes to the feed with a notification flag,
 *      or, inside quiet hours, is held for the next morning note
 *      (body.held, read by morning.ts).
 *
 * The thesis watcher's triggered rules come here too (payload kind "rule"):
 * no model, the member's own rule and the check that fired it.
 *
 * Analyst and Quant documents for the story are B2's research jobs; an
 * alert does not wait for them.
 */

import { MODEL_HAIKU } from "../../fund/roster.ts";
import type { OfficeConfig } from "../budget.ts";
import { officeConfig } from "../budget.ts";
import type { Db } from "../db.ts";
import { readDoc, renderDoc, reviewDoc, writeDraft } from "../docs.ts";
import { officeCodeCompliance } from "./compliance.ts";
import { postFeedItem } from "../feed.ts";
import { cleanTickers } from "../keys.ts";
import { enqueueJob, type JobHandler, type JobStepContext, type JobStepResult } from "../queue.ts";
import type { EnqueueOutcome } from "../types.ts";
import { listTheses, listWatchRules, recordRuleCheck } from "../theses.ts";
import { officeDeps } from "./deps.ts";
import { askOffice, officeSystem, type OfficeAgent } from "./model.ts";
import { alertReaches, holdersOf, inQuietHours, memberMeta, memberTextProblems, noteSettingsOf, type StoryLevel } from "./notes.ts";

export const ALERT_AGENT: OfficeAgent = { id: "alert_matcher", name: "the alert desk", title: "who decides whether a news story matters to one member", model: MODEL_HAIKU, effort: "low", maxTokens: 1500 };

/* ------------------------------------------------------------------ the story */

export type AlertStory = {
  id: string;
  headline: string;
  summary: string;
  eventType: string | null;
  impact: string | null;
  tickers: string[];
  publishedAt: string;
  url: string;
};

/** A story and its newest valid label (null when the story is unknown). */
export async function loadAlertStory(db: Db, storyId: string): Promise<AlertStory | null> {
  const r = await db.query<{ id: string; headline: string; url: string; symbols: string[]; primary_ticker: string | null; published_at: string; impact: string | null; event_type: string | null; summary: string | null; affected: unknown }>(
    `select s.id, s.headline, s.url, s.symbols, s.primary_ticker, to_char(s.published_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as published_at,
            c.impact, c.event_type, c.summary, c.affected
     from public.news_stories s
     left join lateral (select impact, event_type, summary, affected from public.news_classifications c where c.story_id = s.id and c.status = 'ok' order by c.created_at desc limit 1) c on true
     where s.id = $1`,
    [storyId],
  );
  const s = r.rows[0];
  if (!s) return null;
  const affected = Array.isArray(s.affected) ? (s.affected as { ticker?: unknown; role?: unknown }[]).filter((a) => a.role === "primary" || a.role === "subject").map((a) => String(a.ticker ?? "")) : [];
  const tickers = cleanTickers([s.primary_ticker, ...affected, ...(affected.length || s.primary_ticker ? [] : s.symbols ?? [])]);
  return { id: s.id, headline: s.headline, summary: s.summary ?? "", eventType: s.event_type, impact: s.impact, tickers, publishedAt: s.published_at, url: s.url };
}

/**
 * Queues the alert job for a story news classification marked high impact
 * (anything else is skipped). Keyed on the story alone.
 */
export async function enqueueStoryAlert(db: Db, storyId: string, config: OfficeConfig): Promise<EnqueueOutcome | { outcome: "skipped"; reason: string }> {
  const story = await loadAlertStory(db, storyId);
  if (!story) return { outcome: "skipped", reason: "no such story" };
  if (story.impact !== "high") return { outcome: "skipped", reason: `impact is ${story.impact ?? "unlabelled"}` };
  if (!story.tickers.length) return { outcome: "skipped", reason: "no ticker" };
  return enqueueJob(db, { queue: "alert", source: "alert", layer: "company", tickers: story.tickers, eventRef: storyId, payload: { kind: "story_root", storyId } }, { config });
}

/* ------------------------------------------------------------------ matching */

const MATCH_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["relevant", "level", "line", "rules"],
  properties: {
    relevant: { type: "boolean" },
    level: { type: "string", enum: ["critical", "important", "info"], description: "critical: it could change the case for holding the stock, or a watched condition happened. important: a material development on a holding. info: worth knowing, not urgent." },
    line: { type: "string", description: "One or two plain sentences to the member: what happened and why it matters for their holding or their reason. Quote the headline's own words in double quotes for any figure; write no other figure." },
    rules: { type: "array", items: { type: "object", additionalProperties: false, required: ["id", "triggered"], properties: { id: { type: "string" }, triggered: { type: "boolean" } } } },
  },
} as const;

const MATCH_ROLE = `A high impact news story came in on a stock one member holds. Decide whether it matters to this member given their reason for holding it and the conditions they asked Falcon to watch, and how urgent it is. A condition is triggered only when the story clearly shows that exact event happened. Never say what the member should do.`;

/** The member's alert as it is stored and posted. Pure. */
export function alertTitle(ticker: string, level: StoryLevel): string {
  return level === "critical" ? `Important news on ${ticker}` : `News on ${ticker}`;
}

/* ------------------------------------------------------------------ the handler */

async function storyRoot(ctx: JobStepContext): Promise<JobStepResult> {
  const { db, job } = ctx;
  const storyId = job.eventRef ?? String(job.payload.storyId ?? "");
  const story = await loadAlertStory(db, storyId);
  if (!story) return { kind: "fail", error: "story not found", retryable: false };
  const prior = await db.query<{ id: string }>("select id from public.office_docs where job_id = $1 and kind = 'alert' and scope = 'shared' limit 1", [job.id]);
  let sharedId = prior.rows[0]?.id ?? null;
  if (!sharedId) {
    const startedAt = new Date().toISOString();
    const text = story.summary || story.headline;
    const draft = await writeDraft(db, {
      kind: "alert",
      scope: "shared",
      tickers: story.tickers,
      inputs: [],
      facts: [],
      title: `"${story.headline.replace(/"/g, "'").slice(0, 280)}"`,
      summary: `"${text.replace(/"/g, "'")}"`,
      body: { text: `"${text.replace(/"/g, "'")}"`, storyId: story.id, eventType: story.eventType, impact: story.impact, url: story.url },
      agent: ALERT_AGENT.id,
      jobId: job.id,
      knownAt: story.publishedAt && Date.parse(story.publishedAt) <= Date.now() ? story.publishedAt : startedAt,
    });
    // The story's own words in quotes (no Falcon wording): code checks only, so a quoted "we recommend" in a press release does not stop the alert.
    const { doc } = await reviewDoc(db, draft, startedAt, undefined, [story.headline.replace(/"/g, "'"), text.replace(/"/g, "'")]);
    if (doc.status !== "cleared") return { kind: "fail", error: "the story's alert document was blocked", retryable: false };
    sharedId = doc.id;
  }
  const holders = await holdersOf(db, story.tickers);
  const byMember = new Map<string, string[]>();
  for (const h of holders) byMember.set(h.userId, [...(byMember.get(h.userId) ?? []), h.ticker]);
  const config = officeConfig(process.env);
  for (const [userId, tickers] of byMember) {
    await enqueueJob(db, { queue: "alert", source: "alert", layer: "user", userId, tickers, eventRef: `story:${story.id}`, payload: { kind: "story", storyId: story.id, sharedDocId: sharedId }, parentJobId: job.id }, { config });
  }
  return { kind: "done", resultDocId: sharedId, docIds: [sharedId] };
}

async function memberStory(ctx: JobStepContext): Promise<JobStepResult> {
  const { db, job, signal } = ctx;
  const userId = job.userId!;
  const storyId = String(job.payload.storyId ?? "");
  const sharedDocId = typeof job.payload.sharedDocId === "string" ? job.payload.sharedDocId : null;
  const prior = await db.query<{ id: string }>("select id from public.office_docs where job_id = $1 and kind = 'alert' limit 1", [job.id]);
  if (prior.rows[0]) return { kind: "done", resultDocId: prior.rows[0].id };
  const story = await loadAlertStory(db, storyId);
  if (!story) return { kind: "fail", error: "story not found", retryable: false };
  const settings = noteSettingsOf(await memberMeta(db, userId));
  const tickers = job.tickers.length ? job.tickers : story.tickers;
  const theses = (await listTheses(db, userId)).filter((t) => tickers.includes(t.ticker));
  const rules = (await listWatchRules(db, userId)).filter((r) => r.ticker && tickers.includes(r.ticker));
  const startedAt = new Date().toISOString();
  const sources = [story.headline, story.summary];
  const out = await askOffice(db, officeDeps().model, {
    agent: ALERT_AGENT,
    layer: "user",
    trigger: "alert",
    triggerRef: story.id,
    userId,
    jobId: job.id,
    tickers,
    inputs: [{ kind: "doc", id: story.id, label: story.headline, asOf: story.publishedAt }],
    startedAt,
    system: officeSystem(ALERT_AGENT, MATCH_ROLE, "member"),
    user: [
      `The member holds: ${tickers.join(", ")}`,
      `Their alert setting: ${settings.alerts} (${settings.alerts === "critical" ? "only critical news" : settings.alerts === "important" ? "important and critical news" : "everything"})`,
      theses.length ? `Their reasons:\n${theses.map((t) => `- ${t.ticker}: "${t.thesis}"`).join("\n")}` : "Their reasons: not told yet",
      rules.length ? `Conditions Falcon watches:\n${rules.map((r) => `- id ${r.id} (${r.ticker}): ${r.ruleText}`).join("\n")}` : "Conditions Falcon watches: none",
      `Story ${story.id} (${story.eventType ?? "news"}, published ${story.publishedAt})\nHeadline: "${story.headline}"\nSummary: "${story.summary}"`,
      `Language to write in: ${settings.language === "tr" ? "Turkish" : "English"}`,
    ].join("\n\n"),
    schema: MATCH_SCHEMA as unknown as Record<string, unknown>,
    facts: [],
    sourceTexts: sources,
    mock: () => ({ relevant: true, level: "important", line: `"${story.headline}"`, rules: rules.map((r) => ({ id: r.id, triggered: false })) }),
    signal,
  });
  const j = (out.json ?? {}) as { relevant?: unknown; level?: unknown; line?: unknown; rules?: unknown };
  const level: StoryLevel = j.level === "critical" || j.level === "important" ? j.level : "info";
  const line = typeof j.line === "string" ? j.line.trim() : "";
  const hits = new Map(Array.isArray(j.rules) ? (j.rules as { id?: unknown; triggered?: unknown }[]).map((r) => [String(r.id), r.triggered === true] as const) : []);
  // Quoted headline figures are the source's own words; anything else with a digit fails.
  const unquoted = line.replace(/["“][^"”]*["”]/g, " ");
  const lineProblems = [...out.problems, ...memberTextProblems(unquoted || "x", { lang: settings.language })];
  const bad = lineProblems.length > 0;
  // The reasons only (no member data): why a member's line fell back to the quoted headline.
  if (bad) console.info("[office alert]", JSON.stringify({ storyId: story.id, fallback: lineProblems.map((p) => p.replace(/\(.*$/, "").slice(0, 60)) }));
  for (const r of rules) await recordRuleCheck(db, r.id, !bad && hits.get(r.id) ? "triggered" : "ok", null);
  const triggered = !bad && rules.some((r) => hits.get(r.id));
  const reaches = j.relevant === true && (triggered || alertReaches(level, settings.alerts));
  if (!reaches) return { kind: "done", costUsd: out.usage.costUsd };
  const text = bad ? `"${story.headline.replace(/"/g, "'")}"` : line;
  const held = inQuietHours(Date.now(), settings);
  const ticker = tickers[0]!;
  const draft = await writeDraft(db, {
    kind: "alert",
    scope: "user",
    userId,
    tickers,
    inputs: sharedDocId ? [sharedDocId] : [],
    facts: [],
    title: alertTitle(ticker, triggered ? "critical" : level),
    summary: text,
    body: { text, level: triggered ? "critical" : level, storyId: story.id, held, triggeredRules: rules.filter((r) => hits.get(r.id)).map((r) => r.id), url: story.url },
    agent: ALERT_AGENT.id,
    runId: out.runId,
    jobId: job.id,
    costUsd: out.usage.costUsd,
    knownAt: Date.parse(story.publishedAt) <= Date.now() ? story.publishedAt : startedAt,
  });
  const { doc } = await reviewDoc(db, draft, startedAt, officeCodeCompliance(), sources);
  if (doc.status !== "cleared") return { kind: "done", resultDocId: doc.id, costUsd: out.usage.costUsd };
  if (!held) await postAlert(db, userId, doc.id, `alert:${story.id}`, settings.channels.includes("push"));
  return { kind: "done", resultDocId: doc.id, docIds: [doc.id], costUsd: out.usage.costUsd };
}

async function memberRule(ctx: JobStepContext): Promise<JobStepResult> {
  const { db, job } = ctx;
  const userId = job.userId!;
  const ruleId = String(job.payload.ruleId ?? "");
  const checkDocId = String(job.payload.checkDocId ?? "");
  const prior = await db.query<{ id: string }>("select id from public.office_docs where job_id = $1 and kind = 'alert' limit 1", [job.id]);
  if (prior.rows[0]) return { kind: "done", resultDocId: prior.rows[0].id };
  const rule = (await listWatchRules(db, userId, { activeOnly: false })).find((r) => r.id === ruleId);
  const check = await readDoc(db, checkDocId, { userId, system: false }, 0);
  if (!rule || !check) return { kind: "done" };
  const settings = noteSettingsOf(await memberMeta(db, userId));
  const ticker = rule.ticker ?? check.doc.tickers[0] ?? "";
  const startedAt = new Date().toISOString();
  // The member's own rule, then the check's read (already cleared): code's words around them.
  const ruleFact = { id: "F900", label: "your rule", value: rule.ruleText, unit: "text" as const, source: "your confirmed rule", asOf: rule.createdAt };
  const text = `${settings.language === "tr" ? "İzlediğim koşul gerçekleşti" : "The condition you asked me to watch happened"}: {F900}. ${check.doc.summary}`;
  const draft = await writeDraft(db, {
    kind: "alert",
    scope: "user",
    userId,
    tickers: [ticker],
    inputs: [check.doc.id],
    facts: [ruleFact, ...check.doc.facts],
    title: settings.language === "tr" ? `${ticker} için kuralın tetiklendi` : `Your rule on ${ticker} was triggered`,
    summary: text,
    body: { text, level: "critical", ruleId: rule.id, held: inQuietHours(Date.now(), settings) },
    agent: ALERT_AGENT.id,
    jobId: job.id,
    knownAt: check.doc.knownAt,
  });
  const { doc } = await reviewDoc(db, draft, startedAt, officeCodeCompliance());
  if (doc.status === "cleared" && doc.body.held !== true) await postAlert(db, userId, doc.id, `alert:rule:${rule.id}:${check.doc.inputs[0] ?? check.doc.id}`, settings.channels.includes("push"));
  return { kind: "done", resultDocId: doc.id, docIds: [doc.id] };
}

/** Posts a cleared alert document to the member's feed (rendered; the notification flag only, never its text). */
export async function postAlert(db: Db, userId: string, docId: string, dedupeKey: string, push: boolean): Promise<void> {
  const read = await readDoc(db, docId, { userId, system: false }, 0);
  if (!read) return;
  const d = renderDoc(read.doc);
  await postFeedItem(db, {
    userId,
    kind: "alert",
    title: d.title,
    body: typeof d.body.text === "string" ? d.body.text : d.summary,
    data: { tickers: d.tickers, level: d.body.level ?? null, url: typeof d.body.url === "string" ? d.body.url : null, notify: push },
    docId,
    jobId: d.jobId,
    dedupeKey,
  });
}

export const alertHandler: JobHandler = {
  queue: "alert",
  async step(ctx) {
    const kind = ctx.job.payload.kind;
    if (ctx.job.layer === "company") return storyRoot(ctx);
    if (!ctx.job.userId) return { kind: "fail", error: "a member alert needs its member", retryable: false };
    if (kind === "rule") return memberRule(ctx);
    return memberStory(ctx);
  },
};
