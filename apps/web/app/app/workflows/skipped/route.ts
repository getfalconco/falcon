/**
 * Why the signals of one workflow led to no trade: POST { flow } with the moments of /workflows/run, asked for when
 * somebody opens that list. `reason` and `skip` choose the page of it. `compare`: whether those did better or worse than
 * the trades, which is worked out from prices; for whoever may not see that there is no such answer.
 */
import { hostOf } from "@/lib/auth/paths";
import { maySeePrices } from "@/lib/auth/price-views";
import { currentUser } from "@/lib/auth/server";
import { countOne } from "../../skipped/count";
import { reply, readPage, refuse } from "../../skipped/reply";
import { packNow } from "../pack-files";
import { fromApp, readBody, readQuestion } from "../run/answer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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
  const page = readPage(JSON.parse(text));
  if (!page) return refuse(400, "Not a page of the list");
  const prices = maySeePrices(user, process.env);
  if (page.compare && !prices) return refuse(404, "Not found");
  const pack = await packNow();
  if (!pack) return refuse(503, "No data");
  return reply("Workflows, skipped signals", user.id, () => countOne(user.id, question, pack), pack, page, prices);
}
