/**
 * The first questions (Questions.tsx) and the server.
 *   GET                    what this user follows and answered before
 *   GET ?interest=&hold=   the past of the ready workflow for these answers
 *   POST { interest, hold } keeps the answers; both null deletes them
 */
import { maySeePrices } from "@/lib/auth/price-views";
import { currentUser, serverClient } from "@/lib/auth/server";
import { report } from "@/lib/report";
import { myFollows } from "../follow/my-follows";
import { answer, readPost } from "../post";
import { packNow } from "../workflows/pack-files";
import { lookBack } from "./look";
import { isHold, isInterest, readyFor, type Look } from "./ready";
import { loadAnswers, readAnswers, saveAnswers } from "./store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MOST_BYTES = 200;

export async function GET(request: Request): Promise<Response> {
  // The middleware lets nobody in without a session. This asks again, so that the route does not depend on it.
  const user = await currentUser();
  if (user === "unknown") return answer(503, { problem: "The sign-in service did not answer" });
  if (!user) return answer(401, { problem: "Signed out" });
  const params = new URL(request.url).searchParams;
  const [interest, hold] = [params.get("interest"), params.get("hold")];
  if (interest === null) {
    // Without one of them the questions still work.
    const [known, answers] = await Promise.all([myFollows().catch((e) => report("First questions, followed companies", e)), loadAnswers(serverClient(), user.id).catch((e) => report("First questions, answers", e))]);
    return answer(200, { known: known ?? null, answers: answers ?? null });
  }
  if (!isInterest(interest) || !isHold(hold)) return answer(400, { problem: "Not a question" });
  try {
    const pack = await packNow();
    if (!pack) return answer(503, { problem: "No data" });
    const { past, ...look }: Look = await lookBack(user.id, readyFor(interest, hold).flow, pack);
    // What is worked out from prices is not even in the answer for those who may not see it.
    return answer(200, maySeePrices(user, process.env) ? { ...look, past } : look);
  } catch (e) {
    await report("First questions, a ready workflow", e);
    return answer(503, { problem: "It could not be counted" });
  }
}

export async function POST(request: Request): Promise<Response> {
  const sent = await readPost(request, MOST_BYTES);
  if (sent instanceof Response) return sent;
  const answers = readAnswers(sent.value);
  if (!answers) return answer(400, { problem: "Not an answer" });
  try {
    return answer(200, { kept: await saveAnswers(serverClient(), sent.user.id, answers) });
  } catch (e) {
    await report("First questions, keeping the answers", e);
    return answer(503, { problem: "The database did not answer" });
  }
}
