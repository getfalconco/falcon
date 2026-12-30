/**
 * The daily candles of one company: GET with its `cik`. They are prices, so only for those who may see them; for
 * everybody else there is nothing here. Asked for when the technical chart is opened.
 */
import { maySeePrices } from "@/lib/auth/price-views";
import { currentUser } from "@/lib/auth/server";
import { read } from "@/lib/falcon/db";
import { report } from "@/lib/report";
import { packNow } from "../../workflows/pack-files";
import { dailyOf, type Daily, type StoredDay } from "../daily";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const answer = (status: number, body: Daily | { problem: string }) => Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

export async function GET(request: Request): Promise<Response> {
  // The middleware lets nobody in without a session. This asks again, so that the route does not depend on it.
  const user = await currentUser();
  if (user === "unknown") return answer(503, { problem: "The sign-in service did not answer" });
  if (!user) return answer(401, { problem: "Signed out" });
  if (!maySeePrices(user, process.env)) return answer(404, { problem: "Not found" });
  const cik = new URL(request.url).searchParams.get("cik") ?? "";
  if (!/^\d{1,10}$/.test(cik)) return answer(400, { problem: "Not a question" });
  try {
    const pack = await packNow();
    if (!pack) return answer(503, { problem: "No data" });
    const place = pack.placeOf(cik);
    if (place < 0) return answer(404, { problem: "Not found" });
    const rows = await read<StoredDay>("select date::text as day, open, high, low, close, volume::float8 as volume from falcon.prices where cik = $1 and date >= $2 order by date", [cik, pack.days[pack.first[place]]]);
    return answer(200, dailyOf(pack, place, rows));
  } catch (e) {
    await report("Company page, candles", e);
    return answer(503, { problem: "They could not be read" });
  }
}
