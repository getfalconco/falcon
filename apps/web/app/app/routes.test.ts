// The small routes for feedback, usage and errors, and the owner's picture route, against a service of our own instead of the network.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { TERMS_VERSION } from "../../lib/terms";

process.env.NEXT_PUBLIC_SUPABASE_URL = "https://test.invalid";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "test";
delete process.env.ADMIN_USER_IDS;
process.env.ADMIN_EMAILS = "owner@example.com";
process.env.FALCON_TESTERS = "tester@example.com";
process.env.FEEDBACK_DISCORD_WEBHOOK_URL = "https://discord.invalid/feedback";
process.env.ALERTS_DISCORD_WEBHOOK_URL = "https://discord.invalid/alerts";
// Only the live site tells errors.
(process.env as Record<string, string>).NODE_ENV = "production";

const HOST = "app.getfalcon.co";
let account = "tester@example.com";
const person = () => ({ id: "22222222-2222-4222-8222-222222222222", aud: "authenticated", email: account, email_confirmed_at: "2026-12-01T00:00:00Z", app_metadata: {}, user_metadata: {}, created_at: "2026-12-01T00:00:00Z" });
const session = () => ({ access_token: "a.b.c", refresh_token: "r", token_type: "bearer", expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: person() });
const stand = {
  cookies: () => ({ getAll: () => (account ? [{ name: "sb-test-auth-token", value: `base64-${Buffer.from(JSON.stringify(session())).toString("base64url")}` }] : []), set: () => {} }),
  headers: () => new Headers({ host: HOST }),
};
const replace = (at: string, exports: unknown) => (require.cache[at] = { ...module, id: at, filename: at, loaded: true, exports } as unknown as NodeModule);
replace(require.resolve("next/headers"), stand);
(require("react") as { cache?: unknown }).cache = (work: unknown) => work;

/** The database that the owner's pages and the alerts use. */
let claims: string[] = [];
let picture: Buffer | null = null;
let companies: string[] = [];
let reads = 0;
replace(require.resolve("../../lib/falcon/db"), {
  read: async (sql: string, params: string[]) => (reads++, sql.includes("symbols from falcon.companies") ? (companies.length ? [{ cik: "320193", ticker: "AAPL", name: "Apple Inc.", sector: null, symbols: ["AAPL"] }] : Promise.reject(new Error("down"))) : sql.includes("falcon.companies") ? companies.filter((cik) => cik === params[0]) : [{ picture }]),
  claimAlert: async (what: string) => (claims.includes(what) ? null : claims.push(what) && 1),
});

let answers: { rest: unknown; discord: number; code?: string } = { rest: true, discord: 204 };
let calls: { path: string; body: any }[] = [];
let messages: { to: string; text: string }[] = [];
globalThis.fetch = (async (input: string, init?: { body?: string }) => {
  const url = new URL(String(input));
  if (url.hostname === "discord.invalid") {
    messages.push({ to: url.pathname, text: JSON.parse(init!.body!).content });
    return new Response(null, { status: answers.discord });
  }
  if (url.pathname.endsWith("/user")) return Response.json(person());
  if (url.pathname.endsWith("/account_terms")) return Response.json([{ version: TERMS_VERSION, accepted_at: "2026-12-29T00:00:00Z" }]);
  calls.push({ path: url.pathname, body: init!.body ? JSON.parse(init!.body) : url.search });
  if (answers.code) return Response.json({ code: answers.code, message: "secret" }, { status: 400 });
  return answers.rest === "down" ? Response.json({ code: "57P01", message: "secret" }, { status: 500 }) : Response.json(answers.rest);
}) as typeof fetch;

const { POST: feedback } = require("./feedback/route") as typeof import("./feedback/route");
const { POST: follow } = require("./follow/route") as typeof import("./follow/route");
const { POST: usage } = require("./usage/route") as typeof import("./usage/route");
const { POST: problem } = require("./problem/route") as typeof import("./problem/route");
const { GET: search } = require("./search/route") as typeof import("./search/route");
const { GET: list } = require("./search/list/route") as typeof import("./search/list/route");
const { GET: screenshot } = require("./data/testers/screenshot/route") as typeof import("./data/testers/screenshot/route");

const ask = (body: unknown, headers: Record<string, string> = {}) => new Request(`https://${HOST}/x`, { method: "POST", headers: { host: HOST, origin: `https://${HOST}`, "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
const quiet = console.error;
let logged: string[] = [];
console.error = (...a: unknown[]) => void logged.push(a.join(" "));
process.on("exit", () => (console.error = quiet));

beforeEach(() => {
  account = "tester@example.com";
  answers = { rest: true, discord: 204 };
  [claims, calls, messages, logged, picture, companies, reads] = [[], [], [], [], null, ["320193"], 0];
});
const FORM = { body: "It is slow", page: "/workflows?id=mine", version: "v1", screenshot: null };

test("all of them refuse a visitor, a stranger, another site, another format and too much", async () => {
  for (const [route, body] of [[feedback, FORM], [usage, { event: "company" }], [follow, { cik: "320193", follow: true }], [problem, { page: "events" }]] as const) {
    account = "stranger@example.com";
    assert.equal((await route(ask(body))).status, 401);
    account = "";
    assert.equal((await route(ask(body))).status, 401);
    account = "tester@example.com";
    assert.equal((await route(ask(body, { origin: "https://evil.example" }))).status, 403);
    assert.equal((await route(ask(body, { origin: "https://getfalcon.co" }))).status, 403);
    assert.equal((await route(ask(body, { "content-type": "text/plain" }))).status, 415);
    assert.equal((await route(ask("{"))).status, 400);
    assert.equal((await route(ask("null"))).status, 400);
    assert.equal((await route(ask({ ...body, more: "x".repeat(1_500_000) }))).status, 413);
  }
  assert.deepEqual([calls, messages], [[], []]);
});

test("feedback is kept first, then told, without the address", async () => {
  assert.equal((await feedback(ask(FORM))).status, 200);
  assert.deepEqual(calls, [{ path: "/rest/v1/rpc/send_demo_feedback", body: { ...FORM, page: "/workflows" } }]);
  assert.deepEqual(messages, [{ to: "/feedback", text: "**Feedback from 22222222**\n> It is slow\nPage /workflows, version v1." }]);
});

test("feedback: a Discord that does not answer changes nothing for the sender, and the owner hears of it", async () => {
  answers.discord = 500;
  assert.equal((await feedback(ask(FORM))).status, 200);
  assert.equal(calls.length, 1);
  assert.deepEqual(claims, ["Feedback, telling it on Discord: HTTP_500"]);
  assert.doesNotMatch(logged.join(), /discord\.invalid/);
});

test("feedback: what the database did not keep is not said to be received, and is not told", async () => {
  answers.rest = "down";
  assert.equal((await feedback(ask(FORM))).status, 503);
  assert.deepEqual(messages.map((m) => m.to), ["/alerts"]);
  answers.rest = false;
  assert.equal((await feedback(ask(FORM))).status, 429);
  assert.equal(messages.length, 1);
});

test("usage: only the events that a page may send, and nothing beside them", async () => {
  assert.equal((await usage(ask({ event: "page", page: "events" }))).status, 200);
  assert.equal((await usage(ask({ event: "workflow-on" }))).status, 200);
  assert.deepEqual(calls.map((c) => c.body), [{ event: "page", page: "events" }, { event: "workflow-on", page: null }]);
  for (const body of [{}, { event: "signed-in" }, { event: "feedback" }, { event: "searched" }, { event: "page" }, { event: "page", page: "/company/AAPL" }, { event: "company", page: "AAPL" }, { event: ["page"], page: "events" }]) assert.equal((await usage(ask(body))).status, 400, JSON.stringify(body));
  assert.equal(calls.length, 2);
  answers.rest = false;
  assert.equal((await usage(ask({ event: "company" }))).status, 429);
  answers.rest = "down";
  assert.equal((await usage(ask({ event: "company" }))).status, 503);
});

test("follow: a company that Falcon has, for whoever is signed in, and a browser can name nobody else", async () => {
  const began = Date.now();
  const res = await follow(ask({ cik: "320193", follow: true, user_id: "1" }));
  assert.equal(res.status, 200);
  assert.ok(((await res.json()) as { at: number }).at >= began);
  assert.deepEqual(calls, [{ path: "/rest/v1/demo_follows", body: { cik: 320193 } }]);
  assert.equal((await follow(ask({ cik: "7", follow: true }))).status, 404, "no such company");
  for (const body of [{}, { cik: 320193, follow: true }, { cik: "320193" }, { cik: "0", follow: true }, { cik: "1); drop", follow: true }]) assert.equal((await follow(ask(body))).status, 400, JSON.stringify(body));
  assert.equal(calls.length, 1);
  // To stop, nobody has to ask whether there is such a company.
  assert.equal((await follow(ask({ cik: "7", follow: false }))).status, 200);
  assert.equal(calls[1].body, "?user_id=eq.22222222-2222-4222-8222-222222222222&cik=eq.7");
});

test("follow: no room is said, and without its table or its database nothing is said to be saved", async () => {
  answers.code = "FAL03";
  assert.equal((await follow(ask({ cik: "320193", follow: true }))).status, 409);
  assert.deepEqual(messages, []);
  answers.code = "PGRST205";
  assert.equal((await follow(ask({ cik: "320193", follow: true }))).status, 503);
  assert.deepEqual(claims, ["Following a company: PGRST205"]);
  assert.doesNotMatch(logged.join(), /secret|320193/);
});

test("the search and its list: for whoever is let in, read once for everybody, and nothing of the account in the list", async () => {
  const found = (q: string) => search(new Request(`https://${HOST}/search?q=${q}`));
  for (const nobody of ["stranger@example.com", ""]) {
    account = nobody;
    for (const res of [await list(), await found("aapl")]) assert.deepEqual([res.status, await res.json()], [401, { problem: "Signed out" }]);
  }
  assert.deepEqual([reads, calls], [0, []]);
  account = "tester@example.com";
  companies = [];
  assert.equal((await list()).status, 503);
  // A failure is not kept for long.
  await new Promise((done) => setTimeout(done, 2_050));
  companies = ["320193"];
  answers.rest = [{ user_id: person().id, cik: 7 }];
  reads = 0;
  const all = await list();
  assert.equal(all.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(await all.json(), { sectors: [], ciks: [320193], tickers: ["AAPL"], names: ["Apple Inc."], sector: [-1], symbols: {} });
  assert.equal(calls.length, 0);
  const { companies: some, known } = await (await found("app")).json();
  assert.deepEqual([some, known.ciks], [[{ cik: "320193", ticker: "AAPL", name: "Apple Inc.", sector: null }], ["7"]]);
  assert.deepEqual((await (await found("")).json()).companies, []);
  assert.equal(reads, 1);
});

test("an error in the browser is noted and told once, and nothing that was sent with it gets through", async () => {
  const body = { page: "events", kind: "TypeError", stack: "TypeError: tester@example.com searched secret\n    at f (https://app.getfalcon.co/_next/static/chunks/page-1f.js:1:23)", version: "v1", message: "secret" };
  for (let i = 0; i < 3; i++) assert.equal((await problem(ask(body))).status, 200);
  assert.deepEqual(calls.map((c) => c.body), Array(3).fill({ event: "error", page: null }));
  assert.deepEqual(messages, [{ to: "/alerts", text: "Falcon app error: events page, in the browser, TypeError at page-1f.js:1:23, version v1." }]);
  assert.doesNotMatch(logged.join(), /tester@|secret/);
  await problem(ask({ page: "tester@example.com", kind: "my secret", stack: "secret", version: "a secret", digest: "secret" }));
  assert.equal(messages[1].text, "Falcon app error: other page, in the browser, Error, version development.");
  await problem(ask({ page: "data", kind: "Error", digest: "1234567890" }));
  assert.equal(messages[2].text, "Falcon app error: data page, on the server, error 1234567890, version development.");
  // Too many from one person are not told, and without the database they are.
  answers.rest = false;
  assert.equal((await problem(ask({ page: "portfolio" }))).status, 429);
  assert.equal(messages.length, 3);
  answers.rest = "down";
  assert.equal((await problem(ask({ page: "portfolio" }))).status, 200);
  assert.equal(messages.length, 4);
});

test("a picture is for the owner only, and is never more than a picture to the browser", async () => {
  picture = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
  const look = (query: string) => screenshot(new Request(`https://${HOST}/data/testers/screenshot${query}`)).then((r) => r, (e: { digest?: string }) => e.digest);
  assert.equal(await look("?id=1"), "NEXT_NOT_FOUND", "a tester");
  assert.equal(reads, 0);
  account = "owner@example.com";
  const res = (await look("?id=1")) as Response;
  assert.deepEqual([res.status, res.headers.get("content-type"), res.headers.get("x-content-type-options"), res.headers.get("content-security-policy"), res.headers.get("cache-control")], [200, "image/jpeg", "nosniff", "default-src 'none'; sandbox", "private, no-store"]);
  for (const query of ["", "?id=", "?id=1;drop", "?id=-1"]) assert.equal(((await look(query)) as Response).status, 404, query);
  assert.equal(reads, 1);
  picture = null;
  assert.equal(((await look("?id=2")) as Response).status, 404);
});

test("errors: one person cannot use up all messages of an hour", async () => {
  for (let i = 0; i < 20; i++) assert.equal((await problem(ask({ page: "data", kind: "Error", digest: String(i) }))).status, 200);
  assert.ok(messages.length <= 10, String(messages.length));
});

test("what came after past events: only for those who may see what comes from prices", async () => {
  process.env.FALCON_WORKFLOW_DATA = "none";
  const { GET } = await import("./events/after/route");
  const ask = async (query: string) => (await GET(new Request(`https://${HOST}/events/after?${query}`))).status;
  account = "tester@example.com";
  for (const query of ["kind=buyback&cik=1", "kind=x"]) assert.equal(await ask(query), 404, query);
  account = "owner@example.com";
  for (const query of ["", "kind=x", "kind=toString", "kind=buyback&cik=1%20or", "kind=buyback&at=x"]) assert.equal(await ask(query), 400, query);
  assert.equal(await ask("kind=buyback&cik=1&at=2026-12-22T15:00:00Z"), 503, "without the files");
  process.env.FALCON_PRICE_VIEWS = "testers";
  account = "tester@example.com";
  assert.equal(await ask("kind=buyback&cik=1"), 503);
  account = "stranger@example.com";
  assert.equal(await ask("kind=buyback&cik=1"), 401);
  delete process.env.FALCON_PRICE_VIEWS;
});
