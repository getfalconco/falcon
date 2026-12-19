// Analyst Office core library: dedupe keys, budget and estimates, retries, the queue's request shape and job view,
// document drafts, compliance by code, visibility, rendering, search SQL, theses from user_metadata, the Twin's
// counts and fills, feed posts (pure; no database, no model calls).
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_MEMBER_LIMITS,
  PAPER_LABEL,
  applyFill,
  cleanTickers,
  codeReview,
  docQuerySql,
  docTexts,
  draftProblems,
  enqueueJob,
  enqueueParams,
  estimateJobUsd,
  feedPostProblems,
  finalVerdict,
  isNoCreditError,
  jobDedupeKey,
  jobView,
  markStep,
  memberPlan,
  normalizeQuestion,
  officeConfig,
  plannedSteps,
  queueCallUsd,
  questionHash,
  renderDoc,
  retryDelaySeconds,
  roundAllowed,
  runStartProblems,
  thesesFromMetadata,
  thesisProblems,
  tradesLeft,
  visibleTo,
  type Db,
  type DocDraft,
  type Job,
  type OfficeDoc,
} from "../src/office/index.ts";
import { advanceJob, type JobHandler } from "../src/office/queue.ts";
import { docFromRow, jobFromRow } from "../src/office/rows.ts";

const NOW = "2026-12-19T15:00:00.000Z";

test("questions match across case, accents and punctuation", () => {
  assert.equal(normalizeQuestion("MP'yi derinlemesine ARAŞTIR!"), "mp yi derinlemesine arastir");
  assert.equal(questionHash("MP'yi derinlemesine araştır"), questionHash("  mp yi   derinlemesine arastir. "));
  assert.notEqual(questionHash("research MP"), questionHash("research NVDA"));
  assert.equal(questionHash(""), "");
  assert.equal(questionHash("x").length, 16);
});

test("tickers are cleaned, unique and sorted", () => {
  assert.deepEqual(cleanTickers([" mp", "NVDA", "mp", "", null, "BRK.B", "bad ticker"]), ["BRK.B", "MP", "NVDA"]);
});

test("dedupe keys: shared for member-started work, per member for user work, once per story for alerts", () => {
  const base = { queue: "research" as const, tickers: ["MP"], day: "2026-12-19", question: "Research MP deeply" };
  const a = jobDedupeKey({ ...base, layer: "requested", userId: "u1" });
  const b = jobDedupeKey({ ...base, layer: "requested", userId: "u2", question: "research mp, deeply!" });
  assert.equal(a, b, "two members asking the same thing the same day share one job");
  assert.notEqual(a, jobDedupeKey({ ...base, layer: "requested", day: "2026-12-20" }));
  assert.notEqual(jobDedupeKey({ queue: "risk", layer: "user", userId: "u1", day: "2026-12-19" }), jobDedupeKey({ queue: "risk", layer: "user", userId: "u2", day: "2026-12-19" }));
  const alert1 = jobDedupeKey({ queue: "alert", layer: "company", tickers: ["MP"], eventRef: "news:123", day: "2026-12-19" });
  const alert2 = jobDedupeKey({ queue: "alert", layer: "company", tickers: ["MP"], eventRef: "news:123", day: "2026-12-20" });
  assert.equal(alert1, alert2, "the same story never opens a second alert job");
  assert.ok(!a.includes("u1"), "a shared key names no member");
});

test("config: schedules off by default, limits and caps from env", () => {
  const c = officeConfig({});
  assert.equal(c.schedulesOn, false);
  assert.equal(c.twinOn, false);
  assert.equal(c.requestedOn, true);
  assert.deepEqual(c.memberLimits, DEFAULT_MEMBER_LIMITS);
  assert.deepEqual(c.memberLimits, { early: 3, paid: 20, admin: 50 });
  const d = officeConfig({ OFFICE_SCHEDULES: "1", OFFICE_CAP_REQUESTED_USD: "5", OFFICE_LIMIT_EARLY: "4", OFFICE_CAP_USER_USD: "nope", OFFICE_REQUESTED_DISABLED: "true" });
  assert.equal(d.schedulesOn, true);
  assert.equal(d.capsUsd.requested, 5);
  assert.equal(d.capsUsd.user, 10);
  assert.equal(d.memberLimits.early, 4);
  assert.equal(d.requestedOn, false);
  assert.equal(memberPlan({ admin: true, paid: true }), "admin");
  assert.equal(memberPlan({ paid: true }), "paid");
  assert.equal(memberPlan({}), "early");
});

test("estimates: research on Opus costs most, follow-ups add Quant and Compliance, all with margin", () => {
  const research = estimateJobUsd("research");
  const withFollow = estimateJobUsd("research", { withFollowUps: true });
  assert.ok(withFollow > research);
  assert.ok(research > estimateJobUsd("risk"));
  assert.ok(withFollow > 0.1 && withFollow < 1, `a member's research job is tens of cents (${withFollow})`);
  assert.ok(queueCallUsd("research", { stories: 25 }) > queueCallUsd("research", { stories: 1 }));
  assert.ok(estimateJobUsd("thesis") < 0.05, "a Haiku check plus its Compliance review");
});

test("retries back off and no credit is recognised", () => {
  assert.equal(retryDelaySeconds(1), 30);
  assert.equal(retryDelaySeconds(2), 120);
  assert.ok(isNoCreditError({ status: 400, message: "Your credit balance is too low to access the Anthropic API." }));
  assert.ok(isNoCreditError({ status: 402 }));
  assert.ok(!isNoCreditError({ status: 529, message: "Overloaded" }));
  assert.ok(!isNoCreditError(null));
});

test("enqueue params: member limit only on a member-started job, cap per layer, schedule switch", async () => {
  const config = officeConfig({});
  const p = enqueueParams({ queue: "research", source: "user", layer: "requested", userId: "11111111-1111-1111-1111-111111111111", tickers: ["mp"], question: "Research MP" }, { config, plan: "early", nowMs: Date.parse(NOW) });
  assert.equal(p.member_limit, 3);
  assert.equal(p.system_cap_usd, 20);
  assert.equal(p.day, "2026-12-19");
  assert.deepEqual(p.tickers, ["MP"]);
  const follow = enqueueParams({ queue: "quant", source: "user", layer: "requested", userId: "u", parentJobId: "p" }, { config, plan: "early" });
  assert.equal(follow.member_limit, undefined, "an automatic follow-up is not charged to the member");
  assert.throws(() => enqueueParams({ queue: "risk", source: "schedule", layer: "user" }, { config }));
  // Falcon Duo's settings may be read (no row: the defaults, master on OFFICE_TWIN); nothing else.
  const never: Db = { query: async (text: string) => (text.includes("public.office_config") ? { rows: [] } : assert.fail("no query while schedules are off")) as never };
  const off = await enqueueJob(never, { queue: "macro", source: "schedule", layer: "company" }, { config });
  assert.deepEqual(off, { outcome: "refused", reason: "disabled", job: null, used: null, spentUsd: null });
  const twinOff = await enqueueJob(never, { queue: "twin", source: "user", layer: "user", userId: "u" }, { config });
  assert.equal(twinOff.outcome, "refused");
});

const jobRow = (over: Record<string, unknown> = {}) => ({
  id: "6f1d7a3e-0000-4000-8000-000000000001",
  queue: "research",
  source: "user",
  priority: 1,
  layer: "requested",
  user_id: "11111111-1111-1111-1111-111111111111",
  tickers: ["MP"],
  question: "Research MP",
  event_ref: null,
  day: "2026-12-19",
  dedupe_key: "k",
  state: "running",
  steps: [],
  step: 0,
  payload: {},
  attempts: 0,
  max_attempts: 3,
  run_after: NOW,
  locked_by: "w",
  locked_until: NOW,
  estimate_usd: 0.3,
  cost_usd: 0.12,
  doc_ids: [],
  result_doc_id: null,
  parent_job_id: null,
  error: null,
  created_at: "2026-12-19T14:59:00+00:00",
  started_at: NOW,
  finished_at: null,
  updated_at: NOW,
  ...over,
});

test("job view hides owner, payload and cost; says plainly why a job stopped", () => {
  const v = jobView(jobFromRow(jobRow({ state: "failed_no_credit", payload: { secret: 1 } })));
  assert.equal(v.state, "no_credit");
  assert.ok(v.note && !/\d/.test(v.note));
  assert.ok(!("userId" in v) && !("payload" in v) && !("costUsd" in v));
  assert.match(jobView(jobFromRow(jobRow({ state: "refused", error: "member_limit" }))).note!, /today's research jobs/);
  assert.equal(jobView(jobFromRow(jobRow({ state: "done" }))).note, null);
  const j = jobFromRow(jobRow({ created_at: "2026-12-19 14:59:00+00" }));
  assert.equal(j.createdAt, "2026-12-19T14:59:00.000Z");
});

test("job card steps move one at a time", () => {
  const s = plannedSteps([{ key: "read", label: "Reading MP's latest 10-Q" }, { key: "test", label: "Testing similar events" }]);
  const s2 = markStep(s, "read", "done", NOW);
  assert.deepEqual(s2.map((x) => x.state), ["done", "pending"]);
  assert.equal(s2[0]!.at, NOW);
  assert.equal(s[0]!.state, "pending", "pure");
});

test("advanceJob: one step per call through the SQL functions; a thrown no-credit error is terminal", async () => {
  const calls: { fn: string; p: Record<string, unknown> }[] = [];
  let state: Record<string, unknown> = jobRow({ state: "queued" });
  const db: Db = {
    query: async (text: string, values?: unknown[]) => {
      const fn = /public\.(office_job_\w+)/.exec(text)?.[1] ?? "?";
      const p = JSON.parse(String(values?.[0] ?? "{}")) as Record<string, unknown>;
      calls.push({ fn, p });
      if (fn === "office_job_claim") state = { ...state, state: "running", locked_by: p.worker };
      if (fn === "office_job_step") state = { ...state, step: p.step, locked_by: null };
      if (fn === "office_job_fail") state = { ...state, state: p.no_credit ? "failed_no_credit" : "queued" };
      if (fn === "office_job_finish") state = { ...state, state: "done", result_doc_id: p.result_doc_id };
      return { rows: [{ r: state }] } as never;
    },
  };
  let n = 0;
  const handler: JobHandler = {
    queue: "research",
    step: async ({ job }) => {
      n++;
      if (n === 1) return { kind: "continue", step: job.step + 1, costUsd: 0.05 };
      if (n === 2) return { kind: "done", resultDocId: "od_20261219_aaaaaaaaaa" };
      throw Object.assign(new Error("Your credit balance is too low"), { status: 400 });
    },
  };
  const o = { worker: "test", handlers: { research: handler }, jobId: String(state.id) };
  assert.equal((await advanceJob(db, o)).outcome, "continued");
  assert.equal(calls.find((c) => c.fn === "office_job_step")!.p.step, 1);
  assert.equal((await advanceJob(db, o)).outcome, "done");
  assert.equal(state.result_doc_id, "od_20261219_aaaaaaaaaa");
  state = { ...state, state: "queued" };
  const r = await advanceJob(db, o);
  assert.equal(r.outcome, "failed");
  assert.equal(calls.at(-1)!.p.no_credit, true);
  assert.equal(r.job!.state, "failed_no_credit");
  assert.deepEqual(calls.find((c) => c.fn === "office_job_claim")!.p.queues, ["research"]);
});

const draft = (over: Partial<DocDraft> = {}): DocDraft => ({
  kind: "event_note",
  scope: "shared",
  tickers: ["MP"],
  title: "MP: new offtake deal",
  summary: "Revenue guidance rose to {F1}.",
  facts: [{ id: "F1", label: "FY revenue guidance", value: 1.2e9, unit: "usd", source: "filing:1", asOf: "2026-12-19T13:00:00Z" }],
  body: { text: "The filing names a buyer for {F1} of output." },
  agent: "analyst",
  knownAt: "2026-12-01T13:00:00Z",
  ...over,
});

test("drafts: kinds keep their scope, members' data stays out of shared documents, the Twin carries its label", () => {
  assert.deepEqual(draftProblems(draft()), []);
  assert.ok(draftProblems(draft({ scope: "user", userId: "u" })).some((p) => p.includes("always shared")));
  assert.ok(draftProblems(draft({ kind: "risk_brief" })).some((p) => p.includes("member's own")));
  assert.ok(draftProblems(draft({ body: { text: "x", holdings: [{ ticker: "MP" }] } })).some((p) => p.includes("member data")));
  assert.ok(draftProblems(draft({ body: { nested: { cost_basis: 10 } } })).length > 0);
  assert.ok(draftProblems(draft({ kind: "twin_trade", scope: "user", userId: "u" })).some((p) => p.includes("paperNotAdvice")));
  assert.deepEqual(draftProblems(draft({ kind: "twin_trade", scope: "user", userId: "u", body: { paperNotAdvice: true } })), []);
  assert.ok(draftProblems(draft({ facts: [{ id: "F1", label: "x", value: 1, unit: "count", source: "s", asOf: "" }] })).some((p) => p.includes("asOf")));
  assert.ok(draftProblems(draft({ knownAt: "2099-01-01T00:00:00Z" })).some((p) => p.includes("future")));
});

const stored = (over: Partial<OfficeDoc> = {}): OfficeDoc => ({
  ...docFromRow({ id: "od_20261219_0000000001", kind: "event_note", scope: "shared", status: "draft", day: "2026-12-19", created_at: NOW, known_at: "2026-12-19T13:00:00Z", agent: "analyst", title: "t" }),
  summary: "Revenue guidance rose to {F1}.",
  facts: draft().facts!,
  body: { text: "Guidance {F1}.", sources: ["filing:1"], inputDocIds: ["od_x"] },
  ...over,
});

test("compliance by code: look-ahead, unsourced figures and private data halt; copy slips flag", () => {
  assert.deepEqual(codeReview(stored(), NOW), []);
  const late = codeReview(stored({ facts: [{ ...draft().facts![0]!, asOf: "2026-12-19T16:00:00Z" }] }), NOW);
  assert.ok(late.some((i) => i.rule === "look_ahead" && i.severity === "halt"));
  const loose = codeReview(stored({ summary: "Revenue rose 14% to $1.2B." }), NOW);
  assert.ok(loose.some((i) => i.rule === "unsourced_number" && i.severity === "halt"));
  const unknown = codeReview(stored({ summary: "It rose {F9}." }), NOW);
  assert.ok(unknown.some((i) => i.rule === "unknown_fact" && i.severity === "halt"));
  const copy = codeReview(stored({ summary: "Strong quarter — guidance {F1}." }), NOW);
  assert.ok(copy.some((i) => i.rule === "copy" && i.severity === "flag"));
  const priv = codeReview(stored({ body: { positions: [] } }), NOW);
  assert.ok(priv.some((i) => i.rule === "data"));
  assert.ok(!docTexts(stored()).some((t) => t.includes("filing:1")), "ids and sources are not read as text");
});

test("the code's halt stands over a clearing reviewer", () => {
  const halt = [{ rule: "look_ahead" as const, severity: "halt" as const, subject: "d", detail: "late" }];
  assert.equal(finalVerdict(halt, { status: "cleared", reviewer: "sonnet", issues: [] }).status, "blocked");
  assert.equal(finalVerdict([], { status: "cleared", reviewer: "sonnet", issues: [] }).status, "cleared");
  assert.equal(finalVerdict([], { status: "blocked", reviewer: "sonnet", issues: [], reason: "advice" }).status, "blocked");
});

test("visibility: members see cleared shared documents and their own; the system sees all", () => {
  const shared = { status: "cleared" as const, scope: "shared" as const, userId: null };
  const mine = { status: "cleared" as const, scope: "user" as const, userId: "u1" };
  assert.ok(visibleTo(shared, { userId: "u2" }));
  assert.ok(visibleTo(shared, { userId: null }));
  assert.ok(visibleTo(mine, { userId: "u1" }));
  assert.ok(!visibleTo(mine, { userId: "u2" }));
  assert.ok(!visibleTo({ ...shared, status: "draft" }, { userId: "u1" }));
  assert.ok(!visibleTo({ ...shared, status: "superseded" }, { userId: "u1" }));
  assert.ok(visibleTo({ ...mine, status: "blocked" }, { userId: null, system: true }));
});

test("search SQL keeps members to cleared shared and own documents", () => {
  const m = docQuerySql({ viewer: { userId: "u1" }, tickers: ["mp"], kinds: ["event_note"], text: "50%_off", day: "2026-12-19" });
  assert.match(m.where, /status = 'cleared'/);
  assert.match(m.where, /scope = 'shared' or user_id = \$1::uuid/);
  assert.deepEqual(m.values, ["u1", ["MP"], ["event_note"], "%50\\%\\_off%", "2026-12-19"]);
  assert.match(m.where, /title ilike \$4 or summary ilike \$4/);
  const anon = docQuerySql({ viewer: { userId: null } });
  assert.match(anon.where, /scope = 'shared'/);
  const own = docQuerySql({ viewer: { userId: null }, ownOnly: true });
  assert.match(own.where, /false/);
  const sys = docQuerySql({ viewer: { userId: null, system: true }, statuses: ["draft", "blocked"] });
  assert.deepEqual(sys.values[0], ["draft", "blocked"]);
});

test("rendering puts computed values in and leaves ids alone", () => {
  const r = renderDoc(stored({ body: { text: "Guidance {F1}.", sourceId: "{F1}", parts: [{ line: "{F1} and {F7}" }] } }));
  assert.equal(r.summary, "Revenue guidance rose to $1.20B.");
  assert.equal((r.body as { text: string }).text, "Guidance $1.20B.");
  assert.equal((r.body as { sourceId: string }).sourceId, "{F1}");
  assert.deepEqual(r.missingFacts, ["F7"]);
});

test("runs: a company run names no member, inputs carry their time", () => {
  assert.deepEqual(runStartProblems({ agent: "macro", layer: "company", trigger: "schedule" }), []);
  assert.ok(runStartProblems({ agent: "risk", layer: "company", trigger: "schedule", userId: "u" }).length);
  assert.ok(runStartProblems({ agent: "risk", layer: "user", trigger: "schedule" }).length);
  assert.ok(runStartProblems({ agent: "a", layer: "company", trigger: "event", startedAt: NOW, inputs: [{ kind: "story", id: "s", label: "l", asOf: "2026-12-19T16:00:00Z" }] }).some((p) => p.includes("look-ahead")));
});

test("theses: a rule is saved only once confirmed; metadata theses import without rules", () => {
  assert.deepEqual(thesisProblems({ userId: "u", ticker: "mp", thesis: "Rare earth supply", source: "chat" }), []);
  assert.ok(thesisProblems({ userId: "u", ticker: "MP", thesis: "x", sellRule: "Sell if guidance falls", source: "chat" }).some((p) => p.includes("confirmed")));
  assert.ok(thesisProblems({ userId: "u", ticker: "not a ticker", thesis: "x", source: "chat" }).length);
  const meta = { analyst_theses_v1: { mp: { text: " China export limits ", at: NOW, from: "meet" }, NVDA: { text: "" }, "BAD T": { text: "x" }, AAPL: { text: "Services", from: "weird" } } };
  const out = thesesFromMetadata("u", meta);
  assert.deepEqual(out.map((t) => [t.ticker, t.thesis, t.source, t.sellRule ?? null]), [["MP", "China export limits", "meet", null], ["AAPL", "Services", "import", null]]);
  assert.deepEqual(thesesFromMetadata("u", { analyst_theses_v1: null }), []);
});

test("the Twin: 3 trades a day, 10 in 7 days, one round a day on an event, fills never short", () => {
  assert.equal(tradesLeft([], "2026-12-19"), 3);
  assert.equal(tradesLeft(["2026-12-19", "2026-12-19"], "2026-12-19"), 1);
  const week = ["2026-12-13", "2026-12-14", "2026-12-14", "2026-12-15", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-17", "2026-12-18"];
  assert.equal(tradesLeft(week, "2026-12-19"), 1);
  assert.equal(tradesLeft([...week, "2026-12-12", "2026-12-12"], "2026-12-19"), 1, "older than 7 days does not count");
  assert.ok(roundAllowed({ status: "active", enabledAt: "2026-12-01T00:00:00Z", lastRoundDay: "2026-12-18" }, "2026-12-19", true));
  assert.ok(!roundAllowed({ status: "active", enabledAt: "2026-12-01T00:00:00Z", lastRoundDay: "2026-12-19" }, "2026-12-19", true));
  assert.ok(!roundAllowed({ status: "active", enabledAt: "2026-12-01T00:00:00Z", lastRoundDay: null }, "2026-12-19", false));
  const pos = [{ ticker: "MP", shares: 10, cost: 50 }];
  assert.deepEqual(applyFill(pos, { ticker: "MP", side: "buy", shares: 10, fillPrice: 40 }), [{ ticker: "MP", shares: 20, cost: 45 }]);
  assert.deepEqual(applyFill(pos, { ticker: "MP", side: "sell", shares: 10, fillPrice: 40 }), []);
  assert.throws(() => applyFill(pos, { ticker: "MP", side: "sell", shares: 11, fillPrice: 40 }), /more than the copy holds/);
  assert.throws(() => applyFill(pos, { ticker: "NVDA", side: "sell", shares: 1, fillPrice: 40 }));
});

test("feed posts follow the copy rules and the Twin's label", () => {
  assert.deepEqual(feedPostProblems({ userId: "u", kind: "message", body: "Hi Kuzey, I'm Falcon." }), []);
  assert.ok(feedPostProblems({ userId: "u", kind: "message", body: "Big news — read this" }).some((p) => p.includes("em dash")));
  assert.ok(feedPostProblems({ userId: "u", kind: "twin_trade", body: "In my copy I trimmed MP." }).length);
  assert.deepEqual(feedPostProblems({ userId: "u", kind: "twin_trade", body: "In my copy I trimmed MP.", data: { label: PAPER_LABEL } }), []);
  assert.ok(feedPostProblems({ userId: "u", kind: "message", body: " " }).length);
});

test("rows: a job read through to_jsonb keeps its numbers and times", () => {
  const j: Job = jobFromRow(jobRow({ estimate_usd: "0.3", cost_usd: 0.12, day: "2026-12-19" }));
  assert.equal(j.estimateUsd, 0.3);
  assert.equal(j.costUsd, 0.12);
  assert.equal(j.day, "2026-12-19");
  assert.equal(j.lockedUntil, NOW);
});
