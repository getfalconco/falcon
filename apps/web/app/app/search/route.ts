/** The companies for what somebody has typed in the top bar: GET /search?q=apple on the app host. */
import { currentUser, requireUser } from "@/lib/auth/server";
import { read as readAny } from "@/lib/falcon/db";
import { guarded } from "../data/read";
import { find } from "./find";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const read = guarded(requireUser, readAny);
const answer = (status: number, body: object) => Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

export async function GET(request: Request): Promise<Response> {
  // The middleware lets nobody in without a session. This asks again, so that the route does not depend on it.
  const user = await currentUser();
  if (user === "unknown") return answer(503, { problem: "The sign-in service did not answer" });
  if (!user) return answer(401, { problem: "Signed out" });
  try {
    return answer(200, { companies: await find(read, new URL(request.url).searchParams.get("q") ?? "") });
  } catch (e) {
    // The code only: a message can carry the database's address or what was typed.
    console.error("search:", (e as { code?: string }).code ?? "failed");
    return answer(503, { problem: "The database did not answer" });
  }
}
