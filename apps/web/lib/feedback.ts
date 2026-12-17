import { z } from "zod";
import { checkFiles, type CheckedFile } from "./feedback-files";
import { APP_VERSION, FEEDBACK_CATEGORIES, FEEDBACK_UNAVAILABLE, MESSAGE_MAX, MESSAGE_MIN, type FeedbackCategory } from "./feedback-copy";

/**
 * Member feedback from "Send feedback" in the app's account menu
 * (app/app/_components/shell/FeedbackPanel.tsx), posted by POST /api/feedback
 * to a Discord channel through a webhook.
 *
 * Server-only env (never NEXT_PUBLIC_*):
 *   FEEDBACK_DISCORD_WEBHOOK_URL  the channel's webhook URL. Unset, the route
 *                                 answers 503 `feedback_unavailable` and the
 *                                 form says feedback isn't available yet.
 *
 * Body: { category: "bug" | "idea" | "other", message: 5-2000 characters,
 *         contact?: boolean, context?: { page?, theme?, appVersion? } }
 * as JSON, or as multipart with that JSON in `payload` and up to 4 images or
 * videos in `files` (4.5 MB together; lib/feedback-files.ts checks them).
 * Unknown keys are dropped. The member's email is read from the verified
 * session (never the body) and only sent when `contact` is true.
 *
 * Discord payload: one embed, title and colour by category, the message
 * (markdown escaped, mentions broken) as its description, fields for page,
 * user, email (only with consent), theme, app version and attachments, the
 * time as the embed's timestamp (shown in its footer), and
 * `allowed_mentions: { parse: [] }` so nothing in it can ping anyone.
 * Attachments go along as `files[n]` with `payload_json`; the first image is
 * the embed's image (attachment://), the rest show under it.
 */

export { APP_VERSION, FEEDBACK_CATEGORIES, FEEDBACK_UNAVAILABLE, MESSAGE_MAX, MESSAGE_MIN, type FeedbackCategory };
export const FEEDBACK_WEBHOOK_ENV = "FEEDBACK_DISCORD_WEBHOOK_URL";

/** Control characters (except tab and newline) out, ends trimmed. */
const clean = (s: string) => s.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").trim();
/** A one-line context value: whitespace collapsed, capped. */
const contextText = (max: number) =>
  z
    .string()
    .transform((s) => clean(s).replace(/\s+/g, " ").slice(0, max))
    .optional();

export const feedbackSchema = z.object({
  category: z.enum(FEEDBACK_CATEGORIES),
  message: z
    .string()
    .transform(clean)
    .pipe(
      z
        .string()
        .min(MESSAGE_MIN, `Write at least ${MESSAGE_MIN} characters.`)
        .max(MESSAGE_MAX, `Keep it under ${MESSAGE_MAX} characters.`),
    ),
  contact: z.boolean().optional().default(false),
  // Only these keys are kept (z.object drops the rest), each capped.
  context: z
    .object({
      page: contextText(120),
      theme: z.enum(["light", "dark"]).optional(),
      appVersion: contextText(40),
    })
    .optional()
    .default({}),
});
export type FeedbackInput = z.infer<typeof feedbackSchema>;

/**
 * Discord markdown escaped and mentions broken: a backslash before each
 * markdown character, and a zero-width space after every "@" so @everyone,
 * @here and <@id> neither ping (allowed_mentions does that too) nor render.
 */
export function escapeDiscord(text: string): string {
  return text.replace(/[\\*_~`|>#[\]()-]/g, (c) => `\\${c}`).replace(/@/g, "@​");
}

const TITLE: Record<FeedbackCategory, string> = { bug: "Bug report", idea: "Idea", other: "Feedback" };
/** Red, Falcon iris, grey. */
const COLOR: Record<FeedbackCategory, number> = { bug: 0xe5484d, idea: 0x6e56cf, other: 0x8b8d98 };

export type FeedbackSender = { userId: string | null; email: string | null; preview: boolean };

export type DiscordPayload = {
  username: string;
  allowed_mentions: { parse: [] };
  embeds: {
    title: string;
    description: string;
    color: number;
    fields: { name: string; value: string; inline: boolean }[];
    timestamp: string;
    footer: { text: string };
    image?: { url: string };
  }[];
  attachments?: { id: number; filename: string }[];
};

export function buildDiscordPayload(input: FeedbackInput, sender: FeedbackSender, now: Date = new Date(), files: readonly Pick<CheckedFile, "type" | "filename">[] = []): DiscordPayload {
  const field = (name: string, value: string, inline = true) => ({ name, value: value.slice(0, 1024) || "-", inline });
  const fields = [
    field("Page", escapeDiscord(input.context.page || "Unknown")),
    field("User", sender.preview ? "Preview (no account)" : sender.userId ? `\`${sender.userId.replace(/`/g, "")}\`` : "Unknown"),
  ];
  if (input.contact && sender.email) fields.push(field("Email", `\`${sender.email.replace(/`/g, "")}\``));
  fields.push(
    field("Theme", input.context.theme ?? "Unknown"),
    field("App version", escapeDiscord(input.context.appVersion || "Unknown")),
  );
  if (files.length) fields.push(field("Attachments", escapeDiscord(files.map((f) => f.filename).join(", ")), false));
  const image = files.find((f) => f.type.startsWith("image/"));
  return {
    username: "Falcon feedback",
    allowed_mentions: { parse: [] },
    embeds: [
      {
        title: sender.preview ? `${TITLE[input.category]} (preview)` : TITLE[input.category],
        description: escapeDiscord(input.message).slice(0, 4096),
        color: COLOR[input.category],
        fields,
        timestamp: now.toISOString(),
        footer: { text: sender.preview ? "preview" : input.contact ? "member, can be contacted" : "member" },
        ...(image ? { image: { url: `attachment://${image.filename}` } } : {}),
      },
    ],
    ...(files.length ? { attachments: files.map((f, id) => ({ id, filename: f.filename })) } : {}),
  };
}

type Fetch = typeof fetch;
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** A 429 asking to wait longer than this is a failure, not a retry. */
const MAX_RETRY_WAIT_MS = 5_000;

/**
 * POST the payload, each attempt cut off after `timeoutMs`; a 429 is retried
 * once after Discord's retry_after (body, seconds) or Retry-After header.
 */
export async function postToDiscord(
  url: string,
  payload: DiscordPayload,
  { fetchImpl = fetch, sleep = wait, timeoutMs = 8_000, files = [] }: { fetchImpl?: Fetch; sleep?: (ms: number) => Promise<void>; timeoutMs?: number; files?: readonly CheckedFile[] } = {},
): Promise<{ ok: true } | { ok: false; status: number | null }> {
  // Built for each attempt: a FormData body is read once.
  const request = (): { body: BodyInit; headers?: Record<string, string> } => {
    if (!files.length) return { body: JSON.stringify(payload), headers: { "Content-Type": "application/json" } };
    const form = new FormData();
    form.append("payload_json", JSON.stringify(payload));
    files.forEach((f, i) => {
      const bytes = f.data.buffer.slice(f.data.byteOffset, f.data.byteOffset + f.data.byteLength) as ArrayBuffer;
      form.append(`files[${i}]`, new Blob([bytes], { type: f.type }), f.filename);
    });
    return { body: form };
  };
  for (let attempt = 0; attempt < 2; attempt++) {
    let res: Response;
    try {
      res = await fetchImpl(url, { method: "POST", ...request(), signal: AbortSignal.timeout(timeoutMs) });
    } catch {
      return { ok: false, status: null };
    }
    if (res.ok) return { ok: true };
    if (res.status !== 429 || attempt > 0) return { ok: false, status: res.status };
    const reply = (await res.json().catch(() => null)) as { retry_after?: unknown } | null;
    const seconds = typeof reply?.retry_after === "number" ? reply.retry_after : Number(res.headers.get("retry-after"));
    const ms = Number.isFinite(seconds) && seconds >= 0 ? Math.ceil(seconds * 1000) : 1_000;
    if (ms > MAX_RETRY_WAIT_MS) return { ok: false, status: 429 };
    await sleep(ms);
  }
  return { ok: false, status: 429 };
}

export type FeedbackResult =
  | { status: 200; body: { ok: true } }
  | { status: 400 | 413 | 502 | 503; body: { ok: false; code: "invalid" | "invalid_file" | "too_large" | "delivery_failed" | "feedback_unavailable"; error: string } };


/**
 * Everything after the route's origin, sign-in and rate-limit checks:
 * validate, check the files, build, post. Logs never carry the message,
 * the email or any file's contents.
 */
export async function handleFeedback(
  raw: unknown,
  sender: FeedbackSender,
  {
    env = process.env,
    fetchImpl,
    sleep,
    now,
    files: rawFiles = [],
  }: { env?: Record<string, string | undefined>; fetchImpl?: Fetch; sleep?: (ms: number) => Promise<void>; now?: Date; files?: readonly Uint8Array[] } = {},
): Promise<FeedbackResult> {
  const parsed = feedbackSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const error = issue?.path[0] === "message" ? issue.message : "Check the form and try again.";
    return { status: 400, body: { ok: false, code: "invalid", error } };
  }
  const checked = checkFiles(rawFiles);
  if (!checked.ok) return { status: checked.status, body: { ok: false, code: checked.code, error: checked.error } };
  const url = env[FEEDBACK_WEBHOOK_ENV]?.trim() ?? "";
  if (!/^https:\/\//.test(url)) {
    console.warn(`[feedback] ${FEEDBACK_WEBHOOK_ENV} is ${url ? "not an https URL" : "not set"}; feedback is off`);
    return { status: 503, body: { ok: false, code: "feedback_unavailable", error: FEEDBACK_UNAVAILABLE } };
  }
  const files = checked.files;
  const sent = await postToDiscord(url, buildDiscordPayload(parsed.data, sender, now, files), { fetchImpl, sleep, files, timeoutMs: files.length ? 20_000 : 8_000 });
  if (!sent.ok) {
    console.error(`[feedback] Discord webhook failed (${sent.status ?? "network or timeout"}), category ${parsed.data.category}, ${files.length} file(s)`);
    return { status: 502, body: { ok: false, code: "delivery_failed", error: "Your feedback could not be sent. Try again in a minute." } };
  }
  return { status: 200, body: { ok: true } };
}
