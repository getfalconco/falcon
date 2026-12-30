/** An error that somebody saw in the browser: POST { page, kind, stack, digest, version } to /problem on the app host. Told on Discord, the same one once an hour. */
import { serverClient } from "@/lib/auth/server";
import { VERSION, tell } from "@/lib/report";
import { noteUsage } from "@/lib/usage";
import { answer, readPost } from "../post";
import { readProblem } from "./problem";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** So many from one person are told in an hour. All errors together may be told 20 times, so nobody can use that up and hide the others. */
const TOLD = 10;
const told = new Map<string, { n: number; until: number }>();

function mayTell(person: string, now = Date.now()): boolean {
  let mine = told.get(person);
  if (!mine || mine.until <= now) told.set(person, (mine = { n: 0, until: now + 3_600_000 }));
  return ++mine.n <= TOLD;
}

export async function POST(request: Request): Promise<Response> {
  const post = await readPost(request, 8_000);
  if (post instanceof Response) return post;
  // 20 an hour from one person. Without the database it is told all the same: that is what may be wrong.
  if ((await noteUsage(serverClient(), "error")) === false) return answer(429, { problem: "Too many" });
  const trouble = readProblem(post.value, VERSION);
  console.error(`${trouble.where}: ${trouble.kind}${trouble.spot ? ` at ${trouble.spot}` : ""}`);
  if (mayTell(post.user.id)) await tell(trouble);
  return answer(200, {});
}
