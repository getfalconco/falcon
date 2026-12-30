/**
 * What the Portfolio page showed last, in the user's row of `demo_portfolios`, to tell when corrected data changes a
 * trade that was shown. A user can write it, so it is checked, and only words come of it: no number on the page and not
 * the start of the portfolio is ever taken from here. The rest of the row is older than the workflows and stays as it is.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { shown } from "./workflows/follow";
import { readPeriodOnly, type Correction, type Period } from "./workflows/model";
import { fitting } from "./workflows/saved";
import type { Together } from "./workflows/together";
import { corrected } from "./workflows/words";

const TABLE = "demo_portfolios";
/** What a new row has in its older columns, which nothing reads: no money and no trades. */
const OLDER = { schema_version: 2, data: { startingCash: 0, startDate: "2026-06-22", signals: [] } };
/** Changed trades that one correction names. */
const NAMED = 5;

/** `since`: the moment the first workflow was turned on. `row`: when the row was changed last, or null without one. */
export type Kept = { period: Period; row: string | null };

/** The database lets nobody read another user's row; asking for the user here as well keeps a mistake there from showing one. */
export async function loadShown(db: SupabaseClient, userId: string, since: string | Promise<string>): Promise<Kept> {
  const { data, error } = await db.from(TABLE).select("user_id, shown, updated_at").eq("user_id", userId).maybeSingle();
  if (error) throw new Error(`Could not read what was shown (${error.code})`);
  if (data && data.user_id !== userId) throw new Error("The demo portfolio belongs to another user");
  const saved = readPeriodOnly({ ...data?.shown, since: await since, until: undefined });
  return { period: saved ?? { since: await since }, row: data?.updated_at ?? null };
}

/** After it was shown once more. The same object when there is nothing new to keep. */
export function withShown(kept: Kept, count: Pick<Together, "seen" | "then">, now: string): Kept {
  const period = shown(kept.period, count, now);
  return period === kept.period ? kept : { ...kept, period };
}

/** Keeps it for the next look, unless another tab was faster: that one compared with the same. */
export async function saveShown(db: SupabaseClient, userId: string, { period, row }: Kept): Promise<void> {
  const data = fitting(period);
  const { error } =
    row === null
      ? await db.from(TABLE).upsert({ user_id: userId, ...OLDER, shown: data }, { onConflict: "user_id", ignoreDuplicates: true })
      : await db.from(TABLE).update({ shown: data }).eq("user_id", userId).eq("updated_at", row);
  if (error) throw new Error(`Could not save what was shown (${error.code})`);
}

/** What was corrected, in words, the newest first. */
export const correctionsOf = ({ corrected: all = [] }: Period): string[] =>
  all
    .flatMap((c: Correction) => {
      try {
        return [corrected(c, NAMED)];
      } catch {
        // A day that does not exist: somebody wrote it there.
        return [];
      }
    })
    .reverse();
