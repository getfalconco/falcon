/**
 * The fund's Postgres tables (migration
 * apps/web/supabase/migrations/20261222_falcon_fund.sql) as the stores read
 * and write them. Every record is kept whole in `body` (jsonb); the other
 * columns are for filtering and order. Pure, shared with the website's reader.
 */

export const COLLECTIONS = ["runs", "messages", "docs", "trades", "navs", "wakes", "slots"] as const;
export type Collection = (typeof COLLECTIONS)[number];

export const TABLE: Record<Collection, string> = {
  runs: "public.fund_runs",
  messages: "public.fund_messages",
  docs: "public.fund_docs",
  trades: "public.fund_trades",
  navs: "public.fund_nav",
  wakes: "public.fund_wakes",
  slots: "public.fund_slots",
};

/** The record field that orders a collection in time. */
export const TIME_FIELD: Record<Collection, string> = {
  runs: "startedAt",
  messages: "at",
  docs: "at",
  trades: "at",
  navs: "at",
  wakes: "at",
  slots: "startedAt",
};

/** True when the migration has been applied. */
export const READY_SQL = "select to_regclass('public.fund_runs') is not null and to_regclass('public.fund_state') is not null as ready";

export const STATE_SELECT_SQL = "select body from public.fund_state where key = 'state'";
export const STATE_UPSERT_SQL = `insert into public.fund_state (key, body, updated_at) values ('state', $1, now())
  on conflict (key) do update set body = excluded.body, updated_at = now()`;

/** Upsert of one record: id, day, time, body. Trades are insert-only (the table refuses updates). */
export function upsertSql(c: Collection): string {
  const t = TABLE[c];
  if (c === "trades") return `insert into ${t} (id, day, at, body) values ($1, $2, $3, $4) on conflict (id) do nothing`;
  return `insert into ${t} (id, day, at, body) values ($1, $2, $3, $4)
  on conflict (id) do update set day = excluded.day, at = excluded.at, body = excluded.body, updated_at = now()`;
}

/**
 * Records of a collection, oldest first: $1 the earliest day (or null), $2
 * the latest day (or null), $3 the most rows (newest kept).
 */
export function listSql(c: Collection): string {
  return `select body from (
    select body, at from ${TABLE[c]}
    where ($1::date is null or day >= $1::date) and ($2::date is null or day <= $2::date)
    order by at desc limit $3
  ) x order by at asc`;
}
