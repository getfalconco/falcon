/**
 * Keeps a trade by hand, and what may be added to one afterwards: POST { do }. Whose it is comes from the session alone,
 * and every moment from the database. The answers are fixed words: what somebody wrote goes to the database and nowhere else.
 */
import { maySeePrices } from "@/lib/auth/price-views";
import { currentUser, requireUser, serverClient } from "@/lib/auth/server";
import { read } from "@/lib/falcon/db";
import { report } from "@/lib/report";
import { guarded } from "../../data/read";
import { answer, readPost } from "../../post";
import { ANSWERS, NOTE, lengthOf, readWish, tidy, type Answer } from "../decision";
import { decideNow, isAsking } from "../my-decisions";
import { act, addNote } from "../store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 500 letters of four bytes each, and what is around them. */
const MOST_BYTES = 6_000;
const isId = (id: unknown): id is string => typeof id === "string" && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id);
const isAnswer = (held: unknown): held is Answer => typeof held === "string" && Object.hasOwn(ANSWERS, held);

const WRONG = answer.bind(null, 400, { problem: "This cannot be saved as it is." });
const no = (problem: string) => answer(409, { problem });
const done = (ok: boolean, problem: string) => (ok ? answer(200, {}) : no(problem));

export async function POST(request: Request): Promise<Response> {
  // For everybody else there is nothing here, whatever was sent.
  const user = await currentUser();
  if (user && user !== "unknown" && !maySeePrices(user, process.env)) return answer(404, { problem: "Not found" });
  const sent = await readPost(request, MOST_BYTES);
  if (sent instanceof Response) return sent;
  const { do: what, id, held, text } = sent.value;
  try {
    if (what === "decide") {
      const wish = readWish(sent.value);
      if (!wish) return WRONG();
      const result = await decideNow(guarded(requireUser, read), wish);
      return "problem" in result ? no(result.problem) : answer(200, result);
    }
    if (!isId(id)) return WRONG();
    const db = serverClient();
    switch (what) {
      case "back":
        return done(await act(db, "back", id), "The market has opened since, so it cannot be taken back any more. You can close it early.");
      case "close":
        return done(await act(db, "close", id), "It cannot be closed early now. Reload the page to see where it stands.");
      case "answer":
        if (!isAnswer(held)) return WRONG();
        return done((await isAsking(id)) && (await act(db, "answer", id, held)), "It cannot be answered now. An answer comes after the trade has ended, and only once.");
      case "note": {
        if (typeof text !== "string" || lengthOf(text) < 1 || lengthOf(text) > NOTE.max) return WRONG();
        const problem = await addNote(db, id, tidy(text));
        return problem ? no(problem) : answer(200, {});
      }
      default:
        return WRONG();
    }
  } catch (e) {
    await report("Decisions", e);
    return answer(503, { problem: "It could not be saved. Try again in a moment." });
  }
}
