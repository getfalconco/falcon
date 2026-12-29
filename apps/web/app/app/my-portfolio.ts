import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isOwner } from "@/lib/auth/owner";
import { maySeePrices } from "@/lib/auth/price-views";
import { requireUser, serverClient, type User } from "@/lib/auth/server";
import { report } from "@/lib/report";
import { emptyOverview, overviewOf, type Overview } from "./overview";
import { asks, checksOf, fateOf } from "./decisions/view";
import { loadDecisions, withDecisions } from "./decisions/store";
import type { Decision } from "./decisions/decision";
import { financialsFor } from "./decisions/financials";
import { correctionsOf, loadShown, saveShown, withShown, type Kept } from "./shown-store";
import { seenAsShown } from "./workflows/follow";
import { packNow, type FilesPack } from "./workflows/pack-files";
import { loadTimes, type Time } from "./workflows/saved";
import { countRates, countTogether } from "./workflows/together-count";

/** Without the data it fails: nothing is made up. */
export async function packOrFail() {
  const pack = await packNow();
  if (!pack) throw new Error("the data of the workflows cannot be read");
  return pack;
}

/** All that trades for a user: the times of the workflows and the trades by hand. Every page counts from these, so that all say the same. `decisions`: null while there is no table for them, and for whoever may not see what is worked out from prices. */
export async function tradesOf(db: SupabaseClient, user: User): Promise<{ since: string | undefined; decisions: Decision[] | null; timesIn: (pack: FilesPack) => Time[] }> {
  const [times, decisions] = await Promise.all([loadTimes(db, user.id), maySeePrices(user, process.env) ? loadDecisions(db, user.id) : null]);
  const all = (pack: Pick<FilesPack, "placeOf">) => withDecisions(times, decisions ?? [], pack.placeOf);
  // Asked for before there is a pack: as if every company had prices.
  return { since: all({ placeOf: () => 0 })[0]?.since, decisions, timesIn: all };
}

const failed = (what: string) => (error: unknown) => report(`Portfolio, ${what}`, error);

async function keep(db: SupabaseClient, userId: string, was: Kept, count: Parameters<typeof withShown>[1], now: string): Promise<Kept> {
  const kept = withShown(was, { ...(count.seen && { seen: seenAsShown(count.seen) }), ...(count.then && { then: seenAsShown(count.then) }) }, now);
  if (kept !== was) await saveShown(db, userId, kept).catch(failed("what was shown"));
  return kept;
}

/** What all workflows of the signed-in user and their trades by hand did together, counted now. Whose it is comes from the session alone. */
export async function loadMyPortfolio(): Promise<Overview> {
  const user = await requireUser();
  const db = serverClient();
  const now = new Date().toISOString();
  const asked = tradesOf(db, user);
  // Asked for at the same time. The page can do without it: then it only cannot say what was corrected.
  const before = loadShown(db, user.id, asked.then(({ since }) => since ?? now, () => now)).catch(failed("what was shown before"));
  const { since, decisions, timesIn } = await asked;
  if (since === undefined) return emptyOverview(now);
  const [pack, was] = await Promise.all([packOrFail(), before]);
  const times = timesIn(pack);
  if (times.length === 0) return emptyOverview(now);
  const count = await countTogether(user.id, times, pack, was?.period.seen?.through);
  const on = times.filter((t) => t.until === undefined && !t.hand);
  const made = decisions ?? [];
  const fates = new Map(made.map((d) => [d.id, fateOf(d, times, count)]));
  // Only of what is still open is it said here.
  const open = made.filter((d) => ((fate) => "position" in fate && fate.position.closed === null)(fates.get(d.id)!));
  const [rates, kept, financials] = await Promise.all([countRates(user.id, on.map((t) => t.flow), pack), was && keep(db, user.id, was, count, now), financialsFor(open)]);
  const proofs = new Map([...checksOf(open, fates, pack, count.end, financials, Date.parse(now))].flatMap(([id, { proof }]) => (proof ? [[id, proof]] : [])));
  const unanswered = made.filter((d) => asks(d, fates.get(d.id)!, Date.parse(now))).length;
  return overviewOf({
    ...{ times, pack, count, rates: new Map(on.map((t, i) => [t, rates[i]])), corrected: kept ? correctionsOf(kept.period) : [], owner: isOwner(user, process.env), now },
    ...{ proofs, ...(unanswered > 0 && { unanswered }) },
  });
}

/** What `of` says of each company it holds now, for other pages. Those do not wait long for it. */
async function heldNow(of: (pack: FilesPack, company: number) => string, longest: number): Promise<string[]> {
  const user = await requireUser();
  const { since, timesIn } = await tradesOf(serverClient(), user);
  if (since === undefined) return [];
  const held = packOrFail().then(async (pack) => {
    const { placed } = await countTogether(user.id, timesIn(pack), pack);
    return [...new Set(placed.filter((p) => p.position.closed === null).map((p) => of(pack, p.position.company)))];
  });
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error("not counted in time")), longest)));
  return Promise.race([held, late]).finally(() => clearTimeout(timer));
}

export const myHeldTickers = (longest = 2_000) => heldNow((pack, company) => pack.tickers[company], longest);
/** SEC's numbers of the same companies. */
export const myHeldCiks = (longest = 2_000) => heldNow((pack, company) => pack.cikOf(company), longest);
