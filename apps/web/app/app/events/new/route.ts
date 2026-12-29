/** How many events have come in since a page was made: GET with the page's own filters and `since`, its mark. Nothing but the number leaves the server. */
import { currentUser, requireUser } from "@/lib/auth/server";
import { read } from "@/lib/falcon/db";
import { report } from "@/lib/report";
import { guarded } from "../../data/read";
import { readFilters } from "../filters";
import { myCompanies } from "../mine";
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
    const filters = readFilters(params);
    const { ciks } = filters.mine ? await myCompanies() : { ciks: [] };
    return answer(200, { count: await countNew(guarded(requireUser, read), filters, since, ciks) });
  } catch (e) {
    await report("Events page, new ones", e);
    return answer(503, { problem: "Could not read the database" });
  }
}
