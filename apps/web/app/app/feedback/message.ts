/** Reads what the Feedback form sent, and writes the message for the owner's Discord channel. */
import { cut, isVersion, shortVersion } from "@/lib/alerts";

/** The database has the same limits (supabase/migrations, demo_feedback). */
export const MOST_LETTERS = 4000;
export const MOST_PICTURE = 1_000_000;
/** All of it as JSON, where the picture is a third longer. */
export const MOST_BYTES = 1_400_000;

/** What a picture is by its first bytes, whatever its name says. Null for anything else: an SVG is a page that can run scripts. */
export function pictureType(bytes: Uint8Array): "png" | "jpeg" | "webp" | null {
  const starts = (...at: number[]) => at.every((b, i) => bytes[i] === b);
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "png";
  if (starts(0xff, 0xd8, 0xff)) return "jpeg";
  return starts(0x52, 0x49, 0x46, 0x46) && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP" ? "webp" : null;
}

export type Feedback = { body: string; page: string; version: string; screenshot: string | null };

/** The page's path without what comes after it: a search or a workflow's name could be there. */
export const pathOf = (page: unknown) => (typeof page === "string" && /^\/[A-Za-z0-9._%/-]{0,199}(?=$|[?#])/.exec(page)?.[0]) || "/";

export function readFeedback({ body, page, version, screenshot }: Record<string, unknown>): Feedback | { problem: string } {
  // Without what a database cannot keep: control characters, and halves of an emoji.
  const text = typeof body === "string" ? body.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]|\p{Surrogate}/gu, "").trim() : "";
  if (!text) return { problem: "There is no text" };
  if (text.length > MOST_LETTERS) return { problem: "The text is too long" };
  if (!isVersion(version)) return { problem: "Not a version" };
  if (screenshot === undefined || screenshot === null) return { body: text, page: pathOf(page), version, screenshot: null };
  if (typeof screenshot !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(screenshot)) return { problem: "Not a picture" };
  const bytes = Buffer.from(screenshot, "base64");
  if (bytes.length > MOST_PICTURE) return { problem: "The picture is too large" };
  // The form draws the picture anew and sends a JPEG, so everything else in the file is gone: where it was taken, or a script.
  if (pictureType(bytes) !== "jpeg" || bytes.at(-2) !== 0xff || bytes.at(-1) !== 0xd9) return { problem: "Not a JPEG" };
  return { body: text, page: pathOf(page), version, screenshot: bytes.toString("base64") };
}

/** How an account is named outside the database, and beside its address on /data/testers. */
export const shortId = (userId: string) => userId.slice(0, 8);

/** Who it is from is said by the short id, never the address. The text shows as it was typed: nothing in it is a link, a mention or bold. */
export function feedbackText({ body, page, version, screenshot }: Feedback, userId: string): string {
  const plain = body.replace(/[\\*_~`|<>[\]()#@:-]/g, "\\$&").replace(/^/gm, "> ");
  const about = `Page ${page.replace(/[_*~]/g, "\\$&")}, version ${shortVersion(version)}.${screenshot ? " With a screenshot, on /data/testers." : ""}`;
  return `**Feedback from ${shortId(userId)}**\n${cut(plain, 1500, " ... (all of it is on /data/testers)")}\n${about}`;
}
