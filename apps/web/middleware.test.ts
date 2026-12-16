// Run: cd packages/engine && node --import tsx --test ../../apps/web/middleware.test.ts
// The host and API matrix of middleware.ts: which host serves the admin's Database APIs, to whom, and what the
// app host and the main site answer for them.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { NextRequest } from "next/server";

const env = process.env as Record<string, string | undefined>;
const saved = { emails: env.ADMIN_EMAILS, secret: env.ADMIN_SESSION_SECRET, nodeEnv: env.NODE_ENV };

let middleware: (request: NextRequest) => Promise<Response>;
let ADMIN_COOKIE: string;
let cookie: string;

before(async () => {
  env.ADMIN_EMAILS = "admin@example.com";
  env.ADMIN_SESSION_SECRET = "test-secret-that-is-at-least-32-characters-long";
  env.NODE_ENV = "test";
  ({ middleware } = await import("./middleware"));
  const session = await import("./lib/admin/session");
  ADMIN_COOKIE = session.ADMIN_COOKIE;
  const signed = await session.signAdminSession("admin@example.com");
  assert.ok(signed);
  cookie = signed;
});

after(() => {
  env.ADMIN_EMAILS = saved.emails;
  env.ADMIN_SESSION_SECRET = saved.secret;
  env.NODE_ENV = saved.nodeEnv;
});

type Outcome = "next" | "401" | "404" | "redirect" | "rewrite";

async function outcome(host: string, path: string, signedIn = false): Promise<Outcome> {
  const headers: Record<string, string> = { host };
  if (signedIn) headers.cookie = `${ADMIN_COOKIE}=${cookie}`;
  const res = await middleware(new NextRequest(`http://${host}${path}`, { headers }));
  if (res.status === 401) return "401";
  if (res.status >= 300 && res.status < 400) return "redirect";
  const rewrite = res.headers.get("x-middleware-rewrite");
  if (rewrite) return new URL(rewrite).pathname === "/404" ? "404" : "rewrite";
  assert.equal(res.headers.get("x-middleware-next"), "1", `${host}${path}: neither next, rewrite, redirect nor 401`);
  return "next";
}

const ADMIN = "admin.getfalcon.co";
const APP = "app.getfalcon.co";
const SITE = "getfalcon.co";

/** Only the admin calls these (admin's Database tables). */
const ADMIN_ONLY = ["/api/news/process", "/api/news/process?rows=news:1", "/api/vessels?bbox=1,1,2,2", "/api/attention", "/api/short-interest", "/api/power-passengers"];
/** Also public elsewhere: the news-watch workflow reads /api/news, Falcon AI's map card /api/chokepoints, stock pages /api/graph and /api/options. */
const SHARED = ["/api/news?kind=news&limit=1", "/api/chokepoints?days=90", "/api/graph?all=1", "/api/options?all=1"];

test("admin host: the Database APIs need the admin session", async () => {
  for (const path of [...ADMIN_ONLY, ...SHARED]) {
    assert.equal(await outcome(ADMIN, path), "401", `${path} signed out`);
    assert.equal(await outcome(ADMIN, path, true), "next", `${path} signed in`);
  }
});

test("admin host: other APIs stay 404, signed in or not; the admin API still needs a session", async () => {
  for (const path of ["/api/tickers?q=a", "/api/desk/chat", "/api/newsletter", "/api/news/other"]) {
    assert.equal(await outcome(ADMIN, path), "404", path);
    assert.equal(await outcome(ADMIN, path, true), "404", `${path} signed in`);
  }
  assert.equal(await outcome(ADMIN, "/api/admin/anything"), "401");
  assert.equal(await outcome(ADMIN, "/api/admin/session"), "next");
});

/** The admin's own pages' APIs (System Health, Spending). */
const ADMIN_API_ROUTES = ["/api/admin/health", "/api/admin/spending"];

test("admin API routes: the admin host needs the session; every other host answers 404; localhost only under `next dev`", async () => {
  for (const path of ADMIN_API_ROUTES) {
    assert.equal(await outcome(ADMIN, path), "401", `${path} signed out`);
    assert.equal(await outcome(ADMIN, path, true), "next", `${path} signed in`);
    for (const host of [APP, SITE, "www.getfalcon.co", "deploy-preview-1--falcon.netlify.app", "localhost:3000"]) {
      assert.equal(await outcome(host, path, true), "404", `${host}${path} with the admin cookie`);
    }
  }
  env.NODE_ENV = "development";
  try {
    for (const path of ADMIN_API_ROUTES) {
      assert.equal(await outcome("localhost:3000", path), "401", `localhost ${path} signed out`);
      assert.equal(await outcome("localhost:3000", path, true), "next", `localhost ${path} signed in`);
    }
    assert.equal(await outcome("localhost:3000", "/admin/spending"), "redirect");
    assert.equal(await outcome("localhost:3000", "/admin/spending", true), "next");
  } finally {
    env.NODE_ENV = "test";
  }
});

test("admin host: the table pages need the session and rewrite under /admin", async () => {
  assert.equal(await outcome(ADMIN, "/news"), "redirect");
  assert.equal(await outcome(ADMIN, "/news", true), "rewrite");
  assert.equal(await outcome(ADMIN, "/vessels", true), "rewrite");
  assert.equal(await outcome(ADMIN, "/graph"), "redirect");
  assert.equal(await outcome(ADMIN, "/graph", true), "rewrite");
  assert.equal(await outcome(ADMIN, "/spending"), "redirect");
  assert.equal(await outcome(ADMIN, "/spending", true), "rewrite");
});

test("app host and main site: the admin-only APIs do not exist, whatever the cookie", async () => {
  for (const host of [APP, SITE, "www.getfalcon.co", "deploy-preview-1--falcon.netlify.app"]) {
    for (const path of ADMIN_ONLY) {
      assert.equal(await outcome(host, path), "404", `${host}${path}`);
      assert.equal(await outcome(host, path, true), "404", `${host}${path} with the admin cookie`);
    }
  }
});

test("app host and main site: /api/news, /api/chokepoints, /api/graph and /api/options stay public", async () => {
  for (const host of [APP, SITE]) {
    for (const path of SHARED) assert.equal(await outcome(host, path), "next", `${host}${path}`);
  }
});

test("app host: member APIs pass as before", async () => {
  for (const path of ["/api/tickers?q=a", "/api/desk/chat", "/api/prices"]) assert.equal(await outcome(APP, path), "next", path);
});

test("localhost: 404 outside `next dev`; under it the admin-only APIs need the admin session", async () => {
  for (const path of ADMIN_ONLY) assert.equal(await outcome("localhost:3000", path, true), "404", path);
  env.NODE_ENV = "development";
  try {
    for (const path of ADMIN_ONLY) {
      assert.equal(await outcome("localhost:3000", path), "401", `${path} signed out`);
      assert.equal(await outcome("localhost:3000", path, true), "next", `${path} signed in`);
    }
    for (const path of SHARED) assert.equal(await outcome("localhost:3000", path), "next", path);
    assert.equal(await outcome("localhost:3000", "/admin/news"), "redirect");
    assert.equal(await outcome("localhost:3000", "/admin/news", true), "next");
  } finally {
    env.NODE_ENV = "test";
  }
});

test("app host: /sign-in and /sign-up pass with their query; the root shows the sign-in", async () => {
  for (const path of ["/sign-in", "/sign-in?next=/app", "/sign-up", "/sign-up?next=/app"]) {
    assert.equal(await outcome(APP, path), "next", path);
  }
  assert.equal(await outcome(APP, "/"), "rewrite");
  assert.equal(await outcome(APP, "/about"), "redirect");
});

test("old /login and /signup: 308 to /sign-in and /sign-up with the query, except the admin host's own /login", async () => {
  for (const host of [APP, SITE, "localhost:3000"]) {
    for (const [from, to] of [["/login", "/sign-in"], ["/login?next=/app", "/sign-in?next=/app"], ["/signup", "/sign-up"], ["/signup?next=%2Fapp&x=1", "/sign-up?next=%2Fapp&x=1"]]) {
      const res = await middleware(new NextRequest(`http://${host}${from}`, { headers: { host } }));
      assert.equal(res.status, 308, `${host}${from}`);
      const loc = new URL(res.headers.get("location")!);
      assert.equal(`${loc.pathname}${loc.search}`, to, `${host}${from}`);
    }
  }
  assert.equal(await outcome(ADMIN, "/login"), "rewrite");
});

test("retired /welcome: 308 to its member `next`, else the Workspace, except on the admin host", async () => {
  for (const host of [APP, SITE]) {
    for (const [from, to] of [["/welcome", "/app"], ["/welcome?next=/app", "/app"], ["/welcome?next=%2Fapp%3Fticker%3DAAPL", "/app?ticker=AAPL"], ["/welcome?next=//evil.com", "/app"], ["/welcome?next=/welcome", "/app"], ["/welcome/step", "/app"]]) {
      const res = await middleware(new NextRequest(`http://${host}${from}`, { headers: { host } }));
      assert.equal(res.status, 308, `${host}${from}`);
      const loc = new URL(res.headers.get("location")!);
      assert.equal(loc.host, host, `${host}${from}`);
      assert.equal(`${loc.pathname}${loc.search}`, to, `${host}${from}`);
    }
  }
  assert.notEqual((await middleware(new NextRequest(`http://${SITE}/welcomex`, { headers: { host: SITE } }))).status, 308);
  assert.equal(await outcome(ADMIN, "/welcome"), "redirect", "the admin host sends it to its login");
});

test("retired waitlist pages: 308 to the app host's /sign-up, query dropped, except on the admin host", async () => {
  for (const host of [APP, SITE]) {
    for (const from of ["/early-access", "/early-access?ref=x", "/waitlist", "/membership", "/membership/gold", "/invite/abc123"]) {
      const res = await middleware(new NextRequest(`http://${host}${from}`, { headers: { host } }));
      assert.equal(res.status, 308, `${host}${from}`);
      assert.equal(res.headers.get("location"), "https://app.getfalcon.co/sign-up", `${host}${from}`);
    }
  }
  assert.notEqual((await middleware(new NextRequest(`http://${SITE}/membershipx`, { headers: { host: SITE } }))).status, 308);
  assert.equal(await outcome(ADMIN, "/early-access"), "redirect", "the admin host sends it to its login, not to sign-up");
});
