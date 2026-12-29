/**
 * What came after past events of one kind: GET with `kind`, the company's `cik` and `at`, the moment whose size of the
 * company counts. Worked out from prices, so only for those who may see that; for everybody else there is nothing here.
 */
import { maySeePrices } from "@/lib/auth/price-views";
import { currentUser } from "@/lib/auth/server";
import { report } from "@/lib/report";
import { countAfter } from "../../after/count";
import { isKind, type After } from "../../after/kinds";
import { packNow } from "../../workflows/pack-files";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const answer = (status: number, body: After | { problem: string }) => Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

export async function GET(request: Request): Promise<Response> {
  // The middleware lets nobody in without a session. This asks again, so that the route does not depend on it.
  const user = await currentUser();
  if (user === "unknown") return answer(503, { problem: "The sign-in service did not answer" });
  if (!user) return answer(401, { problem: "Signed out" });
  if (!maySeePrices(user, process.env)) return answer(404, { problem: "Not found" });
  const params = new URL(request.url).searchParams;
  const [kind, cik, at] = [params.get("kind") ?? "", params.get("cik") ?? "", params.get("at")];
  const moment = at === null ? Date.now() : Date.parse(at);
  if (!isKind(kind) || !/^\d{0,10}$/.test(cik) || Number.isNaN(moment)) return answer(400, { problem: "Not a question" });
  try {
    const pack = await packNow();
    if (!pack) return answer(503, { problem: "No data" });
    return answer(200, await countAfter(kind, cik ? pack.placeOf(cik) : -1, moment, pack));
  } catch (e) {
    await report("Events, what came after", e);
    return answer(503, { problem: "It could not be counted" });
  }
}
