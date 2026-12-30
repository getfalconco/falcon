// Run: pnpm --filter web test
// Signing up and in, and who is somebody to the app's pages, against a sign-in service of our own instead of the network.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

process.env.NEXT_PUBLIC_SUPABASE_URL = "https://test.invalid";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "test";
delete process.env.ADMIN_USER_IDS;
process.env.ADMIN_EMAILS = "owner@example.com";
process.env.FALCON_TESTERS = "tester@example.com";

/** One request: its cookies and headers. */
const jar = new Map<string, string>();
/** The visitor's address, where a test is about it. */
let from = "";
const stand = {
  cookies: () => ({
    getAll: () => [...jar].map(([name, value]) => ({ name, value })),
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
    set: (name: string, value: string, options?: { maxAge?: number }) => void (options?.maxAge === 0 ? jar.delete(name) : jar.set(name, value)),
    delete: (name: string) => void jar.delete(name),
  }),
  headers: () => new Headers({ host: "app.getfalcon.co", ...(from && { "x-nf-client-connection-ip": from }) }),
};
const at = require.resolve("next/headers");
require.cache[at] = { ...module, id: at, filename: at, loaded: true, exports: stand } as unknown as NodeModule;
// Only the server's React has it. Here every call asks anew.
(require("react") as { cache?: unknown }).cache = (work: unknown) => work;

const { signIn, signUp, resendConfirmation, confirmEmail, sendReset, agree, deleteAccount } = require("./actions") as typeof import("./actions");
const { GET: confirm } = require("./confirm/route") as typeof import("./confirm/route");
const { accountUser, currentUser, requireUser, requireOwner } = require("../../lib/auth/server") as typeof import("../../lib/auth/server");
const { pace } = require("../../lib/auth/even") as typeof import("../../lib/auth/even");
const { agreementOf } = require("../../lib/auth/agreement") as typeof import("../../lib/auth/agreement");
const { TERMS_VERSION } = require("../../lib/terms") as typeof import("../../lib/terms");
const { forgetBrowser } = require("./forget") as typeof import("./forget");
const { NextRequest } = require("next/server") as typeof import("next/server");

let asked: string[] = [];
let account = { email: "tester@example.com", confirmed: true };
/** What the service does instead of its usual answer, by the end of the address. */
let odd: Record<string, () => Promise<Response> | Response> = {};
/** What arrived in the table, and what is in it. */
let kept: unknown[] = [];
let rows: { version: string; accepted_at: string }[] = [];
/** The usage notes, with whose session they came. */
let noted: string[] = [];
const person = () => ({ id: "u", aud: "authenticated", email: account.email, email_confirmed_at: account.confirmed ? "2026-12-01T00:00:00Z" : null, app_metadata: {}, user_metadata: {}, created_at: "2026-12-01T00:00:00Z" });
const session = () => ({ access_token: "a.b.c", refresh_token: "r", token_type: "bearer", expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: person() });
globalThis.fetch = async (input, init) => {
  const { pathname } = new URL(String(input));
  const path = pathname.replace(/^\/(auth|rest|storage)\/v1\//, "");
  const isNote = path === "rpc/note_demo_usage";
  if (isNote) noted.push(`${init?.body} ${new Headers(init?.headers).get("authorization")}`);
  else if (path !== "health") asked.push(path);
  const other = Object.entries(odd).find(([end]) => path.endsWith(end));
  if (other) return other[1]();
  if (path === "token") return account.confirmed ? Response.json(session()) : Response.json({ code: 400, error_code: "email_not_confirmed", msg: "Email not confirmed" }, { status: 400 });
  if (path === "verify") return Response.json(session());
  if (path === "signup" || path === "user") return Response.json(person());
  if (path === "account_terms" && init?.method === "POST") kept.push(JSON.parse(String(init.body)));
  if (path === "account_terms") return Response.json(rows);
  if (isNote) return Response.json(true);
  return Response.json({});
};
const cookie = () => jar.set("sb-test-auth-token", `base64-${Buffer.from(JSON.stringify(session())).toString("base64url")}`);
const PASSWORD = "Abcdefg1";
const TICKS = { adult: true, terms: TERMS_VERSION };
const refuse = (status: number, error_code: string, more: object = {}) => () => Response.json({ code: status, error_code, msg: error_code, ...more }, { status });
pace.ms = 60;

beforeEach(() => {
  asked = [];
  odd = {};
  kept = [];
  rows = [];
  noted = [];
  jar.clear();
  from = "";
  account = { email: "tester@example.com", confirmed: true };
  delete process.env.FALCON_SIGNUPS;
});

test("closed: nobody signs up, invited or not, and the service is not even asked", async () => {
  for (const value of [undefined, "closed", "open"]) {
    if (value) process.env.FALCON_SIGNUPS = value;
    for (const email of ["stranger@example.com", "tester@example.com", "owner@example.com"]) {
      assert.deepEqual(await signUp(email, PASSWORD, "/", TICKS), { problem: "closed" });
      assert.deepEqual(await resendConfirmation(email), { problem: "closed" });
      assert.deepEqual(await confirmEmail(email, "123456", "/", TICKS), { problem: "closed" });
    }
  }
  assert.deepEqual(asked, []);
});

test("closed: signing in with an address that was never confirmed sends no code", async () => {
  account.confirmed = false;
  assert.deepEqual(await signIn("tester@example.com", PASSWORD, "/"), { problem: "closed" });
  assert.deepEqual(asked, ["token"]);
});

test("closed: a link from an old sign-up email leaves nobody signed in", async () => {
  const visit = async (query: string) => (await confirm(new NextRequest(`https://app.getfalcon.co/auth/confirm?${query}`))).headers.get("location");
  assert.equal(await visit("token_hash=x&type=email"), "https://app.getfalcon.co/sign-up");
  assert.deepEqual([asked, jar.size], [[], 0]);
  // The other kind of link: only after it was used is it known what it was for.
  jar.set("sb-test-auth-token-code-verifier", `base64-${Buffer.from(JSON.stringify("verifier")).toString("base64url")}`);
  assert.equal(await visit("code=x"), "https://app.getfalcon.co/sign-up");
  assert.ok(asked.includes("logout"));
  assert.ok(![...jar.values()].some((v) => v.length > 0 && v.includes("access_token")) && !jar.has("sb-test-auth-token"));
  // A new password is not a new account.
  assert.equal(await visit("token_hash=x&type=recovery"), "https://app.getfalcon.co/reset-password");
});

test("closed: those who have an account sign in as before", async () => {
  assert.deepEqual(await signIn("tester@example.com", PASSWORD, "/workflows"), { goTo: "/workflows" });
});

test("invite: an address on the list signs up, any other gets the same answer and no account", async () => {
  process.env.FALCON_SIGNUPS = "invite";
  assert.deepEqual(await signUp("stranger@example.com", PASSWORD, "/", TICKS), { sent: true });
  assert.deepEqual(await resendConfirmation("stranger@example.com"), { sent: true });
  assert.deepEqual(await confirmEmail("stranger@example.com", "123456", "/", TICKS), { problem: "code" });
  assert.deepEqual(asked, []);
  assert.deepEqual(await signUp("tester@example.com", PASSWORD, "/", TICKS), { sent: true });
  assert.deepEqual(await resendConfirmation("tester@example.com"), { sent: true });
  assert.deepEqual(await confirmEmail("tester@example.com", "123456", "/", null), { goTo: "/" });
  assert.deepEqual(asked, ["signup", "resend", "verify"]);
});

test("invite: whatever the service does with an invited address, others hear the same after the same time", async () => {
  process.env.FALCON_SIGNUPS = "invite";
  pace.ms = 200;
  const timed = async (work: () => Promise<unknown>) => {
    const began = performance.now();
    return { answer: await work(), took: performance.now() - began };
  };
  const slow = (ms: number) => () => new Promise<Response>((resolve) => setTimeout(() => resolve(Response.json(person())), ms));
  const ways: Record<string, typeof odd> = {
    "made quickly": {},
    "made slowly": { signup: slow(100), resend: slow(100), verify: slow(100) },
    "not made in time": { signup: slow(600), resend: slow(600) },
    "leaked password": { signup: refuse(422, "weak_password", { weak_password: { reasons: ["pwned"] } }) },
    "has an account": { signup: refuse(422, "user_already_exists") },
    "too many": { signup: refuse(429, "over_email_send_rate_limit"), resend: refuse(429, "over_request_rate_limit") },
    "gives up in the middle": { signup: refuse(500, "unexpected_failure"), resend: refuse(500, "unexpected_failure") },
  };
  for (const [way, does] of Object.entries(ways)) {
    odd = does;
    for (const ask of [(email: string) => signUp(email, PASSWORD, "/", TICKS), (email: string) => resendConfirmation(email)]) {
      const [invited, other] = [await timed(() => ask("tester@example.com")), await timed(() => ask("stranger@example.com"))];
      assert.deepEqual([invited.answer, other.answer], [{ sent: true }, { sent: true }], way);
      for (const { took } of [invited, other]) assert.ok(took >= 195 && took < 450, `${way}: ${took}`);
    }
  }
  for (const does of [refuse(403, "otp_expired"), refuse(429, "over_request_rate_limit"), refuse(500, "unexpected_failure")]) {
    odd = { verify: does };
    for (const email of ["tester@example.com", "stranger@example.com"]) {
      const { answer, took } = await timed(() => confirmEmail(email, "123456", "/", TICKS));
      assert.deepEqual(answer, { problem: "code" }, email);
      assert.ok(took >= 195 && took < 450, `${email}: ${took}`);
    }
  }
  odd = {};
  assert.ok((await timed(() => confirmEmail("tester@example.com", "123456", "/", TICKS))).took < 195, "the right code does not wait");
  pace.ms = 60;
});

test("invite: what is wrong with the form, and an outage, is said about every address", async () => {
  process.env.FALCON_SIGNUPS = "invite";
  for (const email of ["tester@example.com", "stranger@example.com"]) {
    for (const [password, problem] of [["short", "passwordShort"], ["abcdefgh1", "passwordWeak"], ["ABCDEFGH1", "passwordWeak"], ["Abcdefghi", "passwordWeak"]]) assert.deepEqual(await signUp(email, password, "/", TICKS), { problem }, password);
    for (const ticks of [{ adult: false, terms: TERMS_VERSION }, { adult: true, terms: null }, { adult: true, terms: "2020-01-01" }, { adult: "yes", terms: TERMS_VERSION }, {}, null, undefined]) assert.deepEqual(await signUp(email, PASSWORD, "/", ticks as typeof TICKS), { problem: "ticks" }, JSON.stringify(ticks));
    odd = { health: () => new Response(null, { status: 503 }) };
    for (const answer of [await signUp(email, PASSWORD, "/", TICKS), await resendConfirmation(email), await confirmEmail(email, "123456", "/", TICKS)]) assert.deepEqual(answer, { problem: "unavailable" });
    odd = {};
  }
  assert.deepEqual(asked, []);
});

test("a forgotten password: the same words after the same time, with an account or without", async () => {
  for (const does of [{} as typeof odd, { recover: refuse(429, "over_email_send_rate_limit") }]) {
    odd = does;
    const began = performance.now();
    assert.deepEqual(await sendReset("anybody@example.com"), { sent: true });
    assert.ok(performance.now() - began >= 55);
  }
});

test("the ticks are kept with the first session, by version, and the time is not ours to say", async () => {
  process.env.FALCON_SIGNUPS = "invite";
  await signUp("tester@example.com", PASSWORD, "/", TICKS);
  assert.deepEqual(kept, [], "nobody is signed in yet");
  await confirmEmail("tester@example.com", "123456", "/", { adult: true, terms: "2020-01-01" });
  await confirmEmail("tester@example.com", "123456", "/", null);
  assert.deepEqual(kept, [], "not what was on the page: the app asks");
  assert.deepEqual(await confirmEmail("tester@example.com", "123456", "/", TICKS), { goTo: "/" });
  assert.deepEqual(kept, [{ version: TERMS_VERSION, adult: true }]);
  odd = { account_terms: refuse(404, "PGRST205") };
  assert.deepEqual(await confirmEmail("tester@example.com", "123456", "/", TICKS), { goTo: "/" }, "it is asked again in the app");
});

test("who has not agreed to today's text is asked, but nobody is locked out by a missing table", async () => {
  cookie();
  assert.deepEqual(await agreementOf("u"), { agreed: false, since: null });
  rows = [{ version: "2026-01-01", accepted_at: "2026-01-02T00:00:00Z" }];
  assert.deepEqual(await agreementOf("u"), { agreed: false, since: new Date("2026-01-02T00:00:00Z") });
  rows.push({ version: TERMS_VERSION, accepted_at: "2026-12-29T00:00:00Z" });
  assert.deepEqual(await agreementOf("u"), { agreed: true, since: new Date("2026-01-02T00:00:00Z") });
  odd = { account_terms: () => Response.json({ code: "PGRST205", message: "Could not find the table" }, { status: 404 }) };
  assert.deepEqual(await agreementOf("u"), { agreed: true, since: null });
  assert.deepEqual(await agree(TICKS), { problem: "notKept" });
  odd = {};
  assert.deepEqual(await agree({ ...TICKS, adult: false }), { problem: "ticks" });
  assert.deepEqual(await agree(TICKS), { goTo: "/" });
  jar.clear();
  assert.deepEqual(await agree(TICKS), { goTo: "/sign-in" });
  // The database refuses a day before the first text or after today.
  assert.ok(TERMS_VERSION >= "2026-12-29" && Date.parse(TERMS_VERSION) <= Date.now() + 86_400_000);
});

test("deleting the account takes the word and the password, and leaves no cookie", async () => {
  cookie();
  assert.deepEqual(await deleteAccount(PASSWORD, "yes"), { problem: "deleteWord" });
  assert.deepEqual(await deleteAccount("", "DELETE"), { problem: "passwordMissing" });
  assert.deepEqual(asked, []);
  odd = { token: refuse(400, "invalid_credentials") };
  assert.deepEqual(await deleteAccount("Wrong-1", "DELETE"), { problem: "passwordWrong" });
  odd = { delete_my_account: () => Response.json({ code: "42501", message: "Sign in again first" }, { status: 403 }) };
  assert.deepEqual(await deleteAccount(PASSWORD, "DELETE"), { problem: "notDeleted" });
  assert.ok(jar.has("sb-test-auth-token"), "still signed in");
  odd = {};
  asked = [];
  jar.set("sb-test-auth-token.1", "x").set("falcon-reset", "u").set("other", "y");
  assert.deepEqual(await deleteAccount(PASSWORD, " delete "), { goTo: "/account-deleted" });
  assert.deepEqual(asked, ["user", "token", "rpc/delete_my_account", "object/avatars"]);
  assert.deepEqual([...jar.keys()], ["other"]);
  assert.deepEqual(await deleteAccount(PASSWORD, "DELETE"), { goTo: "/sign-in" });
});

test("after that the browser forgets what it kept, but not what another account has not saved", () => {
  const all = new Map(["falcon.workflow.a", "falcon.workflows.started", "falcon.unsaved.u.a", "falcon.unsaved.u2.a", "falcon.welcome", "old"].map((key) => [key, "x"]));
  const storage = { get length() { return all.size; }, key: (i: number) => [...all.keys()][i] ?? null, removeItem: (key: string) => void all.delete(key) };
  forgetBrowser(storage, "u");
  assert.deepEqual([...all.keys()], ["falcon.unsaved.u2.a"]);
});

test("signing in is noted for those who are let in, with their own session, and a database that is down or slow holds nobody back", async () => {
  const NOTE = '{"event":"signed-in","page":null} Bearer a.b.c';
  await signIn("tester@example.com", PASSWORD, "/");
  assert.deepEqual(noted, [NOTE]);
  process.env.FALCON_SIGNUPS = "invite";
  await confirmEmail("tester@example.com", "123456", "/", TICKS);
  assert.deepEqual(noted, [NOTE, NOTE]);
  odd = { note_demo_usage: refuse(500, "57014") };
  assert.deepEqual(await signIn("tester@example.com", PASSWORD, "/"), { goTo: "/" });
  odd = { note_demo_usage: () => new Promise((resolve) => setTimeout(() => resolve(Response.json(true)), 3000)) };
  const started = Date.now();
  assert.deepEqual(await signIn("tester@example.com", PASSWORD, "/"), { goTo: "/" });
  assert.ok(Date.now() - started < 2000);
  odd = { token: refuse(400, "invalid_credentials"), verify: refuse(403, "otp_expired") };
  noted = [];
  await signIn("tester@example.com", PASSWORD, "/");
  await confirmEmail("tester@example.com", "123456", "/", TICKS);
  odd = {};
  account.email = "stranger@example.com";
  assert.deepEqual(await signIn("stranger@example.com", PASSWORD, "/"), { goTo: "/" });
  assert.deepEqual(noted, [], "not a wrong password or code, and not a stranger");
});

/** What Next throws to answer with a redirect or its 404 page. */
const thrown = (work: () => Promise<unknown>) => work().then(() => null, (e: { digest?: string }) => e.digest?.split(";").slice(0, 3).join(";") ?? String(e));

test("pages and routes: signed out, a stranger, somebody without the terms, a tester and the owner", async () => {
  assert.equal(await currentUser(), null);
  assert.equal(await thrown(requireUser), "NEXT_REDIRECT;replace;/sign-in");
  cookie();
  const see = async (email: string, confirmed = true) => {
    account = { email, confirmed };
    const user = await currentUser();
    return [user && user !== "unknown" && user.email, await thrown(requireUser), await thrown(requireOwner)];
  };
  // The layout asks for the ticks. What is below it must not be sent before.
  for (const before of [[], [{ version: "2026-01-01", accepted_at: "2026-01-02T00:00:00Z" }]]) {
    rows = before;
    for (const email of ["tester@example.com", "owner@example.com"]) assert.deepEqual(await see(email), [null, "NEXT_NOT_FOUND", "NEXT_NOT_FOUND"], email);
  }
  rows = [{ version: TERMS_VERSION, accepted_at: "2026-12-29T00:00:00Z" }];
  assert.deepEqual(await see("owner@example.com"), ["owner@example.com", null, null]);
  // Nobody can take it back, so it is not asked again.
  rows = [];
  assert.deepEqual(await see("tester@example.com"), ["tester@example.com", null, "NEXT_NOT_FOUND"]);
  // Not to /sign-in: that would send them back.
  for (const [email, confirmed] of [["stranger@example.com", true], ["tester@example.com", false], ["owner@example.com", false]] as const) assert.deepEqual(await see(email, confirmed), [null, "NEXT_NOT_FOUND", "NEXT_NOT_FOUND"], email);
  // The page that tells them why knows who they are.
  assert.equal(((await accountUser()) as { email: string }).email, "owner@example.com");
});

test("too many tries: one visitor is stopped before the service is asked, and the others are not", async () => {
  from = "203.0.113.9";
  odd = { token: refuse(400, "invalid_credentials"), verify: refuse(403, "otp_expired") };
  const answers = [];
  for (let i = 0; i < 17; i++) answers.push(await signIn("tester@example.com", "wrong", "/"));
  assert.deepEqual(answers, [...Array(15).fill({ problem: "wrong" }), { problem: "tooMany" }, { problem: "tooMany" }]);
  assert.equal(asked.length, 15);
  // The address in a link needs no account, and uses up the same tries as a typed code.
  asked = [];
  for (let i = 0; i < 12; i++) await confirm(new NextRequest(`https://app.getfalcon.co/auth/confirm?type=recovery&token_hash=${i}`));
  assert.equal(asked.length, 10);
  odd = {};
  from = "198.51.100.1";
  assert.deepEqual(await signIn("tester@example.com", PASSWORD, "/"), { goTo: "/" });
});
