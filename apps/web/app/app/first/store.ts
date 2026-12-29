/**
 * What somebody answered to the first questions, on the server: one row of `demo_first_answers`
 * (supabase/migrations/20261230170000_demo_first_answers.sql). The database lets nobody read or write another user's row.
 * The user is named here as well, so that a mistake there does not show one.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { isHold, isInterest, type Answers } from "./ready";

const TABLE = "demo_first_answers";
/** What the data API and the database say while the migration has not run: then the questions work and nothing is kept. */
const NOT_THERE = ["PGRST205", "42P01"];
const failed = (what: string, error: { code?: string }) => new Error(`Could not ${what} the first answers (${error.code})`);

/** Null: nothing was answered, or nothing is kept yet. */
export async function loadAnswers(db: SupabaseClient, userId: string): Promise<Answers | null> {
  const { data, error } = await db.from(TABLE).select("user_id, interest, hold").eq("user_id", userId);
  if (error && NOT_THERE.includes(error.code)) return null;
  if (error) throw failed("read", error);
  if (data.some((row) => row.user_id !== userId)) throw new Error("The first answers belong to another user");
  const [row] = data;
  return row ? { interest: isInterest(row.interest) ? row.interest : null, hold: isHold(row.hold) ? row.hold : null } : null;
}

/** What a browser sent. Null: these are no answers. */
export function readAnswers({ interest, hold }: Record<string, unknown>): Answers | null {
  return (interest === null || isInterest(interest)) && (hold === null || isHold(hold)) ? { interest, hold } : null;
}

/** Whether they are kept now. Nothing answered is no row. */
export async function saveAnswers(db: SupabaseClient, userId: string, { interest, hold }: Answers): Promise<boolean> {
  const asked = db.from(TABLE);
  const { error } = await (interest || hold ? asked.upsert({ interest, hold }, { onConflict: "user_id" }) : asked.delete().eq("user_id", userId));
  if (error && NOT_THERE.includes(error.code)) return false;
  if (error) throw failed("save", error);
  return true;
}
