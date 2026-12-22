/**
 * Falcon Duo's on/off switch (server only). Duo no longer runs: there is no
 * copy, no build and no trade. The member can still switch it on, pause it,
 * resume it and choose Not now on the Activate popup; the choice is kept on
 * their row in public.twin_books as before (enabled_at null: off; status
 * 'paused': paused; prompt_hidden_at: Not now), so nothing else reads it.
 * Always by the member's verified id from the route.
 */

import { officeDb } from "./server";

/** What Today needs about Falcon Duo: off, on or paused, and whether the Activate popup may show. `built` stays false (nothing is built). */
export type DuoView = { state: "off" | "on" | "paused"; prompt: boolean; built: false };

export type DuoAction = "start" | "pause" | "resume" | "later";

/** Days the Activate popup stays away after Not now. */
const PROMPT_QUIET_DAYS = 7;

type Row = { status: string; enabled_at: string | null; prompt_hidden_at: string | null };

async function readRow(userId: string): Promise<Row | null | undefined> {
  const db = officeDb();
  if (!db) return undefined;
  const r = await db.query<Row>(
    `select status, enabled_at::text as enabled_at, prompt_hidden_at::text as prompt_hidden_at from public.twin_books
      where user_id = $1 and status <> 'archived' order by created_at desc limit 1`,
    [userId],
  );
  return r.rows[0] ?? null;
}

function viewOf(row: Row | null, nowMs: number): DuoView {
  const state = !row || row.enabled_at === null ? "off" : row.status === "paused" ? "paused" : "on";
  const hidden = row?.prompt_hidden_at ? Date.parse(row.prompt_hidden_at) : null;
  const prompt = state === "off" && (hidden === null || nowMs - hidden >= PROMPT_QUIET_DAYS * 86_400_000);
  return { state, prompt, built: false };
}

/** The member's Falcon Duo as Today shows it. Null on a server without DATABASE_URL. */
export async function duoView(userId: string, nowMs = Date.now()): Promise<DuoView | null> {
  const row = await readRow(userId);
  return row === undefined ? null : viewOf(row, nowMs);
}

/** Keeps the member's choice, then their Falcon Duo as Today shows it. Null on a server without DATABASE_URL. */
export async function duoAction(userId: string, action: DuoAction, nowMs = Date.now()): Promise<{ view: DuoView; ok: boolean } | null> {
  const db = officeDb();
  if (!db) return null;
  // The member's row (all of its other columns have defaults), made on the first choice.
  await db.query(
    `insert into public.twin_books (user_id) select $1 where not exists (select 1 from public.twin_books where user_id = $1 and status <> 'archived')`,
    [userId],
  );
  const set =
    action === "start"
      ? "enabled_at = coalesce(enabled_at, now()), status = 'active'"
      : action === "pause"
        ? "status = 'paused'"
        : action === "resume"
          ? "status = 'active'"
          : "prompt_hidden_at = now()";
  const where = action === "pause" ? " and enabled_at is not null and status = 'active'" : action === "resume" ? " and status = 'paused'" : "";
  const r = await db.query(`update public.twin_books set ${set}, updated_at = now() where user_id = $1 and status <> 'archived'${where} returning id`, [userId]);
  const view = await duoView(userId, nowMs);
  return view ? { view, ok: action === "later" || r.rows.length > 0 } : null;
}
