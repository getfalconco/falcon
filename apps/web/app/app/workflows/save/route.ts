/**
 * Workflows in the account: GET gives all of them, POST does one of the things in saving.ts. It is a route and not an
 * action because a browser may send the last change while it leaves the page. Whose they are comes from the session alone.
 */
import { hostOf } from "@/lib/auth/paths";
import { currentUser, serverClient } from "@/lib/auth/server";
import { report } from "@/lib/report";
import { fromApp, readBody } from "../run/answer";
import { act, loadWorkflows } from "../saved";
import type { Loaded, Reply } from "../saving";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** A workflow of 200 KB and what is said about it. */
const MOST_BYTES = 230_000;

/** `at`: by the server's clock, so that a page knows which of two answers is the later one. */
const answer = (status: number, body: Loaded | (Reply & { at: number }) | { problem: string }) => Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

/** The middleware lets nobody in without a session. This asks again, so that the route does not depend on it. */
async function signedIn(work: (userId: string) => Promise<Response>): Promise<Response> {
  const user = await currentUser();
  if (user === "unknown") return answer(503, { problem: "The sign-in service did not answer" });
  if (!user) return answer(401, { problem: "Signed out" });
  return work(user.id).catch(async (error) => {
    await report("Workflows, saving", error);
    return answer(503, { problem: "The database did not answer" });
  });
}

export async function GET(): Promise<Response> {
  return signedIn(async (userId) => {
    const at = Date.now();
    return answer(200, { user: userId, at, entries: await loadWorkflows(serverClient(), userId) });
  });
}

export async function POST(request: Request): Promise<Response> {
  return signedIn(async (userId) => {
    if (!fromApp(request.headers, hostOf(request.headers))) return answer(403, { problem: "Not from this app" });
    if (!/^application\/json\b/i.test(request.headers.get("content-type") ?? "")) return answer(415, { problem: "Not JSON" });
    const text = await readBody(request, MOST_BYTES);
    if (text === null) return answer(200, { problem: "long", at: Date.now() });
    let asked: { user?: unknown } | null;
    try {
      asked = JSON.parse(text);
    } catch {
      return answer(400, { problem: "Not complete JSON" });
    }
    // Somebody else has signed in since the page was opened: its work is not theirs.
    if (asked?.user !== userId) return answer(401, { problem: "Signed out" });
    const reply = await act(serverClient(), userId, asked);
    return reply ? answer(200, { ...reply, at: Date.now() }) : answer(400, { problem: "Nothing that can be asked" });
  });
}
