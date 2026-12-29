import assert from "node:assert/strict";
import { test } from "node:test";
import { maySeePrices } from "./price-views";

const user = (email: string, verified = true) => ({ id: "id-1", email, verified });
const env = { ADMIN_EMAILS: "owner@example.com", FALCON_TESTERS: "a@example.com" };

test("only the owner, for every value but one", () => {
  for (const FALCON_PRICE_VIEWS of [undefined, "", "owner", "tester", "testers,", "all", "on", "true"]) {
    assert.ok(maySeePrices(user("owner@example.com"), { ...env, FALCON_PRICE_VIEWS }), String(FALCON_PRICE_VIEWS));
    for (const email of ["a@example.com", "x@example.com", ""]) assert.ok(!maySeePrices(user(email), { ...env, FALCON_PRICE_VIEWS }), `${email} ${FALCON_PRICE_VIEWS}`);
  }
});

test("testers: everybody who is let in, and nobody else", () => {
  for (const FALCON_PRICE_VIEWS of ["testers", " Testers "]) {
    for (const email of ["owner@example.com", "a@example.com"]) assert.ok(maySeePrices(user(email), { ...env, FALCON_PRICE_VIEWS }), email);
    assert.ok(!maySeePrices(user("x@example.com"), { ...env, FALCON_PRICE_VIEWS }));
    assert.ok(!maySeePrices(user("a@example.com", false), { ...env, FALCON_PRICE_VIEWS }));
  }
});
