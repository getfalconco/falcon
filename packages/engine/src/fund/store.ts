/**
 * Where the fund keeps its records. Postgres (the tables of migration
 * 20261222_falcon_fund.sql) when they exist, otherwise the local file store
 * (file-store.ts), so the whole office runs locally before the migration is
 * applied. `memoryStore` is for tests.
 */

import { isDeepStrictEqual } from "node:util";
import pg from "pg";
import { fileStore, defaultFundDir } from "./file-store.ts";
import { COLLECTIONS, listSql, READY_SQL, STATE_SELECT_SQL, STATE_UPSERT_SQL, TIME_FIELD, upsertSql, type Collection } from "./sql.ts";
import { EMPTY_STATE, type FundState } from "./types.ts";
import type { FundStore, ListQuery, RecordOf } from "./store-types.ts";

export type { FundStore, ListQuery, RecordOf } from "./store-types.ts";

function pool(databaseUrl: string): pg.Pool {
  const local = /@(localhost|127\.0\.0\.1)(:|\/)/.test(databaseUrl);
  return new pg.Pool({ connectionString: databaseUrl, ssl: local ? false : { rejectUnauthorized: false }, max: 3 });
}

/** Whether the fund's tables exist (read only). */
export async function fundTablesReady(databaseUrl: string): Promise<boolean> {
  const p = pool(databaseUrl);
  try {
    const r = await p.query<{ ready: boolean }>(READY_SQL);
    return r.rows[0]?.ready === true;
  } finally {
    await p.end();
  }
}

function dayOf(rec: Record<string, unknown>): string {
  return String(rec.day ?? String(rec.at ?? rec.startedAt ?? "").slice(0, 10));
}

export function pgStore(databaseUrl: string): FundStore {
  const p = pool(databaseUrl);
  return {
    kind: "pg",
    where: "Postgres (public.fund_*)",
    async put<C extends Collection>(c: C, rec: RecordOf<C>) {
      const r = rec as unknown as Record<string, unknown>;
      const at = String(r[TIME_FIELD[c]] ?? new Date().toISOString());
      await p.query(upsertSql(c), [String(r.id), dayOf(r), at, JSON.stringify(rec)]);
    },
    async list<C extends Collection>(c: C, q: ListQuery = {}) {
      const r = await p.query<{ body: RecordOf<C> }>(listSql(c), [q.from ?? null, q.to ?? null, q.limit ?? 100_000]);
      return r.rows.map((x) => x.body);
    },
    async state() {
      const r = await p.query<{ body: Partial<FundState> }>(STATE_SELECT_SQL);
      return { ...EMPTY_STATE, ...(r.rows[0]?.body ?? {}) };
    },
    async setState(patch) {
      const cur = await this.state();
      const next = { ...cur, ...patch };
      await p.query(STATE_UPSERT_SQL, [JSON.stringify(next)]);
      return next;
    },
    async close() {
      await p.end();
    },
  };
}

export function memoryStore(): FundStore & { data: Map<Collection, Map<string, unknown>> } {
  const data = new Map<Collection, Map<string, unknown>>(COLLECTIONS.map((c) => [c, new Map()]));
  let st: FundState = { ...EMPTY_STATE };
  return {
    kind: "memory",
    where: "memory",
    data,
    async put(c, rec) {
      const m = data.get(c)!;
      const id = (rec as unknown as { id: string }).id;
      if (c === "trades" && m.has(id)) return;
      m.delete(id);
      m.set(id, structuredClone(rec));
    },
    async list<C extends Collection>(c: C, q: ListQuery = {}) {
      const tf = TIME_FIELD[c];
      let rows = [...data.get(c)!.values()].map((x) => structuredClone(x)) as Array<Record<string, unknown>>;
      rows.sort((a, b) => String(a[tf]).localeCompare(String(b[tf])));
      if (q.from) rows = rows.filter((r) => String(r.day) >= q.from!);
      if (q.to) rows = rows.filter((r) => String(r.day) <= q.to!);
      if (q.limit !== undefined && rows.length > q.limit) rows = rows.slice(rows.length - q.limit);
      return rows as unknown as RecordOf<C>[];
    },
    async state() {
      return { ...st };
    },
    async setState(patch) {
      st = { ...st, ...patch };
      return { ...st };
    },
    async close() {},
  };
}

export type StoreChoice = "auto" | "file" | "pg";

/**
 * Opens the store: `pg` needs DATABASE_URL and the migrated tables; `file`
 * uses the folder (FALCON_FUND_DIR or <repo>/.falcon-fund); `auto` takes pg
 * when the tables exist, else the file store.
 */
export async function openStore(choice: StoreChoice, databaseUrl: string | null, dir?: string): Promise<FundStore> {
  if (choice === "file") return fileStore(dir ?? defaultFundDir());
  if (!databaseUrl) {
    if (choice === "pg") throw new Error("--store pg needs DATABASE_URL");
    return fileStore(dir ?? defaultFundDir());
  }
  const ready = await fundTablesReady(databaseUrl);
  if (ready) return pgStore(databaseUrl);
  if (choice === "pg") throw new Error("the fund's tables are missing: apply apps/web/supabase/migrations/20261222_falcon_fund.sql first");
  return fileStore(dir ?? defaultFundDir());
}

/**
 * Copies every record and the state from one store to another (the local
 * file store into Postgres once the tables exist, so the history carries on).
 * Puts are upserts and trades are insert-only, so running it twice changes
 * nothing. Returns the number of records per collection in each store after
 * the copy.
 */
export async function copyStore(from: FundStore, to: FundStore): Promise<Record<Collection | "state", { from: number; to: number }>> {
  const out = {} as Record<Collection | "state", { from: number; to: number }>;
  for (const c of COLLECTIONS) {
    const rows = await from.list(c);
    for (const r of rows) await to.put(c, r);
    out[c] = { from: rows.length, to: (await to.list(c)).length };
  }
  const st = await from.state();
  await to.setState(st);
  const after = await to.state();
  const same = (Object.keys(st) as (keyof typeof st)[]).filter((k) => isDeepStrictEqual(after[k], st[k])).length; // jsonb reorders keys, so compare by value
  out.state = { from: Object.keys(st).length, to: same };
  return out;
}
