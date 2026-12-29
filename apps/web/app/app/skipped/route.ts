/**
 * Why the signals of all workflows of the signed-in user led to no trade: GET with `reason` and `skip` for a page of the
 * list, asked for when somebody opens it on the Portfolio page. `compare=1`: whether those did better or worse than the
 * trades, which is worked out from prices; for whoever may not see that there is no such answer.
 */
import { maySeePrices } from "@/lib/auth/price-views";
import { currentUser, serverClient } from "@/lib/auth/server";
import { report } from "@/lib/report";
import { tradesOf } from "../my-portfolio";
import { packNow } from "../workflows/pack-files";
import { countAll, gather } from "./count";
import { readPage, refuse, reply } from "./reply";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  // The middleware lets nobody in without a session. This asks again, so that the route does not depend on it.
  const user = await currentUser();
  if (user === "unknown") return refuse(503, "The sign-in service did not answer");
  if (!user) return refuse(401, "Signed out");
  const params = new URL(request.url).searchParams;
  const page = readPage({ reason: params.get("reason") ?? undefined, skip: Number(params.get("skip") ?? 0), compare: params.get("compare") === "1" });
  if (!page) return refuse(400, "Not a page of the list");
  const prices = maySeePrices(user, process.env);
  if (page.compare && !prices) return refuse(404, "Not found");
  // Asked for at the same time.
  const [trades, pack] = await Promise.all([tradesOf(serverClient(), user).catch((error) => report("Portfolio, skipped signals", error)), packNow()]);
  if (!pack || !trades) return refuse(503, "No data");
  const times = trades.timesIn(pack);
  return reply("Portfolio, skipped signals", user.id, async () => (times.some((t) => !t.hand) ? countAll(user.id, times, pack) : gather([], 0)), pack, page, prices);
}
