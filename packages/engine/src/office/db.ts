/**
 * The office's database handle: anything with pg's `query` (a pg.Pool, a
 * pg.Client, or a fake in tests). The website and the engine both connect
 * with DATABASE_URL (the Supabase pooler) as the service role's owner, so
 * one code path serves the interim runner (a Netlify function) and the
 * long-running worker. Atomic queue moves are SQL functions
 * (office_job_*), so a single statement does each.
 */

import pg from "pg";

export type Db = {
  query<R extends Record<string, unknown> = Record<string, unknown>>(text: string, values?: unknown[]): Promise<{ rows: R[] }>;
};

/** A small pool for DATABASE_URL (SSL unless local), as the rest of the repo opens it. */
export function openOfficeDb(databaseUrl: string, max = 3): pg.Pool {
  const local = /@(localhost|127\.0\.0\.1)(:|\/)/.test(databaseUrl);
  return new pg.Pool({ connectionString: databaseUrl, ssl: local ? false : { rejectUnauthorized: false }, max, idleTimeoutMillis: 10_000, connectionTimeoutMillis: 5_000 });
}

/** Calls one of the migration's `fn(p jsonb) returns jsonb` functions. */
export async function callFn<T>(db: Db, fn: string, p: Record<string, unknown>): Promise<T | null> {
  if (!/^office_[a-z_]+$/.test(fn)) throw new Error(`not an office function: ${fn}`);
  const r = await db.query<{ r: T | null }>(`select public.${fn}($1::jsonb) as r`, [JSON.stringify(p)]);
  return r.rows[0]?.r ?? null;
}

/** Whether the office's tables exist (read only). */
export const OFFICE_READY_SQL = "select to_regclass('public.office_docs') is not null and to_regclass('public.office_jobs') is not null and to_regclass('public.feed_items') is not null as ready";

export async function officeReady(db: Db): Promise<boolean> {
  const r = await db.query<{ ready: boolean }>(OFFICE_READY_SQL);
  return r.rows[0]?.ready === true;
}
