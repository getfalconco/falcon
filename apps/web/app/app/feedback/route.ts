/** Keeps what somebody wrote in the Feedback form, and tells the owner on Discord: POST { body, page, version, screenshot? } to /feedback on the app host. */
import { discord } from "@/lib/alerts";
import { serverClient } from "@/lib/auth/server";
import { report } from "@/lib/report";
import { answer, readPost } from "../post";
import { MOST_BYTES, feedbackText, readFeedback } from "./message";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const post = await readPost(request, MOST_BYTES);
  if (post instanceof Response) return post;
  const feedback = readFeedback(post.value);
  if ("problem" in feedback) return answer(400, feedback);

  // Whose it is and when, the database takes from the session and its own clock. It also counts how many there were.
  const { data: kept, error } = await serverClient().rpc("send_demo_feedback", feedback);
  if (error) {
    await report("Feedback, keeping it", error);
    return answer(503, { problem: "The database did not keep it" });
  }
  if (!kept) return answer(429, { problem: "Too many" });

  // It is kept, so a Discord that does not answer is the owner's trouble and not the sender's.
  const webhook = process.env.FEEDBACK_DISCORD_WEBHOOK_URL;
  if (webhook) await discord(webhook, feedbackText(feedback, post.user.id)).catch((e) => report("Feedback, telling it on Discord", e));
  return answer(200, {});
}
