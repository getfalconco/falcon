/** Follows a company, or no longer: POST { cik, follow }. Whose list it is comes from the session alone. */
import { requireUser, serverClient } from "@/lib/auth/server";
import { read } from "@/lib/falcon/db";
import { report } from "@/lib/report";
import { guarded } from "../data/read";
import { answer, readPost } from "../post";
import { isCik } from "./known";
import { follow, isCompany, unfollow } from "./store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MOST_BYTES = 200;

export async function POST(request: Request): Promise<Response> {
  const sent = await readPost(request, MOST_BYTES);
  if (sent instanceof Response) return sent;
  const { cik, follow: on } = sent.value;
  if (!isCik(cik) || typeof on !== "boolean") return answer(400, { problem: "Not a company" });
  try {
    const db = serverClient();
    if (!on) await unfollow(db, sent.user.id, cik);
    else if (!(await isCompany(guarded(requireUser, read), cik))) return answer(404, { problem: "No such company" });
    else if (!(await follow(db, cik))) return answer(409, { problem: "No more room" });
    // A page that is read after this moment has it.
    return answer(200, { at: Date.now() });
  } catch (e) {
    await report("Following a company", e);
    return answer(503, { problem: "The database did not answer" });
  }
}
