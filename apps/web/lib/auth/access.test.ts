import assert from "node:assert/strict";
import { test } from "node:test";
import { isLetIn, joining, signupsOf } from "./access";

const user = (email: string, verified = true, id = "id-1") => ({ id, email, verified });
const env = { ADMIN_EMAILS: "owner@example.com", FALCON_TESTERS: "a@example.com, B@Example.com;c@example.com\n  d@example.com" };

test("the owner and the listed addresses come in, however the list is written", () => {
  for (const email of ["owner@example.com", "a@example.com", "A@EXAMPLE.COM", "b@example.com", "c@example.com", "d@example.com"]) assert.ok(isLetIn(user(email), env), email);
  for (const email of ["", ",", "x@example.com", "a@example.co", "a@example.com.evil.com", "a@example.com, B@Example.com", "@example.com"]) assert.ok(!isLetIn(user(email), env), email);
});

test("an address that was not confirmed does not count", () => {
  for (const email of ["owner@example.com", "a@example.com"]) assert.ok(!isLetIn(user(email, false), env), email);
});

test("no testers: only the owner; no owner either: nobody", () => {
  for (const FALCON_TESTERS of [undefined, "", " , ;"]) {
    assert.ok(isLetIn(user("owner@example.com"), { ...env, FALCON_TESTERS }));
    for (const email of ["a@example.com", ""]) assert.ok(!isLetIn(user(email), { ...env, FALCON_TESTERS }));
  }
  assert.ok(!isLetIn(user("owner@example.com"), {}));
  assert.ok(isLetIn(user("other@example.com", true, "id-9"), { ADMIN_USER_IDS: "id-9" }));
});

test("sign-ups are closed for every value but one", () => {
  for (const FALCON_SIGNUPS of [undefined, "", "closed", "open", "true", "on", "1", "invited", "invite,"]) {
    assert.equal(signupsOf({ FALCON_SIGNUPS }), "closed", String(FALCON_SIGNUPS));
    assert.equal(joining("a@example.com", { ...env, FALCON_SIGNUPS }), "closed");
  }
  for (const FALCON_SIGNUPS of ["invite", " Invite "]) {
    assert.equal(joining("A@example.com", { ...env, FALCON_SIGNUPS }), "yes");
    assert.equal(joining("x@example.com", { ...env, FALCON_SIGNUPS }), "unlisted");
    assert.equal(joining("a@example.com", { FALCON_SIGNUPS }), "unlisted");
  }
});
