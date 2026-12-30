import assert from "node:assert/strict";
import { test } from "node:test";
import { alertText, alerter, cut, discord, isWay, kindOf, spotOf, type Trouble } from "./alerts";

const SECRETS = /tester@example\.com|postgres|secret|eyJ|AAPL|zelqd|https?:|\?|token/;

test("of an error only its kind, the place in the code and the version are told, never its message", () => {
  const errors = [
    Object.assign(new Error("connect ECONNREFUSED postgres://falcon_reader:secret@db.example.com:6543"), { code: "ECONNREFUSED" }),
    new TypeError("Cannot read AAPL of tester@example.com"),
    new Error("GET https://x.supabase.co/rest/v1/demo?token=eyJhbGciOi failed"),
    Object.assign(new Error("x"), { name: "Price of AAPL is 12", code: "tester@example.com" }),
    "tester@example.com typed a secret",
    { message: "secret" },
    null,
    undefined,
  ];
  assert.deepEqual(errors.map(kindOf), ["ECONNREFUSED", "TypeError", "Error", "Error", "Error", "Error", "Error", "Error"]);
  assert.equal(kindOf(new Error("Could not read the demo portfolio (42501)")), "42501");
  assert.equal(kindOf(new Error("Could not read the demo portfolio (PGRST116)")), "PGRST116");
  assert.equal(kindOf(new Error("Nobody holds this (GOOGL)")), "Error");
  for (const error of errors) {
    const text = alertText({ where: "Events page, events", kind: kindOf(error), spot: spotOf((error as Error | null)?.stack), version: "0ac76337b2c4d5e6f70819a2b3c4d5e6f7081920" }, 3);
    assert.doesNotMatch(text, SECRETS);
    assert.match(text, /^Falcon app error: Events page, events, \w+( at [\w.-]+:\d+:\d+)?, version 0ac7633\. It happened 3 times since the last message\.$/);
  }
  assert.doesNotMatch(alertText({ where: "Search", kind: "Error", version: "v" }, 1), /times/);
});

test("the place in the code is a file's name with a line, whoever wrote the stack", () => {
  assert.equal(spotOf("TypeError: x\n    at f (https://app.getfalcon.co/_next/static/chunks/app/app/events/page-1f2e.js:1:2345)\n    at g (b.js:1:1)"), "page-1f2e.js:1:2345");
  assert.equal(spotOf("f@https://app.getfalcon.co/_next/static/chunks/12-ab.js:1:9"), "12-ab.js:1:9", "Safari and Firefox");
  assert.equal(spotOf("Error: x\n    at node:internal/process:1:1\n    at q (C:\\Users\\zelqd\\node_modules\\pg\\client.js:5:6)\n    at h (C:\\Users\\zelqd\\app\\.next\\server\\app\\app\\page.js:7:8)"), "page.js:7:8");
  for (const stack of [undefined, 5, "", "Error: tester@example.com", "at https://app.getfalcon.co/company/AAPL:1:2", "at /search?q=secret.js:1:1x"]) assert.equal(spotOf(stack), null, String(stack));
});

test("what Next.js throws to show another page is no error", () => {
  assert.ok(isWay({ digest: "NEXT_REDIRECT;replace;/sign-in;307;" }) && isWay({ digest: "NEXT_NOT_FOUND" }));
  assert.ok(!isWay(new Error("x")) && !isWay({ digest: "123" }) && !isWay(null));
});

test("Discord: nobody is pinged, the text has its size, and the webhook's address is in no error", async () => {
  const webhook = "https://discord.test/api/webhooks/1/secret";
  const sent: { url: string; body: { content: string; allowed_mentions: unknown; flags: number } }[] = [];
  const http = (status: number) =>
    (async (url: string, init: { body: string }) => {
      sent.push({ url, body: JSON.parse(init.body) });
      if (!status) throw new TypeError(`fetch ${webhook} failed`);
      return new Response(null, { status });
    }) as unknown as typeof fetch;
  await discord(webhook, `@everyone ${"x".repeat(1889)}\u{1F600}${"y".repeat(500)}`, http(204));
  assert.deepEqual([sent[0].url, sent[0].body.allowed_mentions, sent[0].body.flags], [webhook, { parse: [] }, 4]);
  assert.equal(sent[0].body.content.length, 1899, "not through the middle of the emoji");
  for (const status of [0, 404, 429, 500]) {
    const error = await discord(webhook, "x", http(status)).then(() => null, (e: Error) => e);
    assert.ok(error, String(status));
    assert.doesNotMatch(`${error.message} ${error.stack} ${JSON.stringify(error)}`, /secret|discord\.test/);
  }
  assert.equal(cut("abcdef", 4, ".."), "ab..");
});

/** Several processes of the site with one database, which decides as the real one does (packages/data-jobs/test/demo-usage.test.ts). */
function setUp(processes = 1) {
  const t = { now: 1e12, sent: [] as string[], asked: 0, down: false, deaf: false };
  const told = new Map<string, { at: number; held: number }>();
  const claim = async (what: string, times: number) => {
    t.asked++;
    if (t.down) throw new Error("no database");
    const last = told.get(what);
    if (last && last.at > t.now - 3_600_000) {
      last.held += times;
      return null;
    }
    told.set(what, { at: t.now, held: 0 });
    return (last?.held ?? 0) + times;
  };
  const send = async (text: string) => {
    if (t.deaf) throw new Error("Discord is down");
    t.sent.push(text);
  };
  return { t, tells: Array.from({ length: processes }, () => alerter({ claim, send, now: () => t.now })) };
}
const TROUBLE: Trouble = { where: "Search", kind: "TypeError", version: "v1" };

test("the same error is told once an hour, over all processes, and then with how often it happened", async () => {
  const { t, tells } = setUp(3);
  for (let i = 0; i < 59; i++) {
    for (const tell of tells) await tell(TROUBLE);
    t.now += 60_000;
  }
  assert.equal(t.sent.length, 1);
  assert.equal(t.sent[0], "Falcon app error: Search, TypeError, version v1.");
  // Another place or kind is another error.
  await tells[0]({ ...TROUBLE, kind: "RangeError" });
  await tells[0]({ ...TROUBLE, where: "Events page" });
  assert.equal(t.sent.length, 3);
  t.now += 60_000;
  await tells[0](TROUBLE);
  assert.equal(t.sent.length, 4);
  assert.match(t.sent[3], /It happened 177 times since the last message/);
});

test("an error in a loop neither floods Discord nor the database", async () => {
  const { t, tells } = setUp();
  for (let i = 0; i < 10_000; i++) await tells[0](TROUBLE);
  assert.deepEqual([t.sent.length, t.asked], [1, 1]);
});

test("without the database each process tells it once an hour, and five different ones at most", async () => {
  const { t, tells } = setUp();
  t.down = true;
  for (let i = 0; i < 50; i++) {
    await tells[0](TROUBLE);
    t.now += 60_000;
  }
  assert.equal(t.sent.length, 1);
  for (let i = 0; i < 20; i++) await tells[0]({ ...TROUBLE, where: `Place ${i}` });
  assert.equal(t.sent.length, 5);
});

test("a Discord that is down is nobody's problem", async () => {
  const { t, tells } = setUp();
  t.deaf = true;
  await tells[0](TROUBLE);
  assert.equal(t.sent.length, 0);
});
