/** What every small route that takes a POST from the app's own pages asks first. */
import { hostOf } from "@/lib/auth/paths";
import { currentUser, type User } from "@/lib/auth/server";
import { fromApp, readBody } from "./workflows/run/answer";

export const answer = (status: number, body: object) => Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

/** The user and the JSON they sent, of at most `most` bytes, or the refusal to send back. */
export async function readPost(request: Request, most: number): Promise<{ user: User; value: Record<string, unknown> } | Response> {
  // The middleware lets nobody in without a session. This asks again, so that the route does not depend on it.
  const user = await currentUser();
  if (user === "unknown") return answer(503, { problem: "The sign-in service did not answer" });
  if (!user) return answer(401, { problem: "Signed out" });
  if (!fromApp(request.headers, hostOf(request.headers))) return answer(403, { problem: "Not from this app" });
  if (!/^application\/json\b/i.test(request.headers.get("content-type") ?? "")) return answer(415, { problem: "Not JSON" });
  const text = await readBody(request, most);
  if (text === null) return answer(413, { problem: "Too long" });
  try {
    const value: unknown = JSON.parse(text);
    if (typeof value === "object" && value !== null) return { user, value: value as Record<string, unknown> };
  } catch {
    // Said below.
  }
  return answer(400, { problem: "It is not complete JSON" });
}
