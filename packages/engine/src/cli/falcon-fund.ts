/**
 * Falcon Fund: the paper-money investment office of agents (getfalcon.co/hedgefund).
 *
 *   pnpm --filter @falcon/engine run falcon-fund -- tick                 due slots (New York time) + news wake check
 *   pnpm --filter @falcon/engine run falcon-fund -- run --slot 0800      one slot now (0800 0830 0900 0915 0930 1600 weekly)
 *   pnpm --filter @falcon/engine run falcon-fund -- day [--close] [--weekly]   today's slots in order, now
 *   pnpm --filter @falcon/engine run falcon-fund -- wake [--story <id> ...] [--force]   news wake-up (--story simulates one with stored stories)
 *   pnpm --filter @falcon/engine run falcon-fund -- inception            start the fund and hold the first committee meeting
 *   pnpm --filter @falcon/engine run falcon-fund -- status               state, spend today, latest slots
 *   pnpm --filter @falcon/engine run falcon-fund -- retest --idea <doc id> --why "<reason>"   Quant tests an idea again after a correction (sector ETF from the current map); the old report is kept, marked superseded
 *   pnpm --filter @falcon/engine run falcon-fund -- audit                Compliance flags past fills made on a bad quote (code, no model)
 *   pnpm --filter @falcon/engine run falcon-fund -- estimate [--day YYYY-MM-DD] [--also <file store dir>]   the next day's model spend from a real day's stories and measured runs (read-only, no model)
 *   pnpm --filter @falcon/engine run falcon-fund -- import-files         copies the local file store (.falcon-fund) into the Postgres tables and checks the counts (no model)
 *   pnpm --filter @falcon/engine run falcon-fund -- ready                prints ready=1 when the fund tables exist in Postgres (no other output)
 *
 * Flags: --dry-run (mocked model, no API calls; writes to <fund dir>/dry-run),
 * --store auto|file|pg (auto: Postgres when the fund tables exist, else the
 * local folder FALCON_FUND_DIR or <repo>/.falcon-fund), --cap <usd> (daily
 * model spend cap, default FALCON_FUND_DAILY_CAP_USD or 15).
 *
 * Data reads are read-only (Supabase via DATABASE_URL); quotes come from
 * Yahoo Finance in batched requests (no Finnhub). Secrets come from the
 * environment or apps/web/.env.local and are never printed.
 */

import path from "node:path";
import { env } from "../env.ts";
import { ACTIVE_SECTORS, DEFAULT_CAPITAL, DEFAULT_DAILY_CAP_USD } from "../fund/config.ts";
import { spentOn, type FundCtx } from "../fund/context.ts";
import { pgFundData } from "../fund/data.ts";
import { committeeStep } from "../fund/desk-close.ts";
import { defaultFundDir, fileStore } from "../fund/file-store.ts";
import { anthropicModel, mockModel } from "../fund/llm.ts";
import { quoteRequests } from "../fund/market.ts";
import { runDay, runSlot, tick, wake } from "../fund/orchestrator.ts";
import { auditFills } from "../fund/desk-trade.ts";
import { analystStories, planAnalysts, retestIdea, sincePriorClose } from "../fund/desk-morning.ts";
import { activeAnalysts, estimateDay, estimateTable, fitAnalystTokens, wakeBuckets } from "../fund/estimate.ts";
import { snapshot } from "../fund/portfolio.ts";
import { sectorOfTicker } from "../fund/sectors.ts";
import { nyInstantMs } from "../study/abnormal.ts";
import type { AgentRun, FundDoc } from "../fund/types.ts";
import { ensureInception } from "../fund/portfolio.ts";
import { closeMinutes, marketStatus, nextSession, nextSlot, nyDay } from "../fund/schedule.ts";
import { copyStore, fundTablesReady, openStore, pgStore, type StoreChoice } from "../fund/store.ts";
import type { SlotId } from "../fund/types.ts";

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const args = (name: string) => process.argv.flatMap((a, i) => (a === `--${name}` && process.argv[i + 1] ? [process.argv[i + 1]!] : []));
const flag = (name: string) => process.argv.includes(`--${name}`);

const SLOT_IDS: SlotId[] = ["0800", "0830", "0900", "0915", "0930", "1600", "weekly"];

async function main() {
  const cmd = process.argv.slice(2).find((a) => !a.startsWith("--") && a !== "--") ?? "";
  if (cmd === "ready") {
    const url = env("DATABASE_URL");
    console.log(`ready=${url && (await fundTablesReady(url)) ? 1 : 0}`);
    return;
  }
  if (cmd === "import-files") {
    const url = env("DATABASE_URL");
    if (!url) throw new Error("DATABASE_URL is not set (environment or apps/web/.env.local)");
    if (!(await fundTablesReady(url))) throw new Error("the fund's tables are missing: apply 20261222_falcon_fund.sql first");
    const from = fileStore(arg("dir") ?? defaultFundDir());
    const to = pgStore(url);
    try {
      const counts = await copyStore(from, to);
      for (const [k, v] of Object.entries(counts)) console.log(`${k}: file ${v.from}, postgres ${v.to}${v.from === v.to ? "" : "  MISMATCH"}`);
      if (Object.values(counts).some((v) => v.from !== v.to)) process.exitCode = 1;
    } finally {
      await from.close();
      await to.close();
    }
    return;
  }
  if (!["tick", "run", "day", "wake", "inception", "status", "audit", "retest", "estimate"].includes(cmd)) {
    console.log("usage: falcon-fund tick | run --slot <0800|0830|0900|0915|0930|1600|weekly> | day [--close] [--weekly] | wake [--story <id>] [--force] | inception | status | audit | retest --idea <id> --why <text> | estimate [--day <YYYY-MM-DD>] [--also <dir>] | import-files [--dir <path>] | ready   [--dry-run] [--store auto|file|pg] [--cap <usd>]");
    process.exitCode = cmd ? 1 : 0;
    return;
  }
  const dryRun = flag("dry-run");
  const databaseUrl = env("DATABASE_URL");
  if (!databaseUrl) throw new Error("DATABASE_URL is not set (environment or apps/web/.env.local)");
  const choice = (arg("store") ?? "auto") as StoreChoice;
  if (!["auto", "file", "pg"].includes(choice)) throw new Error("--store is auto, file or pg");
  if (dryRun && choice === "pg") throw new Error("--dry-run never writes to Postgres; use the file store");
  const store = dryRun ? fileStore(path.join(defaultFundDir(), "dry-run")) : await openStore(choice, databaseUrl);
  const capUsd = Number(arg("cap") ?? env("FALCON_FUND_DAILY_CAP_USD") ?? DEFAULT_DAILY_CAP_USD);
  if (!Number.isFinite(capUsd) || capUsd < 0) throw new Error("the daily cap must be a number of dollars");
  let model = mockModel();
  if (!dryRun && cmd !== "status" && cmd !== "audit" && cmd !== "estimate") {
    const key = env("ANTHROPIC_API_KEY");
    if (!key) throw new Error("ANTHROPIC_API_KEY is not set (or pass --dry-run)");
    model = anthropicModel(key);
  }
  const data = pgFundData(databaseUrl);
  const ctx: FundCtx = { store, data, model, now: () => new Date(), capUsd, log: (l) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${l}`), capital: Number(env("FALCON_FUND_CAPITAL") ?? DEFAULT_CAPITAL) };
  console.log(`Falcon Fund: ${cmd}${dryRun ? " (dry run, mocked model)" : ""}; store ${store.kind} (${store.where}); cap $${capUsd.toFixed(2)} a day`);
  const day = nyDay(Date.now());
  const before = await spentOn(store, day);
  try {
    if (cmd === "tick") {
      const r = await tick(ctx, { skipWake: flag("skip-wake") });
      console.log(`ran ${r.slots.length} slot${r.slots.length === 1 ? "" : "s"}${r.slots.map((s) => ` ${s.slot}:${s.status}`).join("")}; wake ${r.wake ? `${r.wake.status} (${r.wake.reason})` : "none"}`);
    } else if (cmd === "run") {
      const slot = arg("slot") as SlotId | undefined;
      if (!slot || !SLOT_IDS.includes(slot)) throw new Error(`--slot is one of ${SLOT_IDS.join(", ")}`);
      const r = await runSlot(ctx, slot, { manual: true });
      console.log(`slot ${slot}: ${r.status}${r.note ? ` (${r.note})` : ""}`);
    } else if (cmd === "day") {
      const recs = await runDay(ctx, { includeClose: flag("close"), includeWeekly: flag("weekly") });
      for (const r of recs) console.log(`slot ${r.slot}: ${r.status}${r.note ? ` (${r.note})` : ""}`);
    } else if (cmd === "wake") {
      const ids = args("story");
      const w = await wake(ctx, { storyIds: ids.length ? ids : undefined, force: flag("force") || ids.length > 0 });
      console.log(w ? `wake ${w.id}: ${w.status}, routed to ${w.routedTo.join(", ")} (${w.reason})` : "no wake");
    } else if (cmd === "retest") {
      const id = arg("idea");
      const why = arg("why");
      if (!id || !why) throw new Error("retest needs --idea <doc id> and --why <reason>");
      const r = await retestIdea(ctx, id, why);
      console.log(`idea ${r.idea.id}: sector ETF now ${String(r.idea.body.sectorEtf)}; superseded ${r.old.map((d) => d.id).join(", ") || "nothing"}; new report ${r.report ? `${r.report.id} (${r.report.title})` : "none"}`);
    } else if (cmd === "audit") {
      const flags = await auditFills(ctx, { kind: "manual", note: "audit of past fills" });
      console.log(flags.length ? flags.map((d) => `${d.id}: ${d.title}`).join("\n") : "no fill needs a flag");
    } else if (cmd === "inception") {
      await ensureInception(ctx);
      const doc = await committeeStep(ctx, { kind: "manual", note: "inception meeting" });
      console.log(doc ? `committee: ${doc.title}` : "committee did not run");
    } else if (cmd === "estimate") {
      await printEstimate(ctx, arg("day") ?? day, arg("also"));
    } else if (cmd === "status") {
      const st = await store.state();
      const m = marketStatus(Date.now());
      const n = nextSlot(Date.now());
      const slots = (await store.list("slots", { from: day, to: day })).map((s) => `${s.slot}:${s.status}`);
      console.log(JSON.stringify({ inceptionDay: st.inceptionDay, capital: st.capital, limitsSetBy: st.limits?.setBy ?? null, market: m.state, nextSlot: `${n.day} ${n.slot}`, slotsToday: slots, spentToday: Number((await spentOn(store, day)).toFixed(4)) }, null, 2));
    }
  } finally {
    const after = await spentOn(store, day);
    console.log(`model spend this command $${(after - before).toFixed(4)}; today $${after.toFixed(4)}; quote requests ${quoteRequests}`);
    await data.close();
    await store.close();
  }
}

const EARNINGS = new Set(["earnings_result", "guidance_change"]);

/** When a story published at `ms` is labeled with a current classifier: its next run (news-classify.yml, minutes 7, 22, 37 and 52). Pure. */
function classifiedByMs(ms: number): number {
  const minute = Math.ceil(ms / 60_000) * 60_000;
  const m = new Date(minute).getUTCMinutes();
  const next = [7, 22, 37, 52, 67].find((x) => x >= m)!;
  return minute + (next - m) * 60_000;
}

/**
 * The next day's model spend from a real day: the stories published since
 * the prior close up to 08:30 (the morning pool) and those published during
 * the session, by sector, and that day's measured runs (`--also` adds the
 * research runs and ideas of a trial file store, such as the split test).
 * Labels are counted as of now and session stories are timed by when a
 * classifier that keeps up would label them, so a day when labeling ran late
 * (2026-12-17: nothing labeled before 09:00) still measures the news volume.
 * Read-only.
 */
async function printEstimate(ctx: FundCtx, day: string, alsoDir: string | undefined) {
  const at0830 = new Date(nyInstantMs(day, 8 * 60 + 30)).toISOString();
  const orders = nyInstantMs(day, 9 * 60 + 31);
  const close = nyInstantMs(day, Math.min(16 * 60, closeMinutes(day)));
  const end = Math.min(Date.now(), close);
  const snap = await snapshot(ctx, at0830, null);
  const held = snap.positions.map((p) => p.ticker);
  const docs = await ctx.store.list("docs", { from: day, to: day });
  const openIdeas = docs.filter((d) => d.kind === "idea" && d.body.status === "open").map((d) => String(d.body.ticker));
  const watched = new Set([...held, ...openIdeas]);
  const nowIso = new Date().toISOString();
  const { stories: pool } = await analystStories(ctx, sincePriorClose(day), at0830, held, snap.limits.minPrice, nowIso);
  const earnings = (await ctx.data.earnings(day, nextSession(day), at0830)).filter((e) => watched.has(e.ticker)).map((e) => e.ticker);
  const plan = planAnalysts({ stories: pool, held, earnings, wake: false, sectorOf: sectorOfTicker });
  // Session stories that would wake an analyst: high impact, or mid impact earnings on watched names; not in the morning pool.
  const seen = new Set(pool.map((s) => s.id));
  const session = (await ctx.data.stories({ from: at0830, to: new Date(end).toISOString(), asOf: nowIso, impacts: ["high", "mid"] })).filter(
    (s) => s.ticker && s.eventType !== "macro" && !seen.has(s.id) && Date.parse(s.publishedAt) > Date.parse(at0830) && (s.impact === "high" || (watched.has(s.ticker) && EARNINGS.has(s.eventType))),
  );
  const analysts = activeAnalysts(ACTIVE_SECTORS).map((agent) => {
    const p = plan.run.find((x) => x.agent.id === agent.id);
    const mine = session.filter((s) => agent.coverage?.includes(sectorOfTicker(s.ticker!) ?? ""));
    return { agent, morningStories: p?.stories.length ?? 0, morningRuns: Boolean(p), wakes: wakeBuckets(mine.map((s) => classifiedByMs(Date.parse(s.publishedAt))), orders, close) };
  });
  const measured = (await ctx.store.list("runs", { from: day, to: day })).filter((r) => r.model && !r.dryRun && r.status !== "skipped");
  let research: AgentRun[] = measured.filter((r) => r.department === "research");
  let ideaDocs: FundDoc[] = docs.filter((d) => d.kind === "idea");
  if (alsoDir) {
    const extra = fileStore(alsoDir);
    research = research.concat((await extra.list("runs", { from: day, to: day })).filter((r) => r.department === "research" && r.model && r.status === "ok"));
    ideaDocs = ideaDocs.concat((await extra.list("docs", { from: day, to: day })).filter((d) => d.kind === "idea"));
    await extra.close();
  }
  const fit = fitAnalystTokens(research.map((r) => ({ stories: r.inputs.filter((i) => i.kind === "story").length, attempts: r.attempts, usage: r.usage })));
  const rate = (wake: boolean) => {
    const runs = research.filter((r) => (r.trigger.kind === "wake") === wake);
    const ideas = ideaDocs.filter((d) => runs.some((r) => r.id === d.runId)).length;
    return runs.length ? ideas / runs.length : 0;
  };
  const pm = measured.filter((r) => r.department === "pm");
  const proposeRate = pm.length ? pm.filter((r) => docs.some((d) => d.kind === "proposal" && d.runId === r.id)).length / pm.length : 0;
  const seenMs = end - orders;
  const wakeScale = seenMs > 0 && end < close ? (close - orders) / seenMs : 1;
  const e = estimateDay({ capUsd: ctx.capUsd, analysts, fit, ideaRate: { morning: rate(false), wake: rate(true) }, proposeRate, runs: measured, wakeScale });
  console.log(`Estimate from ${day}: ${pool.length} stories in the 08:30 pool, ${session.length} session stories that would wake an analyst (any sector), published up to ${new Date(end).toISOString()}.`);
  console.log(`Active sectors: ${ACTIVE_SECTORS.join(", ")}. Not covered: ${plan.notCovered.map((n) => `${n.sector} (${n.tickers.length} name${n.tickers.length === 1 ? "" : "s"})`).join(", ") || "none"}.`);
  console.log(`Analyst tokens per attempt: ${Math.round(fit.base)} + ${Math.round(fit.perStory)} per story in, ${Math.round(fit.out)} out; ${fit.attempts.toFixed(2)} attempts a run; ${fit.samples} measured runs. Ideas per run: morning ${rate(false).toFixed(2)}, wake ${rate(true).toFixed(2)}. PM runs that proposed: ${(proposeRate * 100).toFixed(0)}%.`);
  console.log(estimateTable(e));
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
