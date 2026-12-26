// Run: pnpm --filter web test
// Which address each host answers now that the web app and the admin are gone.
import assert from "node:assert/strict";
import { test } from "node:test";
import { NextRequest } from "next/server";
import { middleware } from "./middleware";

const APP = "app.getfalcon.co";
const ADMIN = "admin.getfalcon.co";
const SITES = ["getfalcon.co", "www.getfalcon.co", "deploy-preview-1--falcon.netlify.app", "localhost:3000"];

/** "next", "404", or the status and address of a redirect. */
function outcome(host: string, path: string): string {
  const res = middleware(new NextRequest(`http://${host}${path}`, { headers: { host } }));
  const location = res.headers.get("location");
  if (location) return `${res.status} ${location}`;
  const rewrite = res.headers.get("x-middleware-rewrite");
  if (rewrite) return new URL(rewrite).pathname === "/404" ? "404" : `rewrite ${rewrite}`;
  assert.equal(res.headers.get("x-middleware-next"), "1", `${host}${path}`);
  return "next";
}

const HOME = "307 https://getfalcon.co/";

test("the site's pages, the news API and the functions pass", () => {
  for (const host of SITES) {
    for (const path of ["/", "/research", "/research/kestrel", "/research/lanner", "/research/saker", "/waitlist", "/api/news?limit=1", "/sw.js", "/.netlify/functions/news-process-background"]) {
      assert.equal(outcome(host, path), "next", `${host}${path}`);
    }
  }
});

test("the old app's addresses go to the home page, query dropped", () => {
  for (const host of SITES) {
    for (const path of ["/app", "/app/settings?tab=1", "/sign-in", "/sign-in?next=/app", "/sign-up", "/login", "/signup", "/welcome"]) {
      assert.equal(outcome(host, path), HOME, `${host}${path}`);
    }
    for (const path of ["/apple", "/application", "/loginx"]) assert.equal(outcome(host, path), "next", `${host}${path}`);
  }
});

test("app host: everything goes to the home page except the worker that removes the old one", () => {
  for (const path of ["/", "/app", "/sign-in", "/research", "/api/news"]) assert.equal(outcome(APP, path), HOME, path);
  assert.equal(outcome("app.localhost:3000", "/"), HOME);
  assert.equal(outcome(APP, "/sw.js"), "next");
});

test("admin host: 404 for everything", () => {
  for (const path of ["/", "/login", "/news", "/api/news", "/app"]) {
    assert.equal(outcome(ADMIN, path), "404", path);
    assert.equal(outcome("admin.localhost:3000", path), "404", path);
  }
});
