import assert from "node:assert/strict";
import { test } from "node:test";
import { isOwner } from "./owner";

const user = (change: object = {}) => ({ id: "id-1", email: "owner@example.com", verified: true, ...change });

test("the user id decides when it is set, whatever the address is", () => {
  const env = { ADMIN_USER_IDS: "id-1, id-2", ADMIN_EMAILS: "other@example.com" };
  assert.ok(isOwner(user(), env));
  assert.ok(isOwner(user({ verified: false }), env));
  assert.ok(!isOwner(user({ id: "id-3", email: "other@example.com" }), env));
  assert.ok(!isOwner(user({ id: "id" }), env));
});

test("without an id only a confirmed address counts", () => {
  const env = { ADMIN_USER_IDS: " ", ADMIN_EMAILS: "Owner@Example.com" };
  assert.ok(isOwner(user(), env));
  assert.ok(!isOwner(user({ verified: false }), env));
  assert.ok(!isOwner(user({ email: "owner@example.co" }), env));
});

test("nothing set: nobody, also not an account without an address", () => {
  assert.ok(!isOwner(user(), {}));
  assert.ok(!isOwner(user({ email: "", id: "" }), { ADMIN_USER_IDS: "", ADMIN_EMAILS: ",," }));
});
