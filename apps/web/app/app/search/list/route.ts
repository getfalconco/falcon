/** All companies that can be searched, for the browser to search in by itself: GET /search/list on the app host. No prices, and nothing of the account. */
import { currentUser, requireUser } from "@/lib/auth/server";
import { read as readAny } from "@/lib/falcon/db";
import { report } from "@/lib/report";
import { guarded } from "../../data/read";
import { answer } from "../../post";
import { companyList } from "../list";
import { pack } from "../rank";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const read = guarded(requireUser, readAny);

export async function GET(): Promise<Response> {
  // The middleware lets nobody in without a session. This asks again, so that the route does not depend on it.
  const user = await currentUser();
  if (user === "unknown") return answer(503, { problem: "The sign-in service did not answer" });
  if (!user) return answer(401, { problem: "Signed out" });
  try {
    return answer(200, pack(await companyList(read, (e) => report("Search, the list of companies", e))));
  } catch (e) {
    await report("Search, the list of companies", e);
    return answer(503, { problem: "The database did not answer" });
  }
}
