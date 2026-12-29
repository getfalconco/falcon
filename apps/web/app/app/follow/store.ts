/**
 * The companies that somebody follows, on the server: rows of `demo_follows`, which only have SEC's number and the
 * database's time (supabase/migrations/20261230120000_demo_follows.sql). The database lets nobody read or write another
 * user's rows. The user is named here as well, so that a mistake there does not show one.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Query } from "@/lib/falcon/db";
import { titleOf } from "../events/plain-words";
import type { FiledEvent } from "../events/types";
import type { Known } from "./known";

const TABLE = "demo_follows";
/** What the data API and the database say while the migration has not run. */
const NOT_THERE = ["PGRST205", "42P01"];
const failed = (what: string, error: { code?: string }) => new Error(`Could not ${what} (${error.code})`);

/** Null while the table is not there: then the pages show nothing about following. */
export async function loadFollows(db: SupabaseClient, userId: string): Promise<Known | null> {
  const at = Date.now();
  const { data, error } = await db.from(TABLE).select("user_id, cik").eq("user_id", userId).order("cik");
  if (error && NOT_THERE.includes(error.code)) return null;
  if (error) throw failed("read the followed companies", error);
  if (data.some((row) => row.user_id !== userId)) throw new Error("A followed company belongs to another user");
  return { at, ciks: data.map((row) => String(row.cik)) };
}

/** Whether Falcon has this company: the number comes from a browser. Also true for one that left the market. */
export const isCompany = async (query: Query, cik: string): Promise<boolean> => (await query("select 1 as there from falcon.companies where cik = $1", [cik])).length > 0;

/** A second time changes nothing. False: there is no room for another one. */
export async function follow(db: SupabaseClient, cik: string): Promise<boolean> {
  const { error } = await db.from(TABLE).upsert({ cik: Number(cik) }, { onConflict: "user_id,cik", ignoreDuplicates: true });
  if (error?.code === "FAL03") return false;
  if (error) throw failed("follow a company", error);
  return true;
}

export async function unfollow(db: SupabaseClient, userId: string, cik: string): Promise<void> {
  const { error } = await db.from(TABLE).delete().eq("user_id", userId).eq("cik", Number(cik));
  if (error) throw failed("stop following a company", error);
}

/** A followed company with its newest event. `ticker`: the last one it had. `listed`: false when it left the market. */
export type Company = { cik: string; name: string; ticker: string; listed: boolean; event: { title: string; day: string } | null };

type Row = Omit<Company, "event"> & Pick<FiledEvent, "form" | "items" | "evidence"> & { type: string | null; day: string };

/** Those with the newest event first. */
export async function readCompanies(query: Query, ciks: string[]): Promise<Company[]> {
  if (ciks.length === 0) return [];
  const rows = await query<Row>(
    `select c.cik::text as cik, c.name, coalesce(c.ticker, c.ticker_history -> -1 ->> 'ticker', '') as ticker, c.ticker is not null as listed,
      e.type, e.form, e.items, e.evidence, (e.accepted_at at time zone 'America/New_York')::date::text as day
    from falcon.companies c left join lateral (
      select t.type, t.form, t.items, t.evidence, t.accepted_at from falcon.events t where t.cik = c.cik order by t.accepted_at desc, t.accession limit 1
    ) e on true
    where c.cik = any($1::bigint[]) order by e.accepted_at desc nulls last, c.name`,
    [ciks],
  );
  return rows.map(({ type, form, items, evidence, day, ...company }) => ({ ...company, event: type === null ? null : { title: titleOf({ type, form, items, evidence }), day } }));
}
