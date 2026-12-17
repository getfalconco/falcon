/**
 * The morning: Data builds the pack and Macro reads the overnight (08:00),
 * Research writes idea notes (08:30, and on a wake-up), Quant tests them
 * (09:00, and on a wake-up).
 */

import { addDays, nyInstantMs } from "../study/abnormal.ts";
import { ACTIVE_SECTORS, BENCHMARK, MAX_IDEAS_PER_RUN, MAX_WAKE_IDEAS } from "./config.ts";
import { askAgent, finishRun, saveDoc, sendMessage, type FundCtx } from "./context.ts";
import { lastReadableBarDate, type StoryRow } from "./data.ts";
import { FactBook } from "./facts.ts";
import { FRED_SERIES } from "./market.ts";
import { barsInput, docInput, docLine, priceContext, priceFacts, primaryDirection, storyInput, storyLine, storySource, storyText } from "./material.ts";
import { snapshot } from "./portfolio.ts";
import type { DataAnswer, IdeaAnswer, MacroAnswer, QuantAnswer, ResearchAnswer } from "./prompts.ts";
import { testIdea, type Horizon, type TestResult } from "./quant.ts";
import { agentsOf, isActiveAgent, leadOf, type AgentSpec } from "./roster.ts";
import { closeMinutes, nextSession, nyDay, previousSession } from "./schedule.ts";
import { etfOfTicker, SECTOR_ETFS, sectorOfTicker } from "./sectors.ts";
import type { FundDoc, InputRef, Trigger } from "./types.ts";
import type { Quote } from "./paper.ts";
import { isNyseSession } from "../study/abnormal.ts";

/** Market and macro symbols quoted with the morning pack (one Yahoo request with the held names). */
export const MACRO_QUOTES: Record<string, string> = {
  SPY: "S&P 500 ETF",
  QQQ: "Nasdaq-100 ETF",
  IWM: "Russell 2000 ETF",
  "^VIX": "VIX volatility index",
  "^TNX": "10-year Treasury yield (CBOE, percent)",
  "DX-Y.NYB": "US dollar index",
  "CL=F": "WTI crude oil futures",
  "GC=F": "Gold futures",
};

/** The prior session's close, as an ISO instant: where "overnight" starts. */
export function sincePriorClose(day: string): string {
  const prev = isNyseSession(day) ? previousSession(day) : previousSession(addDays(day, 1));
  return new Date(nyInstantMs(prev, closeMinutes(prev))).toISOString();
}

export async function latestDoc(ctx: FundCtx, kind: FundDoc["kind"], day: string, lookbackDays = 0): Promise<FundDoc | null> {
  const docs = await ctx.store.list("docs", { from: addDays(day, -lookbackDays), to: day });
  return [...docs].reverse().find((d) => d.kind === kind) ?? null;
}

function quoteRecord(q: Quote) {
  return { price: q.price, previousClose: q.previousClose, at: q.at, bid: q.bid, ask: q.ask };
}

// ---------------------------------------------------------------- Data

export async function dataStep(ctx: FundCtx, trigger: Trigger): Promise<FundDoc | null> {
  const agent = leadOf("data");
  const t0 = ctx.now().toISOString();
  const day = nyDay(Date.parse(t0));
  const since = sincePriorClose(day);
  const facts = new FactBook();
  const inputs: InputRef[] = [];
  const codeIssues: { severity: "info" | "warning" | "critical"; text: string }[] = [];

  const lastReadable = lastReadableBarDate(t0);
  const expected = isNyseSession(lastReadable) ? lastReadable : previousSession(lastReadable);
  const spyBars = (await ctx.data.bars([BENCHMARK.symbol], addDays(lastReadable, -10), lastReadable, t0)).get(BENCHMARK.symbol) ?? [];
  const lastBar = spyBars[spyBars.length - 1]?.date ?? null;
  inputs.push(barsInput([BENCHMARK.symbol], lastBar ?? lastReadable));
  if (!lastBar || lastBar < expected) codeIssues.push({ severity: "critical", text: `Daily prices are behind: the newest stored session is ${lastBar ?? "none"}, the expected one is ${expected}.` });

  const stories = await ctx.data.stories({ from: since, to: t0, asOf: t0, impacts: ["high", "mid"] });
  const high = stories.filter((s) => s.impact === "high");
  const mid = stories.filter((s) => s.impact === "mid");
  const newest = stories.reduce((m, s) => (s.classifiedAt > m ? s.classifiedAt : m), "");
  if (newest && Date.parse(t0) - Date.parse(newest) > 90 * 60_000) codeIssues.push({ severity: "warning", text: `No story has been classified since ${newest}: the news classifier may be behind.` });
  if (!stories.length) codeIssues.push({ severity: "warning", text: `No high or mid impact stories since the prior close (${since}).` });

  const snap = await snapshot(ctx, t0, null);
  const held = snap.positions.map((p) => p.ticker);
  const symbols = [...new Set([...Object.keys(MACRO_QUOTES), ...held])];
  let quotes = new Map<string, Quote>();
  try {
    quotes = await ctx.data.quotes(symbols);
  } catch (err) {
    codeIssues.push({ severity: "critical", text: `Live quotes unavailable: ${err instanceof Error ? err.message : String(err)}.` });
  }
  const missingQuotes = symbols.filter((s) => !quotes.has(s));
  if (missingQuotes.length) codeIssues.push({ severity: "warning", text: `No live quote for ${missingQuotes.join(", ")}.` });
  for (const q of quotes.values()) inputs.push({ kind: "quote", id: `quote:${q.symbol}`, label: `${q.symbol} quote`, asOf: q.at });

  const heldBars = held.length ? await ctx.data.bars(held, addDays(lastReadable, -10), lastReadable, t0) : new Map();
  for (const t of held) if (!(heldBars.get(t)?.length)) codeIssues.push({ severity: "warning", text: `Held position ${t} has no stored daily bar in the last ten days.` });

  const next = nextSession(day);
  const earnings = await ctx.data.earnings(day, next, t0);
  const earningsHeld = earnings.filter((e) => held.includes(e.ticker));
  const highTickers = new Set(high.map((s) => s.ticker).filter(Boolean) as string[]);
  const earningsShown = earnings.filter((e) => held.includes(e.ticker) || highTickers.has(e.ticker) || e.status === "confirmed").slice(0, 60);
  inputs.push({ kind: "calendar", id: `earnings:${day}`, label: `Earnings calendar ${day} to ${next}`, asOf: t0 });
  for (const s of high) inputs.push(storyInput(s));

  const fHigh = facts.add("High impact stories since the prior close", high.length, "count", "news_classifications", t0);
  const fMid = facts.add("Mid impact stories since the prior close", mid.length, "count", "news_classifications", t0);
  const fEarn = facts.add(`Companies reporting earnings ${day} to ${next} (calendar)`, earnings.length, "count", "earnings_calendar", t0);
  const fHeld = facts.add("Positions held", held.length, "count", "fund trades", t0);
  const byType = new Map<string, number>();
  for (const s of high) byType.set(s.eventType, (byType.get(s.eventType) ?? 0) + 1);
  const typeLines = [...byType.entries()].sort((a, b) => b[1] - a[1]).map(([t, n]) => `${t} {${facts.add(`High impact ${t} stories since the prior close`, n, "count", "news_classifications", t0)}}`);

  const material = [
    `DATA PACK for ${day}. Overnight window: from the prior close (${since}) to now.`,
    `Counts: high impact {${fHigh}}, mid impact {${fMid}}, earnings reporters {${fEarn}}, positions held {${fHeld}}.`,
    `High impact stories by type: ${typeLines.join(", ") || "none"}.`,
    `Newest stored daily bar: ${lastBar ?? "none"} (expected ${expected}).`,
    `CODE CHECKS (report these exactly; do not add others):\n${codeIssues.map((i) => `- ${i.severity}: ${i.text}`).join("\n") || "- none: every check passed"}`,
    `HELD POSITIONS: ${held.join(", ") || "none"}. Reporting today or next session: ${earningsHeld.map((e) => `${e.ticker} ${e.date} ${e.time}`).join(", ") || "none"}.`,
    `EARNINGS CALENDAR (held, in today's high impact news, or confirmed):\n${earningsShown.map((e) => `${e.ticker} ${e.date} ${e.time} ${e.status}`).join("\n") || "none"}`,
    `HIGH IMPACT STORIES (newest first):\n${high.slice(0, 60).map(storyLine).join("\n") || "none"}`,
  ].join("\n\n");

  const res = await askAgent<DataAnswer>(ctx, {
    agent,
    role: "data",
    trigger,
    startedAt: t0,
    material,
    facts: facts.facts,
    inputs,
    sourceTexts: high.map(storyText),
    citable: high.map((s) => s.id),
    mock: () => ({
      summary: `The pack holds {${fHigh}} high impact and {${fMid}} mid impact stories since the prior close, and {${fEarn}} companies on the earnings calendar.`,
      issues: codeIssues,
      highlights: high.slice(0, 5).map((s) => ({ story_id: s.id, why: `A ${s.eventType.replace(/_/g, " ")} story on ${s.ticker ?? "the market"}.` })),
      reasoning: "Dry run: the pack summarizes the code checks and the newest high impact stories.",
    }),
  });

  const a = res.answer;
  const highIds = new Set(high.map((s) => s.id));
  const doc = await saveDoc(ctx, {
    kind: "data_pack",
    agentId: agent.id,
    runId: res.run.id,
    title: `Data pack, ${day}`,
    summary: a?.summary ?? `Code-built pack: ${high.length} high and ${mid.length} mid impact stories since the prior close.`,
    body: {
      since,
      lastBarDate: lastBar,
      expectedBarDate: expected,
      counts: { high: high.length, mid: mid.length, earnings: earnings.length, held: held.length },
      byType: Object.fromEntries(byType),
      codeIssues,
      agentIssues: a?.issues ?? [],
      highlights: (a?.highlights ?? []).filter((h) => highIds.has(h.story_id)),
      stories: high.slice(0, 80).map((s) => ({ id: s.id, ticker: s.ticker, headline: s.headline, eventType: s.eventType, impact: s.impact, label: primaryDirection(s), publishedAt: s.publishedAt, url: s.url })),
      earnings: earningsShown,
      quotes: Object.fromEntries([...quotes].map(([k, q]) => [k, quoteRecord(q)])),
    },
    facts: facts.facts,
    sources: high.slice(0, 80).map(storySource),
    parents: [],
  });
  await finishRun(ctx, res.run, { outputs: [doc.id] });
  await sendMessage(ctx, { from: agent.id, to: "all", kind: "handoff", subject: "Data pack ready", body: doc.summary, refs: [doc.id], runId: res.run.id });
  const critical = [...codeIssues, ...(a?.issues ?? [])].filter((i) => i.severity === "critical");
  if (critical.length) await sendMessage(ctx, { from: agent.id, to: "research", kind: "alert", subject: "Data problem", body: critical.map((i) => i.text).join(" "), refs: [doc.id], runId: res.run.id });
  return doc;
}

// ---------------------------------------------------------------- Macro

const lastPoint = (pts: { date: string; value: number }[], back = 0) => pts[pts.length - 1 - back] ?? null;
function yearAgo(pts: { date: string; value: number }[]): { date: string; value: number } | null {
  const last = lastPoint(pts);
  if (!last) return null;
  const target = `${Number(last.date.slice(0, 4)) - 1}${last.date.slice(4)}`;
  return [...pts].reverse().find((p) => p.date <= target) ?? null;
}

export async function macroStep(ctx: FundCtx, trigger: Trigger, pack: FundDoc | null): Promise<FundDoc | null> {
  const agent = leadOf("macro");
  const t0 = ctx.now().toISOString();
  const day = nyDay(Date.parse(t0));
  const facts = new FactBook();
  const inputs: InputRef[] = [];
  const lines: string[] = [];

  // Rates, inflation, jobs (FRED).
  const fred = await ctx.data.fred(Object.keys(FRED_SERIES), addDays(day, -800));
  const fredLine = (id: string, unit: "level", label: string) => {
    const s = fred.get(id);
    const p = s && lastPoint(s.points);
    if (!s || !p) return null;
    inputs.push({ kind: "macro", id: `fred:${id}`, label: FRED_SERIES[id]!, asOf: s.fetchedAt });
    return `{${facts.add(`${label}, ${p.date}`, p.value, unit, `FRED ${id}`, s.fetchedAt)}}`;
  };
  const ten = fredLine("DGS10", "level", "10-year Treasury yield, percent");
  const two = fredLine("DGS2", "level", "2-year Treasury yield, percent");
  const ff = fredLine("DFF", "level", "Effective federal funds rate, percent");
  const un = fredLine("UNRATE", "level", "Unemployment rate, percent");
  const d10 = fred.get("DGS10")?.points ?? [];
  const d2 = fred.get("DGS2")?.points ?? [];
  const curve = lastPoint(d10) && lastPoint(d2) && lastPoint(d10)!.date === lastPoint(d2)!.date ? lastPoint(d10)!.value - lastPoint(d2)!.value : null;
  const fCurve = curve !== null ? facts.add(`10-year minus 2-year yield, ${lastPoint(d10)!.date}, percentage points`, Math.round(curve * 100) / 100, "level", "FRED DGS10, DGS2", fred.get("DGS10")!.fetchedAt) : null;
  const tenMonth = lastPoint(d10, 21);
  const fTenChg = tenMonth && lastPoint(d10) ? facts.add(`Change in the 10-year yield since ${tenMonth.date}, percentage points`, Math.round((lastPoint(d10)!.value - tenMonth.value) * 100) / 100, "level", "FRED DGS10", fred.get("DGS10")!.fetchedAt) : null;
  const yoy = (id: string, label: string) => {
    const s = fred.get(id);
    const p = s && lastPoint(s.points);
    const y = s && yearAgo(s.points);
    if (!s || !p || !y) return null;
    inputs.push({ kind: "macro", id: `fred:${id}`, label: FRED_SERIES[id]!, asOf: s.fetchedAt });
    return `{${facts.add(`${label}, 12 months to ${p.date}`, p.value / y.value - 1, "ret", `FRED ${id}`, s.fetchedAt)}}`;
  };
  const cpi = yoy("CPIAUCSL", "CPI inflation");
  const core = yoy("CPILFESL", "Core CPI inflation");
  const pay = fred.get("PAYEMS");
  const payChg = pay && pay.points.length >= 2 ? facts.add(`Nonfarm payrolls change in ${lastPoint(pay.points)!.date.slice(0, 7)}, thousands`, Math.round(lastPoint(pay.points)!.value - lastPoint(pay.points, 1)!.value), "count", "FRED PAYEMS", pay.fetchedAt) : null;
  if (pay) inputs.push({ kind: "macro", id: "fred:PAYEMS", label: FRED_SERIES.PAYEMS!, asOf: pay.fetchedAt });
  lines.push(`RATES, INFLATION, JOBS (FRED): 10-year ${ten ?? "n/a"} (change over about a month ${fTenChg ? `{${fTenChg}}` : "n/a"}), 2-year ${two ?? "n/a"}, curve ${fCurve ? `{${fCurve}}` : "n/a"}, fed funds ${ff ?? "n/a"}; CPI ${cpi ?? "n/a"}, core CPI ${core ?? "n/a"}; unemployment ${un ?? "n/a"}, payrolls change ${payChg ? `{${payChg}}` : "n/a"}.`);

  // The tape: index and sector ETFs from stored bars.
  const etfs = [BENCHMARK.symbol, ...Object.values(SECTOR_ETFS)];
  const pc = await priceContext(ctx.data, etfs, t0);
  inputs.push(barsInput(etfs, pc.lastBarDate));
  const etfName = Object.fromEntries(Object.entries(SECTOR_ETFS).map(([s, e]) => [e, s]));
  lines.push(`INDEX AND SECTOR ETFS (stored closes):\n${etfs.map((e) => { const p = pc.ctx.get(e); return p ? `${etfName[e] ?? "S&P 500"}: ${priceFacts(facts, p)}` : null; }).filter(Boolean).join("\n")}`);

  // Live and pre-market quotes (from the data pack, else one request).
  let quotes: Record<string, { price: number; previousClose: number | null; at: string }> = (pack?.body.quotes as Record<string, { price: number; previousClose: number | null; at: string }>) ?? {};
  if (!Object.keys(quotes).length) {
    try {
      const q = await ctx.data.quotes(Object.keys(MACRO_QUOTES));
      quotes = Object.fromEntries([...q].map(([k, v]) => [k, quoteRecord(v)]));
    } catch {
      quotes = {};
    }
  }
  const qLines: string[] = [];
  for (const [sym, name] of Object.entries(MACRO_QUOTES)) {
    const q = quotes[sym];
    if (!q) continue;
    inputs.push({ kind: "quote", id: `quote:${sym}`, label: `${sym} quote`, asOf: q.at });
    const lvl = facts.add(`${name} (${sym}) at ${q.at}`, q.price, sym.startsWith("^") || sym === "DX-Y.NYB" ? "level" : "usd", "Yahoo Finance quote", q.at);
    const chg = q.previousClose ? facts.add(`${name} (${sym}) change since the previous close, at ${q.at}`, q.price / q.previousClose - 1, "ret", "Yahoo Finance quote", q.at) : null;
    qLines.push(`${name}: {${lvl}}${chg ? `, since the previous close {${chg}}` : ""}`);
  }
  lines.push(`QUOTES (live or pre-market; each fact carries its time):\n${qLines.join("\n") || "none"}`);

  const cal = await ctx.data.macroCalendar(day, addDays(day, 14));
  inputs.push({ kind: "calendar", id: `macro:${day}`, label: "Macro calendar, next two weeks", asOf: t0 });
  lines.push(`MACRO CALENDAR (next two weeks): ${cal.map((c) => `${c.date} ${c.time ?? ""} ${c.title}`).join("; ") || "nothing scheduled"}.`);

  const since = sincePriorClose(day);
  const wide = (await ctx.data.stories({ from: since, to: t0, asOf: t0, impacts: ["high", "mid"] })).filter((s) => s.eventType === "macro" || !s.ticker).slice(0, 10);
  for (const s of wide) inputs.push(storyInput(s));
  lines.push(`MARKET-WIDE STORIES SINCE THE PRIOR CLOSE:\n${wide.map(storyLine).join("\n") || "none"}`);
  if (pack) {
    inputs.push(docInput(pack));
    lines.push(`DATA PACK: ${docLine(pack)}`);
  }

  const res = await askAgent<MacroAnswer>(ctx, {
    agent,
    role: "macro",
    trigger,
    startedAt: t0,
    material: lines.join("\n\n"),
    facts: facts.facts,
    inputs,
    sourceTexts: [...wide.map(storyText), pack?.summary ?? ""],
    mock: () => ({ stance: "neutral", summary: "Dry run: a neutral stance until the model reads the tape.", overnight: "Dry run: no overnight read.", tilts: [], risks: ["Dry run"], reasoning: "Dry run." }),
  });
  const a = res.answer;
  if (!a) return null;
  const doc = await saveDoc(ctx, {
    kind: "macro_view",
    agentId: agent.id,
    runId: res.run.id,
    title: `Macro view, ${day}: ${a.stance.replace("_", " ")}`,
    summary: a.summary,
    body: { stance: a.stance, overnight: a.overnight, tilts: a.tilts, risks: a.risks, weekly: new Date(`${day}T12:00:00Z`).getUTCDay() === 1 },
    facts: facts.facts,
    sources: wide.map(storySource),
    parents: pack ? [pack.id] : [],
  });
  await finishRun(ctx, res.run, { outputs: [doc.id] });
  await sendMessage(ctx, { from: agent.id, to: "pm", kind: "handoff", subject: `Macro view: ${a.stance.replace("_", " ")}`, body: a.summary, refs: [doc.id], runId: res.run.id });
  await sendMessage(ctx, { from: agent.id, to: "research", kind: "note", subject: "Sector tilts", body: a.tilts.filter((t) => t.tilt !== "neutral").map((t) => `${t.sector} ${t.tilt}: ${t.why}`).join(" ") || "No sector tilts today.", refs: [doc.id], runId: res.run.id });
  return doc;
}

// ---------------------------------------------------------------- Research

const TRADE_TYPES_SKIP = new Set(["macro"]);

/** The stories an analyst reads: high impact since `from`, plus mid impact on held names; tradable names only. `classifiedBy` (the spend estimate only) counts labels added after `t0`. */
export async function analystStories(ctx: FundCtx, from: string, t0: string, held: readonly string[], minPrice: number, classifiedBy: string = t0): Promise<{ stories: StoryRow[]; prices: Awaited<ReturnType<typeof priceContext>> }> {
  const all = await ctx.data.stories({ from, to: t0, asOf: classifiedBy, impacts: ["high", "mid"] });
  const heldSet = new Set(held);
  const picked = all.filter((s) => s.ticker && !TRADE_TYPES_SKIP.has(s.eventType) && (s.impact === "high" || heldSet.has(s.ticker)));
  const tickers = [...new Set(picked.map((s) => s.ticker!))];
  const prices = await priceContext(ctx.data, tickers, t0);
  const tradable = picked.filter((s) => heldSet.has(s.ticker!) || ((prices.ctx.get(s.ticker!)?.close ?? 0) >= minPrice && (prices.ctx.get(s.ticker!)?.adv20 ?? 0) >= 5_000_000));
  const rank = (s: StoryRow) => (heldSet.has(s.ticker!) ? 0 : 1) * 10 + (s.confidence === "high" ? 0 : 1);
  tradable.sort((a, b) => rank(a) - rank(b) || (a.publishedAt < b.publishedAt ? 1 : -1));
  return { stories: tradable.slice(0, 120), prices };
}

export type ResearchResult = {
  ideas: FundDoc[];
  flagged: { ticker: string; action: "hold" | "review" | "exit"; note: string }[];
  runId: string | null;
  /** Analysts who ran (agent ids). */
  ran: string[];
  /** Analysts who did not run, and why: "no input today", "starts later" (sector not active yet), or the daily cap. */
  skipped: { agentId: string; reason: string }[];
  /** Story tickers with no known sector, so no analyst covers them. */
  uncovered: string[];
  /** Stories and held names in sectors whose analyst starts later: recorded, not read. */
  notCovered: { sector: string; tickers: string[] }[];
};

export type AnalystInput = { agent: AgentSpec; stories: StoryRow[]; held: string[]; earnings: string[] };

/** Why an analyst whose sector is not active did not run. */
export const STARTS_LATER = "starts later";

/**
 * Which sector analysts work: each gets the stories, held positions and
 * watched names reporting earnings in its own sector, and runs only when
 * there is something there. On a wake-up only the stories count (held names
 * wait for the morning). Analysts of sectors not in `active` never run; what
 * their sector had is listed in `notCovered`. Pure.
 */
export function planAnalysts(x: { stories: readonly StoryRow[]; held: readonly string[]; earnings: readonly string[]; wake: boolean; sectorOf: (ticker: string) => string | null; agents?: readonly AgentSpec[]; active?: readonly string[] }): { run: AnalystInput[]; skipped: { agentId: string; reason: string }[]; uncovered: string[]; notCovered: { sector: string; tickers: string[] }[] } {
  const agents = x.agents ?? agentsOf("research");
  const active = x.active ?? ACTIVE_SECTORS;
  const coversOf = (a: AgentSpec) => (t: string) => !a.coverage?.length || a.coverage.includes(x.sectorOf(t) ?? "");
  const run: AnalystInput[] = [];
  const skipped: { agentId: string; reason: string }[] = [];
  const notCovered: { sector: string; tickers: string[] }[] = [];
  for (const agent of agents) {
    const covers = coversOf(agent);
    const input: AnalystInput = {
      agent,
      stories: x.stories.filter((s) => s.ticker && covers(s.ticker)).slice(0, 25),
      held: x.held.filter(covers),
      earnings: x.wake ? [] : [...new Set(x.earnings.filter(covers))],
    };
    const has = input.stories.length > 0 || (!x.wake && (input.held.length > 0 || input.earnings.length > 0));
    if (!isActiveAgent(agent, active)) {
      skipped.push({ agentId: agent.id, reason: STARTS_LATER });
      const tickers = [...new Set([...x.stories.filter((s) => s.ticker && covers(s.ticker)).map((s) => s.ticker!), ...input.held])];
      if (tickers.length) notCovered.push({ sector: agent.coverage?.join(", ") ?? "", tickers });
    } else if (has) run.push(input);
    else skipped.push({ agentId: agent.id, reason: "no input today" });
  }
  const uncovered = [...new Set(x.stories.filter((s) => s.ticker && !agents.some((a) => coversOf(a)(s.ticker!))).map((s) => s.ticker!))];
  return { run, skipped, uncovered, notCovered };
}

export async function researchStep(ctx: FundCtx, trigger: Trigger, opts: { wakeStories?: StoryRow[] } = {}): Promise<ResearchResult> {
  const t0 = ctx.now().toISOString();
  const day = nyDay(Date.parse(t0));
  const snap = await snapshot(ctx, t0, null);
  const held = snap.positions.map((p) => p.ticker);
  const out: ResearchResult = { ideas: [], flagged: [], runId: null, ran: [], skipped: [], uncovered: [], notCovered: [] };
  let pool: StoryRow[];
  let prices: Awaited<ReturnType<typeof priceContext>>;
  if (opts.wakeStories) {
    pool = opts.wakeStories;
    prices = await priceContext(ctx.data, [...new Set([...(pool.map((s) => s.ticker).filter(Boolean) as string[]), ...held])], t0);
  } else {
    const r = await analystStories(ctx, sincePriorClose(day), t0, held, snap.limits.minPrice);
    pool = r.stories;
    prices = r.prices;
  }
  const openIdeas = (await ctx.store.list("docs", { from: addDays(day, -7), to: day })).filter((d) => d.kind === "idea" && d.body.status === "open");
  const earningsAll = await ctx.data.earnings(day, nextSession(day), t0);
  const watched = new Set([...held, ...openIdeas.map((d) => String(d.body.ticker))]);
  const plan = planAnalysts({ stories: pool, held, earnings: earningsAll.filter((e) => watched.has(e.ticker)).map((e) => e.ticker), wake: Boolean(opts.wakeStories), sectorOf: sectorOfTicker });
  out.skipped = plan.skipped;
  out.uncovered = plan.uncovered;
  out.notCovered = plan.notCovered;
  if (plan.uncovered.length) ctx.log(`Research: no sector known for ${plan.uncovered.join(", ")}; no analyst covers them`);
  if (plan.notCovered.length) ctx.log(`Research: not covered yet (analyst starts later): ${plan.notCovered.map((n) => `${n.sector} ${n.tickers.join(" ")}`).join("; ")}`);
  const idle = plan.skipped.filter((x) => x.reason !== STARTS_LATER).length;
  ctx.log(`Research: ${plan.run.map((p) => p.agent.name).join(", ") || "nobody"} ${plan.run.length === 1 ? "has" : "have"} input; ${idle} analyst${idle === 1 ? "" : "s"} with no input today`);
  const missing = [...new Set(plan.run.flatMap((p) => [...p.held, ...p.earnings]))].filter((t) => !prices.ctx.has(t));
  if (missing.length) {
    const more = await priceContext(ctx.data, missing, t0);
    for (const [k, v] of more.ctx) prices.ctx.set(k, v);
  }
  const pack = await latestDoc(ctx, "data_pack", day);
  const macro = await latestDoc(ctx, "macro_view", day, 4);
  const nav = snap.nav;
  for (const { agent, stories, held: myHeld, earnings: myEarnings } of plan.run) {
    const covers = (t: string) => !agent.coverage?.length || agent.coverage.includes(sectorOfTicker(t) ?? "");
    const tickers = [...new Set([...stories.map((s) => s.ticker!), ...myHeld, ...myEarnings])];
    const facts = new FactBook();
    const inputs: InputRef[] = stories.map(storyInput);
    inputs.push(barsInput(tickers.filter((t) => prices.ctx.has(t)), prices.lastBarDate));
    if (pack) inputs.push(docInput(pack));
    if (macro) inputs.push(docInput(macro));
    const myIdeas = openIdeas.filter((d) => covers(String(d.body.ticker)));
    const earnMap = new Map(earningsAll.filter((e) => tickers.includes(e.ticker)).map((e) => [e.ticker, e]));
    const heldLines = snap.positions
      .filter((p) => myHeld.includes(p.ticker))
      .map((p) => {
        const px = snap.prices[p.ticker]?.price ?? p.avgCost;
        const w = facts.add(`${p.ticker} weight in the fund`, (p.shares * px) / nav, "pct", "fund book", t0);
        const u = facts.add(`${p.ticker} return since entry`, (px / p.avgCost - 1) * Math.sign(p.shares), "ret", "fund book", t0);
        return `${p.ticker} ${p.shares > 0 ? "long" : "short"}: weight {${w}}, since entry {${u}}`;
      });
    const tilt = ((macro?.body.tilts as { sector: string; tilt: string }[]) ?? []).filter((t) => agent.coverage?.includes(t.sector) ?? true);
    const material = [
      `SECTOR: ${agent.coverage?.join(", ") || "all sectors"}.`,
      opts.wakeStories ? `WAKE-UP during the trading day: these high impact stories in your sector arrived since the last check. Write at most ${MAX_WAKE_IDEAS} ideas, only for news that cannot wait for tomorrow's morning process.` : `MORNING SCAN for ${day}: your sector's stories since the prior close.`,
      `STORIES:\n${stories.map(storyLine).join("\n") || "none"}`,
      `PRICE CONTEXT (stored closes; today's session is not in them):\n${tickers.map((t) => prices.ctx.get(t)).filter((p): p is NonNullable<typeof p> => Boolean(p)).map((p) => priceFacts(facts, p)).join("\n") || "none"}`,
      `EARNINGS today or next session for these names: ${[...earnMap.values()].map((e) => `${e.ticker} ${e.date} ${e.time}`).join(", ") || "none"}.`,
      `HELD POSITIONS IN YOUR SECTOR:\n${heldLines.join("\n") || "none"}`,
      `OPEN IDEAS IN YOUR SECTOR (do not repeat them):\n${myIdeas.map(docLine).join("\n") || "none"}`,
      macro ? `MACRO VIEW: ${docLine(macro)}\nTilt for your sector: ${tilt.map((t) => `${t.sector} ${t.tilt}`).join(", ") || "none"}` : "MACRO VIEW: none yet.",
      pack ? `DATA PACK: ${docLine(pack)}` : "DATA PACK: none.",
      `Idea tickers must be one of: ${tickers.join(", ") || "none"}. The trigger story must be one of the stories above and about that ticker.`,
    ].join("\n\n");
    const maxIdeas = opts.wakeStories ? MAX_WAKE_IDEAS : MAX_IDEAS_PER_RUN;
    const res = await askAgent<ResearchAnswer>(ctx, {
      agent,
      role: "research",
      trigger,
      startedAt: t0,
      material,
      facts: facts.facts,
      inputs,
      sourceTexts: [...stories.map(storyText), pack?.summary ?? "", macro?.summary ?? ""],
      mock: () => mockResearch(stories, myHeld, maxIdeas),
    });
    out.runId = res.run.id;
    if (res.run.skipReason === "daily_cap") {
      out.skipped.push({ agentId: agent.id, reason: res.run.notes[0] ?? "daily cap reached" });
      continue;
    }
    out.ran.push(agent.id);
    const a = res.answer;
    if (!a) continue;
    const byId = new Map(stories.map((st) => [st.id, st]));
    const notes: string[] = [];
    const seen = new Set<string>();
    const kept: IdeaAnswer[] = [];
    for (const idea of a.ideas) {
      const t = idea.ticker.toUpperCase();
      const trig = byId.get(idea.trigger_story_id);
      if (!tickers.includes(t)) notes.push(`Dropped idea on ${t}: not among the names given.`);
      else if (!trig || !(trig.ticker === t || trig.affected.some((x) => x.ticker === t))) notes.push(`Dropped idea on ${t}: its trigger story ${idea.trigger_story_id} is not a given story about it.`);
      else if (seen.has(t)) notes.push(`Dropped a second idea on ${t}.`);
      else if (openIdeas.some((d) => d.body.ticker === t && d.body.direction === idea.direction)) notes.push(`Dropped idea on ${t}: an open ${idea.direction} idea already exists.`);
      else if (kept.length >= maxIdeas) notes.push(`Dropped idea on ${t}: more than ${maxIdeas} ideas.`);
      else {
        seen.add(t);
        kept.push({ ...idea, ticker: t });
      }
    }
    const mine: FundDoc[] = [];
    for (const idea of kept) {
      const trig = byId.get(idea.trigger_story_id)!;
      const srcIds = [...new Set([idea.trigger_story_id, ...idea.sources.filter((id) => byId.has(id))])];
      const doc = await saveDoc(ctx, {
        kind: "idea",
        agentId: agent.id,
        runId: res.run.id,
        title: idea.title || `${idea.direction === "long" ? "Long" : "Short"} ${idea.ticker}`,
        summary: idea.thesis,
        body: {
          ticker: idea.ticker,
          direction: idea.direction,
          horizon: idea.horizon_sessions,
          triggerStoryId: idea.trigger_story_id,
          eventType: trig.eventType,
          impact: trig.impact,
          labelDirection: primaryDirection(trig),
          conviction: idea.conviction,
          thesis: idea.thesis,
          killCriteria: idea.kill_criteria,
          sector: sectorOfTicker(idea.ticker),
          sectorEtf: etfOfTicker(idea.ticker),
          status: "open",
          wake: Boolean(opts.wakeStories),
          sources: srcIds,
        },
        facts: facts.facts,
        sources: srcIds.map((id) => storySource(byId.get(id)!)),
        parents: [pack?.id, macro?.id].filter(Boolean) as string[],
      });
      mine.push(doc);
    }
    out.ideas.push(...mine);
    const flags = a.position_notes.filter((n) => myHeld.includes(n.ticker.toUpperCase())).map((n) => ({ ...n, ticker: n.ticker.toUpperCase() }));
    out.flagged.push(...flags);
    await finishRun(ctx, res.run, { outputs: mine.map((d) => d.id), notes });
    if (mine.length) await sendMessage(ctx, { from: agent.id, to: "quant", kind: "handoff", subject: `${mine.length} new idea${mine.length === 1 ? "" : "s"} to test`, body: mine.map((d) => `${d.title}.`).join(" "), refs: mine.map((d) => d.id), runId: res.run.id });
    if (a.message_to_pm.trim()) await sendMessage(ctx, { from: agent.id, to: "pm", kind: "note", subject: `${opts.wakeStories ? "Wake-up read" : "Morning read"}: ${agent.coverage?.join(", ") ?? "all sectors"}`, body: a.message_to_pm, refs: mine.map((d) => d.id), runId: res.run.id });
    for (const n of flags.filter((x) => x.action !== "hold")) await sendMessage(ctx, { from: agent.id, to: "pm", kind: "alert", subject: `${n.ticker}: ${n.action}`, body: n.note, refs: [], runId: res.run.id });
  }
  return out;
}

function mockResearch(stories: StoryRow[], held: readonly string[], max: number): ResearchAnswer {
  const ideas = stories
    .filter((s) => ["positive", "negative"].includes(primaryDirection(s) ?? ""))
    .slice(0, Math.min(2, max))
    .map((s) => ({
      ticker: s.ticker!,
      direction: primaryDirection(s) === "positive" ? ("long" as const) : ("short" as const),
      horizon_sessions: 5 as const,
      trigger_story_id: s.id,
      conviction: "low" as const,
      title: `Dry run idea on ${s.ticker}`,
      thesis: `Dry run: the story is labeled ${primaryDirection(s)} for ${s.ticker}.`,
      kill_criteria: "Dry run: the stock moves against the idea.",
      sources: [s.id],
    }));
  return { ideas, passed: [], position_notes: held.map((t) => ({ ticker: t, action: "hold" as const, note: "Dry run." })), message_to_pm: "Dry run read.", reasoning: "Dry run." };
}

// ---------------------------------------------------------------- Quant

const pctOrNull = (x: number | null) => x;

/** Adds a test's numbers to a fact book; returns its line. */
export function testFacts(book: FactBook, ideaTicker: string, t: TestResult, asOf: string): string {
  const src = `Quant test ${t.test} (code)`;
  if (t.status === "not_applicable") return `${t.label}: does not apply (${t.reason}).`;
  const n = book.add(`${ideaTicker} ${t.test}: similar past events`, t.n, "count", src, asOf);
  if (t.status === "insufficient" || t.hitRate === null) return `${t.label}: ${t.condition}. Similar past events {${n}}: insufficient (${t.reason}).`;
  const hr = book.add(`${ideaTicker} ${t.test}: share that moved the idea's way`, t.hitRate, "pct", src, asOf);
  const lo = book.add(`${ideaTicker} ${t.test}: Wilson 95% interval, low`, pctOrNull(t.wilsonLo)!, "pct", src, asOf);
  const hi = book.add(`${ideaTicker} ${t.test}: Wilson 95% interval, high`, pctOrNull(t.wilsonHi)!, "pct", src, asOf);
  const p = book.add(`${ideaTicker} ${t.test}: p-value against one half`, Math.round(t.pValue! * 10000) / 10000, "level", src, asOf);
  const m = t.meanSigned !== null ? book.add(`${ideaTicker} ${t.test}: mean move in the idea's direction against the sector ETF`, t.meanSigned, "ret", src, asOf) : null;
  const ml = t.meanLo !== null ? book.add(`${ideaTicker} ${t.test}: bootstrap 95% interval of the mean, low`, t.meanLo, "ret", src, asOf) : null;
  const mh = t.meanHi !== null ? book.add(`${ideaTicker} ${t.test}: bootstrap 95% interval of the mean, high`, t.meanHi, "ret", src, asOf) : null;
  const b = t.baseRate !== null ? book.add(`${ideaTicker} ${t.test}: base rate without the condition`, t.baseRate, "pct", src, asOf) : null;
  const bn = book.add(`${ideaTicker} ${t.test}: events in the base pool`, t.baseN, "count", src, asOf);
  return `${t.label}: ${t.condition}. Events {${n}} from ${t.firstDate} to ${t.lastDate}; moved the idea's way {${hr}} (Wilson {${lo}} to {${hi}}, p {${p}}); mean move {${m ? `${m}` : "n/a"}} (bootstrap {${ml ?? "n/a"}} to {${mh ?? "n/a"}}); base rate {${b ?? "n/a"}} of {${bn}}.`;
}

export async function quantStep(ctx: FundCtx, trigger: Trigger, ideasIn?: FundDoc[], opts: { retest?: boolean; note?: string } = {}): Promise<FundDoc[]> {
  const agent = leadOf("quant");
  const t0 = ctx.now().toISOString();
  const day = nyDay(Date.parse(t0));
  const docs = await ctx.store.list("docs", { from: day, to: day });
  const tested = new Set(docs.filter((d) => d.kind === "quant_report" && d.status !== "superseded").map((d) => String(d.body.ideaId)));
  const ideas = (ideasIn ?? docs.filter((d) => d.kind === "idea" && d.body.status === "open")).filter((d) => opts.retest || !tested.has(d.id));
  if (!ideas.length) {
    ctx.log(`${agent.name}: no new ideas to test`);
    return [];
  }
  const facts = new FactBook();
  const inputs: InputRef[] = ideas.map(docInput);
  const lastBar = lastReadableBarDate(t0);
  const results = new Map<string, TestResult[]>();
  const blocks: string[] = [];
  for (const idea of ideas) {
    const b = idea.body as { ticker: string; direction: "long" | "short"; horizon: Horizon; eventType: string; impact: "high" | "mid"; labelDirection: string | null; sectorEtf: string };
    const { tests, inputs: ti } = await testIdea({ ideaId: idea.id, ticker: b.ticker, direction: b.direction, horizon: b.horizon, eventType: b.eventType, impact: b.impact, labelDirection: b.labelDirection, sectorEtf: b.sectorEtf }, ctx.data, t0, lastBar);
    results.set(idea.id, tests);
    inputs.push(...ti);
    blocks.push(`IDEA ${idea.id}: ${idea.title} (${b.direction} ${b.ticker}, ${b.horizon} sessions, catalyst ${b.eventType}, ${b.impact} impact)\n${tests.map((t) => `- ${testFacts(facts, b.ticker, t, t0)}`).join("\n")}`);
  }
  const res = await askAgent<QuantAnswer>(ctx, {
    agent,
    role: "quant",
    trigger,
    startedAt: t0,
    material: `${opts.note ? `${opts.note}\n\n` : ""}Tests run by code on stored data available before ${t0}. Outcomes are abnormal returns against the sector ETF.\n\n${blocks.join("\n\n")}`,
    facts: facts.facts,
    inputs,
    sourceTexts: ideas.map((d) => `${d.title}\n${d.summary}`),
    citable: ideas.map((d) => d.id),
    mock: () => ({ reviews: ideas.map((d) => ({ idea_id: d.id, verdict: verdictByCode(results.get(d.id) ?? []), note: "Dry run: verdict from the code rule." })), summary: "Dry run.", reasoning: "Dry run." }),
  });
  const a = res.answer;
  const reports: FundDoc[] = [];
  for (const idea of ideas) {
    const review = a?.reviews.find((r) => r.idea_id === idea.id);
    const tests = results.get(idea.id) ?? [];
    const verdict = review?.verdict ?? verdictByCode(tests);
    const doc = await saveDoc(ctx, {
      kind: "quant_report",
      agentId: agent.id,
      runId: res.run.id,
      title: `Test of ${idea.title}: ${verdict}`,
      summary: review?.note ?? "The Quant review did not run; the verdict is the code rule's.",
      body: { ideaId: idea.id, ticker: idea.body.ticker, direction: idea.body.direction, horizon: idea.body.horizon, tests, verdict, codeVerdict: verdictByCode(tests), byAgent: Boolean(review) },
      facts: facts.facts,
      sources: [{ kind: "doc", id: idea.id, label: idea.title, asOf: idea.at }],
      parents: [idea.id],
    });
    reports.push(doc);
  }
  await finishRun(ctx, res.run, { outputs: reports.map((r) => r.id) });
  await sendMessage(ctx, { from: agent.id, to: "pm", kind: "handoff", subject: `Test reports: ${reports.length}`, body: a?.summary ?? reports.map((r) => r.title).join(". "), refs: reports.map((r) => r.id), runId: res.run.id });
  return reports;
}

/**
 * The code's own reading of the tests (shown beside the agent's verdict):
 * supports when a test with enough events has its Wilson low above one half
 * and above the base rate; contradicts when its high is below one half;
 * insufficient when no test has enough events; mixed otherwise. Pure.
 */
export function verdictByCode(tests: readonly TestResult[]): "supports" | "mixed" | "contradicts" | "insufficient" {
  const ok = tests.filter((t) => t.status === "ok");
  if (!ok.length) return "insufficient";
  if (ok.some((t) => t.wilsonLo! > 0.5 && t.wilsonLo! > (t.baseRate ?? 0))) return "supports";
  if (ok.every((t) => t.wilsonHi! < 0.5)) return "contradicts";
  return "mixed";
}

/**
 * Runs the quant test of an idea again after a correction to its inputs (its
 * sector ETF, say). The idea gets the corrected ETF and a note of what
 * changed; the old report stays on the record, marked superseded and pointing
 * at the new one. The new test uses data available at the time it runs.
 */
export async function retestIdea(ctx: FundCtx, ideaId: string, why: string): Promise<{ idea: FundDoc; old: FundDoc[]; report: FundDoc | null }> {
  const all = await ctx.store.list("docs");
  const idea = all.find((d) => d.id === ideaId && d.kind === "idea");
  if (!idea) throw new Error(`no idea ${ideaId}`);
  const ticker = String(idea.body.ticker);
  const etf = etfOfTicker(ticker);
  const at = ctx.now().toISOString();
  const corrected: FundDoc = {
    ...idea,
    body: { ...idea.body, sectorEtf: etf, sector: sectorOfTicker(ticker), corrections: [...((idea.body.corrections as unknown[]) ?? []), { at, field: "sectorEtf", from: idea.body.sectorEtf, to: etf, why }] },
  };
  await ctx.store.put("docs", corrected);
  const old = all.filter((d) => d.kind === "quant_report" && d.body.ideaId === ideaId && d.status !== "superseded");
  const [report] = await quantStep(ctx, { kind: "manual", note: `retest: ${why}` }, [corrected], { retest: true, note: `This is a second test of an idea already tested today. Correction: ${why}` });
  if (report) {
    await ctx.store.put("docs", { ...report, body: { ...report.body, supersedes: old.map((d) => d.id), retestReason: why } });
    for (const d of old) await ctx.store.put("docs", { ...d, status: "superseded", body: { ...d.body, supersededBy: report.id, supersededAt: at, supersededWhy: why } });
  }
  return { idea: corrected, old, report: report ?? null };
}
