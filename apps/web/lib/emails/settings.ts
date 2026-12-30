/**
 * Which emails an account gets, on the server: its rows of `demo_email_kinds` and `demo_email_settings`
 * (supabase/migrations/20261230150000_demo_emails.sql). They are written by functions of the database only.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { report } from "../report";
import { ALL_KINDS, emailsAreOn, isKind, type Kind } from "./kinds";

/** What the data API and the database say while the migration has not run. */
const NOT_THERE = ["PGRST205", "42P01"];
const failed = (what: string, error: { code?: string }) => new Error(`Could not ${what} (${error.code})`);

export type EmailSettings = { kinds: Kind[]; /** Null until something was saved. */ zone: string | null };

/** Null while there are none to choose: the setting is not on, or the tables are not there yet. */
export async function loadEmailSettings(db: SupabaseClient, userId: string): Promise<EmailSettings | null> {
  if (!emailsAreOn(process.env)) return null;
  const [kinds, zone] = await Promise.all([db.from("demo_email_kinds").select("user_id, kind").eq("user_id", userId), db.from("demo_email_settings").select("user_id, zone").eq("user_id", userId)]);
  const error = kinds.error ?? zone.error;
  if (error && NOT_THERE.includes(error.code)) return null;
  if (error) throw failed("read the email settings", error);
  if ([...kinds.data!, ...zone.data!].some((row) => row.user_id !== userId)) throw new Error("An email setting belongs to another user");
  const on = kinds.data!.map((row) => row.kind).filter(isKind);
  return { kinds: ALL_KINDS.filter((k) => on.includes(k)), zone: zone.data![0]?.zone ?? null };
}

/** Those that are off, for the line beside a button that would lead to one. None when nobody can know. */
export async function emailsOff(db: SupabaseClient, userId: string): Promise<Kind[]> {
  const settings = await loadEmailSettings(db, userId).catch((e) => report("Looking which emails are on", e));
  return settings ? ALL_KINDS.filter((k) => !settings.kinds.includes(k)) : [];
}

export async function saveEmailSettings(db: SupabaseClient, kinds: Kind[], zone: string): Promise<void> {
  const { error } = await db.rpc("set_demo_emails", { kinds, zone });
  if (error) throw failed("save the email settings", error);
}
