/** An empty database in memory with the real migration, a fake Databento and a fake Discord. No network, no keys. */

import fs from "node:fs";
import zlib from "node:zlib";
import { PGlite } from "@electric-sql/pglite";
import { serialDb, type Db, type Query } from "../src/db.ts";
import type { Deps } from "../src/jobs.ts";
import type { RawStore } from "../src/raw.ts";

const sql = (dir: string, name: string) => fs.readFileSync(new URL(`../../../supabase/${dir}/${name}.sql`, import.meta.url), "utf8");
export const MIGRATIONS = ["20261227000000_falcon_prices", "20261227000200_falcon_events", "20261227000300_falcon_forecasts", "20261227000400_falcon_packs"];
export const BUCKET = "20261227000100_databento_raw_bucket";
export const migration = (name: string) => sql("migrations", name);
export const rollback = (name: string) => sql("rollbacks", name);

/** `db` acts as the jobs' own limited role, `owner` as the database's owner. */
export async function database(): Promise<{ pg: PGlite; db: Db; owner: (sql: string, params?: unknown[]) => Promise<any[]>; as: (role: string, sql: string, params?: unknown[]) => Promise<unknown> }> {
  const pg = new PGlite();
  // The roles every Supabase project has.
  await pg.exec("create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;");
  for (const m of MIGRATIONS) await pg.exec(migration(m));
  let role = "";
  const run = async (who: string, text: string, params?: unknown[]) => {
    if (role !== who) {
      await pg.exec(who ? `set role ${who}` : "reset role");
      role = who;
    }
    return (await pg.query(text, params as any[])).rows as any[];
  };
  const one = serialDb((t, p) => run("falcon_jobs", t, p), async () => undefined);
  return { pg, db: one, owner: (t, p) => run("", t, p), as: (who, t, p) => run(who, t, p) };
}

/** Every table, column, check, index, trigger, policy, function and right there is, one line for each. */
export const CATALOG = `
  select concat_ws(' ', 'table', c.oid, n.nspname, c.relname, c.relkind, c.relacl, c.relrowsecurity, c.relforcerowsecurity, c.relnatts, c.relowner, c.reloptions) as x
    from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname in ('public', 'falcon')
  union all select concat_ws(' ', 'column', c.relname, a.attnum, a.attname, format_type(a.atttypid, a.atttypmod), a.attnotnull, a.attacl, pg_get_expr(d.adbin, d.adrelid))
    from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum where n.nspname in ('public', 'falcon') and a.attnum > 0
  union all select concat_ws(' ', 'check', c.oid, conrelid::regclass, conname, convalidated, pg_get_constraintdef(c.oid)) from pg_constraint c join pg_namespace n on n.oid = c.connamespace where n.nspname in ('public', 'falcon')
  union all select concat_ws(' ', 'index', indexrelid, pg_get_indexdef(indexrelid)) from pg_index i join pg_class c on c.oid = i.indrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname in ('public', 'falcon')
  union all select concat_ws(' ', 'trigger', oid, pg_get_triggerdef(oid), tgenabled) from pg_trigger where not tgisinternal
  union all select concat_ws(' ', 'policy', oid, polname, polrelid::regclass, polcmd, polroles, pg_get_expr(polqual, polrelid), pg_get_expr(polwithcheck, polrelid)) from pg_policy
  union all select concat_ws(' ', 'function', p.oid, pg_get_functiondef(p.oid), p.proacl) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'falcon')
  union all select concat_ws(' ', 'schema', nspname, nspacl) from pg_namespace where nspname in ('public', 'falcon')
  union all select concat_ws(' ', 'role', rolname, rolsuper, rolbypassrls, rolconfig) from pg_roles
  order by 1`;

/** Listed companies: AAA is cik 1, BBB is cik 2, ... SPY is the benchmark. */
export async function addCompanies(owner: Query, tickers: readonly string[]): Promise<void> {
  for (const [i, t] of tickers.entries())
    await owner(`insert into falcon.companies (cik, name, ticker, symbols, ticker_history) values ($1, $2, $3, array[$3::text], jsonb_build_array(jsonb_build_object('ticker', $3::text, 'from', null, 'to', null)))`, [t === "SPY" ? 884394 : i + 1, `${t} Inc`, t]);
}

export function memoryStore(): RawStore & { files: Map<string, Buffer>; broken: boolean } {
  const files = new Map<string, Buffer>();
  const store = {
    files,
    broken: false,
    get: async (n: string) => files.get(n) ?? null,
    put: async (n: string, b: Buffer) => {
      if (store.broken) throw new Error("storage is down");
      files.set(n, b);
    },
  };
  return store;
}

type Bar = { open: number; high: number; low: number; close: number; volume: number };
const compress = (zlib as unknown as { zstdCompressSync: (b: Buffer) => Buffer }).zstdCompressSync;

/** Databento with `bars` for every symbol and day asked for. Counts what is bought. */
export function fakeDatabento(o: { bar?: (symbol: string, day: string) => Bar | null; price?: number; newest?: string } = {}) {
  const f = {
    price: o.price ?? 0.01,
    newest: o.newest ?? "2099-01-01",
    fail: 0 as number,
    bought: [] as Array<{ symbols: string[]; start: string; end: string }>,
    http: (async (url: string, init: { body?: string }) => {
      const reply = (status: number, body: Buffer | string) => {
        const b = Buffer.from(body as string);
        return { status, headers: { get: () => null }, text: async () => b.toString("utf8"), arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer };
      };
      const next = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
      if (url.includes("get_dataset_range")) return reply(200, JSON.stringify({ start: "2024-07-02", end: next(f.newest), schema: {} }));
      if (url.endsWith("get_cost")) return reply(200, String(f.price));
      if (f.fail) return reply(f.fail, "fake failure");
      const p = new URLSearchParams(init.body);
      const symbols = p.get("symbols")!.split(",");
      f.bought.push({ symbols, start: p.get("start")!, end: p.get("end")! });
      const lines: string[] = [];
      for (let d = p.get("start")!; d < p.get("end")!; d = next(d))
        for (const [i, s] of symbols.entries()) {
          const b = o.bar ? o.bar(s, d) : { open: 10, high: 11, low: 9, close: 10, volume: 1000 };
          if (b) lines.push(JSON.stringify({ hd: { instrument_id: i + 1, ts_event: `${d}T00:00:00.000000000Z` }, symbol: s, ...b }));
        }
      return reply(200, compress(Buffer.from(lines.join("\n"))));
    }) as NonNullable<Deps["http"]>,
  };
  return f;
}

export function deps(db: Db, databento: ReturnType<typeof fakeDatabento>, more: Partial<Deps> = {}) {
  const sent: string[] = [];
  const store = memoryStore();
  const d: Deps & { sent: string[]; store: ReturnType<typeof memoryStore> } = {
    db, sent, store, databentoKey: "test", http: databento.http, sleep: async () => undefined, log: () => undefined,
    askSplits: (async (_cik, list) => list.map((s) => ({ ...s, ratio: null, proof: null }))) as NonNullable<Deps["askSplits"]>,
    send: async (t: string) => {
      sent.push(t);
    },
    ...more,
  } as never;
  return d;
}
