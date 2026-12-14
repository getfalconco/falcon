// Run: cd packages/engine && node --import tsx --test ../../apps/web/lib/password-rules.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { PASSWORD_MAX, SIGNUP_PASSWORD_RULES, meetsSignupPasswordRules } from "./password-rules";

test("12 or more characters is enough, with no case or digit rule", () => {
  assert.equal(meetsSignupPasswordRules("abcdefghijkl"), true);
  assert.equal(meetsSignupPasswordRules("ABCDEFGHIJKL"), true);
  assert.equal(meetsSignupPasswordRules("            "), true);
  assert.equal(meetsSignupPasswordRules("correct horse battery"), true);
});

test("fewer than 12 characters is refused", () => {
  assert.equal(meetsSignupPasswordRules(""), false);
  assert.equal(meetsSignupPasswordRules("Abcdef12"), false);
  assert.equal(meetsSignupPasswordRules("Abcdefghi12"), false);
});

test("longer than the bcrypt limit is refused", () => {
  assert.equal(meetsSignupPasswordRules("a".repeat(PASSWORD_MAX)), true);
  assert.equal(meetsSignupPasswordRules("a".repeat(PASSWORD_MAX + 1)), false);
});

test("one rule, shown as the length", () => {
  assert.equal(SIGNUP_PASSWORD_RULES.length, 1);
  assert.equal(SIGNUP_PASSWORD_RULES[0].label, "At least 12 characters");
});
