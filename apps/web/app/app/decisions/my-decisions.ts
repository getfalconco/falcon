import "server-only";
import { maySeePrices } from "@/lib/auth/price-views";
import { requireUser, serverClient } from "@/lib/auth/server";
import type { Query } from "@/lib/falcon/db";
import { report } from "@/lib/report";
import { packOrFail, tradesOf } from "../my-portfolio";
import { firstNewDay } from "../workflows/follow";
import { countTogether } from "../workflows/together-count";
import type { Decision, Wish } from "./decision";
import { financialsFor } from "./financials";
import { NO_PRICES, refusalNow } from "./refusal";
import { areThere, decide, readFilings, readNames } from "./store";
import { summaryOf, type Shown, type Summary } from "./summary";
import { asks, fateOf, shownOf } from "./view";

/** Once they are there they stay. Until then they are looked for once a minute at most. */
let found: { there: boolean; at: number } | null = null;
const AGAIN = 60_000;
/** Whether this user can decide on a trade by hand: only who may see what is worked out from prices, and when the database has the tables for it. Never an error. */
export async function decisionsAreFor(user: Parameters<typeof maySeePrices>[0]): Promise<boolean> {
  if (!maySeePrices(user, process.env)) return false;
  if (found && (found.there || Date.now() - found.at < AGAIN)) return found.there;
  const there = await areThere(serverClient()).catch((e) => report("Looking for the decisions", e));
  if (there !== null) found = { there, at: Date.now() };
  return there ?? false;
}

async function countMine() {
  const user = await requireUser();
  const [{ decisions, timesIn }, pack] = await Promise.all([tradesOf(serverClient(), user), packOrFail()]);
  const times = timesIn(pack);
  return { decisions, pack, times, count: times.length > 0 ? await countTogether(user.id, times, pack) : null };
}

/** All decisions of the signed-in user with what came of them, counted now. Null while there is no table for them, and for whom there are none. */
export async function loadMyDecisions(query: Query, now = Date.now()): Promise<{ shown: Shown[]; summary: Summary } | null> {
  const { decisions, pack, times, count } = await countMine();
  if (!decisions) return null;
  const ciks = [...new Set(decisions.map((d) => d.cik))];
  const [names, filings, financials] = await Promise.all([readNames(query, ciks), readFilings(query, decisions.flatMap((d) => d.accession ?? [])), financialsFor(decisions)]);
  const shown = shownOf({ decisions, times, count, pack, names, filings, financials, now });
  return { shown, summary: summaryOf(shown) };
}

/** Keeps a decision, or says in words why not. `opens`: the day it should be opened on. */
export async function decideNow(query: Query, wish: Wish): Promise<{ problem: string } | { opens: string | null }> {
  const { pack, times, count } = await countMine();
  // What a browser says of the filing is looked up, for the page names it as the reason.
  if (wish.accession !== null && (await readFilings(query, [wish.accession])).get(wish.accession)?.cik !== wish.cik) return { problem: "This filing is not one of this company." };
  const company = pack.placeOf(wish.cik);
  if (company < 0) return { problem: NO_PRICES };
  const problem = refusalNow(pack, company, times, count) ?? (await decide(serverClient(), wish));
  return problem === null ? { opens: firstNewDay(new Date().toISOString()) } : { problem };
}

/** Whether this decision of the signed-in user asks for its answer now: only once its position has been closed. */
export async function isAsking(id: string): Promise<boolean> {
  const { decisions, times, count } = await countMine();
  const decision: Decision | undefined = decisions?.find((d) => d.id === id);
  return decision !== undefined && count !== null && asks(decision, fateOf(decision, times, count), Date.now());
}
