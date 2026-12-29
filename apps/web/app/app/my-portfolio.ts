import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isOwner } from "@/lib/auth/owner";
import { requireUser, serverClient } from "@/lib/auth/server";
import { report } from "@/lib/report";
import { emptyOverview, overviewOf, type Overview } from "./overview";
import { correctionsOf, loadShown, saveShown, withShown, type Kept } from "./shown-store";
import { seenAsShown } from "./workflows/follow";
import { packNow, type FilesPack } from "./workflows/pack-files";
import { loadTimes } from "./workflows/saved";
import { countRates, countTogether } from "./workflows/together-count";

/** Whose it is comes from the session alone. Without the data it fails: nothing is made up. */
async function packOrFail() {
  const pack = await packNow();
  if (!pack) throw new Error("the data of the workflows cannot be read");
  return pack;
}

const failed = (what: string) => (error: unknown) => report(`Portfolio, ${what}`, error);

async function keep(db: SupabaseClient, userId: string, was: Kept, count: Parameters<typeof withShown>[1], now: string): Promise<Kept> {
  const kept = withShown(was, { ...(count.seen && { seen: seenAsShown(count.seen) }), ...(count.then && { then: seenAsShown(count.then) }) }, now);
  if (kept !== was) await saveShown(db, userId, kept).catch(failed("what was shown"));
  return kept;
}

/** What all workflows of the signed-in user did together, counted now. */
export async function loadMyPortfolio(): Promise<Overview> {
  const user = await requireUser();
  const db = serverClient();
  const now = new Date().toISOString();
  const asked = loadTimes(db, user.id);
  // Asked for at the same time. The page can do without it: then it only cannot say what was corrected.
  const before = loadShown(db, user.id, asked.then((times) => times[0]?.since ?? now, () => now)).catch(failed("what was shown before"));
  const times = await asked;
  if (times.length === 0) return emptyOverview(now);
  const [pack, was] = await Promise.all([packOrFail(), before]);
  const count = await countTogether(user.id, times, pack, was?.period.seen?.through);
  const on = times.filter((t) => t.until === undefined);
  const [rates, kept] = await Promise.all([countRates(user.id, on.map((t) => t.flow), pack), was && keep(db, user.id, was, count, now)]);
  return overviewOf({ times, pack, count, rates: new Map(on.map((t, i) => [t, rates[i]])), corrected: kept ? correctionsOf(kept.period) : [], owner: isOwner(user, process.env), now });
}

/** What `of` says of each company it holds now, for other pages. Those do not wait long for it. */
async function heldNow(of: (pack: FilesPack, company: number) => string, longest: number): Promise<string[]> {
  const { id } = await requireUser();
  const times = await loadTimes(serverClient(), id);
  if (times.length === 0) return [];
  const held = packOrFail().then(async (pack) => {
    const { placed } = await countTogether(id, times, pack);
    return [...new Set(placed.filter((p) => p.position.closed === null).map((p) => of(pack, p.position.company)))];
  });
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error("not counted in time")), longest)));
  return Promise.race([held, late]).finally(() => clearTimeout(timer));
}

export const myHeldTickers = (longest = 2_000) => heldNow((pack, company) => pack.tickers[company], longest);
/** SEC's numbers of the same companies. */
export const myHeldCiks = (longest = 2_000) => heldNow((pack, company) => pack.cikOf(company), longest);
