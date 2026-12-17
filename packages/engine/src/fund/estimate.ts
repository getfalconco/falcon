/**
 * Tomorrow's model spend, estimated from a real day (`falcon-fund --
 * estimate`). The news volume comes from that day's stored stories: the
 * morning pool each active analyst would read at 08:30, and the stories that
 * would wake an analyst during the session, grouped by the 5-minute tick that
 * would pick them up. Token counts come from that day's measured runs, priced
 * at each agent's current model (an analyst run measured on Sonnet is priced
 * on Opus with the same tokens). Pure: the CLI gathers the inputs.
 */

import { costOf } from "./llm.ts";
import { agentsOf, leadOf, type AgentSpec, type DepartmentId } from "./roster.ts";
import type { AgentRun, Usage } from "./types.ts";

/** Analyst tokens per attempt: input = base + perStory x stories (least squares), output a mean; attempts per run a mean (2 when sent back once). */
export type TokenFit = { base: number; perStory: number; out: number; attempts: number; samples: number };

const inTokens = (u: Usage) => u.inputTokens + u.cacheReadTokens + u.cacheWriteTokens;

/** Fits analyst tokens from measured runs (`stories` read, `attempts`, summed `usage`). Pure. */
export function fitAnalystTokens(runs: readonly { stories: number; attempts: number; usage: Usage }[]): TokenFit {
  const pts = runs.filter((r) => r.attempts > 0).map((r) => ({ x: r.stories, y: inTokens(r.usage) / r.attempts, out: r.usage.outputTokens / r.attempts, attempts: r.attempts }));
  const n = pts.length;
  if (!n) return { base: 0, perStory: 0, out: 0, attempts: 1, samples: 0 };
  const mx = pts.reduce((s, p) => s + p.x, 0) / n;
  const my = pts.reduce((s, p) => s + p.y, 0) / n;
  const sxx = pts.reduce((s, p) => s + (p.x - mx) ** 2, 0);
  const perStory = sxx > 0 ? Math.max(0, pts.reduce((s, p) => s + (p.x - mx) * (p.y - my), 0) / sxx) : 0;
  return { base: Math.max(0, my - perStory * mx), perStory, out: pts.reduce((s, p) => s + p.out, 0) / n, attempts: pts.reduce((s, p) => s + p.attempts, 0) / n, samples: n };
}

/** One analyst run reading `stories` stories, at `model`'s list price; every input token is billed as a cache write (each run writes its own prompt). Pure. */
export function analystRunCost(fit: TokenFit, stories: number, model: string): number {
  const perAttempt = costOf(model, { inputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: fit.base + fit.perStory * stories, outputTokens: fit.out, thinkingTokens: 0 });
  return perAttempt * fit.attempts;
}

/**
 * The wake-ups a day's stories would cause: the scheduled check runs every 5
 * minutes (minutes 1, 6, 11, ... of the hour) and wakes once for whatever
 * arrived since the last check. Stories classified before `fromMs` (the
 * morning orders) wait for the first check after it; stories after `toMs`
 * (the end of wake hours) wait for the next morning. Returns the story count
 * of each wake, in order. Pure.
 */
export function wakeBuckets(classifiedMs: readonly number[], fromMs: number, toMs: number): number[] {
  const tickAtOrAfter = (ms: number) => {
    const minute = Math.ceil(ms / 60_000) * 60_000;
    const m = new Date(minute).getUTCMinutes();
    return minute + (((1 - (m % 5)) + 5) % 5) * 60_000;
  };
  const counts = new Map<number, number>();
  for (const c of classifiedMs) {
    if (c > toMs) continue;
    const t = tickAtOrAfter(Math.max(c, fromMs));
    if (t > toMs) continue;
    counts.set(t, (counts.get(t) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => a[0] - b[0]).map(([, n]) => n);
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export type EstimateRow = { step: string; who: string; model: string; runs: number; costUsd: number; basis: string };

export type EstimateInput = {
  capUsd: number;
  /** Active analysts: stories in their sector in the morning pool (0 with `runs` true when only held names or earnings), and the story count of each wake they would get. */
  analysts: { agent: AgentSpec; morningStories: number; morningRuns: boolean; wakes: number[] }[];
  fit: TokenFit;
  /** Ideas per analyst run, measured. */
  ideaRate: { morning: number; wake: number };
  /** Share of the PM's runs that proposed a trade, measured. */
  proposeRate: number;
  /** The day's measured runs (model calls only), all departments. */
  runs: readonly AgentRun[];
  /** Multiplies the wake rows (a day measured before the close: the session's length over the part seen). */
  wakeScale?: number;
};

/** The mean measured cost of a department's runs, priced at its current model (null when none ran). */
function measuredMean(runs: readonly AgentRun[], dep: DepartmentId, pick: (r: AgentRun) => boolean = () => true): { cost: number; n: number; model: string } | null {
  const agent = leadOf(dep);
  const mine = runs.filter((r) => r.department === dep && r.usage && pick(r));
  if (!mine.length) return null;
  return { cost: mine.reduce((s, r) => s + costOf(agent.model, r.usage), 0) / mine.length, n: mine.length, model: agent.model };
}

/** The day's estimated spend, step by step. Pure. */
export function estimateDay(x: EstimateInput): { rows: EstimateRow[]; totalUsd: number; capUsd: number; shareOfCap: number } {
  const rows: EstimateRow[] = [];
  const scale = x.wakeScale ?? 1;
  const fixed = (step: string, dep: DepartmentId, runs: number, pick?: (r: AgentRun) => boolean, fallback?: { from: DepartmentId; note: string }) => {
    const agent = leadOf(dep);
    let m = measuredMean(x.runs, dep, pick);
    let basis = m ? `${m.n} measured run${m.n === 1 ? "" : "s"}, priced on its model` : "";
    if (!m && fallback) {
      const f = measuredMean(x.runs, fallback.from);
      if (f) {
        const tokens = x.runs.filter((r) => r.department === fallback.from && r.usage);
        m = { cost: tokens.reduce((s, r) => s + costOf(agent.model, r.usage), 0) / tokens.length, n: 0, model: agent.model };
        basis = fallback.note;
      }
    }
    if (!m) return;
    rows.push({ step, who: agent.name, model: agent.model, runs, costUsd: m.cost * runs, basis });
  };
  fixed("08:00 data pack", "data", 1);
  fixed("08:00 macro", "macro", 1);
  let morningIdeas = 0;
  for (const a of x.analysts) {
    if (!a.morningRuns) continue;
    const n = Math.min(25, a.morningStories);
    morningIdeas += x.ideaRate.morning;
    rows.push({ step: "08:30 analysts", who: `${a.agent.name} (${a.agent.coverage?.join(", ")})`, model: a.agent.model, runs: 1, costUsd: analystRunCost(x.fit, n, a.agent.model), basis: `${n} stor${n === 1 ? "y" : "ies"} in today's morning pool` });
  }
  if (morningIdeas > 0) fixed("09:00 quant tests", "quant", 1, (r) => r.trigger.kind !== "wake");
  fixed("09:15 PM", "pm", 1, (r) => r.trigger.kind !== "wake");
  fixed("09:15 Risk", "risk", 1);
  fixed("09:15 Compliance", "compliance", 1, (r) => Boolean(r.model));
  const tradingRuns = Math.max(1, x.runs.filter((r) => r.department === "trading").length);
  fixed("09:30 trading and retries", "trading", tradingRuns);
  let wakeRuns = 0;
  for (const a of x.analysts) {
    if (!a.wakes.length) continue;
    const cost = a.wakes.reduce((s, n) => s + analystRunCost(x.fit, Math.min(25, n), a.agent.model), 0) * scale;
    wakeRuns += a.wakes.length * scale;
    rows.push({ step: "Wake-ups, analysts", who: `${a.agent.name} (${a.agent.coverage?.join(", ")})`, model: a.agent.model, runs: Math.round(a.wakes.length * scale), costUsd: cost, basis: `${plural(a.wakes.reduce((s, n) => s + n, 0), "story", "stories")} in ${plural(a.wakes.length, "check", "checks")}${scale !== 1 ? `, x${scale.toFixed(2)} for the rest of the session` : ""}` });
  }
  const wakeIdeas = wakeRuns * x.ideaRate.wake;
  if (wakeIdeas > 0) {
    const n = Math.max(1, Math.round(wakeIdeas));
    fixed("Wake-ups, quant", "quant", n, (r) => r.trigger.kind === "wake");
    fixed("Wake-ups, PM", "pm", n, (r) => r.trigger.kind === "wake");
    const proposals = Math.round(n * x.proposeRate);
    if (proposals > 0) {
      fixed("Wake-ups, Risk", "risk", proposals);
      fixed("Wake-ups, Compliance", "compliance", proposals, (r) => Boolean(r.model));
      fixed("Wake-ups, Trading", "trading", proposals);
    }
  }
  fixed("16:00 close", "operations", 1, undefined, { from: "trading", note: "not measured yet; Trading's tokens on Operations' model" });
  const weekly = rows.length;
  fixed("Weekly committee (a fifth a day)", "committee", 1);
  fixed("Weekly letter (a fifth a day)", "ir", 1, undefined, { from: "macro", note: "not measured yet; Macro's tokens on IR's model" });
  for (const r of rows.slice(weekly)) {
    r.costUsd /= 5;
    r.runs = 0.2;
  }
  const totalUsd = rows.reduce((s, r) => s + r.costUsd, 0);
  return { rows, totalUsd, capUsd: x.capUsd, shareOfCap: x.capUsd > 0 ? totalUsd / x.capUsd : 0 };
}

/** The estimate as a Markdown table (the README and the CLI print it). Pure. */
export function estimateTable(e: ReturnType<typeof estimateDay>): string {
  const model = (m: string) => m.replace("claude-", "").replace(/-(\d)-(\d)$/, " $1.$2").replace(/^\w/, (c) => c.toUpperCase());
  const lines = ["| Step | Who | Model | Runs | Cost | Basis |", "|---|---|---|---:|---:|---|"];
  for (const r of e.rows) lines.push(`| ${r.step} | ${r.who} | ${model(r.model)} | ${Number.isInteger(r.runs) ? r.runs : r.runs.toFixed(1)} | $${r.costUsd.toFixed(3)} | ${r.basis} |`);
  lines.push(`| Total | | | | $${e.totalUsd.toFixed(2)} | ${(e.shareOfCap * 100).toFixed(0)}% of the $${e.capUsd} daily cap |`);
  return lines.join("\n");
}

/** The analysts of the active sectors (the estimate's rows). */
export function activeAnalysts(active: readonly string[]): AgentSpec[] {
  return agentsOf("research").filter((a) => a.coverage?.some((s) => active.includes(s)));
}
