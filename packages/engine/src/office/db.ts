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

/**
 * The URL a serverless function should use: Supabase's transaction pooler
 * (port 6543) in place of the session pooler (5432) on the same host. The
 * session pooler allows 15 clients in all, and every warm function instance
 * holds its own; the transaction pooler shares server connections between
 * statements. The office needs nothing a session keeps: the queue functions
 * are one statement each (advisory locks are transaction locks, the claim's
 * FOR UPDATE SKIP LOCKED sits inside its statement), pg sends unnamed
 * statements only, and the fund data's read-only reads open their own
 * transaction. Any other URL (direct, local, already 6543) is returned as
 * it is; OFFICE_DB_SESSION=1 keeps the session pooler. Pure.
 */
export function serverlessDbUrl(url: string, env: Record<string, string | undefined> = process.env): string {
  if (env.OFFICE_DB_SESSION === "1") return url;
  try {
    const u = new URL(url);
    if (!/\.pooler\.supabase\.com$/i.test(u.hostname) || u.port !== "5432") return url;
    u.port = "6543";
    return u.toString();
  } catch {
    return url;
  }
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
