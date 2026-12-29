/** ONLY FOR TESTS and scripts/replay-emails.ts: an empty database in memory with the web app's tables and invented people. */

import { PGlite } from "@electric-sql/pglite";
import { serialDb } from "../src/db.ts";
import { MIGRATIONS, migration } from "./helpers.ts";

export const NAME = "20261230150000_demo_emails";
export const BEFORE = ["20261229200000_demo_workflows", "20261229210000_account_terms", "20261230120000_demo_follows", "20261230140000_demo_decisions"];
export const TERMS = "2026-12-30";
export const [A, B] = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"];

/** What every Supabase project has. Only as much of it as the tables use. */
const SUPABASE = `
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth; create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth, public to anon, authenticated, service_role;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
  insert into auth.users values ('${A}', 'Ann@Example.com', now()), ('${B}', 'ben@example.com', now());`;

export async function emailDatabase(names = [...MIGRATIONS, ...BEFORE, NAME]) {
  const pg = new PGlite();
  await pg.exec(SUPABASE);
  for (const m of names) await pg.exec(migration(m));
  /** One statement as the data API runs it for this person. Null is a visitor without an account. */
  const as = async (who: string | null, sql: string, params: unknown[] = []): Promise<any[]> =>
    pg.transaction(async (tx) => {
      await tx.exec(`set local role ${who ? "authenticated" : "anon"}`);
      await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [who ?? ""]);
      return (await tx.query(sql, params)).rows as any[];
    });
  const owner = async (sql: string, params: unknown[] = []) => (await pg.query(sql, params)).rows as any[];
  /** The jobs' own role. */
  const db = serialDb(
    async (sql, params) =>
      pg.transaction(async (tx) => {
        await tx.exec("set local role falcon_jobs");
        return (await tx.query(sql, params as any[])).rows as any[];
      }),
    async () => undefined,
  );
  return { pg, as, owner, db };
}
export type EmailDb = Awaited<ReturnType<typeof emailDatabase>>;
