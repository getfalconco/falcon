/** What an account agreed to: rows of account_terms, which nobody can change. Their time is the database's. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { report } from "../report";
import { TERMS_VERSION } from "../terms";
import { serverClient } from "./server";

const TABLE = "account_terms";

/**
 * Whether this account agreed to today's text, and the time it first agreed to any. When the table cannot be read,
 * also while it is not there yet, nobody is kept out for it: `agreed` is true then, and the log says why.
 */
export async function agreementOf(userId: string): Promise<{ agreed: boolean; since: Date | null }> {
  const { data, error } = await serverClient().from(TABLE).select("version, accepted_at").eq("user_id", userId).order("accepted_at");
  if (error) {
    await report("Terms, reading what was agreed to", error);
    return { agreed: true, since: null };
  }
  return { agreed: data.some((row) => row.version === TERMS_VERSION), since: data.length > 0 ? new Date(data[0].accepted_at) : null };
}

/** Keeps that the client's user has set both ticks. A second time changes nothing. */
export async function keepAgreement(client: SupabaseClient): Promise<boolean> {
  const { error } = await client.from(TABLE).upsert({ version: TERMS_VERSION, adult: true }, { onConflict: "user_id,version", ignoreDuplicates: true });
  if (error) await report("Terms, keeping an agreement", error);
  return !error;
}
