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
const stand = {
  cookies: () => ({
    getAll: () => [...jar].map(([name, value]) => ({ name, value })),
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
    set: (name: string, value: string, options?: { maxAge?: number }) => void (options?.maxAge === 0 ? jar.delete(name) : jar.set(name, value)),
    delete: (name: string) => void jar.delete(name),
  }),
  headers: () => new Headers({ host: "app.getfalcon.co" }),
};
const at = require.resolve("next/headers");
require.cache[at] = { ...module, id: at, filename: at, loaded: true, exports: stand } as unknown as NodeModule;
// Only the server's React has it. Here every call asks anew.
(require("react") as { cache?: unknown }).cache = (work: unknown) => work;

const { signIn, signUp, resendConfirmation, confirmEmail } = require("./actions") as typeof import("./actions");
const { GET: confirm } = require("./confirm/route") as typeof import("./confirm/route");
const { accountUser, currentUser, requireUser, requireOwner } = require("../../lib/auth/server") as typeof import("../../lib/auth/server");
const { NextRequest } = require("next/server") as typeof import("next/server");

let asked: string[] = [];
/** What went to the database: only the usage notes do. */
let noted: string[] = [];
let database: "up" | "down" | "stuck" = "up";
let account = { email: "tester@example.com", confirmed: true };
const person = () => ({ id: "u", aud: "authenticated", email: account.email, email_confirmed_at: account.confirmed ? "2026-12-01T00:00:00Z" : null, app_metadata: {}, user_metadata: {}, created_at: "2026-12-01T00:00:00Z" });
const session = () => ({ access_token: "a.b.c", refresh_token: "r", token_type: "bearer", expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: person() });
globalThis.fetch = async (input, init) => {
  const { pathname } = new URL(String(input));
  if (pathname.startsWith("/rest/")) {
    noted.push(`${pathname} ${init?.body} ${new Headers(init?.headers).get("authorization")}`);
    if (database === "stuck") await new Promise((resolve) => setTimeout(resolve, 3000));
    return database === "up" ? Response.json(true) : Response.json({ code: "57014" }, { status: 500 });
  }
  asked.push(pathname.replace("/auth/v1/", ""));
  if (pathname.endsWith("/token")) return account.confirmed ? Response.json(session()) : Response.json({ code: 400, error_code: "email_not_confirmed", msg: "Email not confirmed" }, { status: 400 });
  if (pathname.endsWith("/verify")) return Response.json(session());
  if (pathname.endsWith("/signup") || pathname.endsWith("/user")) return Response.json(person());
  return Response.json({});
};
const cookie = () => jar.set("sb-test-auth-token", `base64-${Buffer.from(JSON.stringify(session())).toString("base64url")}`);
const PASSWORD = "Abcdefg1";

beforeEach(() => {
  asked = [];
  noted = [];
  database = "up";
  jar.clear();
  account = { email: "tester@example.com", confirmed: true };
  delete process.env.FALCON_SIGNUPS;
});

test("closed: nobody signs up, invited or not, and the service is not even asked", async () => {
  for (const value of [undefined, "closed", "open"]) {
    if (value) process.env.FALCON_SIGNUPS = value;
    for (const email of ["stranger@example.com", "tester@example.com", "owner@example.com"]) {
      assert.deepEqual(await signUp(email, PASSWORD, "/"), { problem: "closed" });
      assert.deepEqual(await resendConfirmation(email), { problem: "closed" });
      assert.deepEqual(await confirmEmail(email, "123456", "/"), { problem: "closed" });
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
  assert.deepEqual(await signUp("stranger@example.com", PASSWORD, "/"), { sent: true });
  assert.deepEqual(await resendConfirmation("stranger@example.com"), { sent: true });
  assert.deepEqual(await confirmEmail("stranger@example.com", "123456", "/"), { problem: "code" });
  assert.deepEqual(asked, []);
  assert.deepEqual(await signUp("tester@example.com", PASSWORD, "/"), { sent: true });
  assert.deepEqual(await resendConfirmation("tester@example.com"), { sent: true });
  assert.deepEqual(await confirmEmail("tester@example.com", "123456", "/"), { goTo: "/" });
  assert.deepEqual(asked, ["signup", "resend", "verify"]);
});

test("signing in is noted for those who are let in, with their own session, and a database that is down or slow holds nobody back", async () => {
  await signIn("tester@example.com", PASSWORD, "/");
  assert.deepEqual(noted, ['/rest/v1/rpc/note_demo_usage {"event":"signed-in","page":null} Bearer a.b.c']);
  database = "down";
  assert.deepEqual(await signIn("tester@example.com", PASSWORD, "/"), { goTo: "/" });
  database = "stuck";
  const started = Date.now();
  assert.deepEqual(await signIn("tester@example.com", PASSWORD, "/"), { goTo: "/" });
  assert.ok(Date.now() - started < 2000);
  assert.equal(noted.length, 3);
  account.email = "stranger@example.com";
  assert.deepEqual(await signIn("stranger@example.com", PASSWORD, "/"), { goTo: "/" });
  assert.equal(noted.length, 3, "a stranger's is not");
});

/** What Next throws to answer with a redirect or its 404 page. */
const thrown = (work: () => Promise<unknown>) => work().then(() => null, (e: { digest?: string }) => e.digest?.split(";").slice(0, 3).join(";") ?? String(e));

test("pages and routes: signed out, a stranger, a tester and the owner", async () => {
  assert.equal(await currentUser(), null);
  assert.equal(await thrown(requireUser), "NEXT_REDIRECT;replace;/sign-in");
  cookie();
  const see = async (email: string, confirmed = true) => {
    account = { email, confirmed };
    const user = await currentUser();
    return [user && user !== "unknown" && user.email, await thrown(requireUser), await thrown(requireOwner)];
  };
  assert.deepEqual(await see("owner@example.com"), ["owner@example.com", null, null]);
  assert.deepEqual(await see("tester@example.com"), ["tester@example.com", null, "NEXT_NOT_FOUND"]);
  // Not to /sign-in: that would send them back.
  for (const [email, confirmed] of [["stranger@example.com", true], ["tester@example.com", false], ["owner@example.com", false]] as const) assert.deepEqual(await see(email, confirmed), [null, "NEXT_NOT_FOUND", "NEXT_NOT_FOUND"], email);
  // The page that tells them why knows who they are.
  assert.equal(((await accountUser()) as { email: string }).email, "owner@example.com");
});
