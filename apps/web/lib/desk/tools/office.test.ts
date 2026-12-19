// Run: cd apps/web && node --import ../../packages/engine/node_modules/tsx/dist/loader.mjs --test lib/desk/tools/office.test.ts (from apps/web so "@/" resolves)
// Pure shaping of Falcon AI's office tools, plus the runner against a fake database (nothing real is read or written).
import assert from "node:assert/strict";
import { test } from "node:test";
import { deskToolCommand } from "./command";
import { OFFICE_TOOLS, docResult, isOfficeTool, memberBody, memberMoneyFact, officeToolLabel, parseRunInput, parseThesisInput, portfolioResult, runOfficeTool, twinResult, twinTradeFacts, type OfficeHoldings, type OfficeToolContext } from "./office";
import { aboutMinutes, cleanDocRef, cleanJobRef, isLiveJob, jobDoneMessage, jobNote, jobTitle } from "../../office/job-card";
import { officeConfig } from "../../../../../packages/engine/src/office/budget.ts";
import { PAPER_LABEL, type OfficeDoc, type Thesis, type TwinTrade } from "../../../../../packages/engine/src/office/types.ts";

const USER = "11111111-2222-3333-4444-555555555555";
const JOB_ID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";

function doc(over: Partial<OfficeDoc> = {}): OfficeDoc {
  return {
    id: "od_20261219_aaaaaaaaaa",
    origin: "office",
    kind: "event_note",
    scope: "shared",
    userId: null,
    tickers: ["MP"],
    inputs: ["od_20261219_bbbbbbbbbb"],
    facts: [{ id: "F1", label: "Q3 revenue", value: 62_900_000, unit: "usd", source: "SEC 10-Q", asOf: "2026-11-06T21:05:00Z" }],
    title: "MP: revenue at {F1}",
    summary: "Revenue was {F1} in the quarter.",
    body: { text: "Revenue {F1}.", pmRunId: "run_x", thesis: "Magnets ramp", byAgent: { a: 1 } },
    status: "cleared",
    statusAt: null,
    supersededBy: null,
    agent: "analyst",
    runId: "or_1",
    jobId: null,
    costUsd: 0.31,
    day: "2026-12-19",
    knownAt: "2026-12-19T13:00:00Z",
    createdAt: "2026-12-19T13:05:00Z",
    ...over,
  };
}

function jobRow(over: Record<string, unknown> = {}) {
  return {
    id: JOB_ID,
    queue: "research",
    source: "user",
    priority: 1,
    layer: "requested",
    user_id: USER,
    tickers: ["MP"],
    question: "why did MP fall",
    event_ref: null,
    day: "2026-12-19",
    dedupe_key: "k",
    state: "queued",
    steps: [{ key: "read", label: "Reading MP's latest filings and news", state: "pending", at: null }],
    step: 0,
    payload: { secret: 1 },
    attempts: 0,
    max_attempts: 3,
    run_after: "2026-12-19T15:00:00Z",
    locked_by: null,
    locked_until: null,
    estimate_usd: 0.43,
    cost_usd: 0,
    doc_ids: [],
    result_doc_id: null,
    parent_job_id: null,
    error: null,
    created_at: "2026-12-19T15:00:00Z",
    started_at: null,
    finished_at: null,
    updated_at: "2026-12-19T15:00:00Z",
    ...over,
  };
}

/** A fake database: answers each query by what its SQL asks for. */
function fakeDb(answer: (sql: string, values: unknown[]) => Record<string, unknown>[]) {
  const seen: { sql: string; values: unknown[] }[] = [];
  return {
    seen,
    db: {
      async query<R extends Record<string, unknown>>(sql: string, values: unknown[] = []) {
        seen.push({ sql, values });
        return { rows: answer(sql, values) as R[] };
      },
    },
  };
}

function ctx(over: Partial<OfficeToolContext> = {}): OfficeToolContext {
  return { db: null, userId: USER, config: officeConfig({}), plan: async () => "early", holdings: async () => null, now: () => Date.parse("2026-12-19T15:00:00Z"), ...over };
}

test("seven office tools with unique names and object schemas", () => {
  const names = OFFICE_TOOLS.map((t) => t.name);
  assert.deepEqual(names, ["office_docs", "office_doc", "office_portfolio", "office_twin", "office_run", "office_job", "thesis_save"]);
  for (const t of OFFICE_TOOLS) {
    assert.equal(t.input_schema.type, "object");
    assert.ok(t.description.length > 80);
    assert.ok(!/\u2014/.test(t.description), "no em dashes");
    assert.ok(isOfficeTool(t.name));
  }
  assert.equal(isOfficeTool("quote"), false);
});

test("labels and commands", () => {
  assert.equal(officeToolLabel("office_run", { queue: "research", ticker: "mp" }, "running"), "Starting research on MP");
  assert.equal(officeToolLabel("office_run", { queue: "macro" }), "Started the macro view");
  assert.equal(officeToolLabel("office_docs", { my_tickers: true }, "running"), "Checking the office's documents on your holdings");
  assert.equal(officeToolLabel("thesis_save", { ticker: "NVDA" }), "Saved your thesis on NVDA");
  assert.equal(deskToolCommand("office_run", { queue: "quant", ticker: "mp" }).cmd, "/quant MP");
  assert.equal(deskToolCommand("office_docs", { tickers: ["MP", "XAR"], today: true }).cmd, "/docs MP XAR --today");
  assert.equal(deskToolCommand("thesis_save", { ticker: "mp", thesis: "x" }).cmd, "/thesis MP");
  assert.equal(deskToolCommand("office_portfolio", {}).cmd, "/portfolio");
});

test("office_run input: queue, ticker for research and quant, a question", () => {
  assert.deepEqual(parseRunInput({ queue: "research", ticker: "$mp", question: " Why did it fall? " }), { queue: "research", ticker: "MP", question: "Why did it fall?", useExisting: true });
  assert.equal(parseRunInput({ queue: "macro", ticker: "MP", question: "rates" }).ticker, null);
  assert.equal(parseRunInput({ queue: "research", ticker: "MP", question: "q", use_existing: false }).useExisting, false);
  assert.throws(() => parseRunInput({ queue: "twin", ticker: "MP", question: "q" }), /queue must be one of/);
  assert.throws(() => parseRunInput({ queue: "research", question: "q" }), /needs the company's ticker/);
  assert.throws(() => parseRunInput({ queue: "risk", question: "  " }), /question is required/);
});

test("thesis_save input: a sell rule needs the member's yes", () => {
  assert.deepEqual(parseThesisInput({ ticker: "mp", thesis: " Rare earth magnets for US defense " }), { ticker: "MP", thesis: "Rare earth magnets for US defense", sellRule: null, confirmed: false, source: "chat" });
  assert.throws(() => parseThesisInput({ ticker: "MP", thesis: "x", sell_rule: "If the DoD deal ends" }), /member_confirmed true/);
  const ok = parseThesisInput({ ticker: "MP", thesis: "x", sell_rule: "If the DoD deal ends", member_confirmed: true, source: "meet" });
  assert.equal(ok.confirmed, true);
  assert.equal(ok.source, "meet");
  assert.throws(() => parseThesisInput({ ticker: "not a ticker", thesis: "x" }), /ticker/);
  assert.throws(() => parseThesisInput({ ticker: "MP", thesis: "x".repeat(2001) }), /over 2000/);
});

test("a document as the member reads it: figures in place, internal keys out, chain kept", () => {
  const r = docResult({ doc: doc(), chain: [{ id: "od_20261219_bbbbbbbbbb", origin: "office", kind: "data_pack", scope: "shared", tickers: ["MP"], title: "MP data", summary: "", status: "cleared", agent: "data", day: "2026-12-19", knownAt: "", createdAt: "", own: false, depth: 1 }], hidden: 2 });
  assert.equal(r.title, "MP: revenue at $62.9M");
  assert.match(r.summary, /\$62\.9M/);
  assert.equal(r.body.pmRunId, undefined);
  assert.equal(r.body.byAgent, undefined);
  assert.equal(r.body.thesis, "Magnets ramp");
  assert.equal(r.figures[0]!.source, "SEC 10-Q");
  assert.equal(r.inputs.length, 1);
  assert.equal(r.inputsNotShown, 2);
  assert.equal(docResult({ doc: doc({ kind: "twin_trade", scope: "user", userId: USER }), chain: [], hidden: 0 }).label, PAPER_LABEL);
  assert.deepEqual(memberBody({ a: "x".repeat(10), costUsd: 1, nested: [{ user_id: "u", ok: 1 }] }, 5), { a: "xxxxx [cut]", nested: [{ ok: 1 }] });
});

const HOLDINGS: OfficeHoldings = {
  paper: false,
  positions: [
    { ticker: "MP", name: "MP Materials", kind: "stock", shares: 10, avgCost: 60, costBasis: 600, price: 45.5, priceSource: "live", value: 455, weightPct: 40.123, gain: -145, gainPct: -24.17, currency: "USD" },
    { ticker: "AAPL", name: "Apple", kind: "stock", shares: 3, avgCost: 150, costBasis: 450, price: 227.5, priceSource: "close", value: 682.5, weightPct: 59.877, gain: 232.5, gainPct: 51.67, currency: "USD" },
  ],
  totals: [{ currency: "USD", value: 1137.5, cost: 1050, gain: 87.5 }],
  cash: null,
  asOf: "2026-12-19T15:00:00Z",
};

test("office_portfolio: positions, theses and rules of this member", () => {
  const thesis: Thesis = { id: "t1", userId: USER, ticker: "MP", thesis: "Magnets", sellRule: "If the DoD deal ends", source: "chat", sourceRef: null, confirmedAt: "2026-12-19T15:00:00Z", status: "active", retiredAt: null, lastCheckedAt: null, lastCheckState: null, lastCheckDocId: null, createdAt: "2026-12-19T15:00:00Z", updatedAt: "" };
  const r = portfolioResult(HOLDINGS, null, [thesis], []);
  assert.equal(r.stored, true);
  assert.equal(r.positions[0]!.weightPct, 40.1);
  assert.equal(r.positions[0]!.returnSinceCostPct, -24.2);
  assert.equal(r.returnSinceCostPct, 8.3);
  assert.equal(portfolioResult({ ...HOLDINGS, cash: 379.17 }, null, [], []).cashPct, 25);
  assert.equal(r.theses[0]!.ruleConfirmed, true);
  assert.equal(r.riskBrief, null);
  assert.equal(portfolioResult(null, null, [], []).stored, false);
  assert.equal(portfolioResult({ ...HOLDINGS, paper: true }, null, [], []).paper, true);
});

test("office_twin: without a book the weights are the member's own; every trade is on paper", () => {
  const prices = { MP: 45.5, AAPL: 227.5, NVDA: 180 };
  const copy = twinResult(null, [], HOLDINGS, prices);
  assert.equal(copy.status, "copy");
  assert.equal(copy.label, PAPER_LABEL);
  assert.deepEqual(copy.holdings, [
    { ticker: "AAPL", twinWeightPct: 59.9, yourWeightPct: 59.9 },
    { ticker: "MP", twinWeightPct: 40.1, yourWeightPct: 40.1 },
  ]);
  const doc = { body: { action: "trim" }, facts: [{ id: "F1", label: "MP share of Falcon's copy before the trade", value: 0.4, unit: "pct" as const, source: "", asOf: "" }, { id: "F2", label: "MP share of Falcon's copy after the trade", value: 0.2, unit: "pct" as const, source: "", asOf: "" }] };
  const tf = twinTradeFacts(doc);
  assert.deepEqual(tf, { action: "trim", sizePct: 20, weightAfterPct: 20 });
  const trade = { day: "2026-12-19", at: "2026-12-19T15:30:00Z", ticker: "MP", side: "sell" as const, docId: "od_x", reason: "Cut MP after the guidance", ...tf };
  const book = { status: "active" as const, enabledAt: "2026-12-18T00:00:00Z", seededAt: "2026-12-18T00:00:00Z", startValue: 1100, cash: 227, currency: "USD", positions: [{ ticker: "MP", shares: 5, cost: 60 }, { ticker: "AAPL", shares: 3, cost: 150 }] };
  const r = twinResult(book, [trade], HOLDINGS, prices);
  assert.equal(r.trades[0]!.label, PAPER_LABEL);
  assert.equal(r.trades[0]!.action, "trimmed");
  assert.equal(r.trades[0]!.sizePctOfDuo, 20);
  assert.equal(r.trades[0]!.reason, "Cut MP after the guidance");
  assert.deepEqual(r.holdings.find((h) => h.ticker === "MP"), { ticker: "MP", twinWeightPct: 20, yourWeightPct: 40.1 });
  assert.equal((r as { cashPct?: number }).cashPct, 20);
  assert.equal((r as { twinChangePct?: number }).twinChangePct, 3.36);
  assert.equal(twinResult(book, [{ ...trade, action: null, side: "buy" }], HOLDINGS, prices).trades[0]!.action, "bought");
});

test("office_portfolio and office_twin never carry the member's dollar amounts or share counts", async () => {
  // Distinct amounts so any leak shows up in the JSON.
  const money: OfficeHoldings = {
    paper: false,
    positions: [
      { ticker: "MP", name: "MP Materials", kind: "stock", shares: 17.25, avgCost: 61.37, costBasis: 1043.29, price: 45.53, priceSource: "live", value: 774.01, weightPct: 25.8, gain: -269.28, gainPct: -25.81, dayChangePct: -1.23, currency: "USD" },
      { ticker: "AAPL", name: "Apple", kind: "stock", shares: 9.5, avgCost: 151.11, costBasis: 1435.55, price: 233.47, priceSource: "close", value: 2217.97, weightPct: 74.2, gain: 782.42, gainPct: 54.5, currency: "USD" },
    ],
    totals: [{ currency: "USD", value: 2991.98, cost: 2478.84, gain: 513.14 }],
    cash: 808.08,
    asOf: "2026-12-19T15:00:00Z",
  };
  const book = { status: "active" as const, enabledAt: "2026-12-18T00:00:00Z", seededAt: "2026-12-18T00:00:00Z", startValue: 3700.06, cash: 911.19, currency: "USD", positions: [{ ticker: "MP", shares: 12.75, cost: 61.37 }, { ticker: "AAPL", shares: 9.5, cost: 151.11 }] };
  const trade = { day: "2026-12-19", at: "2026-12-19T15:30:00Z", ticker: "MP", side: "sell" as const, docId: "od_x", reason: "In my copy I trimmed MP from 25.8% to 18.2% of the portfolio, because of the guidance.", action: "trim", sizePct: 7.6, weightAfterPct: 18.2 };
  const outputs = [JSON.stringify(portfolioResult(money, null, [], [])), JSON.stringify(twinResult(book, [trade], money, { MP: 45.53, AAPL: 233.47 })), JSON.stringify(twinResult(null, [], money, { MP: 45.53, AAPL: 233.47 }))];
  const amounts = ["17.25", "61.37", "1043.29", "45.53", "774.01", "269.28", "9.5", "151.11", "1435.55", "233.47", "2217.97", "782.42", "2991.98", "2478.84", "513.14", "808.08", "3700.06", "911.19", "12.75"];
  const moneyKey = /"(shares|twinShares|yourShares|avgCost|costBasis|cost|price|value|twinValue|yourValue|startValue|gain|cash|totals|notional|fillPrice|quotePrice|account\w*)"/i;
  for (const out of outputs) {
    assert.ok(!/\$\s?\d|USD\s?\d|\d\s?(USD|dollars?)\b/i.test(out), `no currency amount: ${out}`);
    assert.ok(!moneyKey.test(out), `no money field: ${out.match(moneyKey)?.[0]}`);
    const numbers = new Set(out.match(/-?\d+(\.\d+)?/g)!.map((n) => n.replace(/^-/, "")));
    for (const a of amounts) assert.ok(!numbers.has(a), `${a} leaked`);
  }
  // The member's own documents: share counts, cash and values out; market prices and weights stay.
  assert.equal(memberMoneyFact({ label: "MP shares traded on paper", unit: "text" }), true);
  assert.equal(memberMoneyFact({ label: "Cash in the copy", unit: "usd" }), true);
  assert.equal(memberMoneyFact({ label: "Portfolio value", unit: "usd" }), true);
  assert.equal(memberMoneyFact({ label: "MP paper fill price", unit: "usd" }), false);
  assert.equal(memberMoneyFact({ label: "MP share of Falcon's copy after the trade", unit: "pct" }), false);
  const own = docResult({ doc: doc({ kind: "twin_trade", scope: "user", userId: USER, facts: [{ id: "F1", label: "MP last price", value: 45.53, unit: "usd", source: "q", asOf: "" }, { id: "F2", label: "MP shares traded on paper", value: "5", unit: "text", source: "c", asOf: "" }] }), chain: [], hidden: 0 });
  assert.deepEqual(own.figures.map((f) => f.id), ["F1"]);
});

test("member tools need a member; no database is a plain error", async () => {
  const noDb = await runOfficeTool("office_docs", {}, ctx());
  assert.equal(noDb.ok, false);
  assert.match(noDb.content, /unavailable on this server/);
  const { db } = fakeDb(() => []);
  for (const name of ["office_portfolio", "office_twin", "thesis_save"]) {
    const r = await runOfficeTool(name, { ticker: "MP", thesis: "x" }, ctx({ db, userId: null }));
    assert.equal(r.ok, false, name);
    assert.match(r.content, /not signed in/);
  }
});

test("office_run returns today's document for free before starting anything", async () => {
  const d = doc();
  const row = { id: d.id, origin: "office", kind: d.kind, scope: "shared", user_id: null, tickers: d.tickers, inputs: [], facts: d.facts, title: d.title, summary: d.summary, body: {}, status: "cleared", agent: "a", day: d.day, known_at: d.knownAt, created_at: d.createdAt };
  const f = fakeDb((sql) => (sql.includes("office_doc_index") ? [{ r: row }] : []));
  const r = await runOfficeTool("office_run", { queue: "research", ticker: "MP", question: "Why did MP fall?" }, ctx({ db: f.db }));
  assert.equal(r.ok, true);
  const body = JSON.parse(r.content);
  assert.equal(body.alreadyDoneToday, true);
  assert.equal(body.docs[0].summary, "Revenue was $62.9M in the quarter.");
  assert.equal(r.job, undefined);
  assert.ok(!f.seen.some((q) => q.sql.includes("office_job_enqueue")), "no job started");
});

test("office_run starts a job: the card gets the member's view, never the payload or cost", async () => {
  const f = fakeDb((sql) => {
    if (sql.includes("office_job_enqueue")) return [{ r: { outcome: "queued", reason: null, job: jobRow(), used: null, spent_usd: null } }];
    if (sql.includes("count(*)")) return [{ n: 1 }];
    return [];
  });
  const r = await runOfficeTool("office_run", { queue: "research", ticker: "MP", question: "Why did MP fall?" }, ctx({ db: f.db }));
  assert.equal(r.ok, true);
  assert.equal(r.job?.id, JOB_ID);
  assert.equal(r.job?.state, "queued");
  assert.equal(r.job?.expectedMinutes, 2);
  assert.ok(!("payload" in (r.job ?? {})) && !("userId" in (r.job ?? {})) && !("costUsd" in (r.job ?? {})));
  const body = JSON.parse(r.content);
  assert.equal(body.started, true);
  assert.equal(body.jobsLeftToday, 2);
  assert.ok(!r.content.includes("secret"));
  const enq = f.seen.find((q) => q.sql.includes("office_job_enqueue"))!;
  const p = JSON.parse(String(enq.values[0]));
  assert.equal(p.layer, "requested");
  assert.equal(p.member_limit, 3);
  assert.deepEqual(p.steps.map((x: { key: string }) => x.key), ["collect", "write", "check", "quant"]);
});

test("office_run quant: tests the latest research note, or asks for research first", async () => {
  const none = fakeDb(() => []);
  const r = await runOfficeTool("office_run", { queue: "quant", ticker: "MP", question: "Does this hold up?" }, ctx({ db: none.db }));
  assert.equal(r.ok, true);
  assert.equal(JSON.parse(r.content).needsResearch, true);
  assert.ok(!none.seen.some((q) => q.sql.includes("office_job_enqueue")));
  const d = doc();
  const note = { id: d.id, origin: "office", kind: "event_note", scope: "shared", user_id: null, tickers: ["MP"], inputs: [], facts: [], title: "t", summary: "s", body: {}, status: "cleared", agent: "a", day: "2026-12-17", known_at: d.knownAt, created_at: "2026-12-17T13:00:00Z" };
  const f = fakeDb((sql, values) => {
    if (sql.includes("office_job_enqueue")) return [{ r: { outcome: "queued", reason: null, job: jobRow({ queue: "quant", event_ref: d.id, steps: [] }), used: null, spent_usd: null } }];
    if (sql.includes("office_doc_index") && JSON.stringify(values).includes("event_note")) return [{ r: note }];
    return [];
  });
  const q = await runOfficeTool("office_run", { queue: "quant", ticker: "MP", question: "Does this hold up?", use_existing: false }, ctx({ db: f.db }));
  assert.equal(q.ok, true);
  const enq = JSON.parse(String(f.seen.find((x) => x.sql.includes("office_job_enqueue"))!.values[0]));
  assert.equal(enq.event_ref, d.id);
  assert.deepEqual(enq.steps.map((x: { key: string }) => x.key), ["test", "write", "check"]);
});

test("office_run refused by the member's limit: a plain message and the refused card", async () => {
  const f = fakeDb((sql) => (sql.includes("office_job_enqueue") ? [{ r: { outcome: "refused", reason: "member_limit", job: jobRow({ state: "refused", error: "member_limit" }), used: 3, spent_usd: null } }] : []));
  const r = await runOfficeTool("office_run", { queue: "research", ticker: "MP", question: "q", use_existing: false }, ctx({ db: f.db }));
  assert.equal(r.ok, true);
  assert.equal(JSON.parse(r.content).refused, "member_limit");
  assert.equal(r.job?.state, "refused");
  assert.match(r.job?.note ?? "", /reset at midnight/);
});

test("office_job: another member's per-member job is not visible", async () => {
  const f = fakeDb((sql) => (sql.includes("office_jobs") ? [{ r: jobRow({ layer: "user", user_id: "99999999-2222-3333-4444-555555555555" }) }] : []));
  const r = await runOfficeTool("office_job", { id: JOB_ID }, ctx({ db: f.db }));
  assert.equal(r.ok, false);
  const shared = fakeDb((sql) => (sql.includes("office_jobs") ? [{ r: jobRow({ user_id: "99999999-2222-3333-4444-555555555555" }) }] : []));
  const s = await runOfficeTool("office_job", { id: JOB_ID }, ctx({ db: shared.db }));
  assert.equal(s.ok, true);
  assert.ok(!s.content.includes("99999999"));
});

test("job card helpers", () => {
  const ref = cleanJobRef({ id: JOB_ID, queue: "research", tickers: ["MP", "bad ticker"], state: "running", steps: [{ key: "read", label: "Reading", state: "running", at: null }, { label: "" }], resultDocId: null, docIds: [], note: null, createdAt: "x", finishedAt: null, expectedMinutes: 2, existing: true });
  assert.deepEqual(ref?.tickers, ["MP"]);
  assert.equal(ref?.steps.length, 1);
  assert.equal(ref?.existing, true);
  assert.equal(cleanJobRef({ id: "nope", queue: "research", state: "done" }), null);
  assert.equal(cleanDocRef({ id: "od_20261219_aa", title: "t", kind: "event_note" })?.id, "od_20261219_aa");
  assert.equal(cleanDocRef({ id: "../x" }), null);
  assert.equal(isLiveJob("queued"), true);
  assert.equal(isLiveJob("no_credit"), false);
  assert.equal(jobTitle("research", ["MP"], "en"), "Research on MP");
  assert.equal(jobTitle("research", ["MP"], "tr"), "MP araştırması");
  assert.equal(jobTitle("macro", [], "en"), "Macro view");
  assert.equal(aboutMinutes(2, "tr"), "Yaklaşık 2 dakika");
  assert.equal(aboutMinutes(1, "en"), "About 1 minute");
  const m = jobDoneMessage({ id: JOB_ID, queue: "research", tickers: ["MP"] }, "tr");
  assert.equal(m.label, "MP araştırması bitti");
  assert.match(m.text, /office_job/);
  assert.match(jobNote({ state: "no_credit", note: "x" }, "tr") ?? "", /kredisi/);
  for (const s of [m.label, m.text, jobTitle("quant", ["MP"], "en")]) assert.ok(!/[\u2014\u00b7]/.test(s));
});

test("the next turn learns the job and documents the reply used", async () => {
  const { officeContext, wireHistory } = await import("../history-context");
  const tools = [{ job: { id: JOB_ID, queue: "quant", tickers: ["BB"], state: "queued" } }, { doc: { id: "doc_1", title: "BB note" } }, { doc: { id: "doc_1", title: "BB note" } }];
  const c = officeContext(tools);
  assert.equal(c?.kind, "office");
  assert.match(c!.text, new RegExp(`office job ${JOB_ID} \\(quant on BB\\), queued`));
  assert.equal(c!.text.split("doc_1").length, 2, "each document once");
  assert.equal(officeContext([{}]), null);
  const wire = wireHistory(
    [
      { role: "user" as const, text: "test BB" },
      { role: "assistant" as const, text: "Started.", tools },
      { role: "user" as const, text: "done?" },
    ],
    { limit: 10, run: () => null, image: () => undefined, imageBudget: 0, imagesPerRequest: 0 },
  );
  assert.equal(wire[2]!.context?.[0]?.kind, "office");
});

/** A fake database for thesis_save: user_theses and watch_rules inserts, the member's metadata, feed_items posts. */
function thesisDb(meta: Record<string, unknown>) {
  const at = "2026-12-19T15:00:00Z";
  return fakeDb((sql, v) => {
    if (sql.includes("from public.user_theses t where user_id")) return [];
    if (sql.includes("insert into public.user_theses")) return [{ r: { id: "th1", user_id: v[0], ticker: v[1], thesis: v[2], sell_rule: v[3], source: v[4], source_ref: v[5], confirmed_at: v[6], status: "active", created_at: at, updated_at: at } }];
    if (sql.includes("from public.watch_rules w where user_id")) return [];
    if (sql.includes("insert into public.watch_rules")) return [{ r: { id: "wr1", user_id: v[0], thesis_id: v[1], ticker: v[2], kind: v[3], rule_text: v[4], spec: {}, alert_level: v[6], active: true, state: "ok", created_at: at, updated_at: at } }];
    if (sql.includes("raw_user_meta_data")) return [{ meta }];
    if (sql.includes("insert into public.feed_items (user_id, kind, title")) return [{ r: { id: "meet1", user_id: v[0], kind: v[1], title: v[2], body: v[3], data: {}, show_at: at, created_at: at } }];
    if (sql.includes("insert into public.feed_items (user_id, kind, author")) return [{ r: { id: `rp${v[2]}`, user_id: v[0], kind: "reply", author: v[2], body: v[3], data: JSON.parse(String(v[4])), reply_to: v[1], show_at: at, created_at: at } }];
    return [];
  });
}

const MEET = { version: 1, key: "k", at: "2026-12-19T14:00:00Z", middle: ["I went through your positions."], question: { ticker: "AAPL", text: "Why did you buy AAPL?" }, story: "none", model: null, costUsd: 0, answered: false };

test("thesis_save on Meet Falcon's ticker: a watch rule, and the answer and saved line under the question", async () => {
  const f = thesisDb({ analyst_meet_v1: MEET });
  const r = await runOfficeTool("thesis_save", { ticker: "aapl", thesis: "Services keep growing", sell_rule: "If services revenue falls two quarters in a row", member_confirmed: true, source: "meet" }, ctx({ db: f.db }));
  assert.equal(r.ok, true, r.content);
  const sqls = f.seen.map((s) => s.sql);
  assert.ok(sqls.some((s) => s.includes("insert into public.watch_rules")), "the confirmed rule is watched");
  const posts = f.seen.filter((s) => s.sql.includes("insert into public.feed_items"));
  assert.equal(posts.length, 3, "the question, the member's reason, Falcon's saved line");
  assert.equal(posts[0]!.values[1], "first_message");
  assert.equal(posts[0]!.values[3], "Why did you buy AAPL?");
  assert.deepEqual([posts[1]!.values[2], posts[1]!.values[3]], ["member", "Services keep growing"]);
  assert.equal(posts[2]!.values[2], "falcon");
  assert.equal(posts[2]!.values[3], "Saved. I'm watching this for AAPL from now on.");
  assert.deepEqual(JSON.parse(String(posts[2]!.values[4])).thesisSaved, { ticker: "AAPL", thesisId: "th1", ruleId: "wr1" });
});

test("thesis_save on another ticker leaves Meet Falcon alone; a thesis without a rule adds no watch rule", async () => {
  const f = thesisDb({ analyst_meet_v1: MEET });
  const r = await runOfficeTool("thesis_save", { ticker: "MP", thesis: "Magnets for defense" }, ctx({ db: f.db }));
  assert.equal(r.ok, true, r.content);
  assert.ok(!f.seen.some((s) => s.sql.includes("watch_rules")));
  assert.ok(!f.seen.some((s) => s.sql.includes("insert into public.feed_items")));
});
