// Run: cd packages/engine && node --import tsx --test ../../apps/web/lib/feedback.test.ts
// Feedback: validation, mention suppression and markdown escaping, the missing-webhook path, the 429 retry. fetch is always mocked.
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildDiscordPayload, escapeDiscord, feedbackSchema, handleFeedback, type DiscordPayload } from "./feedback";
import { MAX_TOTAL_BYTES } from "./feedback-copy";
import { checkFiles, sniffType, stripJpegMetadata, stripPngMetadata } from "./feedback-files";

const member = { userId: "user-1", email: "pat@example.com", preview: false };
const ok = { category: "bug", message: "The chart is blank on NVDA", context: { page: "NVDA stock page", theme: "dark", appVersion: "web 0.1.0" } };
const WEBHOOK = { FEEDBACK_DISCORD_WEBHOOK_URL: "https://discord.example/api/webhooks/1/x" };
const quiet = <T>(fn: () => Promise<T>) => {
  const { warn, error } = console;
  console.warn = console.error = () => {};
  return fn().finally(() => {
    console.warn = warn;
    console.error = error;
  });
};

/** A fetch that answers from `replies` in turn and records what was sent. */
function mockFetch(replies: Response[]) {
  const calls: { url: string; body: DiscordPayload; form: FormData | null }[] = [];
  const impl = (async (url: string, init?: RequestInit) => {
    const form = init?.body instanceof FormData ? init.body : null;
    calls.push({ url, body: JSON.parse(form ? String(form.get("payload_json")) : String(init?.body)) as DiscordPayload, form });
    return replies.shift() ?? new Response(null, { status: 204 });
  }) as typeof fetch;
  return { impl, calls };
}

test("validation: category enum, message 5-2000 after trimming, contact defaults off", () => {
  assert.equal(feedbackSchema.safeParse(ok).success, true);
  assert.equal(feedbackSchema.safeParse({ ...ok, category: "praise" }).success, false);
  assert.equal(feedbackSchema.safeParse({ ...ok, message: "   hey   " }).success, false);
  assert.equal(feedbackSchema.safeParse({ ...ok, message: "x".repeat(2001) }).success, false);
  assert.equal(feedbackSchema.safeParse({ ...ok, message: "x".repeat(2000) }).success, true);
  assert.equal(feedbackSchema.safeParse({ category: "idea" }).success, false);
  const parsed = feedbackSchema.parse({ category: "idea", message: "  Dark charts please  " });
  assert.equal(parsed.message, "Dark charts please");
  assert.equal(parsed.contact, false);
  assert.deepEqual(parsed.context, {});
});

test("validation: context keys whitelisted and capped, control characters dropped", () => {
  const parsed = feedbackSchema.parse({
    ...ok,
    email: "spoof@example.com",
    context: { page: `  ${"p".repeat(300)}\u0007`, appVersion: "v".repeat(99), cookie: "secret", theme: "dark" },
  });
  assert.equal("email" in parsed, false);
  assert.deepEqual(Object.keys(parsed.context).sort(), ["appVersion", "page", "theme"]);
  assert.equal(parsed.context.page!.length, 120);
  assert.equal(parsed.context.appVersion!.length, 40);
  assert.equal(feedbackSchema.safeParse({ ...ok, context: { theme: "sepia" } }).success, false);
});

test("escaping: markdown characters get a backslash, mentions are broken", () => {
  assert.equal(escapeDiscord("**bold** _it_ `code` ~~s~~ ||spoiler||"), "\\*\\*bold\\*\\* \\_it\\_ \\`code\\` \\~\\~s\\~\\~ \\|\\|spoiler\\|\\|");
  assert.equal(escapeDiscord("[click](https://x.co)"), "\\[click\\]\\(https://x.co\\)");
  assert.equal(escapeDiscord("# Big\n> quote\n- item"), "\\# Big\n\\> quote\n\\- item");
  assert.equal(escapeDiscord("a\\b"), "a\\\\b");
  const pinged = escapeDiscord("@everyone @here <@123> <@&456>");
  assert.equal(pinged.includes("@everyone"), false);
  assert.equal(pinged.includes("@here"), false);
  assert.equal(pinged.includes("<@1"), false);
  assert.equal(pinged.includes("<@&"), false);
});

test("payload: no mentions allowed, email only with consent, preview marked", () => {
  const now = new Date("2026-12-12T15:00:00Z");
  const input = feedbackSchema.parse({ ...ok, message: "@everyone look *here*" });
  const p = buildDiscordPayload(input, member, now);
  assert.deepEqual(p.allowed_mentions, { parse: [] });
  const embed = p.embeds[0]!;
  assert.equal(embed.title, "Bug report");
  assert.equal(embed.description, "@​everyone look \\*here\\*");
  assert.equal(embed.timestamp, now.toISOString());
  const names = embed.fields.map((f) => f.name);
  assert.deepEqual(names, ["Page", "User", "Theme", "App version"]);
  assert.equal(embed.image, undefined);
  assert.equal(p.attachments, undefined);
  assert.equal(JSON.stringify(p).includes("pat@example.com"), false);

  const consented = buildDiscordPayload({ ...input, contact: true }, member, now).embeds[0]!;
  assert.equal(consented.fields.find((f) => f.name === "Email")?.value, "`pat@example.com`");

  const preview = buildDiscordPayload({ ...input, category: "idea", contact: true }, { userId: null, email: null, preview: true }, now);
  assert.equal(preview.embeds[0]!.title, "Idea (preview)");
  assert.equal(preview.embeds[0]!.footer.text, "preview");
  assert.equal(preview.embeds[0]!.fields.find((f) => f.name === "User")?.value, "Preview (no account)");
  assert.notEqual(preview.embeds[0]!.color, embed.color);
});

test("missing webhook env: 503 feedback_unavailable, nothing fetched", async () => {
  const { impl, calls } = mockFetch([]);
  for (const env of [{}, { FEEDBACK_DISCORD_WEBHOOK_URL: "  " }, { FEEDBACK_DISCORD_WEBHOOK_URL: "http://insecure" }]) {
    const r = await quiet(() => handleFeedback(ok, member, { env, fetchImpl: impl }));
    assert.equal(r.status, 503);
    assert.equal(r.body.ok, false);
    assert.equal(!r.body.ok && r.body.code, "feedback_unavailable");
  }
  assert.equal(calls.length, 0);
});

test("invalid body: 400 before the webhook is looked at", async () => {
  const { impl, calls } = mockFetch([]);
  const r = await handleFeedback({ ...ok, message: "hi" }, member, { env: WEBHOOK, fetchImpl: impl });
  assert.equal(r.status, 400);
  assert.equal(!r.body.ok && r.body.code, "invalid");
  assert.equal(calls.length, 0);
});

test("delivery: posts once to the env URL; one retry on 429 after retry_after; 502 on failure", async () => {
  const sent = mockFetch([new Response(null, { status: 204 })]);
  assert.equal((await handleFeedback(ok, member, { env: WEBHOOK, fetchImpl: sent.impl })).status, 200);
  assert.equal(sent.calls.length, 1);
  assert.equal(sent.calls[0]!.url, WEBHOOK.FEEDBACK_DISCORD_WEBHOOK_URL);
  assert.deepEqual(sent.calls[0]!.body.allowed_mentions, { parse: [] });

  const waits: number[] = [];
  const sleep = async (ms: number) => void waits.push(ms);
  const limited = mockFetch([Response.json({ retry_after: 1.25 }, { status: 429 }), new Response(null, { status: 204 })]);
  assert.equal((await handleFeedback(ok, member, { env: WEBHOOK, fetchImpl: limited.impl, sleep })).status, 200);
  assert.equal(limited.calls.length, 2);
  assert.deepEqual(waits, [1250]);

  const twice = mockFetch([Response.json({ retry_after: 0.1 }, { status: 429 }), Response.json({ retry_after: 0.1 }, { status: 429 })]);
  const r = await quiet(() => handleFeedback(ok, member, { env: WEBHOOK, fetchImpl: twice.impl, sleep }));
  assert.equal(r.status, 502);
  assert.equal(twice.calls.length, 2);

  const down = (async () => {
    throw new Error("timeout");
  }) as typeof fetch;
  assert.equal((await quiet(() => handleFeedback(ok, member, { env: WEBHOOK, fetchImpl: down }))).status, 502);
});

// Smallest headers each type is recognised by.
const bytes = (...parts: (number[] | string)[]) => new Uint8Array(parts.flatMap((p) => (typeof p === "string" ? [...p].map((c) => c.charCodeAt(0)) : p)));
const PNG = bytes([0x89], "PNG\r\n\x1a\n", [0, 0, 0, 0], "IEND", [0xae, 0x42, 0x60, 0x82]);
const JPEG = bytes([0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2], [0xff, 0xda, 0, 2, 9, 9, 0xff, 0xd9]);
const GIF = bytes("GIF89a", [1, 0, 1, 0]);
const WEBP = bytes("RIFF", [4, 0, 0, 0], "WEBPVP8 ");
const MP4 = bytes([0, 0, 0, 24], "ftypisom", [0, 0, 0, 0]);
const MOV = bytes([0, 0, 0, 20], "ftypqt  ", [0, 0, 0, 0]);
const WEBM = bytes([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x82, 0x84], "webm");

test("magic bytes: each accepted type by its header, never by name; others rejected", () => {
  assert.equal(sniffType(PNG), "image/png");
  assert.equal(sniffType(JPEG), "image/jpeg");
  assert.equal(sniffType(GIF), "image/gif");
  assert.equal(sniffType(WEBP), "image/webp");
  assert.equal(sniffType(MP4), "video/mp4");
  assert.equal(sniffType(MOV), "video/quicktime");
  assert.equal(sniffType(WEBM), "video/webm");
  assert.equal(sniffType(bytes([0x1a, 0x45, 0xdf, 0xa3], "matroska")), null);
  assert.equal(sniffType(bytes("%PDF-1.7")), null);
  assert.equal(sniffType(bytes("<svg xmlns")), null);
  assert.equal(sniffType(bytes("MZ", [0x90, 0])), null);
  assert.equal(sniffType(new Uint8Array()), null);
});

test("metadata: JPEG loses APP1 (EXIF/GPS) and APP13, PNG loses eXIf and text chunks, image data kept", () => {
  const exif = [0xff, 0xe1, 0, 8, ...[..."Exif"].map((c) => c.charCodeAt(0)), 0, 0];
  const withExif = bytes([0xff, 0xd8], [0xff, 0xe0, 0, 4, 1, 2], exif, [0xff, 0xed, 0, 4, 7, 7], [0xff, 0xda, 0, 2, 9, 9, 0xff, 0xd9]);
  assert.deepEqual([...stripJpegMetadata(withExif)], [...JPEG]);
  const broken = bytes([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff]);
  assert.equal(stripJpegMetadata(broken), broken);

  const chunk = (type: string, data: number[]) => bytes([0, 0, 0, data.length], type, data, [1, 2, 3, 4]);
  const ihdr = chunk("IHDR", [1, 1, 1]);
  const idat = chunk("IDAT", [5, 5]);
  const iend = chunk("IEND", []);
  const sig = PNG.subarray(0, 8);
  const tagged = new Uint8Array([...sig, ...ihdr, ...chunk("eXIf", [9]), ...chunk("tEXt", [8, 8]), ...idat, ...iend]);
  assert.deepEqual([...stripPngMetadata(tagged)], [...sig, ...ihdr, ...idat, ...iend]);
});

test("files: count, total size and type checked; renamed by detected type", () => {
  const ok = checkFiles([PNG, MOV]);
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.ok && ok.files.map((f) => [f.filename, f.type]), [
    ["feedback-1.png", "image/png"],
    ["feedback-2.mov", "video/quicktime"],
  ]);
  const many = checkFiles([PNG, PNG, PNG, PNG, PNG]);
  assert.equal(!many.ok && many.code, "invalid_file");
  const big = checkFiles([new Uint8Array(MAX_TOTAL_BYTES - 10), PNG]);
  assert.equal(!big.ok && big.status, 413);
  assert.equal(checkFiles([new Uint8Array(MAX_TOTAL_BYTES - PNG.length), PNG]).ok, false);
  const fakeImage = checkFiles([bytes("<html>not a png</html>")]);
  assert.equal(!fakeImage.ok && fakeImage.code, "invalid_file");
});

test("attachments: oversize and wrong type are refused before Discord is called", async () => {
  const { impl, calls } = mockFetch([]);
  const big = await handleFeedback(ok, member, { env: WEBHOOK, fetchImpl: impl, files: [new Uint8Array(MAX_TOTAL_BYTES + 1)] });
  assert.equal(big.status, 413);
  assert.equal(!big.body.ok && big.body.code, "too_large");
  const wrong = await handleFeedback(ok, member, { env: WEBHOOK, fetchImpl: impl, files: [bytes("%PDF-1.7")] });
  assert.equal(wrong.status, 400);
  assert.equal(calls.length, 0);
});

test("attachments: multipart with payload_json and files[n]; first image is the embed image; retry rebuilds the body", async () => {
  const sleep = async () => {};
  const sent = mockFetch([Response.json({ retry_after: 0.1 }, { status: 429 }), new Response(null, { status: 204 })]);
  const r = await handleFeedback(ok, member, { env: WEBHOOK, fetchImpl: sent.impl, sleep, files: [MP4, JPEG, PNG] });
  assert.equal(r.status, 200);
  assert.equal(sent.calls.length, 2);
  assert.notEqual(sent.calls[0]!.form, sent.calls[1]!.form);
  const { form, body } = sent.calls[1]!;
  assert.ok(form);
  assert.deepEqual(body.attachments, [
    { id: 0, filename: "feedback-1.mp4" },
    { id: 1, filename: "feedback-2.jpg" },
    { id: 2, filename: "feedback-3.png" },
  ]);
  assert.deepEqual(body.embeds[0]!.image, { url: "attachment://feedback-2.jpg" });
  assert.deepEqual(body.allowed_mentions, { parse: [] });
  assert.equal(body.embeds[0]!.fields.find((f) => f.name === "Attachments")?.value, "feedback\\-1.mp4, feedback\\-2.jpg, feedback\\-3.png");
  const files = [0, 1, 2].map((i) => form.get(`files[${i}]`) as File);
  assert.deepEqual(files.map((f) => [f.name, f.type]), [
    ["feedback-1.mp4", "video/mp4"],
    ["feedback-2.jpg", "image/jpeg"],
    ["feedback-3.png", "image/png"],
  ]);
  assert.deepEqual([...new Uint8Array(await files[1]!.arrayBuffer())], [...JPEG]);
  assert.equal(form.get("files[3]"), null);
});
