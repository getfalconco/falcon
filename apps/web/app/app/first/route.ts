/**
 * The first questions (Questions.tsx) and the server.
 *   GET                    what this user follows and answered before
 *   GET ?cik=              the newest event of a company that was just chosen
 *   GET ?interest=&hold=   the past of the ready workflow for these answers
 *   POST { interest, hold } keeps the answers; both null deletes them
 */
import { maySeePrices } from "@/lib/auth/price-views";
import { currentUser, requireUser, serverClient } from "@/lib/auth/server";
import { read } from "@/lib/falcon/db";
import { report } from "@/lib/report";
import { guarded } from "../data/read";
import { isCik } from "../follow/known";
import { myFollows } from "../follow/my-follows";
import { readCompanies } from "../follow/store";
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
  const [cik, interest, hold] = [params.get("cik"), params.get("interest"), params.get("hold")];
  if (cik !== null) {
    if (!isCik(cik)) return answer(400, { problem: "Not a company" });
    try {
      const [company] = await readCompanies(guarded(requireUser, read), [cik]);
      return answer(200, { event: company?.event ?? null });
    } catch (e) {
      await report("First questions, a company's newest event", e);
      return answer(503, { problem: "The database did not answer" });
    }
  }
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
