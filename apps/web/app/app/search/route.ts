/**
 * The companies for what somebody has typed in the top bar, while the browser has no list of its own (list/route.ts):
 * GET /search?q=apple on the app host. Without a text only which companies are followed.
 */
import { currentUser, requireUser, serverClient } from "@/lib/auth/server";
import { read as readAny } from "@/lib/falcon/db";
import { report } from "@/lib/report";
import { guarded } from "../data/read";
import { loadFollows } from "../follow/store";
import { answer } from "../post";
import { find } from "./find";
import { companyList } from "./list";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const read = guarded(requireUser, readAny);

export async function GET(request: Request): Promise<Response> {
  // The middleware lets nobody in without a session. This asks again, so that the route does not depend on it.
  const user = await currentUser();
  if (user === "unknown") return answer(503, { problem: "The sign-in service did not answer" });
  if (!user) return answer(401, { problem: "Signed out" });
  try {
    const [companies, known] = await Promise.all([
      find(() => companyList(read, (e) => report("Search, the list of companies", e)), new URL(request.url).searchParams.get("q") ?? ""),
      loadFollows(serverClient(), user.id).catch((e) => report("Search, followed companies", e)),
    ]);
    return answer(200, { companies, known });
  } catch (e) {
    await report("Search", e);
    return answer(503, { problem: "The database did not answer" });
  }
}
