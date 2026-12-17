/**
 * The close and the week: Operations values the book at 16:00 and reports
 * (with the reconciliation checks and the idea scoreboard), the Investment
 * Committee meets on the last session of the week (and once at inception)
 * and sets the limits, Investor Relations writes the letter.
 */

import { addDays } from "../study/abnormal.ts";
import { attribution } from "./attribution.ts";
import { BENCHMARK, DEFAULT_LIMITS, EXPERIMENT_RULES, LIMIT_BOUNDS, isFixedLimit } from "./config.ts";
import { askAgent, finishRun, saveDoc, sendMessage, type FundCtx } from "./context.ts";
import { lastReadableBarDate } from "./data.ts";
import { FactBook } from "./facts.ts";
import { docInput, docLine } from "./material.ts";
import { bookTrades, navPoint } from "./paper.ts";
import { navId, pricesFor, snapshot } from "./portfolio.ts";
import type { CommitteeAnswer, IrAnswer, OpsAnswer } from "./prompts.ts";
import { leadOf } from "./roster.ts";
import { isLastSessionOfMonth, nyDay, weekOf } from "./schedule.ts";
import { etfOfTicker } from "./sectors.ts";
import { liveQuotes } from "./desk-trade.ts";
import type { FundDoc, InputRef, Limits, NavPoint, Trade, Trigger } from "./types.ts";

// ---------------------------------------------------------------- idea scoreboard

export type IdeaScore = {
  ideaId: string;
  ticker: string;
  direction: "long" | "short";
  horizon: number;
  at: string;
  entryDate: string | null;
  entryOpen: number | null;
  lastDate: string | null;
  lastClose: number | null;
  /** Stock return from the entry open, signed in the idea's direction. */
  signedReturn: number | null;
  /** Same, minus the sector ETF over the same span. */
  signedAbnormal: number | null;
  sessions: number;
  done: boolean;
  traded: boolean;
};

/**
 * Scores ideas on stored bars: entry at the first session open after the
 * idea was written (the earliest the fund could act on it), exit at the close
 * `horizon` sessions later or the latest stored close. Reads only bars
 * available at asOf.
 */
export async function ideaScoreboard(ctx: FundCtx, ideas: readonly FundDoc[], asOf: string, traded: ReadonlySet<string>): Promise<IdeaScore[]> {
  if (!ideas.length) return [];
  const last = lastReadableBarDate(asOf);
  const tickers = [...new Set(ideas.flatMap((i) => [String(i.body.ticker), etfOfTicker(String(i.body.ticker))]))];
  const from = ideas.reduce((m, i) => (i.day < m ? i.day : m), last);
  const bars = await ctx.data.bars(tickers, from, last, asOf);
  return ideas.map((i) => {
    const t = String(i.body.ticker);
    const dir = i.body.direction === "short" ? "short" : "long";
    const h = Number(i.body.horizon) || 5;
    const b = bars.get(t) ?? [];
    const e = new Map((bars.get(etfOfTicker(t)) ?? []).map((x) => [x.date, x]));
    // The open of the idea's day counts only when the idea was written before 09:30 New York.
    const nyMinutes = (() => {
      const d = new Date(i.at);
      const f = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(d);
      return Number(f.find((p) => p.type === "hour")!.value) * 60 + Number(f.find((p) => p.type === "minute")!.value);
    })();
    const startIdx = b.findIndex((x) => x.date > i.day || (x.date === i.day && nyMinutes < 570));
    const base: IdeaScore = { ideaId: i.id, ticker: t, direction: dir, horizon: h, at: i.at, entryDate: null, entryOpen: null, lastDate: null, lastClose: null, signedReturn: null, signedAbnormal: null, sessions: 0, done: false, traded: traded.has(i.id) };
    if (startIdx < 0) return base;
    const entry = b[startIdx]!;
    const exitIdx = Math.min(startIdx + h - 1, b.length - 1);
    const exit = b[exitIdx]!;
    const s = dir === "long" ? 1 : -1;
    const r = exit.close / entry.open - 1;
    const e0 = e.get(entry.date);
    const e1 = e.get(exit.date);
    const er = e0 && e1 && e0.open > 0 ? e1.close / e0.open - 1 : null;
    return { ...base, entryDate: entry.date, entryOpen: entry.open, lastDate: exit.date, lastClose: exit.close, signedReturn: s * r, signedAbnormal: er !== null ? s * (r - er) : null, sessions: exitIdx - startIdx + 1, done: exitIdx - startIdx + 1 >= h };
  });
}

// ---------------------------------------------------------------- Operations

/** P&L per ticker over the day: value now minus value at the prior close, plus today's trade cash flows. Pure. */
export function contributions(prev: NavPoint | null, prevShares: ReadonlyMap<string, number>, nowShares: ReadonlyMap<string, number>, nowPrices: Record<string, { price: number }>, todays: readonly Trade[]): { ticker: string; pnl: number }[] {
  const tickers = new Set([...prevShares.keys(), ...nowShares.keys(), ...todays.map((t) => t.ticker)]);
  const out: { ticker: string; pnl: number }[] = [];
  for (const t of tickers) {
    const pxNow = nowPrices[t]?.price ?? 0;
    const pxPrev = prev?.prices[t]?.price ?? pxNow;
    let flow = 0;
    for (const tr of todays.filter((x) => x.ticker === t)) {
      const cash = tr.side === "sell" || tr.side === "short" ? tr.notional : -tr.notional;
      flow += cash - tr.commission;
    }
    const pnl = (nowShares.get(t) ?? 0) * pxNow - (prevShares.get(t) ?? 0) * pxPrev + flow;
    out.push({ ticker: t, pnl: Math.round(pnl * 100) / 100 });
  }
  return out.sort((a, b) => Math.abs(b.pnl) - Math.abs(a.pnl));
}

export async function opsStep(ctx: FundCtx, trigger: Trigger): Promise<FundDoc | null> {
  const agent = leadOf("operations");
  const t0 = ctx.now().toISOString();
  const day = nyDay(Date.parse(t0));
  const state = await ctx.store.state();
  if (!state.inceptionDay || state.capital === null || state.inceptionSpy === null) return null;
  const allTrades = (await ctx.store.list("trades")).filter((t) => t.at <= t0);
  const todays = allTrades.filter((t) => t.day === day);
  const book = bookTrades(state.capital, allTrades);
  const held = [...book.positions.values()].filter((p) => p.shares !== 0).map((p) => p.ticker);
  const quotes = await liveQuotes(ctx, [...held, BENCHMARK.symbol]);
  const prices = await pricesFor(ctx, held, t0, quotes);
  const spyQ = quotes.get(BENCHMARK.symbol);
  const spyPx = spyQ ? { price: spyQ.price, at: spyQ.at } : await (async () => {
    const p = await pricesFor(ctx, [BENCHMARK.symbol], t0, null);
    return p[BENCHMARK.symbol] ? { price: p[BENCHMARK.symbol]!.price, at: p[BENCHMARK.symbol]!.at } : null;
  })();
  const issues: { severity: "info" | "warning" | "critical"; text: string }[] = [];
  if (!spyQ) issues.push({ severity: "critical", text: "No live SPY quote at the close; the benchmark uses the last stored close." });
  if (!spyPx) return null;
  const navs = await ctx.store.list("navs");
  const prev = [...navs].filter((n) => n.day < day).pop() ?? navs.find((n) => n.kind === "inception") ?? null;
  const point = navPoint({ day, at: t0, capital: state.capital, book, prices, spy: spyPx, inceptionSpy: state.inceptionSpy, previous: prev, kind: "close" });

  // Reconciliation.
  const docs = await ctx.store.list("docs", { from: addDays(day, -40), to: day });
  const byId = new Map(docs.map((d) => [d.id, d]));
  for (const t of todays) {
    const p = byId.get(t.proposalId);
    if (!p) issues.push({ severity: "critical", text: `Trade ${t.id} has no proposal on record.` });
    else if (p.body.status !== "executed") issues.push({ severity: "warning", text: `Trade ${t.id}: its proposal is marked ${String(p.body.status)}, not executed.` });
    if (!byId.get(t.executionDocId)) issues.push({ severity: "warning", text: `Trade ${t.id} has no execution record.` });
  }
  const missing = held.filter((t) => !prices[t]);
  if (missing.length) issues.push({ severity: "critical", text: `No price for ${missing.join(", ")}; valued at average cost.` });
  const stale = Object.entries(prices).filter(([, p]) => Date.parse(t0) - Date.parse(p.at) > 3 * 3_600_000).map(([k]) => k);
  if (stale.length) issues.push({ severity: "warning", text: `Prices older than three hours for ${stale.join(", ")}.` });
  if (book.cash < 0) issues.push({ severity: "warning", text: "Cash is below zero: the book is using leverage." });
  // Proposals that did not trade today expire.
  const expired: string[] = [];
  for (const d of docs.filter((x) => x.kind === "proposal" && x.day === day && ["proposed", "approved", "cleared", "deferred"].includes(String(x.body.status)))) {
    await ctx.store.put("docs", { ...d, status: "expired", body: { ...d.body, status: "expired" } });
    expired.push(d.id);
  }
  if (!issues.length) issues.push({ severity: "info", text: "Trades, proposals and positions reconcile; every position has a price." });

  const prevBook = bookTrades(state.capital, allTrades.filter((t) => t.day < day));
  const prevShares = new Map([...prevBook.positions.values()].map((p) => [p.ticker, p.shares]));
  const nowShares = new Map([...book.positions.values()].map((p) => [p.ticker, p.shares]));
  const contrib = contributions(prev, prevShares, nowShares, prices, todays);

  const ideas = docs.filter((d) => d.kind === "idea" && d.day >= addDays(day, -40));
  const tradedIdeas = new Set(allTrades.map((t) => String(byId.get(t.proposalId)?.body.ideaId ?? "")).filter(Boolean));
  const scores = await ideaScoreboard(ctx, ideas, t0, tradedIdeas);
  for (const s of scores) {
    const idea = byId.get(s.ideaId);
    if (idea && s.done && idea.body.status === "open") await ctx.store.put("docs", { ...idea, body: { ...idea.body, status: "closed" } });
  }

  const facts = new FactBook();
  const src = "fund book (code)";
  const fNav = facts.add("Fund value (NAV) at the close", point.nav, "usd", src, t0);
  const fDay = point.dayReturn !== null ? facts.add("Fund return today", point.dayReturn, "ret", src, t0) : null;
  const fSpyDay = point.spyDayReturn !== null ? facts.add("S&P 500 (SPY) return today", point.spyDayReturn, "ret", "Yahoo Finance quote", spyPx.at) : null;
  const fInc = facts.add("Fund return since inception", point.fundReturn, "ret", src, t0);
  const fSpyInc = facts.add("S&P 500 (SPY) return since inception", point.spyReturn, "ret", "Yahoo Finance quote", spyPx.at);
  const fDiff = facts.add("Fund minus S&P 500 since inception, percentage points", point.fundReturn - point.spyReturn, "pp", src, t0);
  const fGross = facts.add("Gross exposure, share of NAV", point.nav > 0 ? point.grossExposure / point.nav : 0, "pct", src, t0);
  const fTrades = facts.add("Trades today", todays.length, "count", src, t0);
  const fComm = facts.add("Commissions today", todays.reduce((s, t) => s + t.commission, 0), "usd", src, t0);
  const contribLines = contrib.slice(0, 6).map((c) => `${c.ticker} {${facts.add(`${c.ticker} profit or loss today`, c.pnl, "usd", src, t0)}}`);
  const scoreLines = scores.filter((s) => s.signedReturn !== null).slice(0, 12).map((s) => `${s.ticker} ${s.direction} (${s.ideaId}): {${facts.add(`${s.ticker} idea return since entry, in its direction`, s.signedReturn!, "ret", "prices_daily", t0)}}${s.signedAbnormal !== null ? `, against its sector ETF {${facts.add(`${s.ticker} idea return against its sector ETF, in its direction`, s.signedAbnormal, "ret", "prices_daily", t0)}}` : ""} over ${s.sessions} session${s.sessions === 1 ? "" : "s"}${s.traded ? ", traded" : ""}`);
  const inputs: InputRef[] = [
    ...Object.entries(prices).map(([k, p]) => ({ kind: "quote", id: `price:${k}`, label: `${k} price (${p.source})`, asOf: p.at }) as InputRef),
    { kind: "quote", id: `quote:${BENCHMARK.symbol}`, label: "SPY", asOf: spyPx.at },
  ];
  const material = [
    `CLOSE OF ${day}. NAV {${fNav}}; today ${fDay ? `{${fDay}}` : "n/a (first close)"} against SPY ${fSpyDay ? `{${fSpyDay}}` : "n/a"}; since inception {${fInc}} against SPY {${fSpyInc}}, difference {${fDiff}}. Gross {${fGross}}. Trades today {${fTrades}}, commissions {${fComm}}.`,
    `TRADES TODAY:\n${todays.map((t) => `${t.side} ${t.ticker} at ${t.at} (proposal ${t.proposalId})`).join("\n") || "none"}`,
    `PROFIT OR LOSS BY NAME TODAY: ${contribLines.join(", ") || "none"}`,
    `IDEA SCOREBOARD (entry at the first open after the idea, stored closes): ${scoreLines.join("; ") || "no idea has a stored session yet"}`,
    `RECONCILIATION (report exactly): ${issues.map((i) => `${i.severity}: ${i.text}`).join(" | ")}`,
    expired.length ? `EXPIRED unexecuted proposals: ${expired.length}.` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
  const res = await askAgent<OpsAnswer>(ctx, {
    agent,
    role: "operations",
    trigger,
    startedAt: t0,
    material,
    facts: facts.facts,
    inputs,
    sourceTexts: [],
    mock: () => ({ summary: `Dry run: NAV {${fNav}}, since inception {${fInc}} against SPY {${fSpyInc}}.`, highlights: [], issues: issues.filter((i) => i.severity !== "info").map((i) => i.text), reasoning: "Dry run." }),
  });
  const id = navId(day, "close");
  await ctx.store.put("navs", { ...point, id });
  const report = await saveDoc(ctx, {
    kind: "daily_report",
    agentId: agent.id,
    runId: res.run.id,
    title: `Daily fund report, ${day}`,
    summary: res.answer?.summary ?? "Code-built report (the Operations write-up did not run).",
    body: { nav: point, issues, highlights: res.answer?.highlights ?? [], agentIssues: res.answer?.issues ?? [], contributions: contrib, scoreboard: scores, expired, trades: todays.map((t) => t.id) },
    facts: facts.facts,
    sources: [],
    parents: docs.filter((d) => d.day === day && d.kind === "execution").map((d) => d.id),
  });
  await finishRun(ctx, res.run, { outputs: [report.id, id] });
  await sendMessage(ctx, { from: agent.id, to: "all", kind: "handoff", subject: `Close: ${day}`, body: report.summary, refs: [report.id], runId: res.run.id });
  return report;
}

// ---------------------------------------------------------------- Committee

/** Clamps proposed limits into their safe ranges; returns the limits and what was clamped. Pure. */
export function clampLimits(a: CommitteeAnswer["limits"]): { limits: Omit<Limits, "setAt" | "setBy">; notes: string[] } {
  const map: Record<keyof typeof DEFAULT_LIMITS, number> = {
    maxPositionPct: a.max_position_pct / 100,
    maxGrossPct: a.max_gross_pct / 100,
    maxShortPct: a.max_short_pct / 100,
    maxSectorPct: a.max_sector_pct / 100,
    maxNames: a.max_names,
    minCashPct: a.min_cash_pct / 100,
    dailyLossLimitPct: a.daily_loss_limit_pct / 100,
    minPrice: a.min_price,
    maxAdvPct: a.max_adv_pct / 100,
    maxStressLossPct: a.max_stress_loss_pct / 100,
  };
  const notes: string[] = [];
  const out = { ...DEFAULT_LIMITS };
  for (const k of Object.keys(LIMIT_BOUNDS) as (keyof typeof DEFAULT_LIMITS)[]) {
    const [lo, hi] = LIMIT_BOUNDS[k];
    let v = map[k];
    if (!Number.isFinite(v)) {
      notes.push(`${k}: not a number, kept the default.`);
      v = DEFAULT_LIMITS[k];
    } else if (isFixedLimit(k) && v !== lo) {
      notes.push(`${k}: ${v} set to ${lo}, fixed by the experiment rules.`);
      v = lo;
    } else if (v < lo || v > hi) {
      notes.push(`${k}: ${v} is outside ${lo} to ${hi}, clamped.`);
      v = Math.min(hi, Math.max(lo, v));
    }
    out[k] = k === "maxNames" ? Math.round(v) : Math.round(v * 1e5) / 1e5;
  }
  return { limits: out, notes };
}

const pctIn = (x: number) => Math.round(x * 1e4) / 100;

export async function committeeStep(ctx: FundCtx, trigger: Trigger): Promise<FundDoc | null> {
  const agent = leadOf("committee");
  const t0 = ctx.now().toISOString();
  const day = nyDay(Date.parse(t0));
  const state = await ctx.store.state();
  const snap = await snapshot(ctx, t0, null);
  const docs = await ctx.store.list("docs", { from: addDays(day, -60), to: day });
  const trades = (await ctx.store.list("trades")).filter((t) => t.at <= t0);
  const navs = await ctx.store.list("navs");
  const lastNav = [...navs].pop() ?? null;
  const weekStart = weekOf(day);
  const weekNavStart = [...navs].filter((n) => n.day < weekStart).pop() ?? navs[0] ?? null;
  const facts = new FactBook();
  const src = "fund book (code)";
  const first = !navs.some((n) => n.kind === "close");
  const L = snap.limits;
  const limitLine = (Object.keys(LIMIT_BOUNDS) as (keyof typeof DEFAULT_LIMITS)[])
    .map((k) => {
      const unit = k === "maxNames" ? "count" : k === "minPrice" ? "usd" : "pct";
      const [lo, hi] = LIMIT_BOUNDS[k];
      if (isFixedLimit(k)) return `${k}: fixed by the experiment rules at {${facts.add(`Experiment rule ${k}`, lo, unit, "experiment rules (code)", t0)}}; set it to exactly this value`;
      return `${k}: now {${facts.add(`Current limit ${k}`, L[k], unit, "Investment Committee limits", L.setAt || t0)}}, allowed range {${facts.add(`Lowest allowed ${k}`, lo, unit, "fund rules (code)", t0)}} to {${facts.add(`Highest allowed ${k}`, hi, unit, "fund rules (code)", t0)}}`;
    })
    .join("\n");
  const perf = lastNav
    ? `Since inception: fund {${facts.add("Fund return since inception", lastNav.fundReturn, "ret", src, lastNav.at)}}, S&P 500 {${facts.add("S&P 500 return since inception", lastNav.spyReturn, "ret", "Yahoo Finance quote", lastNav.spyAt)}}.` +
      (weekNavStart && weekNavStart !== lastNav ? ` This week: fund {${facts.add("Fund return this week", lastNav.nav / weekNavStart.nav - 1, "ret", src, lastNav.at)}}, S&P 500 {${facts.add("S&P 500 return this week", lastNav.spy / weekNavStart.spy - 1, "ret", "Yahoo Finance quote", lastNav.spyAt)}}.` : "")
    : "No valuation yet.";
  const posLines = snap.positions.map((p) => {
    const px = snap.prices[p.ticker]?.price ?? p.avgCost;
    return `${p.ticker} ${p.shares > 0 ? "long" : "short"}: weight {${facts.add(`${p.ticker} weight`, (p.shares * px) / snap.nav, "pct", src, t0)}}, since entry {${facts.add(`${p.ticker} return since entry`, (px / p.avgCost - 1) * Math.sign(p.shares), "ret", src, t0)}}`;
  });
  const att = attribution(docs, trades);
  const f = att.funnel;
  const funnel = `Ideas {${facts.add("Ideas written, last two months", f.ideas, "count", src, t0)}}, tested {${facts.add("Ideas tested", f.tested, "count", src, t0)}}, proposals {${facts.add("Proposals", f.proposed, "count", src, t0)}}, approved by Risk {${facts.add("Approved by Risk", f.approved, "count", src, t0)}}, executed {${facts.add("Executed", f.executed, "count", src, t0)}}.`;
  const verdictLine = att.verdicts.map((v) => `${v.key}: ideas {${facts.add(`Ideas with verdict ${v.key}`, v.ideas, "count", src, t0)}}, traded {${facts.add(`Traded ideas with verdict ${v.key}`, v.traded, "count", src, t0)}}`).join("; ");
  const lastReport = [...docs].reverse().find((d) => d.kind === "daily_report");
  const scores = ((lastReport?.body.scoreboard as { ticker: string; direction: string; signedAbnormal: number | null; ideaId: string; traded: boolean }[]) ?? []).filter((s) => s.signedAbnormal !== null).slice(0, 12);
  const scoreLine = scores.map((s) => `${s.ticker} ${s.direction}${s.traded ? " (traded)" : ""}: {${facts.add(`${s.ticker} idea result against its sector ETF`, s.signedAbnormal!, "ret", "prices_daily", lastReport!.at)}}`).join("; ");
  const inputs: InputRef[] = [];
  if (lastReport) inputs.push(docInput(lastReport));
  const macro = [...docs].reverse().find((d) => d.kind === "macro_view");
  if (macro) inputs.push(docInput(macro));
  const material = [
    first ? "INCEPTION MEETING: the fund has not traded yet. Set the first limits for paper capital and explain them." : `WEEKLY MEETING, week of ${weekStart}.`,
    `PERFORMANCE: ${perf}`,
    `POSITIONS:\n${posLines.join("\n") || "none"}`,
    `PIPELINE (last two months): ${funnel}\nBy quant verdict: ${verdictLine || "none"}`,
    `IDEA RESULTS (latest daily report): ${scoreLine || "none yet"}`,
    macro ? `MACRO VIEW: ${docLine(macro)}` : "",
    `EXPERIMENT RULES (fixed; only the fund's owner changes them): ${EXPERIMENT_RULES.shortSelling ? "short selling allowed" : "no short selling"}, largest single position, largest sector and daily loss limit as given below.`,
    `LIMITS (answer in percent where the limit is a share, e.g. 5 for five percent; dollars for min_price; a count for max_names):\n${limitLine}`,
  ]
    .filter(Boolean)
    .join("\n\n");
  const res = await askAgent<CommitteeAnswer>(ctx, {
    agent,
    role: "committee",
    trigger,
    startedAt: t0,
    material,
    facts: facts.facts,
    inputs,
    sourceTexts: [macro?.summary ?? "", lastReport?.summary ?? ""],
    mock: () => ({
      minutes: "Dry run minutes.",
      decisions: ["Dry run: keep the default limits."],
      limits: { max_position_pct: pctIn(L.maxPositionPct), max_gross_pct: pctIn(L.maxGrossPct), max_short_pct: pctIn(L.maxShortPct), max_sector_pct: pctIn(L.maxSectorPct), max_names: L.maxNames, min_cash_pct: pctIn(L.minCashPct), daily_loss_limit_pct: pctIn(L.dailyLossLimitPct), min_price: L.minPrice, max_adv_pct: pctIn(L.maxAdvPct), max_stress_loss_pct: pctIn(L.maxStressLossPct) },
      limits_rationale: "Dry run.",
      questions_for_pm: [],
      reasoning: "Dry run.",
    }),
  });
  if (!res.answer) return null;
  const a = res.answer;
  const { limits, notes } = clampLimits(a.limits);
  const doc = await saveDoc(ctx, {
    kind: "committee_minutes",
    agentId: agent.id,
    runId: res.run.id,
    title: first ? "Investment Committee: inception meeting" : `Investment Committee: week of ${weekStart}`,
    summary: a.minutes.split("\n")[0]!.slice(0, 400),
    body: { minutes: a.minutes, decisions: a.decisions, previousLimits: L, limits, limitsRationale: a.limits_rationale, clampNotes: notes, questions: a.questions_for_pm, inception: first },
    facts: facts.facts,
    sources: [],
    parents: inputs.map((i) => i.id),
  });
  await ctx.store.setState({ limits: { ...limits, setAt: t0, setBy: `Investment Committee (${doc.id})` } });
  await finishRun(ctx, res.run, { outputs: [doc.id], notes });
  await sendMessage(ctx, { from: agent.id, to: "all", kind: "decision", subject: "Limits set", body: a.limits_rationale, refs: [doc.id], runId: res.run.id });
  for (const q of a.questions_for_pm) await sendMessage(ctx, { from: agent.id, to: "pm", kind: "question", subject: q.ticker ? `Question on ${q.ticker}` : "Question", body: q.question, refs: [doc.id], runId: res.run.id });
  void state;
  return doc;
}

// ---------------------------------------------------------------- Investor Relations

export async function irStep(ctx: FundCtx, trigger: Trigger): Promise<FundDoc | null> {
  const agent = leadOf("ir");
  const t0 = ctx.now().toISOString();
  const day = nyDay(Date.parse(t0));
  const monthly = isLastSessionOfMonth(day);
  const weekStart = weekOf(day);
  const docs = await ctx.store.list("docs", { from: addDays(day, -10), to: day });
  const navs = await ctx.store.list("navs");
  const trades = (await ctx.store.list("trades")).filter((t) => t.day >= weekStart && t.at <= t0);
  const lastNav = [...navs].pop() ?? null;
  const weekNavStart = [...navs].filter((n) => n.day < weekStart).pop() ?? navs[0] ?? null;
  const facts = new FactBook();
  const src = "fund book (code)";
  const perf = lastNav
    ? [
        `fund since inception {${facts.add("Fund return since inception", lastNav.fundReturn, "ret", src, lastNav.at)}}`,
        `S&P 500 since inception {${facts.add("S&P 500 return since inception", lastNav.spyReturn, "ret", "Yahoo Finance quote", lastNav.spyAt)}}`,
        `difference {${facts.add("Fund minus S&P 500 since inception, percentage points", lastNav.fundReturn - lastNav.spyReturn, "pp", src, lastNav.at)}}`,
        weekNavStart && weekNavStart !== lastNav ? `fund this week {${facts.add("Fund return this week", lastNav.nav / weekNavStart.nav - 1, "ret", src, lastNav.at)}}, S&P 500 this week {${facts.add("S&P 500 return this week", lastNav.spy / weekNavStart.spy - 1, "ret", "Yahoo Finance quote", lastNav.spyAt)}}` : "",
        `fund value {${facts.add("Fund value (NAV)", lastNav.nav, "usd", src, lastNav.at)}}`,
        `trades this week {${facts.add("Trades this week", trades.length, "count", src, t0)}}`,
      ]
        .filter(Boolean)
        .join(", ")
    : "no valuation yet";
  const week = docs.filter((d) => d.day >= weekStart && ["committee_minutes", "daily_report", "idea", "proposal", "macro_view"].includes(d.kind));
  const inputs = week.map(docInput);
  const material = [
    `${monthly ? "MONTHLY" : "WEEKLY"} LETTER for the week of ${weekStart}.`,
    `PERFORMANCE: ${perf}.`,
    `THE WEEK'S DOCUMENTS:\n${week.map(docLine).join("\n") || "none"}`,
  ].join("\n\n");
  const res = await askAgent<IrAnswer>(ctx, {
    agent,
    role: "ir",
    trigger,
    startedAt: t0,
    material,
    facts: facts.facts,
    inputs,
    sourceTexts: week.map((d) => `${d.title}\n${d.summary}`),
    citable: week.map((d) => d.id),
    mock: () => ({ title: `Letter, week of ${weekStart}`, letter: "Dry run letter.", reasoning: "Dry run." }),
  });
  if (!res.answer) return null;
  const doc = await saveDoc(ctx, {
    kind: "letter",
    agentId: agent.id,
    runId: res.run.id,
    title: res.answer.title,
    summary: res.answer.letter.split("\n").find((l) => l.trim())?.slice(0, 400) ?? "",
    body: { letter: res.answer.letter, monthly, weekOf: weekStart },
    facts: facts.facts,
    sources: [],
    parents: week.filter((d) => d.kind === "committee_minutes" || d.kind === "daily_report").map((d) => d.id),
  });
  await finishRun(ctx, res.run, { outputs: [doc.id] });
  await sendMessage(ctx, { from: agent.id, to: "all", kind: "note", subject: "Letter published", body: doc.title, refs: [doc.id], runId: res.run.id });
  return doc;
}
