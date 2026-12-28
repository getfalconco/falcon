/** How many events have come in since a page was made: GET with the page's own filters and `since`, its mark. Nothing but the number leaves the server. */
import { currentUser, requireUser } from "@/lib/auth/server";
import { read } from "@/lib/falcon/db";
import { guarded } from "../../data/read";
import { readFilters } from "../filters";
import { countNew, isMark } from "../read";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const answer = (status: number, body: { count: number } | { problem: string }) => Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

export async function GET(request: Request): Promise<Response> {
  // The middleware lets nobody in without a session. This asks again, so that the route does not depend on it.
  const user = await currentUser();
  if (user === "unknown") return answer(503, { problem: "The sign-in service did not answer" });
  if (!user) return answer(401, { problem: "Signed out" });
  const params = Object.fromEntries(new URL(request.url).searchParams);
  const since = params.since ?? "";
  if (!isMark(since)) return answer(400, { problem: "Not a mark" });
  try {
    return answer(200, { count: await countNew(guarded(requireUser, read), readFilters(params), since) });
  } catch (e) {
    const { code, message } = e as Error & { code?: string };
    console.error("events, new:", code ?? message);
    return answer(503, { problem: "Could not read the database" });
  }
}
