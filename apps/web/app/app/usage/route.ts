/** Notes that a page was opened or a workflow made, counted or switched: POST { event, page? } to /usage on the app host. */
import { serverClient } from "@/lib/auth/server";
import { FROM_PAGE, isPage, noteUsage, type UsageEvent } from "@/lib/usage";
import { answer, readPost } from "../post";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const post = await readPost(request, 200);
  if (post instanceof Response) return post;
  const { event, page } = post.value;
  if (!FROM_PAGE.includes(event as UsageEvent) || (event === "page" ? !isPage(page) : page !== undefined)) return answer(400, { problem: "Not an event" });
  const noted = await noteUsage(serverClient(), event as UsageEvent, event === "page" ? (page as string) : null);
  return noted === null ? answer(503, { problem: "The database did not answer" }) : noted ? answer(200, {}) : answer(429, { problem: "Too many" });
}
