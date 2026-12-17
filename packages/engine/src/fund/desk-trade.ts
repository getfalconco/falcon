/**
 * From ideas to trades: the Portfolio Manager proposes target weights (09:15,
 * or on a wake-up), code converts and clamps them, Risk runs the rules and
 * reviews, Compliance checks the chain, and Trading executes at the live
 * quote (09:30, or right away on a wake-up while the market is open).
 */

import { BENCHMARK, MAX_PROPOSALS_PER_RUN } from "./config.ts";
import { askAgent, codeRun, finishRun, saveDoc, sendMessage, type FundCtx } from "./context.ts";
import { hasHalt } from "./compliance.ts";
import { FactBook } from "./facts.ts";
import { docInput, docLine, priceContext, priceFacts } from "./material.ts";
import { fillFor, orderFor, quoteProblem, type Quote } from "./paper.ts";
import { riskInfo, snapshot, type Snapshot } from "./portfolio.ts";
import type { ComplianceAnswer, PmAnswer, RiskAnswer, TradingAnswer } from "./prompts.ts";
import { maxWeightFor, passesAll, riskChecks, type RiskCheck } from "./risk.ts";
import { leadOf } from "./roster.ts";
import { marketStatus, nyDay } from "./schedule.ts";
import { sectorOfTicker } from "./sectors.ts";
import { addDays } from "../study/abnormal.ts";
import type { AgentRun, ComplianceIssue, FundDoc, InputRef, Trade, Trigger } from "./types.ts";

export type ProposalStatus = "proposed" | "rejected" | "approved" | "halted" | "cleared" | "executed" | "deferred" | "expired" | "skipped";

export type ProposalBody = {
  ticker: string;
  sector: string | null;
  requestedWeight: number;
  targetWeight: number;
  clampNote: string | null;
  currentShares: number;
  targetShares: number;
  orderSide: Trade["side"];
  orderShares: number;
  refPrice: number;
  refPriceAt: string;
  refPriceSource: string;
  conviction: "low" | "medium" | "high";
  rationale: string;
  reliesOn: string[];
  ideaId: string | null;
  wake: boolean;
  status: ProposalStatus;
  risk?: { checks: RiskCheck[]; rulesPass: boolean; decision: "approve" | "reject" | null; reason: string; reviewDocId: string };
  compliance?: { halted: boolean; reasons: string[]; recordDocId: string };
  execution?: { tradeId: string | null; executionDocId: string; note: string };
};

const P = (d: FundDoc) => d.body as unknown as ProposalBody;

async function updateProposal(ctx: FundCtx, doc: FundDoc, patch: Partial<ProposalBody>): Promise<FundDoc> {
  const next = { ...doc, body: { ...doc.body, ...patch }, status: patch.status ?? (doc.body.status as string) };
  await ctx.store.put("docs", next);
  return next;
}

/** One live quote request for a set of symbols (never throws; missing symbols are absent). */
export async function liveQuotes(ctx: FundCtx, symbols: readonly string[], opts: { fresh?: boolean } = {}): Promise<Map<string, Quote>> {
  try {
    return await ctx.data.quotes([...new Set(symbols)], opts);
  } catch (err) {
    ctx.log(`quotes failed: ${err instanceof Error ? err.message : String(err)}`);
    return new Map();
  }
}

/** Book facts every desk reads. */
function bookFacts(book: FactBook, snap: Snapshot, asOf: string): string {
  const src = "fund book (code)";
  const nav = book.add("Fund value (NAV)", snap.nav, "usd", src, asOf);
  const cash = book.add("Cash", snap.cash, "usd", src, asOf);
  const gross = snap.holdings.reduce((s, h) => s + Math.abs(h.shares * h.price), 0);
  const fg = book.add("Gross exposure, share of NAV", snap.nav > 0 ? gross / snap.nav : 0, "pct", src, asOf);
  const dr = snap.dayReturn !== null ? book.add("Fund return since the prior close", snap.dayReturn, "ret", src, asOf) : null;
  const L = snap.limits;
  const lim = [
    `largest position {${book.add("Limit: largest position, share of NAV", L.maxPositionPct, "pct", "Investment Committee limits", L.setAt || asOf)}}`,
    `gross {${book.add("Limit: gross exposure, share of NAV", L.maxGrossPct, "pct", "Investment Committee limits", L.setAt || asOf)}}`,
    `short {${book.add("Limit: short exposure, share of NAV", L.maxShortPct, "pct", "Investment Committee limits", L.setAt || asOf)}}`,
    `one sector {${book.add("Limit: one sector, share of NAV", L.maxSectorPct, "pct", "Investment Committee limits", L.setAt || asOf)}}`,
    `names {${book.add("Limit: most names held", L.maxNames, "count", "Investment Committee limits", L.setAt || asOf)}}`,
    `cash floor {${book.add("Limit: least cash, share of NAV", L.minCashPct, "pct", "Investment Committee limits", L.setAt || asOf)}}`,
    `daily loss stop {${book.add("Limit: daily loss that stops new risk", L.dailyLossLimitPct, "pct", "Investment Committee limits", L.setAt || asOf)}}`,
  ];
  return `BOOK: NAV {${nav}}, cash {${cash}}, gross {${fg}}${dr ? `, since the prior close {${dr}}` : ""}, ${snap.positions.length} positions.\nLIMITS (set by ${L.setBy} at ${L.setAt || "inception"}): ${lim.join(", ")}.`;
}

// ---------------------------------------------------------------- PM

export type PmInput = { trigger: Trigger; wake?: { ideas: FundDoc[]; flagged: { ticker: string; action: string; note: string }[] } };

export async function pmStep(ctx: FundCtx, x: PmInput): Promise<FundDoc[]> {
  const agent = leadOf("pm");
  const t0 = ctx.now().toISOString();
  const day = nyDay(Date.parse(t0));
  const recent = await ctx.store.list("docs", { from: addDays(day, -6), to: day });
  const proposedIdeas = new Set(recent.filter((d) => d.kind === "proposal").map((d) => P(d).ideaId).filter(Boolean) as string[]);
  const ideas = (x.wake?.ideas ?? recent.filter((d) => d.kind === "idea" && d.body.status === "open")).filter((d) => !proposedIdeas.has(d.id));
  const reports = recent.filter((d) => d.kind === "quant_report");
  const reportOf = (id: string) => [...reports].reverse().find((r) => r.body.ideaId === id) ?? null;
  const macro = [...recent].reverse().find((d) => d.kind === "macro_view") ?? null;

  const pre = await snapshot(ctx, t0, null);
  const held = pre.positions.map((p) => p.ticker);
  const flagged = x.wake?.flagged ?? [];
  const tickers = [...new Set([...ideas.map((d) => String(d.body.ticker)), ...(x.wake ? flagged.map((f) => f.ticker) : held)])];
  if (!tickers.length) {
    ctx.log(`${agent.name}: no new ideas and nothing held; no run`);
    return [];
  }
  const quotes = await liveQuotes(ctx, [...new Set([...tickers, ...held])]);
  const snap = await snapshot(ctx, t0, quotes);
  const prices = Object.fromEntries(tickers.map((t) => [t, snap.prices[t] ?? (quotes.get(t) ? { price: quotes.get(t)!.price, at: quotes.get(t)!.at, source: quotes.get(t)!.source } : undefined)]).filter(([, v]) => v)) as Snapshot["prices"];
  const info = await riskInfo(ctx, tickers, t0, prices);
  const pc = await priceContext(ctx.data, tickers, t0);

  const facts = new FactBook();
  const inputs: InputRef[] = [...ideas.map(docInput)];
  if (macro) inputs.push(docInput(macro));
  for (const q of quotes.values()) inputs.push({ kind: "quote", id: `quote:${q.symbol}`, label: `${q.symbol} quote`, asOf: q.at });
  const lines: string[] = [];
  const caps = new Map<string, number>();
  for (const t of tickers) {
    const i = info.get(t);
    const px = prices[t];
    if (!i || !px || !(i.price > 0)) {
      lines.push(`${t}: no usable price; cannot be traded today.`);
      continue;
    }
    const cap = maxWeightFor(i, snap.nav, snap.limits);
    const shortOk = snap.limits.maxShortPct > 0;
    caps.set(t, cap.weight);
    const pos = snap.positions.find((p) => p.ticker === t);
    const cur = pos ? (pos.shares * i.price) / snap.nav : 0;
    const fCap = facts.add(`${t} largest weight allowed (${cap.binding} cap)`, cap.weight, "pct", "risk caps (code)", t0);
    const fCur = facts.add(`${t} current weight`, cur, "pct", "fund book (code)", t0);
    const fPx = facts.add(`${t} price at ${px.at} (${px.source})`, px.price, "usd", px.source, px.at);
    const idea = ideas.find((d) => d.body.ticker === t);
    const rep = idea ? reportOf(idea.id) : null;
    const ctxLine = pc.ctx.get(t) ? priceFacts(facts, pc.ctx.get(t)!) : `${t}: no stored bars`;
    lines.push(
      [
        `${t}: price {${fPx}}, current weight {${fCur}}, largest allowed {${fCap}} (binding: ${cap.binding})${shortOk ? "" : ", no shorts allowed"}.`,
        `  ${ctxLine}`,
        idea ? `  Idea ${idea.id}: ${idea.title} (${idea.body.direction}, ${idea.body.horizon} sessions, ${idea.body.conviction} conviction). Thesis: ${idea.summary} Kill: ${idea.body.killCriteria}` : `  No new idea; held position.`,
        rep ? `  Quant ${rep.id}: verdict ${rep.body.verdict} (code rule: ${rep.body.codeVerdict}). ${rep.summary}` : idea ? "  Quant: no test report." : "",
        flagged.find((f) => f.ticker === t) ? `  Analyst flag: ${flagged.find((f) => f.ticker === t)!.action}: ${flagged.find((f) => f.ticker === t)!.note}` : "",
      ]
        .filter(Boolean)
        .join("\n"),
    );
    if (rep) inputs.push(docInput(rep));
  }
  const notesToPm = (await ctx.store.list("messages", { from: day, to: day })).filter((m) => (m.to === "pm" || m.to === "all") && Date.parse(m.at) <= Date.parse(t0)).slice(-12);
  const material = [
    x.wake ? "WAKE-UP: decide only on these names. Trading happens right after Risk and Compliance if the market is open." : `MORNING DECISION for ${day}. Orders go to the market at the open.`,
    bookFacts(facts, snap, t0),
    `CANDIDATES (target weights in percent of NAV; positive long, negative short, 0 closes):\n${lines.join("\n")}`,
    macro ? `MACRO VIEW: ${docLine(macro)}` : "MACRO VIEW: none.",
    `MESSAGES TO YOU TODAY:\n${notesToPm.map((m) => `${m.from}: ${m.subject}: ${m.body}`).join("\n") || "none"}`,
    `Documents you may rely on: ${inputs.filter((i) => i.kind === "doc").map((i) => i.id).join(", ") || "none"}. At most ${MAX_PROPOSALS_PER_RUN} proposals.`,
  ].join("\n\n");

  const res = await askAgent<PmAnswer>(ctx, {
    agent,
    role: "pm",
    promptRole: x.wake ? "pm_wake" : "pm",
    trigger: x.trigger,
    startedAt: t0,
    material,
    facts: facts.facts,
    inputs,
    sourceTexts: [...ideas.map((d) => `${d.title}\n${d.summary}\n${d.body.killCriteria}`), macro?.summary ?? ""],
    mock: () => ({
      proposals: ideas
        .filter((d) => caps.has(String(d.body.ticker)))
        .slice(0, 2)
        .map((d) => ({ ticker: String(d.body.ticker), target_weight_pct: (d.body.direction === "long" ? 1 : -1) * 1, conviction: "low" as const, rationale: "Dry run: a small starter weight.", relies_on: [d.id] })),
      no_trade_reason: "",
      message_to_risk: "Dry run proposals.",
      reasoning: "Dry run.",
    }),
  });
  if (!res.answer) return [];
  const a = res.answer;
  const notes: string[] = [];
  const docIds = new Set(inputs.filter((i) => i.kind === "doc").map((i) => i.id));
  const out: FundDoc[] = [];
  const seen = new Set<string>();
  for (const p of a.proposals) {
    const t = p.ticker.toUpperCase();
    const i = info.get(t);
    const px = prices[t];
    if (!tickers.includes(t)) { notes.push(`Dropped ${t}: not a candidate.`); continue; }
    if (seen.has(t)) { notes.push(`Dropped a second proposal on ${t}.`); continue; }
    if (out.length >= MAX_PROPOSALS_PER_RUN) { notes.push(`Dropped ${t}: more than ${MAX_PROPOSALS_PER_RUN} proposals.`); continue; }
    if (!i || !px || !caps.has(t)) { notes.push(`Dropped ${t}: no usable price.`); continue; }
    if (!Number.isFinite(p.target_weight_pct)) { notes.push(`Dropped ${t}: the weight is not a number.`); continue; }
    seen.add(t);
    const idea = ideas.find((d) => d.body.ticker === t) ?? null;
    let w = p.target_weight_pct / 100;
    let clampNote: string | null = null;
    if (idea && w !== 0 && Math.sign(w) !== (idea.body.direction === "long" ? 1 : -1)) {
      notes.push(`Dropped ${t}: the weight's sign is against the ${idea.body.direction} idea.`);
      continue;
    }
    if (w < 0 && snap.limits.maxShortPct <= 0) {
      notes.push(`Dropped ${t}: shorts are not allowed under the current limits.`);
      continue;
    }
    const cap = caps.get(t)!;
    if (Math.abs(w) > cap + 1e-9) {
      clampNote = `Clamped from ${(w * 100).toFixed(2)}% to ${(Math.sign(w) * cap * 100).toFixed(2)}% of NAV (the largest weight allowed).`;
      w = Math.sign(w) * cap;
    }
    w = Math.trunc(w * 1e4) / 1e4;
    const pos = snap.positions.find((q) => q.ticker === t);
    const order = orderFor(pos?.shares ?? 0, w, snap.nav, px.price);
    if (!order) { notes.push(`No order for ${t}: the target matches the current position.`); continue; }
    if (order.cutAtZero) clampNote = [clampNote, "A flip from long to short (or back) is done in two steps: this order only closes the position."].filter(Boolean).join(" ");
    const reliesOn = [...new Set(p.relies_on.filter((id) => docIds.has(id)))];
    if (p.relies_on.length !== reliesOn.length) notes.push(`${t}: removed cited documents that were not given.`);
    const body: ProposalBody = {
      ticker: t,
      sector: sectorOfTicker(t),
      requestedWeight: p.target_weight_pct / 100,
      targetWeight: w,
      clampNote,
      currentShares: pos?.shares ?? 0,
      targetShares: order.targetShares,
      orderSide: order.side,
      orderShares: order.shares,
      refPrice: px.price,
      refPriceAt: px.at,
      refPriceSource: px.source,
      conviction: p.conviction,
      rationale: p.rationale,
      reliesOn,
      ideaId: idea?.id ?? null,
      wake: Boolean(x.wake),
      status: "proposed",
    };
    if (clampNote) notes.push(`${t}: ${clampNote}`);
    const doc = await saveDoc(ctx, {
      kind: "proposal",
      agentId: agent.id,
      runId: res.run.id,
      title: `${order.side[0]!.toUpperCase()}${order.side.slice(1)} ${order.shares.toLocaleString("en-US")} ${t} to ${(w * 100).toFixed(2)}% of NAV`,
      summary: p.rationale,
      body: body as unknown as Record<string, unknown>,
      facts: facts.facts,
      sources: reliesOn.map((id) => ({ kind: "doc" as const, id, label: recent.find((d) => d.id === id)?.title ?? id, asOf: recent.find((d) => d.id === id)?.at ?? t0 })),
      parents: reliesOn,
      status: "proposed",
    });
    out.push(doc);
  }
  for (const idea of ideas) {
    if (!out.some((d) => P(d).ideaId === idea.id)) await ctx.store.put("docs", { ...idea, body: { ...idea.body, pmDecision: "passed", pmRunId: res.run.id } });
  }
  await finishRun(ctx, res.run, { outputs: out.map((d) => d.id), notes });
  await sendMessage(ctx, {
    from: agent.id,
    to: out.length ? "risk" : "all",
    kind: "decision",
    subject: out.length ? `${out.length} proposal${out.length === 1 ? "" : "s"} for review` : "No trades",
    body: out.length ? [a.message_to_risk, ...out.map((d) => `${d.title}.`)].filter(Boolean).join(" ") : a.no_trade_reason || "Nothing cleared the bar.",
    refs: out.map((d) => d.id),
    runId: res.run.id,
  });
  return out;
}

// ---------------------------------------------------------------- Risk

export async function riskStep(ctx: FundCtx, trigger: Trigger, proposals: FundDoc[]): Promise<FundDoc[]> {
  const agent = leadOf("risk");
  if (!proposals.length) return [];
  const t0 = ctx.now().toISOString();
  const quotes = await liveQuotes(ctx, [...new Set(proposals.map((d) => P(d).ticker))]);
  const snap = await snapshot(ctx, t0, quotes);
  const tickers = proposals.map((d) => P(d).ticker);
  const prices = Object.fromEntries(proposals.map((d) => [P(d).ticker, quotes.get(P(d).ticker) ? { price: quotes.get(P(d).ticker)!.price, at: quotes.get(P(d).ticker)!.at, source: quotes.get(P(d).ticker)!.source } : { price: P(d).refPrice, at: P(d).refPriceAt, source: P(d).refPriceSource }]));
  const info = await riskInfo(ctx, tickers, t0, prices);
  const pending: { ticker: string; targetShares: number; price: number; sector: string | null }[] = [];
  const checks = new Map<string, RiskCheck[]>();
  const facts = new FactBook();
  const lines: string[] = [bookFacts(facts, snap, t0)];
  const inputs: InputRef[] = proposals.map(docInput);
  for (const q of quotes.values()) inputs.push({ kind: "quote", id: `quote:${q.symbol}`, label: `${q.symbol} quote`, asOf: q.at });
  for (const d of proposals) {
    const b = P(d);
    const i = info.get(b.ticker)!;
    const c = riskChecks({ ticker: b.ticker, targetWeight: b.targetWeight, currentShares: b.currentShares, targetShares: b.targetShares, nav: snap.nav, cash: snap.cash, holdings: snap.holdings, limits: snap.limits, info: i, dayReturn: snap.dayReturn, pending });
    checks.set(d.id, c);
    if (passesAll(c)) pending.push({ ticker: b.ticker, targetShares: b.targetShares, price: i.price, sector: i.sector });
    const ruleLines = c.map((r) => {
      const v = r.value !== null ? `{${facts.add(`${b.ticker} ${r.rule}: value`, r.value, r.rule === "price" ? "usd" : r.rule === "names" ? "count" : r.rule === "daily loss limit" ? "ret" : "pct", "risk rules (code)", t0)}}` : "n/a";
      const l = r.limit !== null ? `{${facts.add(`${b.ticker} ${r.rule}: limit`, r.limit, r.rule === "price" ? "usd" : r.rule === "names" ? "count" : r.rule === "daily loss limit" ? "ret" : "pct", "risk rules (code)", t0)}}` : "n/a";
      return `    ${r.pass ? "pass" : "FAIL"} ${r.rule}: ${v} against ${l}`;
    });
    lines.push(`PROPOSAL ${d.id}: ${d.title}. Conviction ${b.conviction}. Rationale: ${d.summary}${b.clampNote ? ` (${b.clampNote})` : ""}\n  Rules: ${passesAll(c) ? "all pass" : "FAILED, rejected by code"}\n${ruleLines.join("\n")}`);
  }
  const passing = proposals.filter((d) => passesAll(checks.get(d.id)!));
  let run: AgentRun;
  let answer: RiskAnswer | null = null;
  if (passing.length) {
    const res = await askAgent<RiskAnswer>(ctx, {
      agent,
      role: "risk",
      trigger,
      startedAt: t0,
      material: `${lines.join("\n\n")}\n\nDecide on: ${passing.map((d) => d.id).join(", ")}.`,
      facts: facts.facts,
      inputs,
      sourceTexts: proposals.map((d) => d.summary),
      citable: proposals.map((d) => d.id),
      mock: () => ({ decisions: passing.map((d) => ({ proposal_id: d.id, decision: "approve" as const, reason: "Dry run: rules pass." })), summary: "Dry run.", reasoning: "Dry run." }),
    });
    run = res.run;
    answer = res.answer;
  } else {
    run = await codeRun(ctx, { agent, trigger, startedAt: t0, inputs, reasoning: "Every proposal failed at least one risk rule, so code rejected them without a review.", notes: ["No model call: nothing passed the rules."] });
  }
  const review = await saveDoc(ctx, {
    kind: "risk_review",
    agentId: agent.id,
    runId: run.id,
    title: `Risk review: ${proposals.length} proposal${proposals.length === 1 ? "" : "s"}`,
    summary: answer?.summary ?? (passing.length ? "The Risk review did not run; no proposal is approved without it." : "Every proposal failed the rules."),
    body: { proposals: proposals.map((d) => ({ id: d.id, ticker: P(d).ticker, checks: checks.get(d.id), decision: answer?.decisions.find((x) => x.proposal_id === d.id) ?? null })) },
    facts: facts.facts,
    sources: proposals.map((d) => ({ kind: "doc" as const, id: d.id, label: d.title, asOf: d.at })),
    parents: proposals.map((d) => d.id),
  });
  const approved: FundDoc[] = [];
  for (const d of proposals) {
    const c = checks.get(d.id)!;
    const dec = answer?.decisions.find((x) => x.proposal_id === d.id) ?? null;
    const rulesPass = passesAll(c);
    const ok = rulesPass && dec?.decision === "approve";
    const reason = !rulesPass ? `Failed: ${c.filter((r) => !r.pass).map((r) => r.detail).join("; ")}.` : dec ? dec.reason : "No Risk decision recorded.";
    const next = await updateProposal(ctx, d, { status: ok ? "approved" : "rejected", risk: { checks: c, rulesPass, decision: dec?.decision ?? null, reason, reviewDocId: review.id } });
    if (ok) approved.push(next);
  }
  await finishRun(ctx, run, { outputs: [review.id] });
  await sendMessage(ctx, { from: agent.id, to: approved.length ? "compliance" : "pm", kind: "decision", subject: `Risk: ${approved.length} approved, ${proposals.length - approved.length} rejected`, body: answer?.summary ?? review.summary, refs: [review.id, ...proposals.map((d) => d.id)], runId: run.id });
  return approved;
}

// ---------------------------------------------------------------- Compliance

/** Halt issues in the runs behind a proposal (its PM run, the runs of the documents it relies on). */
export async function chainIssues(ctx: FundCtx, proposal: FundDoc, day: string): Promise<ComplianceIssue[]> {
  const docs = await ctx.store.list("docs", { from: addDays(day, -6), to: day });
  const runs = await ctx.store.list("runs", { from: addDays(day, -6), to: day });
  const runIds = new Set<string>([proposal.runId ?? ""]);
  const stack = [...proposal.parents];
  const seen = new Set<string>();
  while (stack.length) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const d = docs.find((x) => x.id === id);
    if (!d) continue;
    if (d.runId) runIds.add(d.runId);
    if (d.kind === "idea" || d.kind === "quant_report") stack.push(...d.parents.filter((p) => docs.find((x) => x.id === p)?.kind === "idea"));
  }
  return runs.filter((r) => runIds.has(r.id)).flatMap((r) => r.issues ?? []);
}

export async function complianceStep(ctx: FundCtx, trigger: Trigger, approved: FundDoc[]): Promise<FundDoc[]> {
  const agent = leadOf("compliance");
  if (!approved.length) return [];
  const t0 = ctx.now().toISOString();
  const day = nyDay(Date.parse(t0));
  const issuesBy = new Map<string, ComplianceIssue[]>();
  for (const d of approved) issuesBy.set(d.id, await chainIssues(ctx, d, day));
  const docs = await ctx.store.list("docs", { from: addDays(day, -6), to: day });
  const blocks = approved.map((d) => {
    const b = P(d);
    const parents = b.reliesOn.map((id) => docs.find((x) => x.id === id)).filter(Boolean) as FundDoc[];
    const iss = issuesBy.get(d.id)!;
    return [
      `PROPOSAL ${d.id}: ${d.title}. Rationale: ${d.summary}`,
      `  Relies on: ${parents.map((p) => `${p.id} (${p.kind}, ${p.at}): ${p.title}`).join("; ") || "nothing cited"}`,
      `  Risk: ${b.risk?.reason ?? "n/a"}`,
      `  Code checks on the chain: ${iss.length ? iss.map((i) => `${i.severity.toUpperCase()} ${i.rule}: ${i.detail}`).join(" | ") : "clean"}`,
      hasHalt(iss) ? "  Already halted by code." : "",
    ]
      .filter(Boolean)
      .join("\n");
  });
  const inputs: InputRef[] = approved.map(docInput);
  const res = await askAgent<ComplianceAnswer>(ctx, {
    agent,
    role: "compliance",
    trigger,
    startedAt: t0,
    material: `Approved by Risk, awaiting your review:\n\n${blocks.join("\n\n")}\n\nAn uncited proposal (relies on nothing) deserves a warning at least.`,
    facts: [],
    inputs,
    sourceTexts: approved.map((d) => d.summary),
    citable: approved.map((d) => d.id),
    mock: () => ({ halts: [], findings: [{ severity: "info" as const, text: "Dry run: the chain was reviewed." }], summary: "Dry run.", reasoning: "Dry run." }),
  });
  const a = res.answer;
  const cleared: FundDoc[] = [];
  const outcome: { id: string; halted: boolean; reasons: string[] }[] = [];
  for (const d of approved) {
    const iss = issuesBy.get(d.id)!;
    const reasons = [...iss.filter((i) => i.severity === "halt").map((i) => `${i.rule}: ${i.detail}`), ...(a?.halts.filter((h) => h.proposal_id === d.id).map((h) => h.reason) ?? [])];
    if (!a) reasons.push("The Compliance review did not run; nothing trades without it.");
    outcome.push({ id: d.id, halted: reasons.length > 0, reasons });
  }
  const record = await saveDoc(ctx, {
    kind: "compliance_record",
    agentId: agent.id,
    runId: res.run.id,
    title: `Compliance: ${outcome.filter((o) => !o.halted).length} cleared, ${outcome.filter((o) => o.halted).length} halted`,
    summary: a?.summary ?? "Compliance review unavailable; all approved proposals are halted.",
    body: { outcome, findings: a?.findings ?? [], codeIssues: Object.fromEntries(issuesBy) },
    facts: [],
    sources: approved.map((d) => ({ kind: "doc" as const, id: d.id, label: d.title, asOf: d.at })),
    parents: approved.map((d) => d.id),
  });
  for (const d of approved) {
    const o = outcome.find((x) => x.id === d.id)!;
    const next = await updateProposal(ctx, d, { status: o.halted ? "halted" : "cleared", compliance: { halted: o.halted, reasons: o.reasons, recordDocId: record.id } });
    if (!o.halted) cleared.push(next);
  }
  await finishRun(ctx, res.run, { outputs: [record.id] });
  await sendMessage(ctx, { from: agent.id, to: cleared.length ? "trading" : "pm", kind: "decision", subject: record.title, body: record.summary, refs: [record.id], runId: res.run.id });
  return cleared;
}

// ---------------------------------------------------------------- Trading

/** Quotes older than this at execution are not traded on. */
export const MAX_QUOTE_AGE_MS = 20 * 60_000;

export async function tradingStep(ctx: FundCtx, trigger: Trigger, only?: FundDoc[]): Promise<Trade[]> {
  const agent = leadOf("trading");
  const t0 = ctx.now().toISOString();
  const day = nyDay(Date.parse(t0));
  const docs = await ctx.store.list("docs", { from: day, to: day });
  const queue = (only ?? docs.filter((d) => d.kind === "proposal" && ["cleared", "deferred"].includes(P(d).status))).filter((d) => ["cleared", "deferred"].includes(P(d).status));
  if (!queue.length) return [];
  const market = marketStatus(Date.parse(t0));
  if (market.state !== "open") {
    const run = await codeRun(ctx, { agent, trigger, startedAt: t0, inputs: queue.map(docInput), reasoning: `The market is ${market.state}; ${queue.length} order${queue.length === 1 ? "" : "s"} wait for the open.`, notes: ["No model call: market not open."] });
    for (const d of queue) await updateProposal(ctx, d, { status: "deferred", execution: { tradeId: null, executionDocId: "", note: `Waiting: market ${market.state} at ${t0}.` } });
    await sendMessage(ctx, { from: agent.id, to: "pm", kind: "note", subject: "Orders wait for the open", body: `The market is ${market.state}. ${queue.length} order${queue.length === 1 ? "" : "s"} will go at the next trading step.`, refs: queue.map((d) => d.id), runId: run.id });
    return [];
  }
  const tickers = [...new Set(queue.map((d) => P(d).ticker))];
  const quotes = await liveQuotes(ctx, [...tickers, BENCHMARK.symbol]);
  // Quote sanity check in code (QUOTE_CHECK): a bad quote is fetched once more, then the order is deferred. Trading cannot override it.
  const liquidity = await riskInfo(ctx, tickers, t0, {});
  const problemOf = (t: string) => {
    const q = quotes.get(t);
    return q ? quoteProblem(q, liquidity.get(t)?.adv20 ?? null) : null;
  };
  const badQuote = new Map<string, string>();
  const suspect = tickers.filter((t) => problemOf(t));
  if (suspect.length) {
    const again = await liveQuotes(ctx, suspect, { fresh: true });
    for (const t of suspect) {
      const q = again.get(t);
      if (q) quotes.set(t, q);
      const why = problemOf(t);
      if (why) {
        badQuote.set(t, why);
        ctx.log(`bad quote ${t}: ${why} (fetched twice); order deferred`);
      }
    }
  }
  const snap = await snapshot(ctx, t0, quotes);
  const facts = new FactBook();
  const inputs: InputRef[] = queue.map(docInput);
  const plan = new Map<string, { quote: Quote | null; order: ReturnType<typeof orderFor>; forced: string | null }>();
  const lines: string[] = [];
  for (const d of queue) {
    const b = P(d);
    const q = quotes.get(b.ticker) ?? null;
    if (q) inputs.push({ kind: "quote", id: `quote:${q.symbol}`, label: `${q.symbol} quote`, asOf: q.at });
    let forced: string | null = null;
    if (!q) forced = "no live quote";
    else if (badQuote.has(b.ticker)) forced = `bad quote: ${badQuote.get(b.ticker)} (fetched twice)`;
    else if (Date.parse(t0) - Date.parse(q.at) > MAX_QUOTE_AGE_MS) forced = `quote is stale (${q.at})`;
    const pos = snap.positions.find((p) => p.ticker === b.ticker);
    const order = q ? orderFor(pos?.shares ?? 0, b.targetWeight, snap.nav, q.price) : null;
    if (q && !order) forced = forced ?? "the position already matches the target";
    plan.set(d.id, { quote: q, order, forced });
    if (!q) {
      lines.push(`ORDER ${d.id}: ${b.ticker}: no quote; code defers it.`);
      continue;
    }
    const fp = facts.add(`${b.ticker} last price at ${q.at}`, q.price, "usd", q.source, q.at);
    const fb = q.bid ? facts.add(`${b.ticker} bid`, q.bid, "usd", q.source, q.at) : null;
    const fa = q.ask ? facts.add(`${b.ticker} ask`, q.ask, "usd", q.source, q.at) : null;
    const spread = q.bid && q.ask && q.ask > q.bid ? ((q.ask - q.bid) / ((q.ask + q.bid) / 2)) * 1e4 : null;
    const fs = spread !== null ? facts.add(`${b.ticker} bid-ask spread`, spread, "bps", "code", q.at) : null;
    const fsh = order ? facts.add(`${b.ticker} shares to ${order.side}`, order.shares, "shares", "code", t0) : null;
    const est = order ? fillFor(order.side, order.shares, q) : null;
    const fill = est
      ? `Code would fill ${est.basis === "bid_ask" ? `at the ${order!.side === "buy" || order!.side === "cover" ? "ask" : "bid"}` : "at the last price plus slippage, because the bid and ask do not form a tight market around the last trade (Yahoo's bid and ask can lag)"}: estimated fill {${facts.add(`${b.ticker} estimated fill price`, est.fillPrice, "usd", "fill model (code)", t0)}}, cost against the last price {${facts.add(`${b.ticker} estimated cost against the last price`, est.slippageBps, "bps", "fill model (code)", t0)}}, commission {${facts.add(`${b.ticker} commission`, est.commission, "usd", "fill model (code)", t0)}}.`
      : "";
    const age = facts.add(`${b.ticker} quote age, minutes`, Math.max(0, Math.round((Date.parse(t0) - Date.parse(q.at)) / 60_000)), "count", "code", t0);
    const ref = facts.add(`${b.ticker} price the PM used (${b.refPriceAt})`, b.refPrice, "usd", b.refPriceSource, b.refPriceAt);
    lines.push(`ORDER ${d.id}: ${order ? `${order.side} {${fsh}} ${b.ticker}` : `${b.ticker}: nothing to trade`}; last {${fp}} (quote age in minutes {${age}}), PM reference {${ref}}, bid {${fb ?? "n/a"}}, ask {${fa ?? "n/a"}}, spread {${fs ?? "n/a"}}. ${fill}${forced ? ` Code defers it: ${forced}.` : ""}`);
  }
  const decidable = queue.filter((d) => !plan.get(d.id)!.forced);
  let run: AgentRun;
  let answer: TradingAnswer | null = null;
  if (decidable.length) {
    const res = await askAgent<TradingAnswer>(ctx, {
      agent,
      role: "trading",
      trigger,
      startedAt: t0,
      material: `Market open (New York ${day}). Orders:\n${lines.join("\n")}\n\nDecide on: ${decidable.map((d) => d.id).join(", ")}.`,
      facts: facts.facts,
      inputs,
      sourceTexts: [],
      citable: queue.map((d) => d.id),
      mock: () => ({ orders: decidable.map((d) => ({ proposal_id: d.id, action: "execute" as const, reason: "Dry run." })), summary: "Dry run.", reasoning: "Dry run." }),
    });
    run = res.run;
    answer = res.answer;
  } else {
    run = await codeRun(ctx, { agent, trigger, startedAt: t0, inputs, reasoning: "Code deferred every order (no usable quote or nothing to trade).", notes: ["No model call."] });
  }
  if (badQuote.size) {
    run.notes.push(...[...badQuote].map(([t, why]) => `Bad quote for ${t}: ${why}. Fetched twice; code deferred the order.`));
    await ctx.store.put("runs", run);
    await sendMessage(ctx, { from: agent.id, to: "compliance", kind: "alert", subject: `Bad quote: ${[...badQuote.keys()].join(", ")}`, body: [...badQuote].map(([t, why]) => `${t}: ${why}. The order waits for a clean quote.`).join(" "), refs: queue.filter((d) => badQuote.has(P(d).ticker)).map((d) => d.id), runId: run.id });
  }
  const trades: Trade[] = [];
  const fills: Record<string, unknown>[] = [];
  const execId = `doc_exec_${run.id.slice(4)}`;
  for (const d of queue) {
    const b = P(d);
    const p = plan.get(d.id)!;
    const dec = answer?.orders.find((o) => o.proposal_id === d.id);
    if (p.forced === "the position already matches the target") {
      await updateProposal(ctx, d, { status: "skipped", execution: { tradeId: null, executionDocId: execId, note: p.forced } });
      continue;
    }
    if (p.forced || !p.quote || !p.order || !dec || dec.action !== "execute") {
      const note = p.forced ?? (dec ? `Deferred: ${dec.reason}` : "No trading decision recorded.");
      await updateProposal(ctx, d, { status: "deferred", execution: { tradeId: null, executionDocId: execId, note } });
      fills.push({ proposalId: d.id, ticker: b.ticker, executed: false, note });
      continue;
    }
    const f = fillFor(p.order.side, p.order.shares, p.quote);
    const trade: Trade = {
      id: `trade_${d.id.slice(4)}`,
      at: ctx.now().toISOString(),
      day,
      ticker: b.ticker,
      side: p.order.side,
      shares: p.order.shares,
      quotePrice: p.quote.price,
      quoteAt: p.quote.at,
      quoteSource: p.quote.source,
      bid: p.quote.bid,
      ask: p.quote.ask,
      fillPrice: f.fillPrice,
      slippageBps: f.slippageBps,
      commission: f.commission,
      notional: f.notional,
      orderType: "market",
      proposalId: d.id,
      executionDocId: execId,
    };
    await ctx.store.put("trades", trade);
    trades.push(trade);
    fills.push({ proposalId: d.id, ticker: b.ticker, executed: true, tradeId: trade.id, side: trade.side, shares: trade.shares, fillPrice: f.fillPrice, basis: f.basis, slippageBps: f.slippageBps, commission: f.commission, notional: f.notional, quoteAt: trade.quoteAt, note: dec.reason });
    await updateProposal(ctx, d, { status: "executed", execution: { tradeId: trade.id, executionDocId: execId, note: dec.reason } });
  }
  await saveDoc(ctx, {
    id: execId,
    kind: "execution",
    agentId: agent.id,
    runId: run.id,
    title: `Execution: ${trades.length} filled, ${queue.length - trades.length} not`,
    summary: answer?.summary ?? `${trades.length} orders filled.`,
    body: { fills },
    facts: facts.facts,
    sources: queue.map((d) => ({ kind: "doc" as const, id: d.id, label: d.title, asOf: d.at })),
    parents: queue.map((d) => d.id),
  });
  await finishRun(ctx, run, { outputs: [execId] });
  await sendMessage(ctx, { from: agent.id, to: "operations", kind: "handoff", subject: `${trades.length} fill${trades.length === 1 ? "" : "s"}`, body: trades.map((t) => `${t.side} ${t.shares} ${t.ticker} at $${t.fillPrice.toFixed(2)}`).join("; ") || "No fills.", refs: [execId], runId: run.id });
  return trades;
}

// ---------------------------------------------------------------- Compliance: fills on bad quotes

/**
 * Compliance's audit of the trade record against QUOTE_CHECK: every fill
 * whose quote fails the check (judged with the 20-day dollar volume known at
 * the fill) gets one compliance record, "filled on a bad quote", that points
 * at the trade. Trades are never changed or deleted; the flag sits beside
 * them. Runs at the close and from the CLI (`audit`); a trade already
 * flagged is skipped, so it is safe to run again. Code only.
 */
export async function auditFills(ctx: FundCtx, trigger: Trigger): Promise<FundDoc[]> {
  const agent = leadOf("compliance");
  const trades = await ctx.store.list("trades");
  if (!trades.length) return [];
  const docs = await ctx.store.list("docs");
  const flagged = new Set(docs.filter((d) => d.kind === "compliance_record" && d.body.flag === "bad_quote").map((d) => String(d.body.tradeId)));
  const out: FundDoc[] = [];
  const todo = trades.filter((t) => !flagged.has(t.id));
  if (!todo.length) return [];
  const t0 = ctx.now().toISOString();
  const problems: { trade: Trade; why: string }[] = [];
  for (const t of todo) {
    const liq = await riskInfo(ctx, [t.ticker], t.at, {});
    const why = quoteProblem({ price: t.quotePrice, bid: t.bid, ask: t.ask }, liq.get(t.ticker)?.adv20 ?? null);
    if (why) problems.push({ trade: t, why });
  }
  if (!problems.length) return [];
  const run = await codeRun(ctx, {
    agent,
    trigger,
    startedAt: t0,
    inputs: problems.map(({ trade }) => ({ kind: "portfolio" as const, id: trade.id, label: `${trade.side} ${trade.shares} ${trade.ticker} at ${trade.fillPrice}`, asOf: trade.at })),
    reasoning: `Checked ${todo.length} fill${todo.length === 1 ? "" : "s"} against the quote check; ${problems.length} filled on a bad quote. The trades stay on the record as they happened; each gets a compliance flag.`,
    notes: problems.map(({ trade, why }) => `${trade.ticker} (${trade.id}): ${why}.`),
  });
  for (const { trade, why } of problems) {
    const doc = await saveDoc(ctx, {
      id: `doc_flag_${trade.id.slice(6)}`,
      kind: "compliance_record",
      agentId: agent.id,
      runId: run.id,
      title: `Filled on a bad quote: ${trade.side} ${trade.shares} ${trade.ticker}`,
      summary: `The ${trade.ticker} fill of ${trade.at} used a quote that fails the quote check: ${why}. The fill price came from the last trade plus slippage, so the cost is not wrong, but the quote should not have been traded on. The trade stays on the record unchanged; this flag sits beside it.`,
      body: { flag: "bad_quote", tradeId: trade.id, ticker: trade.ticker, reason: why, quote: { price: trade.quotePrice, bid: trade.bid, ask: trade.ask, at: trade.quoteAt, source: trade.quoteSource }, kept: true },
      facts: [],
      sources: [{ kind: "quote", id: `quote:${trade.ticker}:${trade.quoteAt}`, label: `${trade.ticker} quote used for the fill (${trade.quoteSource})`, asOf: trade.quoteAt }],
      parents: [trade.proposalId, trade.executionDocId].filter(Boolean),
      status: "flagged",
    });
    out.push(doc);
  }
  run.outputs = out.map((d) => d.id);
  await ctx.store.put("runs", run);
  await sendMessage(ctx, { from: agent.id, to: "all", kind: "alert", subject: `Filled on a bad quote: ${problems.map((p) => p.trade.ticker).join(", ")}`, body: problems.map(({ trade, why }) => `${trade.ticker}: ${why}.`).join(" ") + " Kept on the record and flagged; new orders are now checked before Trading sees them.", refs: out.map((d) => d.id), runId: run.id });
  return out;
}
