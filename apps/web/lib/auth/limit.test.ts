// Run: pnpm --filter web test
import assert from "node:assert/strict";
import { test } from "node:test";
import { mayAsk, visitorOf } from "./limit";

const AUTH = "https://test.invalid/auth/v1";

test("each kind of question has its own limit for each visitor, and starts anew after five minutes", () => {
  const times = (visitor: string | null, method: string, path: string, now = 1000) => Array.from({ length: 60 }, () => mayAsk(visitor, method, AUTH + path, now)).filter(Boolean).length;
  assert.equal(times("a", "POST", "/token?grant_type=password"), 15);
  assert.equal(times("a", "POST", "/token?grant_type=refresh_token"), 14);
  assert.equal(times("a", "POST", "/verify"), 10);
  assert.equal(times("a", "POST", "/recover?redirect_to=x"), 10);
  assert.equal(times("a", "POST", "/signup"), 0, "with the other emails");
  assert.equal(times("b", "POST", "/token?grant_type=password"), 15);
  assert.equal(times("a", "POST", "/token?grant_type=password", 1000 + 5 * 60_000), 15);
  // Less than the service takes from one address, or one visitor could still use all of it up.
  assert.ok(15 + 14 < 30);
});

test("what every page asks has no limit here, and neither has a visitor without an address", () => {
  for (const [visitor, method, path] of [["c", "GET", "/user"], ["c", "GET", "/.well-known/jwks.json"], ["c", "GET", "/health"], ["c", "POST", "/logout?scope=local"], [null, "POST", "/token?grant_type=password"]] as const) {
    for (let i = 0; i < 100; i++) assert.ok(mayAsk(visitor, method, AUTH + path), path);
  }
});

test("a visitor's address: only from Netlify, and one connection's many newer addresses are one", () => {
  const of = (address: string) => visitorOf(new Headers({ "x-nf-client-connection-ip": address }));
  assert.equal(of("203.0.113.5"), "203.0.113.5");
  assert.equal(visitorOf(new Headers({ "x-forwarded-for": "203.0.113.5" })), null);
  assert.equal(visitorOf(new Headers(), "203.0.113.5"), "203.0.113.5");
  assert.equal(of("2001:db8:1:2:3:4:5:6"), "2001:db8:1:2");
  assert.equal(of("2001:0DB8:1:2::9"), "2001:db8:1:2");
  assert.equal(of("2001:db8::9"), "2001:db8:0:0");
  assert.equal(of("::1"), "0:0:0:0");
});
