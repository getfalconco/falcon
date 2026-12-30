// Run: pnpm --filter web test
import assert from "node:assert/strict";
import { test } from "node:test";
import { appOrigin, safeNext, signInPath, siteUrl, waitlistUrl } from "./paths";

test("after signing in, only paths on our own host", () => {
  for (const next of ["/", "/workflows", "/workflows/a-1?tab=2#x", "/a//b"]) assert.equal(safeNext(next), next);
  for (const next of [
    "https://evil.com", "http://app.getfalcon.co.evil.com/", "//evil.com", "///evil.com", "/\\evil.com", "\\\\evil.com", "/\t/evil.com", "/\n/evil.com", "\t//evil.com", "/.//evil.com", "/x/..//evil.com",
    "javascript:alert(1)", "evil.com", "@evil.com", "", " /x", undefined, null, 7, ["/workflows"], `/${"a".repeat(1000)}`,
  ]) assert.equal(safeNext(next), "/", JSON.stringify(next));
  // Encoded, it stays a path of ours.
  assert.equal(safeNext("/%2f%2fevil.com"), "/%2f%2fevil.com");
});

test("the sign-in pages do not lead to themselves", () => {
  for (const next of ["/sign-in", "/sign-in?next=/x", "/sign-up", "/auth/sign-out", "/x/../auth/confirm?code=1"]) assert.equal(safeNext(next), "/", next);
  assert.equal(signInPath("/"), "/sign-in");
  assert.equal(signInPath("//evil.com"), "/sign-in");
  assert.equal(signInPath("/workflows?a=1&b=2"), "/sign-in?next=%2Fworkflows%3Fa%3D1%26b%3D2");
});

test("links in emails lead to a host we know, whatever the request claims", () => {
  assert.equal(appOrigin("app.localhost:3000"), "http://app.localhost:3000");
  for (const host of ["app.getfalcon.co", "evil.com", "app.localhost.evil.com", "app.localhost:3000@evil.com", "app.localhost:3000/evil", null]) assert.equal(appOrigin(host), "https://app.getfalcon.co", String(host));
});

test("the waitlist is on the site, or on the development server", () => {
  assert.equal(waitlistUrl("app.localhost:3000"), "http://localhost:3000/waitlist");
  assert.equal(siteUrl("app.getfalcon.co", "/terms"), "https://getfalcon.co/terms");
  for (const host of ["app.getfalcon.co", "evil.com", "app.localhost.evil.com", null]) assert.equal(waitlistUrl(host), "https://getfalcon.co/waitlist", String(host));
});
