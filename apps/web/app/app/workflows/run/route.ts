/**
 * Counts a workflow on the real data: POST { flow } to /workflows/run on the app host, answered with a Run
 * (evidence.ts). With moments beside it only a part of the time is counted, see Question in answer.ts. It is a route and not an action because a browser can take a request back, and then the counting
 * stops. The prices themselves never leave the server, see `sent` in answer.ts.
 */
import { hostOf } from "@/lib/auth/paths";
import { currentUser } from "@/lib/auth/server";
import { report } from "@/lib/report";
import { packNow } from "../pack-files";
import { Stopped, answer, fromApp, inLine, readBody, readQuestion } from "./answer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const HEADERS = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "private, no-store" };
const refuse = (status: number, problem: string) => new Response(JSON.stringify({ problem }), { status, headers: HEADERS });

export async function POST(request: Request): Promise<Response> {
  // The middleware lets nobody in without a session. This asks again, so that the route does not depend on it.
  const user = await currentUser();
  if (user === "unknown") return refuse(503, "The sign-in service did not answer");
  if (!user) return refuse(401, "Signed out");
  if (!fromApp(request.headers, hostOf(request.headers))) return refuse(403, "Not from this app");
  if (!/^application\/json\b/i.test(request.headers.get("content-type") ?? "")) return refuse(415, "Not JSON");
  const text = await readBody(request);
  if (text === null) return refuse(413, "Too long");
  const question = readQuestion(text);
  if ("problem" in question) return refuse(400, question.problem);

  const pack = await packNow();
  if (!pack) return refuse(503, "No data");
  try {
    const run = await inLine(user.id, () => answer(question, pack, request.signal));
    return run === null ? refuse(429, "Too many at once") : new Response(run, { headers: HEADERS });
  } catch (e) {
    if (e instanceof Stopped) return refuse(e.late ? 504 : 499, e.message);
    await report("Workflows, counting", e);
    return refuse(500, "It could not be counted");
  }
}
