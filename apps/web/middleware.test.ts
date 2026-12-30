// Run: pnpm --filter web test
// Which address each host answers.
import assert from "node:assert/strict";
import { generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { readdirSync } from "node:fs";
import { test } from "node:test";
import { NextRequest } from "next/server";
import { middleware } from "./middleware";

// A sign-in service of our own, instead of the network.
process.env.NEXT_PUBLIC_SUPABASE_URL = "https://test.invalid";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "test";
delete process.env.ADMIN_USER_IDS;
process.env.ADMIN_EMAILS = "owner@example.com";
process.env.FALCON_TESTERS = "Tester@Example.com, second@example.com";
const COOKIE = "sb-test-auth-token";
const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const stranger = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey;
const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
const now = () => Math.floor(Date.now() / 1000);

function token(claims: object, key: KeyObject = privateKey, seconds = 3600): string {
  const text = `${part({ alg: "ES256", typ: "JWT", kid: "k" })}.${part({ exp: now() + seconds, role: "authenticated", ...claims })}`;
  return `${text}.${sign("sha256", Buffer.from(text), { key, dsaEncoding: "ieee-p1363" }).toString("base64url")}`;
}
const TESTER = { sub: "u", email: "tester@example.com" };
const session = (seconds = 3600, claims: object = TESTER) => ({ access_token: token(claims, privateKey, seconds), refresh_token: "r", token_type: "bearer", expires_in: seconds, expires_at: now() + seconds, user: { id: "u" } });
const signedIn = (seconds?: number, claims?: object) => `${COOKIE}=base64-${part(session(seconds, claims))}`;

let service: "up" | "down" = "up";
let calls = 0;
globalThis.fetch = async (input) => {
  calls++;
  if (service === "down") throw new TypeError("fetch failed");
  const path = new URL(String(input)).pathname;
  if (path.endsWith("/jwks.json")) return Response.json({ keys: [{ ...publicKey.export({ format: "jwk" }), kid: "k", alg: "ES256", use: "sig", key_ops: ["verify"] }] });
  return path.endsWith("/token") ? Response.json(session()) : Response.json({}, { status: 404 });
};
const visit = (host: string, path: string, headers: Record<string, string> = {}, method = "GET") => middleware(new NextRequest(`http://${host}${path}`, { method, headers: { host, ...headers } }));

const APP = "app.getfalcon.co";
const ADMIN = "admin.getfalcon.co";
const SITES = ["getfalcon.co", "www.getfalcon.co", "deploy-preview-1--falcon.netlify.app", "localhost:3000"];

/** "next", "404", or the status and address of a redirect. */
async function outcome(host: string, path: string, headers: Record<string, string> = {}): Promise<string> {
  const res = await middleware(new NextRequest(`http://${host}${path}`, { headers: { host, ...headers } }));
  const location = res.headers.get("location");
  if (location) return `${res.status} ${location}`;
  const rewrite = res.headers.get("x-middleware-rewrite");
  if (rewrite) return new URL(rewrite).pathname === "/404" ? "404" : `rewrite ${rewrite}`;
  assert.equal(res.headers.get("x-middleware-next"), "1", `${host}${path}`);
  return "next";
}

const HOME = "307 https://getfalcon.co/";
const APP_HOME = "307 https://app.getfalcon.co/";

test("the site's pages, the news API and the functions pass", async () => {
  for (const host of SITES) {
    for (const path of ["/", "/research", "/research/kestrel", "/research/lanner", "/research/saker", "/waitlist", "/terms", "/privacy", "/api/news?limit=1", "/sw.js", "/version", "/.netlify/functions/news-process-background"]) {
      assert.equal(await outcome(host, path), "next", `${host}${path}`);
    }
  }
});

test("sign-in and sign-up asked for on the site are on the app host, query dropped", async () => {
  for (const host of SITES) {
    const app = host === "localhost:3000" ? "http://app.localhost:3000" : "https://app.getfalcon.co";
    for (const path of ["/sign-in", "/sign-up"]) assert.equal(await outcome(host, `${path}?next=/app`), `307 ${app}${path}`, `${host}${path}`);
    for (const path of ["/account", "/account/sign-in", "/account/unavailable"]) assert.equal(await outcome(host, path), APP_HOME, `${host}${path}`);
  }
});

test("the old web app's other addresses go to the home page, query dropped", async () => {
  for (const host of SITES) {
    for (const path of ["/sign-in/x", "/login?next=/app", "/signup", "/welcome"]) {
      assert.equal(await outcome(host, path), HOME, `${host}${path}`);
    }
    for (const path of ["/apple", "/application", "/loginx"]) assert.equal(await outcome(host, path), "next", `${host}${path}`);
  }
});

test("/app and everything below it go to the app host; a development server shows the page itself", async () => {
  for (const host of SITES) {
    for (const path of ["/app/settings?tab=1", "/app/sign-in"]) assert.equal(await outcome(host, path), APP_HOME, `${host}${path}`);
    for (const path of ["/app", "/app/data/testers", "/app/company/AAPL"]) assert.equal(await outcome(host, path), host === "localhost:3000" ? "next" : APP_HOME, `${host}${path}`);
  }
});

test("app host: signed out, the app leads to sign-in and back", async () => {
  assert.equal(await outcome(APP, "/"), "307 https://app.getfalcon.co/sign-in");
  assert.equal(await outcome(APP, "/?a=1"), "307 https://app.getfalcon.co/sign-in?next=%2F%3Fa%3D1");
  assert.equal(await outcome("app.localhost:3000", "/"), "307 http://app.localhost:3000/sign-in");
  // A cookie that was made up does not help.
  const forged = `base64-${Buffer.from(JSON.stringify({ access_token: token({ sub: "x" }, stranger), refresh_token: "r", expires_at: 9e9, user: { id: "x" } })).toString("base64url")}`;
  assert.equal(await outcome(APP, "/", { cookie: `${COOKIE}=${forged}` }), "307 https://app.getfalcon.co/sign-in");
});

test("app host: signed in, the app is its home page, and nothing keeps a copy", async () => {
  const res = await visit(APP, "/?a=1", { cookie: signedIn() });
  assert.equal(res.headers.get("x-middleware-rewrite"), `http://${APP}/app?a=1`);
  assert.equal(res.headers.get("cache-control"), "private, no-store");
  assert.equal(res.headers.get("x-middleware-request-x-falcon-path"), "/?a=1");
});

test("app host: a session that has run out is refreshed for the page and the browser", async () => {
  const res = await visit(APP, "/", { cookie: signedIn(-60) });
  assert.equal(res.headers.get("x-middleware-rewrite"), `http://${APP}/app`);
  const set = res.headers.get("set-cookie") ?? "";
  assert.match(set, /HttpOnly/i);
  assert.match(set, /Secure/i);
  assert.match(set, /SameSite=lax/i);
  assert.doesNotMatch(set, /Domain/i);
  // The page gets the new cookie, not the one the browser sent.
  const value = /sb-test-auth-token=([^;]+)/.exec(set)![1];
  assert.ok(res.headers.get("x-middleware-request-cookie")!.includes(value));
});

test("app host: while the service does not answer, pages stay closed and nobody is signed out", async () => {
  service = "down";
  const res = await visit(APP, "/", { cookie: signedIn(-60) });
  service = "up";
  assert.equal(new URL(res.headers.get("x-middleware-rewrite")!).pathname, "/account/unavailable");
  assert.equal(res.status, 503);
  assert.equal(res.headers.get("set-cookie"), null);
});

test("app host: signed out, anything but looking at a page is refused", async () => {
  assert.equal((await visit(APP, "/", {}, "POST")).status, 401);
});

test("app host: the sign-in pages are open", async () => {
  for (const [path, page] of [["/sign-in", "/account/sign-in"], ["/sign-up?next=%2F", "/account/sign-up?next=%2F"], ["/forgot-password", "/account/forgot-password"], ["/reset-password", "/account/reset-password"], ["/auth/confirm?code=1", "/account/confirm?code=1"], ["/auth/sign-out", "/account/sign-out"], ["/account", "/account/me"], ["/account-deleted", "/account/deleted"], ["/emails/stop?t=1&k=trades", "/account/stop-emails?t=1&k=trades"]]) {
    assert.equal(await outcome(APP, path), `rewrite http://${APP}${page}`, path);
  }
});

test("app host: /workflows needs an account too, comes back after signing in, and has nothing below it", async () => {
  for (const [host, origin] of [[APP, "https://app.getfalcon.co"], ["app.localhost:3000", "http://app.localhost:3000"]]) {
    assert.equal(await outcome(host, "/workflows?id=a1"), `307 ${origin}/sign-in?next=%2Fworkflows%3Fid%3Da1`);
    assert.equal(await outcome(host, "/workflows?id=a1", { cookie: signedIn() }), `rewrite http://${host}/app/workflows?id=a1`);
  }
  for (const path of ["/workflows/a1", "/workflowsx", "/app/workflows"]) assert.equal(await outcome(APP, path, { "x-forwarded-proto": "https" }), APP_HOME, path);
});

test("app host: /workflows/run counts for those who are signed in, and nowhere else", async () => {
  const post = (host: string, headers: Record<string, string> = {}) => visit(host, "/workflows/run", headers, "POST");
  for (const host of [APP, "app.localhost:3000"]) {
    assert.equal((await post(host)).status, 401, host);
    const res = await post(host, { cookie: signedIn() });
    assert.equal(res.headers.get("x-middleware-rewrite"), `http://${host}/app/workflows/run`);
    assert.equal(res.headers.get("cache-control"), "private, no-store");
  }
  for (const path of ["/workflows/run/x", "/workflows/runs", "/app/workflows/run"]) assert.equal(await outcome(APP, path, { "x-forwarded-proto": "https", cookie: signedIn() }), APP_HOME, path);
  // The site and the admin have no such address, signed in or not.
  for (const host of SITES) {
    const res = await post(host, { cookie: signedIn() });
    assert.deepEqual([res.headers.get("x-middleware-next"), res.headers.get("x-middleware-rewrite")], ["1", null], host);
    if (host !== "localhost:3000") assert.equal(await outcome(host, "/app/workflows/run"), APP_HOME, host);
  }
  assert.equal(await outcome(ADMIN, "/workflows/run"), "404");
});

test("app host: /workflows/save gives and saves for those who are signed in, and nowhere else", async () => {
  for (const method of ["GET", "POST"]) {
    const ask = (host: string, headers: Record<string, string> = {}) => visit(host, "/workflows/save", headers, method);
    // Reading without a session answers like a page: with the way to the sign-in, which is no answer to a page that asks.
    assert.equal((await ask(APP)).status, method === "GET" ? 307 : 401);
    const res = await ask(APP, { cookie: signedIn() });
    assert.equal(res.headers.get("x-middleware-rewrite"), `http://${APP}/app/workflows/save`);
    assert.equal(res.headers.get("cache-control"), "private, no-store");
    for (const host of SITES) assert.equal((await ask(host, { cookie: signedIn() })).headers.get("x-middleware-rewrite"), null, host);
  }
  assert.equal(await outcome(APP, "/workflows/save/x", { "x-forwarded-proto": "https", cookie: signedIn() }), APP_HOME);
  assert.equal(await outcome(ADMIN, "/workflows/save"), "404");
});

test("the site has no /workflows: Next answers its 404 page there", async () => {
  for (const host of SITES) {
    assert.equal(await outcome(host, "/workflows"), "next", host);
    assert.equal(await outcome(host, "/app/workflows"), host === "localhost:3000" ? "next" : APP_HOME, host);
    assert.equal(await outcome(host, "/app/workflows/a1"), APP_HOME, host);
  }
  assert.equal(await outcome(ADMIN, "/workflows"), "404");
});

test("the site itself never looks at a session", async () => {
  calls = 0;
  for (const path of ["/", "/research", "/waitlist"]) assert.equal((await visit("getfalcon.co", path, { cookie: signedIn(-60) })).headers.get("set-cookie"), null);
  assert.equal(calls, 0);
});

test("app host: every other address goes to its home page, on the same host and scheme", async () => {
  for (const path of ["/app", "/app/settings?tab=1", "/account/sign-in", "/account/unavailable", "/constructor", "/login", "/research", "/waitlist", "/api/news", "/brandy", "/cursors", "/sw.js/x", "/version/x"]) {
    assert.equal(await outcome(APP, path, { "x-forwarded-proto": "https" }), APP_HOME, path);
    assert.equal(await outcome("app.localhost:3000", path), "307 http://app.localhost:3000/", path);
  }
});

test("app host: serves the tab icon, the cursors and the worker that removes the old one", async () => {
  for (const path of ["/sw.js", "/version", "/brand/wing-dark-32.png", "/brand/wing-white-32.png", "/brand/wing-apple-180.png", "/cursors/arrow.png"]) assert.equal(await outcome(APP, path), "next", path);
});

test("admin host: 404 for everything", async () => {
  for (const path of ["/", "/login", "/news", "/api/news", "/app"]) {
    assert.equal(await outcome(ADMIN, path), "404", path);
    assert.equal(await outcome("admin.localhost:3000", path), "404", path);
  }
});

test("app host: events, a company and the search need an account too, and the site does not have them", async () => {
  const pages = ["/events?type=buyback&page=2", "/events/new?since=x", "/events/after?kind=buyback", "/company/BRK-B", "/company/candles?cik=1", "/search?q=a", "/search/list"];
  for (const path of pages) {
    assert.equal(await outcome(APP, path), `307 https://${APP}/sign-in?next=${encodeURIComponent(path)}`, path);
    assert.equal((await visit(APP, path, {}, "POST")).status, 401, path);
    const res = await visit(APP, path, { cookie: signedIn() });
    assert.equal(res.headers.get("x-middleware-rewrite"), `http://${APP}/app${path}`, path);
    assert.equal(res.headers.get("cache-control"), "private, no-store", path);
    assert.equal(await outcome("getfalcon.co", path), "next", path);
    assert.equal(await outcome("getfalcon.co", `/app${path}`), APP_HOME, path);
    assert.equal(await outcome(ADMIN, path), "404", path);
  }
  assert.equal((await visit(APP, "/company/%E0%A4%A", { cookie: signedIn() })).headers.get("x-middleware-rewrite"), `http://${APP}/app/company/%20`);
  for (const path of ["/company", "/company/", "/company/A/b", `/company/${"A".repeat(61)}`, "/events/x", "/search/x", "/search/list/x", "/app/events", "/app/company/A"]) assert.equal(await outcome(APP, path, { "x-forwarded-proto": "https", cookie: signedIn() }), APP_HOME, path);
});

test("app host: /data needs an account too, and the site does not have it", async () => {
  assert.equal(await outcome(APP, "/data?table=locks"), `307 https://${APP}/sign-in?next=%2Fdata%3Ftable%3Dlocks`);
  assert.equal((await visit(APP, "/data", {}, "POST")).status, 401);
  assert.equal(await outcome(APP, "/data", { cookie: signedIn() }), `rewrite http://${APP}/app/data`);
  for (const path of ["/data/x", "/data/testers/x", "/app/data", "/app/data/testers", "/app/feedback"]) assert.equal(await outcome(APP, path, { "x-forwarded-proto": "https" }), APP_HOME, path);
  assert.equal(await outcome("getfalcon.co", "/app/data"), APP_HOME);
  assert.equal(await outcome("getfalcon.co", "/data"), "next");
});

/** Every page and route there is in app/app, by the address on the app host: a new one is in here by itself. */
function everyAddress(dir = "app/app", at = ""): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? everyAddress(`${dir}/${e.name}`, `${at}/${e.name.replace(/^\[.*\]$/, "AAPL")}`) : /^(page|route)\.tsx?$/.test(e.name) ? [at || "/"] : []));
}

test("app host: every page and route is for the owner and the testers, and tells everybody else why", async () => {
  const all = everyAddress();
  for (const path of ["/", "/data", "/events", "/events/new", "/events/after", "/company/AAPL", "/company/candles", "/search", "/search/list", "/workflows", "/workflows/run", "/workflows/skipped", "/skipped", "/data/testers", "/data/testers/screenshot", "/feedback", "/follow", "/decisions", "/decisions/save", "/usage", "/problem", "/projection", "/first"]) assert.ok(all.includes(path), path);
  const stranger = { sub: "s", email: "stranger@example.com" };
  const shut = {
    stranger,
    "no address": { sub: "s" },
    "says it itself": { ...stranger, user_metadata: { email: "owner@example.com", email_verified: true, role: "owner" } },
    "nearly the address": { sub: "s", email: "tester@example.com.evil.com" },
  };
  for (const path of all) {
    const page = `http://${APP}/app${path === "/" ? "" : path}`;
    for (const claims of [TESTER, { sub: "o", email: "Owner@example.com" }]) {
      for (const method of ["GET", "POST"]) assert.equal((await visit(APP, path, { cookie: signedIn(3600, claims) }, method)).headers.get("x-middleware-rewrite"), page, `${method} ${path} ${claims.email}`);
    }
    for (const [who, claims] of Object.entries(shut)) {
      const res = await visit(APP, path, { cookie: signedIn(3600, claims) });
      assert.equal(res.headers.get("x-middleware-rewrite"), `http://${APP}/account/not-open`, `${path} ${who}`);
      assert.deepEqual([res.status, res.headers.get("location"), res.headers.get("cache-control")], [403, null, "private, no-store"], `${path} ${who}`);
      const post = await visit(APP, path, { cookie: signedIn(3600, claims) }, "POST");
      assert.deepEqual([post.status, post.headers.get("x-middleware-rewrite")], [403, null], `POST ${path} ${who}`);
    }
    assert.equal((await visit(APP, path)).status, 307, path);
    assert.equal((await visit(APP, path, {}, "POST")).status, 401, path);
  }
});

test("app host: an account that is not let in can still sign out", async () => {
  const cookie = signedIn(3600, { sub: "s", email: "stranger@example.com" });
  assert.equal((await visit(APP, "/auth/sign-out", { cookie }, "POST")).headers.get("x-middleware-rewrite"), `http://${APP}/account/sign-out`);
});

test("app host: with no testers set only the owner comes in, by the user id where that is set", async () => {
  const { FALCON_TESTERS } = process.env;
  const comesIn = async (claims: object) => new URL((await visit(APP, "/", { cookie: signedIn(3600, claims) })).headers.get("x-middleware-rewrite")!).pathname === "/app";
  const owner = { sub: "o", email: "owner@example.com" };
  try {
    delete process.env.FALCON_TESTERS;
    assert.deepEqual([await comesIn(owner), await comesIn(TESTER)], [true, false]);
    process.env.ADMIN_USER_IDS = "o";
    assert.deepEqual([await comesIn({ sub: "o" }), await comesIn({ ...owner, sub: "x" })], [true, false]);
  } finally {
    delete process.env.ADMIN_USER_IDS;
    process.env.FALCON_TESTERS = FALCON_TESTERS;
  }
});

/** Ways to say another host. Netlify may hand on what a visitor writes. */
const FORGED = ["localhost", "localhost:3000", "127.0.0.1", "app.getfalcon.co:80@evil.example", "app.getfalcon.co/@evil.example", "evil.example", "app.getfalcon.co, evil.example", "app.getfalcon.co.evil.example", "", " "];

test("a forged host never opens a page and never leads to another site", async () => {
  const { NODE_ENV } = process.env;
  const env = process.env as Record<string, string | undefined>;
  // The live site, where nothing is a development server.
  env.NODE_ENV = "production";
  try {
    for (const host of [APP, "getfalcon.co", "x--falcon.netlify.app"]) {
      for (const forged of FORGED) {
        for (const path of ["/", ...everyAddress().map((p) => `/app${p === "/" ? "" : p}`), "/account/me", "/xyz"]) {
          const res = await visit(host, path, { "x-forwarded-host": forged, "x-forwarded-proto": "javascript" });
          const name = `${host} ${path} as ${JSON.stringify(forged)}`;
          const to = res.headers.get("location");
          if (to) assert.ok([APP, "getfalcon.co"].includes(new URL(to).host) && to.startsWith("https://"), `${name}: ${to}`);
          else if (/^\/(app|account)(\/|$)/.test(path)) assert.fail(`${name} is open`);
          assert.equal(res.headers.get("x-middleware-rewrite"), null, name);
        }
      }
    }
  } finally {
    if (NODE_ENV === undefined) delete env.NODE_ENV;
    else env.NODE_ENV = NODE_ENV;
  }
});

test("a header that says the middleware has run already, or asks for the page's data only, opens nothing", async () => {
  const again = "middleware:middleware:middleware:middleware:middleware";
  for (const headers of [{ "x-middleware-subrequest": again }, { RSC: "1", "Next-Router-State-Tree": "%5B%22%22%5D" }, { RSC: "1", "Next-Router-Prefetch": "1" }, { "x-nextjs-data": "1" }] as Record<string, string>[]) {
    for (const path of everyAddress()) {
      for (const at of [path, `${path}?_rsc=1`]) assert.equal((await visit(APP, at, headers)).status, 307, `${at} ${JSON.stringify(headers)}`);
    }
    assert.equal(await outcome("getfalcon.co", "/app/data", headers), APP_HOME);
  }
});

test("no way of writing an address gets past: capitals, doubled and coded slashes, dots", async () => {
  for (const path of ["/APP", "//app", "/app//data", "/app/", "/%61pp", "/app%2fdata", "/./app/data", "/x/../app/data", "/app;x", "/Events", "/events/", "/data//testers", "/%2e%2e/app"]) {
    for (const cookie of ["", signedIn(3600, { sub: "s", email: "stranger@example.com" })]) {
      const res = await visit(APP, path, { cookie });
      assert.ok(res.headers.get("location")?.startsWith("https://app.getfalcon.co/") || res.headers.get("x-middleware-rewrite")?.endsWith("/account/not-open"), path);
    }
  }
});

test("app host: every answer keeps search engines and caches out", async () => {
  const cookie = signedIn();
  for (const path of [...everyAddress(), "/sign-in", "/account", "/xyz", "/sw.js"]) {
    for (const headers of [{}, { cookie }] as Record<string, string>[]) {
      const res = await visit(APP, path, headers);
      assert.equal(res.headers.get("x-robots-tag"), "noindex, nofollow", path);
      if (path !== "/sw.js") assert.match(res.headers.get("cache-control") ?? "", /no-store/, path);
    }
  }
  assert.equal((await visit("getfalcon.co", "/")).headers.get("x-robots-tag"), null);
  for (const path of ["/app", "/account/me", "/sign-in", "/login"]) assert.match((await visit("getfalcon.co", path)).headers.get("cache-control") ?? "", /no-store/, path);
});

test("server actions: none on the site, only short ones on the app host, and never a form with parts", async () => {
  const post = async (host: string, path: string, headers: Record<string, string>) => (await visit(host, path, headers, "POST")).status;
  const action = { "next-action": "a".repeat(40), "content-type": "text/plain;charset=UTF-8" };
  const parts = { "content-type": "Multipart/Form-Data; boundary=x" };
  for (const host of SITES) for (const headers of [action, parts]) assert.equal(await post(host, "/research", headers), 405, host);
  for (const path of ["/sign-in", "/", "/account"]) {
    assert.equal(await post(APP, path, { ...parts, cookie: signedIn() }), 415, path);
    assert.equal(await post(APP, path, { ...action, "content-length": "20001", cookie: signedIn() }), 413, path);
    assert.equal(await post(APP, path, { ...action, "content-length": "300", cookie: signedIn() }), 200, path);
  }
  // Mail programs may send one to stop emails, and a session of whoever looks makes no difference. Never as an action.
  for (const cookie of ["", signedIn()]) assert.equal(await post(APP, "/emails/stop?t=1&k=trades", { ...parts, cookie }), 200);
  assert.equal(await post(APP, "/emails/stop", { ...parts, ...action, "content-type": parts["content-type"] }), 415);
  for (const path of ["/emails/stopx", "/emails/stop/", "/emails"]) assert.equal(await post(APP, path, parts), 415, path);
  // Not an action: its route has a limit of its own.
  assert.equal(await post(APP, "/feedback", { "content-type": "application/json", "content-length": "1400000", cookie: signedIn() }), 200);
});

test("app host: invented sessions of one visitor do not use up what the service allows everybody", async () => {
  const spent = async (ip: string) => {
    calls = 0;
    for (let i = 0; i < 40; i++) await visit(APP, "/", { cookie: signedIn(-60), "x-nf-client-connection-ip": ip });
    return calls;
  };
  const most = await spent("203.0.113.20");
  assert.ok(most <= 15, `${most} questions`);
  const res = await visit(APP, "/", { cookie: signedIn(-60), "x-nf-client-connection-ip": "203.0.113.20" });
  assert.deepEqual([res.status, res.headers.get("set-cookie")], [503, null], "told to come back, and not signed out");
  assert.equal((await visit(APP, "/", { cookie: signedIn(-60), "x-nf-client-connection-ip": "198.51.100.20" })).status, 200);
});
