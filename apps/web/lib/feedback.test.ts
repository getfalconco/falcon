// Run: cd packages/engine && node --import tsx --test ../../apps/web/lib/feedback.test.ts
// Feedback: validation, mention suppression and markdown escaping, the missing-webhook path, the 429 retry. fetch is always mocked.
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildDiscordPayload, escapeDiscord, feedbackSchema, handleFeedback, type DiscordPayload } from "./feedback";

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
  const calls: { url: string; body: DiscordPayload }[] = [];
  const impl = (async (url: string, init?: RequestInit) => {
    calls.push({ url, body: JSON.parse(String(init?.body)) as DiscordPayload });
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
  assert.deepEqual(names, ["Page", "User", "Theme", "App version", "Time"]);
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
