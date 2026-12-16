/**
 * News processing: what the API route does with the store (POST and GET
 * /api/news/process), kept apart from the route so the Netlify background
 * function and tests share it.
 *
 *   startProcessing   resolve the clicked row to its story, return the live
 *                     attempt when there is one, else check the daily cap,
 *                     claim the story (the lock) and start the worker
 *   readProcessing    GET for one story; with `open` (a member opening the
 *                     story's card), a mid impact story never processed is
 *                     claimed and started on demand (high impact ones are
 *                     processed automatically, auto.ts), under the same lock
 *                     and daily cap as a click, so every later viewer reads
 *                     the one stored result
 *   openForMember     POST /api/news/process/open, a signed-in member
 *                     opening a story's analysis: the stored attempt when
 *                     there is one (free, for everyone), else a mid impact
 *                     story is claimed for the member and started, within
 *                     USER_DAILY_OPENS a member and the members' own daily
 *                     cap (userDailyCap), apart from the admin's
 *   viewOf            the attempt as the client sees it, with stale attempts
 *                     (a worker that died, a start that never arrived)
 *                     failed or re-kicked first, and scored claim outcomes
 *
 * Workers: in production the Netlify background function
 * netlify/functions/news-process-background.mts (up to 15 minutes, invoked
 * with the attempt id; it only runs a row that is still pending, so a stray
 * or repeated call does nothing). Under `next dev` the dev server runs the
 * attempt in its own process.
 */

import type pg from "pg";
import { isMissing, resolveKeys, storyIdsFor, type SubjectRef } from "./keys.ts";
import type { MemberLimits, ProcessRow, ProcessStore } from "./store.ts";
import { PROCESS_MODEL, PROCESS_PROMPT_VERSION, resultProblems, type Claim, type ClaimOutcome, type ProcessStatus, type ProcessView } from "./types.ts";
import type { ClaimRepeat } from "./repeats.ts";

/** Default dollars of the admin's processing (clicks and card opens) in any 24 hours (NEWS_PROCESS_DAILY_CAP_USD overrides). */
export const DAILY_CAP_USD = 10;
/** Default dollars of runs started by members' opens in any 24 hours, apart from the admin's cap (NEWS_PROCESS_USER_DAILY_CAP_USD overrides). */
export const USER_DAILY_CAP_USD = 5;
/** Runs one member's opens may start in any 24 hours (opening a story already analyzed is free and not counted). */
export const USER_DAILY_OPENS = 10;
/** Dollars set aside per member run still in flight when checking the members' cap (a mid analysis averages about $0.06). */
export const USER_RESERVE_USD = 0.1;

export const USER_LIMIT_TEXT = `You have started ${USER_DAILY_OPENS} new analyses in the last 24 hours, the daily limit. Stories already analyzed still open.`;
export const USER_CAP_TEXT = "New analyses are paused for today. Stories already analyzed still open.";
export const USER_UNAVAILABLE_TEXT = "Analyses are not available right now. Try again later.";
/** A running attempt older than this lost its worker (the background function stops at 15 minutes). */
export const RUNNING_STALE_MS = 16 * 60_000;
/** The development file store's runs live in the dev server's process, which a restart ends: a shorter wait. */
export const RUNNING_STALE_DEV_MS = 3 * 60_000;
/** A pending attempt this old never started: kick the worker again. */
export const PENDING_KICK_MS = 45_000;
/** A pending attempt this old is given up. */
export const PENDING_STALE_MS = 10 * 60_000;

export type Dispatch = (id: string) => Promise<void>;

/** The worker starter for this server: in process under `next dev`, else the Netlify background function at `origin`. */
export function dispatcher(store: ProcessStore, pool: pg.Pool, origin: string): Dispatch {
  if (process.env.NODE_ENV === "development") {
    return async (id) => {
      // Loaded only here: the analysis code (and the graph it reads) stays out of the production route.
      const { processAttempt } = await import("./run.ts");
      void processAttempt(store, id, { pool, log: (l) => console.log(l) });
    };
  }
  return async (id) => {
    const base = process.env.NEWS_PROCESS_FUNCTION_ORIGIN || origin;
    const res = await fetch(`${base}/.netlify/functions/news-process-background`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id }) });
    if (res.status !== 202 && !res.ok) throw new Error(`the background function answered HTTP ${res.status}`);
  };
}

export function dailyCap(): number {
  const v = Number(process.env.NEWS_PROCESS_DAILY_CAP_USD);
  return Number.isFinite(v) && v > 0 ? v : DAILY_CAP_USD;
}

export function userDailyCap(): number {
  const v = Number(process.env.NEWS_PROCESS_USER_DAILY_CAP_USD);
  return Number.isFinite(v) && v > 0 ? v : USER_DAILY_CAP_USD;
}

export const memberLimits = (): MemberLimits => ({ perUser: USER_DAILY_OPENS, capUsd: userDailyCap(), reserveUsd: USER_RESERVE_USD });

/** Fails or re-kicks an attempt that stopped moving; returns the row as it now stands. */
export async function settleStale(store: ProcessStore, row: ProcessRow, dispatch: Dispatch | null, nowMs = Date.now()): Promise<ProcessRow> {
  const stale = store.kind === "file" ? RUNNING_STALE_DEV_MS : RUNNING_STALE_MS;
  if (row.status === "running" && row.startedAt && nowMs - Date.parse(row.startedAt) > stale) {
    await store.fail(row.id, "the worker stopped before finishing (timed out)", null, {});
    return { ...row, status: "failed", error: "the worker stopped before finishing (timed out)" };
  }
  if (row.status === "pending") {
    const age = nowMs - Date.parse(row.createdAt);
    if (age > PENDING_STALE_MS) {
      await store.fail(row.id, "the worker never started", null, {});
      return { ...row, status: "failed", error: "the worker never started" };
    }
    if (age > PENDING_KICK_MS && dispatch) await dispatch(row.id).catch(() => undefined);
  }
  return row;
}

/**
 * The client's view of an attempt: claims carry their scored outcomes once
 * there are any, and `repeat` (repeats.ts): how many stories made the same
 * claim for the same link and event, so the card shows "7 stories" once
 * instead of the same claim seven times.
 */
export async function viewOf(store: ProcessStore, storyId: string, row: ProcessRow | null): Promise<ProcessView> {
  if (!row) return { storyId, status: "none", attempt: 0, createdAt: null, finishedAt: null, error: null, result: null };
  let result = row.status === "done" ? row.result : null;
  if (result && resultProblems(result).length) result = null;
  if (result) {
    const [outcomes, repeats] = await Promise.all([store.outcomes(row.id).catch(() => new Map<string, ClaimOutcome>()), store.repeats(row.id).catch(() => new Map<string, ClaimRepeat>())]);
    if (outcomes.size || repeats.size) result = { ...result, claims: result.claims.map((c): Claim & { repeat?: ClaimRepeat | null } => ({ ...c, ...(outcomes.size ? { outcome: outcomes.get(c.ticker) ?? null } : {}), repeat: repeats.get(c.ticker) ?? null })) };
  }
  return { storyId: row.storyId, status: row.status, attempt: row.attempt, createdAt: row.createdAt, finishedAt: row.finishedAt, error: row.status === "failed" ? row.error : null, result };
}

export type StartOutcome = { ok: true; view: ProcessView; started: boolean } | { ok: false; status: 404 | 429 | 503; error: string };

/** POST: the live attempt, or a new one (a first run, or a retry after a failed one). */
export async function startProcessing(pool: pg.Pool, store: ProcessStore, ref: SubjectRef, userId: string | null, dispatch: Dispatch): Promise<StartOutcome> {
  const keys = await resolveKeys(pool, ref);
  if (!keys) return { ok: false, status: 404, error: "No such story." };
  const existing = await store.find(keys.storyId, keys.sourceKey);
  if (existing && existing.status !== "failed") {
    const row = await settleStale(store, existing, dispatch);
    if (row.status !== "failed") return { ok: true, view: await viewOf(store, keys.storyId, row), started: false };
  }
  const table = keys.kind === "filing" ? "news_filings" : "news_items";
  const { rows } = await pool.query(`select 1 from public.${table} where id = $1 union all select 1 from public.news_stories where id = $2 limit 1`, [keys.sourceId, keys.storyId]).catch(async () => pool.query(`select 1 from public.${table} where id = $1`, [keys.sourceId]));
  if (!rows.length) return { ok: false, status: 404, error: "That row is no longer stored." };
  const spent = await store.spentLast24h("manual", "admin");
  if (spent >= dailyCap()) return { ok: false, status: 429, error: `Processing is paused: the daily spending cap ($${dailyCap().toFixed(2)}) is reached. Try again later.` };
  const { row, created } = await store.claim({ storyId: keys.storyId, sourceKey: keys.sourceKey, userId, model: PROCESS_MODEL, promptVersion: PROCESS_PROMPT_VERSION });
  if (created) {
    try {
      await dispatch(row.id);
    } catch (err) {
      // The row stays pending; a later poll kicks it again or gives it up.
      console.error("[news-process] dispatch failed", err instanceof Error ? err.message : String(err));
    }
  }
  return { ok: true, view: await viewOf(store, keys.storyId, row), started: created };
}

/** Impacts processed on demand when a story is opened (high impact is processed automatically). */
export const ON_DEMAND_IMPACTS: readonly string[] = ["mid"];

/** The newest ok classification's impact of a story, or null. */
export async function storyImpact(pool: Pick<pg.Pool, "query">, storyId: string): Promise<string | null> {
  try {
    const { rows } = await pool.query<{ impact: string | null }>(`select impact from public.news_classifications where story_id = $1 and status = 'ok' order by created_at desc limit 1`, [storyId]);
    return rows[0]?.impact ?? null;
  } catch (err) {
    if (isMissing(err)) return null;
    throw err;
  }
}

/**
 * GET for one story. With `open` and no attempt at all (a failed one is
 * retried by a click, never by opening), a mid impact story is claimed and
 * started: the claim is the lock, so two members opening it at once start
 * one run and both poll it. Over the daily cap nothing starts. This is the
 * admin's card (requested_by stays null), on the admin's cap.
 */
export async function readProcessing(pool: pg.Pool, store: ProcessStore, ref: SubjectRef, dispatch: Dispatch | null, opts: { open?: boolean; userId?: string | null } = {}): Promise<ProcessView | null> {
  const keys = await resolveKeys(pool, ref);
  if (!keys) return null;
  const found = await store.find(keys.storyId, keys.sourceKey);
  if (!found && opts.open && dispatch && ON_DEMAND_IMPACTS.includes((await storyImpact(pool, keys.storyId)) ?? "") && (await store.spentLast24h("manual", "admin")) < dailyCap()) {
    const { row, created } = await store.claim({ storyId: keys.storyId, sourceKey: keys.sourceKey, userId: opts.userId ?? null, model: PROCESS_MODEL, promptVersion: PROCESS_PROMPT_VERSION });
    if (created) {
      try {
        await dispatch(row.id);
      } catch (err) {
        // The row stays pending; a later poll kicks it again or gives it up.
        console.error("[news-process] dispatch failed", err instanceof Error ? err.message : String(err));
      }
    }
    return viewOf(store, keys.storyId, row);
  }
  const row = found ? await settleStale(store, found, dispatch) : null;
  return viewOf(store, keys.storyId, row);
}

export type MemberOpenOutcome = { ok: true; view: ProcessView; started: boolean } | { ok: false; status: 404 | 429; error: string; refused?: "user_limit" | "cap" };

/**
 * A signed-in member opening a story's analysis (POST /api/news/process/open).
 * Any stored attempt is returned as it is (done, running, pending or failed:
 * a failure is never retried from here), so each story runs at most once and
 * every member reads that one result. With no attempt, a mid impact story is
 * claimed for the member (requested_by) and started, unless the member has
 * started USER_DAILY_OPENS runs in the last 24 hours or the members' runs
 * reached userDailyCap (both counted from news_processing, under one lock:
 * store.claimForMember). `peek` (polling, the follow-up's original) only
 * reads. Other impacts are never started here (high runs in the auto job).
 * A store that cannot count throws; the route then refuses.
 */
export async function openForMember(pool: pg.Pool, store: ProcessStore, ref: SubjectRef, userId: string, dispatch: Dispatch, opts: { peek?: boolean } = {}): Promise<MemberOpenOutcome> {
  const keys = await resolveKeys(pool, ref);
  if (!keys) return { ok: false, status: 404, error: "No such story." };
  const found = await store.find(keys.storyId, keys.sourceKey);
  if (found) return { ok: true, view: await viewOf(store, keys.storyId, await settleStale(store, found, dispatch)), started: false };
  if (opts.peek || !ON_DEMAND_IMPACTS.includes((await storyImpact(pool, keys.storyId)) ?? "")) return { ok: true, view: await viewOf(store, keys.storyId, null), started: false };
  const out = await store.claimForMember({ storyId: keys.storyId, sourceKey: keys.sourceKey, userId, model: PROCESS_MODEL, promptVersion: PROCESS_PROMPT_VERSION }, memberLimits());
  if ("refused" in out) {
    console.log(`[news-process-open] refused (${out.refused}): opens=${out.usage.opens} members_spent=$${out.usage.spentUsd.toFixed(2)} in_flight=${out.usage.inFlight} cap=$${userDailyCap().toFixed(2)}`);
    return { ok: false, status: 429, error: out.refused === "user_limit" ? USER_LIMIT_TEXT : USER_CAP_TEXT, refused: out.refused };
  }
  if (out.created) {
    try {
      await dispatch(out.row.id);
    } catch (err) {
      // The row stays pending; a later poll kicks it again or gives it up.
      console.error("[news-process-open] dispatch failed", err instanceof Error ? err.message : String(err));
    }
  }
  return { ok: true, view: await viewOf(store, keys.storyId, out.row), started: out.created };
}

/** GET for a page of rows: status per "news:<id>" / "filing:<id>" key. */
export async function readStatuses(pool: pg.Pool, store: ProcessStore, rows: { kind: "news" | "filing"; id: number }[]): Promise<Record<string, ProcessStatus>> {
  const storyIds = await storyIdsFor(pool, rows);
  const keys = rows.map((r) => `${r.kind === "filing" ? "news_filings" : "news_items"}:${r.id}`);
  const found = await store.statuses(keys, storyIds);
  const out: Record<string, ProcessStatus> = {};
  rows.forEach((r, i) => {
    const s = found.get(keys[i]!);
    if (s) out[`${r.kind}:${r.id}`] = s;
  });
  return out;
}
