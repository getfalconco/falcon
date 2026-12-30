// Run: pnpm --filter web test
// Switching emails on in /account and off from a link, against a service of our own instead of the network.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { stopPath } from "../../lib/emails/kinds";
import { TERMS_VERSION } from "../../lib/terms";

process.env.NEXT_PUBLIC_SUPABASE_URL = "https://test.invalid";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon";
delete process.env.ADMIN_USER_IDS;
process.env.ADMIN_EMAILS = "owner@example.com";
process.env.FALCON_TESTERS = "tester@example.com";

const ME = "22222222-2222-4222-8222-222222222222";
let account = "";
const person = () => ({ id: ME, aud: "authenticated", email: account, email_confirmed_at: "2026-12-01T00:00:00Z", app_metadata: {}, user_metadata: {}, created_at: "2026-12-01T00:00:00Z" });
const session = () => ({ access_token: "a.b.c", refresh_token: "r", token_type: "bearer", expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: person() });
const replace = (at: string, exports: unknown) => (require.cache[at] = { ...module, id: at, filename: at, loaded: true, exports } as unknown as NodeModule);
replace(require.resolve("next/headers"), {
  cookies: () => ({ getAll: () => (account ? [{ name: "sb-test-auth-token", value: `base64-${Buffer.from(JSON.stringify(session())).toString("base64url")}` }] : []), set: () => {} }),
  headers: () => new Headers({ host: "app.getfalcon.co" }),
});
let made: string[] = [];
replace(require.resolve("next/cache"), { revalidatePath: (...a: string[]) => void made.push(a.join(" ")) });
(require("react") as { cache?: unknown }).cache = (work: unknown) => work;

let calls: { path: string; body: any; auth: string | null }[] = [];
let code = "";
let tables: Record<string, object[]> = {};
globalThis.fetch = (async (input: string, init?: RequestInit) => {
  const { pathname } = new URL(String(input));
  if (pathname.endsWith("/user")) return Response.json(person());
  if (pathname.endsWith("/account_terms")) return Response.json([{ version: TERMS_VERSION, accepted_at: "2026-12-29T00:00:00Z" }]);
  if (code) return Response.json({ code, message: "secret" }, { status: 404 });
  const table = tables[pathname.split("/").at(-1)!];
  if (table) return Response.json(table);
  calls.push({ path: pathname, body: JSON.parse(String(init!.body)), auth: new Headers(init!.headers).get("authorization") });
  return new Response(null, { status: 204 });
}) as typeof fetch;

const { GET, POST } = require("./stop-emails/route") as typeof import("./stop-emails/route");
const { saveEmails } = require("./emails") as typeof import("./emails");
const { emailsOff, loadEmailSettings } = require("../../lib/emails/settings") as typeof import("../../lib/emails/settings");
const { serverClient } = require("../../lib/auth/server") as typeof import("../../lib/auth/server");

const logged: string[] = [];
console.error = (...a: unknown[]) => void logged.push(a.join(" "));
beforeEach(() => {
  [account, code, calls, made, logged.length] = ["tester@example.com", "", [], [], 0];
  tables = { demo_email_kinds: [], demo_email_settings: [] };
  process.env.FALCON_EMAILS = "on";
});

const CODE = "0a1b2c3d-1111-4111-8111-0123456789ab";
const ask = (path: string, method = "GET", more: RequestInit = {}, ip = "") => new Request(`https://app.getfalcon.co${path}`, { method, ...more, headers: { host: "app.getfalcon.co", ...(ip && { "x-nf-client-connection-ip": ip }), ...(more.headers as object) } });

test("a link in a mail: looking changes nothing, the button does it, without an account", async () => {
  account = "";
  const path = stopPath(CODE, ["trades"]);
  const seen = await GET(ask(path));
  assert.equal(seen.status, 200);
  const html = await seen.text();
  assert.deepEqual(calls, []);
  assert.equal(html.match(/<button/g)!.length, 1);
  assert.ok(html.includes(`<form method="post" action="${path.replace("&", "&amp;")}"><button type="submit">Stop emails about trades</button>`));
  assert.match(seen.headers.get("cache-control")!, /no-store/);

  const done = await POST(ask(path, "POST"));
  assert.equal(done.status, 200);
  assert.match(await done.text(), /Switched off: emails about trades\./);
  assert.deepEqual(calls, [{ path: "/rest/v1/rpc/stop_demo_emails", body: { code: CODE, kinds: ["trades"] }, auth: "Bearer anon" }]);
});

test("a mail program's own post works, whatever it sends, and never with the session of whoever is signed in", async () => {
  const form = new FormData();
  form.set("List-Unsubscribe", "One-Click");
  for (const body of [form, new URLSearchParams({ "List-Unsubscribe": "One-Click" }), undefined]) assert.equal((await POST(ask(stopPath(CODE, ["letter", "notices"]), "POST", { body }))).status, 200);
  assert.deepEqual(calls.map((c) => [c.auth, c.body.kinds.join()]), Array(3).fill(["Bearer anon", "letter,notices"]));
});

test("the page has nothing of an address that is not ours, and says nothing about whose code it is", async () => {
  for (const path of ["/emails/stop", "/emails/stop?t=x&k=trades", `/emails/stop?t=${CODE}&k=<script>`]) {
    for (const res of [await GET(ask(path)), await POST(ask(path, "POST"))]) {
      assert.equal(res.status, 400);
      assert.doesNotMatch(await res.text(), /<script|x&k/);
    }
  }
  assert.deepEqual(calls, []);
  // The database answers the same for every code, so there is nothing to tell apart. Here is what is shown when it does not answer.
  code = "PGRST202";
  const down = await POST(ask(stopPath(CODE, ["trades"]), "POST"));
  assert.equal(down.status, 503);
  assert.doesNotMatch((await down.text()) + logged.join(), /secret|0a1b2c3d/);
});

test("one visitor cannot keep the database busy with links", async () => {
  const from = async (ip: string) => (await POST(ask(stopPath(CODE, ["trades"]), "POST", {}, ip))).status;
  for (let i = 0; i < 60; i++) assert.equal(await from("203.0.113.9"), 200);
  assert.equal(await from("203.0.113.9"), 503);
  assert.equal(await from("203.0.113.10"), 200);
  assert.deepEqual(logged, []);
});

test("switching on: only known kinds and zones, only for who may use the app", async () => {
  assert.deepEqual(await saveEmails(["trades", "trades", "letter"], "Europe/Istanbul"), { sent: true });
  assert.deepEqual(calls.map((c) => [c.path, c.body, c.auth]), [["/rest/v1/rpc/set_demo_emails", { kinds: ["trades", "letter"], zone: "Europe/Istanbul" }, "Bearer a.b.c"]]);
  assert.deepEqual(made, ["/ layout"]);
  calls = [];
  for (const [kinds, zone] of [[["other"], "UTC"], ["trades", "UTC"], [["trades"], "Mars/Base"], [null, "UTC"], [["trades"], null]]) assert.deepEqual(await saveEmails(kinds as never, zone as never), { problem: "notKept" });
  for (const who of ["stranger@example.com", ""]) {
    account = who;
    assert.deepEqual(await saveEmails(["trades"], "UTC"), { goTo: "/sign-in" });
  }
  account = "tester@example.com";
  process.env.FALCON_EMAILS = "";
  assert.deepEqual(await saveEmails(["trades"], "UTC"), { problem: "notKept" });
  assert.deepEqual(calls, []);
  process.env.FALCON_EMAILS = "on";
  code = "XX000";
  assert.deepEqual(await saveEmails(["trades"], "UTC"), { problem: "notKept" });
  assert.doesNotMatch(logged.join(), /secret/);
});

test("what the pages know: nothing before the setting and the tables are there, and never another user's", async () => {
  const load = () => loadEmailSettings(serverClient(), ME);
  assert.deepEqual(await load(), { kinds: [], zone: null });
  assert.deepEqual(await emailsOff(serverClient(), ME), ["trades", "notices", "companies", "letter"]);
  tables = { demo_email_kinds: [{ user_id: ME, kind: "letter" }, { user_id: ME, kind: "trades" }, { user_id: ME, kind: "later" }], demo_email_settings: [{ user_id: ME, zone: "UTC" }] };
  assert.deepEqual(await load(), { kinds: ["trades", "letter"], zone: "UTC" });
  assert.deepEqual(await emailsOff(serverClient(), ME), ["notices", "companies"]);
  tables.demo_email_kinds = [{ user_id: "other", kind: "letter" }];
  await assert.rejects(load, /another user/);
  code = "PGRST205";
  assert.equal(await load(), null);
  assert.deepEqual(await emailsOff(serverClient(), ME), []);
  code = "XX000";
  assert.deepEqual(await emailsOff(serverClient(), ME), [], "an error hides the line and no page");
  delete process.env.FALCON_EMAILS;
  assert.equal(await load(), null);
});
