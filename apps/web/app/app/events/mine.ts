import "server-only";
import { report } from "@/lib/report";
import type { Known } from "../follow/known";
import { myFollows } from "../follow/my-follows";
import { myHeldCiks } from "../my-portfolio";

/** `ciks`: what "Mine" stands for. `missing`: what could not be found out, so that nobody takes the list for all of it. */
export type Mine = { ciks: string[]; missing: { follows: boolean; held: boolean } };

const failed = (what: string) => async (error: unknown) => {
  await report(`Events page, ${what}`, error);
  return "failed" as const;
};

/** The companies that the signed-in user follows and those that their workflows hold now. */
export async function myCompanies(follows: Promise<Known | null> = myFollows(), longest?: number): Promise<Mine> {
  const [known, held] = await Promise.all([follows.catch(failed("followed companies")), myHeldCiks(longest).catch(failed("held companies"))]);
  const [followed, holding] = [known === "failed" ? [] : (known?.ciks ?? []), held === "failed" ? [] : held];
  return { ciks: [...new Set([...followed, ...holding])], missing: { follows: known === "failed", held: held === "failed" } };
}
