/**
 * The fund's clock: which slot runs when, the wake-up on news, and the order
 * departments hand work to each other. `tick` is what the scheduled workflow
 * calls every few minutes: it runs the slots that are due (New York time,
 * DST and holidays from the NYSE calendar) and checks for stories that wake
 * the desk.
 */

import { ACTIVE_SECTORS, MAX_WAKE_STORIES, sectorActive, WAKE_HOURS } from "./config.ts";
import { newId, sendMessage, type FundCtx } from "./context.ts";
import { committeeStep, irStep, opsStep } from "./desk-close.ts";
import { dataStep, macroStep, quantStep, researchStep, STARTS_LATER } from "./desk-morning.ts";
import { auditFills, complianceStep, pmStep, riskStep, tradingStep } from "./desk-trade.ts";
import { ensureInception, snapshot } from "./portfolio.ts";
import { dueSlots, inWakeHours, marketStatus, nyDay, slotInstantMs, SLOTS } from "./schedule.ts";
import type { StoryRow } from "./data.ts";
import { analystFor, type DepartmentId } from "./roster.ts";
import { sectorOfTicker } from "./sectors.ts";
import { addDays } from "../study/abnormal.ts";
import type { SlotId, SlotRecord, Trigger, Wake } from "./types.ts";

const slotKey = (day: string, slot: SlotId) => `${day}|${slot}`;

async function runIdsSince(ctx: FundCtx, day: string, since: string): Promise<string[]> {
  return (await ctx.store.list("runs", { from: day, to: day })).filter((r) => r.startedAt >= since).map((r) => r.id);
}

/** Runs one slot's departments in order and records it. */
export async function runSlot(ctx: FundCtx, slot: SlotId, opts: { lateMinutes?: number; manual?: boolean } = {}): Promise<SlotRecord> {
  const t0 = ctx.now().toISOString();
  const day = nyDay(Date.parse(t0));
  const trigger: Trigger = opts.manual ? { kind: "manual", note: `slot ${slot} run by hand` } : { kind: "schedule", slot };
  // Minutes after the scheduled time it actually started, by hand or not (the page shows the real time).
  const planned = slotInstantMs(slot, day);
  const late = planned === null ? 0 : Math.max(0, Math.round((Date.parse(t0) - planned) / 60_000));
  const rec: SlotRecord = { id: `slot_${day}_${slot}`, day, slot, status: "running", startedAt: t0, finishedAt: null, runIds: [], note: "", lateMinutes: opts.lateMinutes ?? late, manual: !!opts.manual };
  await ctx.store.put("slots", rec);
  ctx.log(`slot ${slot} (${day})${rec.lateMinutes ? `, ${rec.lateMinutes} min late` : ""}`);
  const notes: string[] = [];
  try {
    await ensureInception(ctx);
    if (slot === "0800") {
      const pack = await dataStep(ctx, trigger);
      await macroStep(ctx, trigger, pack);
    } else if (slot === "0830") {
      const r = await researchStep(ctx, trigger);
      notes.push(`${r.ideas.length} idea${r.ideas.length === 1 ? "" : "s"}`);
      const working = r.skipped.filter((x) => x.reason !== STARTS_LATER).length + r.ran.length;
      notes.push(`${r.ran.length} of ${working} active analysts ran`);
      rec.skippedAgents = r.skipped;
      if (r.uncovered.length) rec.uncovered = r.uncovered;
      if (r.notCovered.length) rec.notCovered = r.notCovered;
    } else if (slot === "0900") {
      const reps = await quantStep(ctx, trigger);
      notes.push(`${reps.length} test report${reps.length === 1 ? "" : "s"}`);
    } else if (slot === "0915") {
      const props = await pmStep(ctx, { trigger });
      const approved = await riskStep(ctx, trigger, props);
      const cleared = await complianceStep(ctx, trigger, approved);
      notes.push(`${props.length} proposed, ${approved.length} approved, ${cleared.length} cleared`);
    } else if (slot === "0930") {
      const trades = await tradingStep(ctx, trigger);
      notes.push(`${trades.length} fill${trades.length === 1 ? "" : "s"}`);
    } else if (slot === "1600") {
      const flags = await auditFills(ctx, trigger);
      const rep = await opsStep(ctx, trigger);
      notes.push(rep ? "fund valued" : "no valuation");
      if (flags.length) notes.push(`${flags.length} fill${flags.length === 1 ? "" : "s"} flagged by Compliance`);
    } else if (slot === "weekly") {
      await committeeStep(ctx, trigger);
      await irStep(ctx, trigger);
    }
    rec.status = "done";
  } catch (err) {
    rec.status = "failed";
    notes.push(err instanceof Error ? err.message : String(err));
    ctx.log(`slot ${slot} failed: ${err instanceof Error ? err.stack ?? err.message : String(err)}`);
  }
  rec.finishedAt = ctx.now().toISOString();
  rec.runIds = await runIdsSince(ctx, day, t0);
  rec.note = notes.join("; ");
  await ctx.store.put("slots", rec);
  return rec;
}

// ---------------------------------------------------------------- wake-ups

export type WakeRoute = {
  /** Stories worth waking for. */
  stories: StoryRow[];
  /** Of those, the ones on names the fund holds or has an open idea on. */
  watched: StoryRow[];
  routedTo: DepartmentId[];
  /** The sector analysts the stories go to (agent ids), by each story's sector. */
  analysts: string[];
  /** Stories that met the wake rules in sectors with no working analyst (not active yet, or no known sector): recorded, not read. */
  notCovered: { sector: string; tickers: string[]; storyIds: string[] }[];
  reason: string;
};

/** The label for stories whose ticker has no known sector. */
export const NO_SECTOR = "No known sector";

const EARNINGS = new Set(["earnings_result", "guidance_change"]);

/**
 * Who wakes for a set of new stories. Every high impact story with a ticker
 * goes to Research and the PM; mid impact earnings or guidance on a held or
 * watched name does too. Risk, Compliance and Trading are woken only if the
 * PM proposes a trade (decided later). Within Research, each story goes to
 * the analyst of its sector. Only sectors in `active` have a working
 * analyst: stories elsewhere wake nobody and are listed in `notCovered`. Pure
 * given `sectorOf`.
 */
export function routeWake(stories: readonly StoryRow[], watch: ReadonlySet<string>, alreadyWoken: ReadonlySet<string>, sectorOf: (ticker: string) => string | null = sectorOfTicker, active: readonly string[] = ACTIVE_SECTORS): WakeRoute {
  const fresh = stories.filter((s) => !alreadyWoken.has(s.id) && s.ticker && s.eventType !== "macro");
  const meets = fresh.filter((s) => s.impact === "high" || (s.impact === "mid" && watch.has(s.ticker!) && EARNINGS.has(s.eventType)));
  const picked = meets.filter((s) => sectorActive(sectorOf(s.ticker!), active) && analystFor(sectorOf(s.ticker!)));
  const bySector = new Map<string, { sector: string; tickers: string[]; storyIds: string[] }>();
  for (const s of meets.filter((x) => !picked.includes(x))) {
    const sector = sectorOf(s.ticker!) ?? NO_SECTOR;
    const v = bySector.get(sector) ?? { sector, tickers: [], storyIds: [] };
    if (!v.tickers.includes(s.ticker!)) v.tickers.push(s.ticker!);
    v.storyIds.push(s.id);
    bySector.set(sector, v);
  }
  const notCovered = [...bySector.values()];
  const outside = notCovered.reduce((n, x) => n + x.storyIds.length, 0);
  const outsideNote = outside ? `${outside} stor${outside === 1 ? "y" : "ies"} in sectors not covered yet` : "";
  const watched = picked.filter((s) => watch.has(s.ticker!));
  if (!picked.length) return { stories: [], watched: [], routedTo: [], analysts: [], notCovered, reason: outsideNote || (fresh.length ? "no story met the wake rules" : "no new stories") };
  const analysts = [...new Set(picked.map((s) => analystFor(sectorOf(s.ticker!))?.id).filter((x): x is string => Boolean(x)))];
  return {
    stories: picked,
    watched,
    routedTo: ["research", "pm"],
    analysts,
    notCovered,
    reason: `${picked.length} new stor${picked.length === 1 ? "y" : "ies"}${watched.length ? `, ${watched.length} on held or watched names` : ""}${outsideNote ? `; ${outsideNote}` : ""}`,
  };
}

/** Held tickers plus tickers with an open idea. */
export async function watchList(ctx: FundCtx, at: string): Promise<Set<string>> {
  const day = nyDay(Date.parse(at));
  const snap = await snapshot(ctx, at, null);
  const docs = await ctx.store.list("docs", { from: addDays(day, -10), to: day });
  return new Set([...snap.positions.map((p) => p.ticker), ...docs.filter((d) => d.kind === "idea" && d.body.status === "open").map((d) => String(d.body.ticker))]);
}

/**
 * Checks for wake stories and, inside wake hours, runs the wake chain:
 * Research triage, Quant on any new idea, PM on the new ideas and flagged
 * positions, then Risk, Compliance and Trading if anything is proposed.
 * `storyIds` forces specific stories (a simulated wake for testing).
 */
export async function wake(ctx: FundCtx, opts: { storyIds?: string[]; force?: boolean; hold?: boolean } = {}): Promise<Wake | null> {
  const t0 = ctx.now().toISOString();
  const day = nyDay(Date.parse(t0));
  const state = await ctx.store.state();
  const simulated = Boolean(opts.storyIds?.length);
  const watch = await watchList(ctx, t0);
  const recentWakes = await ctx.store.list("wakes", { from: addDays(day, -2), to: day });
  const woken = new Set(recentWakes.filter((w) => w.status === "done").flatMap((w) => w.storyIds));
  // Stories the morning scan already read do not wake anyone again.
  for (const r of await ctx.store.list("runs", { from: day, to: day })) if (r.department === "research") for (const i of r.inputs) if (i.kind === "story") woken.add(i.id);
  const stories = simulated ? await ctx.data.storiesById(opts.storyIds!, t0) : await ctx.data.wakeStories(state.lastWakeCursor, t0, MAX_WAKE_STORIES, [...watch]);
  const route = routeWake(stories, watch, simulated ? new Set() : woken);
  const cursor = stories.reduce((m, s) => (s.classifiedAt > m ? s.classifiedAt : m), state.lastWakeCursor ?? "");
  const notCovered = route.notCovered.map(({ sector, tickers }) => ({ sector, tickers }));
  if (!route.stories.length) {
    // Stories in sectors not covered yet wake nobody, but the day's record shows them (inside wake hours; outside them the morning scan records them).
    if (route.notCovered.length && (simulated || inWakeHours(Date.parse(t0), WAKE_HOURS))) {
      const ids = route.notCovered.flatMap((n) => n.storyIds);
      await ctx.store.put("wakes", { id: newId("wake", new Date(t0)), at: t0, day, storyIds: ids, heldStoryIds: [], routedTo: [], analysts: [], notCovered, status: "skipped", reason: `${route.reason}; no analyst works on them yet`, runIds: [], simulated });
    }
    if (!simulated && cursor) await ctx.store.setState({ lastWakeCursor: cursor });
    if (simulated) ctx.log(`wake: ${route.reason} (${stories.length} found of ${opts.storyIds!.length} asked)`);
    return null;
  }
  if (opts.hold && !simulated) return null; // wait for the morning process; the cursor stays so the next check reads them
  const w: Wake = { id: newId("wake", new Date(t0)), at: t0, day, storyIds: route.stories.map((s) => s.id), heldStoryIds: route.watched.map((s) => s.id), routedTo: route.routedTo, analysts: route.analysts, ...(notCovered.length ? { notCovered } : {}), status: "queued", reason: route.reason, runIds: [], simulated };
  if (!opts.force && !inWakeHours(Date.parse(t0), WAKE_HOURS)) {
    // Outside wake hours the stories wait for the morning scan, which reads everything since the prior close.
    w.status = "skipped";
    w.reason = `${route.reason}; outside wake hours, left for the morning process`;
    if (simulated) await ctx.store.put("wakes", w); // routine overnight checks leave no record, only the cursor
    if (!simulated) await ctx.store.setState({ lastWakeCursor: cursor });
    return w;
  }
  await ctx.store.put("wakes", w);
  if (!simulated) await ctx.store.setState({ lastWakeCursor: cursor });
  ctx.log(`wake ${w.id}: ${route.reason}`);
  await ensureInception(ctx);
  const trigger: Trigger = { kind: "wake", wakeId: w.id, storyIds: w.storyIds };
  for (const id of route.analysts) {
    const mine = route.stories.filter((s) => analystFor(sectorOfTicker(s.ticker!))?.id === id);
    await sendMessage(ctx, { from: "scheduler", to: id, kind: "alert", subject: "Wake-up: news in your sector", body: mine.slice(0, 6).map((s) => `${s.ticker}: ${s.headline}`).join(" | "), refs: mine.map((s) => s.id) });
  }
  const r = await researchStep(ctx, trigger, { wakeStories: route.stories });
  w.analysts = r.ran;
  const routed = new Set<DepartmentId>(["research"]);
  if (r.ideas.length) {
    await quantStep(ctx, trigger, r.ideas);
    routed.add("quant");
  }
  const flagged = r.flagged.filter((f) => f.action !== "hold");
  if (r.ideas.length || flagged.length) {
    routed.add("pm");
    const props = await pmStep(ctx, { trigger, wake: { ideas: r.ideas, flagged } });
    if (props.length) {
      routed.add("risk");
      const approved = await riskStep(ctx, trigger, props);
      if (approved.length) {
        routed.add("compliance");
        const cleared = await complianceStep(ctx, trigger, approved);
        if (cleared.length) {
          routed.add("trading");
          await tradingStep(ctx, trigger, cleared);
        }
      }
    }
  }
  w.routedTo = [...routed];
  w.status = "done";
  w.runIds = await runIdsSince(ctx, day, t0);
  await ctx.store.put("wakes", w);
  return w;
}

// ---------------------------------------------------------------- tick and day

/** The scheduled entry point: due slots in order, then the wake check (market hours only, after the morning slots). */
export async function tick(ctx: FundCtx, opts: { skipWake?: boolean } = {}): Promise<{ slots: SlotRecord[]; wake: Wake | null }> {
  const now = ctx.now().getTime();
  const day = nyDay(now);
  const recs = await ctx.store.list("slots", { from: addDays(day, -7), to: day });
  const done = new Set(recs.filter((r) => r.status === "done" || r.status === "skipped" || r.status === "failed").map((r) => slotKey(r.day, r.slot)));
  const { due, missed } = dueSlots(now, done);
  for (const m of missed) {
    await ctx.store.put("slots", { id: `slot_${m.day}_${m.slot}`, day: m.day, slot: m.slot, status: "skipped", startedAt: ctx.now().toISOString(), finishedAt: ctx.now().toISOString(), runIds: [], note: m.reason, lateMinutes: 0 });
  }
  const ran: SlotRecord[] = [];
  for (const d of due) ran.push(await runSlot(ctx, d.slot, { lateMinutes: d.lateMinutes }));
  // Orders the trader deferred are offered again every quarter hour while the market is open.
  if (marketStatus(now).state === "open" && !ran.some((r) => r.slot === "0930")) {
    const docs = await ctx.store.list("docs", { from: day, to: day });
    const waiting = docs.filter((d) => d.kind === "proposal" && d.body.status === "deferred");
    const lastTrade = (await ctx.store.list("runs", { from: day, to: day })).filter((r) => r.department === "trading").pop();
    if (waiting.length && (!lastTrade || now - Date.parse(lastTrade.startedAt) >= 15 * 60_000)) await tradingStep(ctx, { kind: "schedule", slot: "0930" });
  }
  let w: Wake | null = null;
  const morningDone = ["0930"].every((s) => done.has(slotKey(day, s as SlotId)) || ran.some((r) => r.slot === s && r.day === day));
  // During the session, wake-ups start once the morning orders are placed; outside wake hours stories are left for the next morning scan.
  if (!opts.skipWake) w = await wake(ctx, { hold: inWakeHours(now, WAKE_HOURS) && marketStatus(now).state !== "closed" && !morningDone });
  return { slots: ran, wake: w };
}

/** Runs every slot of today in order now, regardless of the clock (local seeding and testing). */
export async function runDay(ctx: FundCtx, opts: { includeClose?: boolean; includeWeekly?: boolean } = {}): Promise<SlotRecord[]> {
  const out: SlotRecord[] = [];
  for (const s of SLOTS) {
    if (s.id === "1600" && !opts.includeClose) continue;
    if (s.id === "weekly" && !opts.includeWeekly) continue;
    out.push(await runSlot(ctx, s.id, { manual: true }));
  }
  return out;
}
