// Run: pnpm --filter web test
import assert from "node:assert/strict";
import { test } from "node:test";
import { codeDigits, codeProblem, isJustSent, isOutage, passwordProblem, problemOf, readEmail } from "./messages";

test("a wrong password and an unknown address read the same", () => {
  assert.equal(problemOf({ code: "invalid_credentials", status: 400 }), problemOf({ code: "user_not_found", status: 404 }));
});

test("each failure has its own text", () => {
  assert.equal(problemOf({ code: "email_not_confirmed" }), "unconfirmed");
  assert.equal(problemOf({ code: "over_request_rate_limit", status: 429 }), "tooMany");
  assert.equal(problemOf({ code: "over_email_send_rate_limit", status: 429 }), "emailNotSent");
  assert.equal(problemOf({ name: "AuthRetryableFetchError", status: 0 }), "unavailable");
  assert.equal(problemOf({ name: "AuthSessionMissingError", status: 400 }), "expired");
  assert.equal(problemOf({ code: "weak_password", reasons: ["characters"] }), "passwordWeak");
  assert.equal(problemOf({ code: "weak_password", reasons: ["pwned"] }), "passwordLeaked");
  assert.equal(problemOf({ code: "something_new", status: 400 }), "other");
});

test("a code is wrong, expired or for nobody, all in the same words", () => {
  for (const code of ["otp_expired", "user_not_found_here", "validation_failed"]) assert.equal(codeProblem({ code, status: 403 }), "code");
  assert.equal(codeProblem({ code: "over_request_rate_limit", status: 429 }), "tooMany");
  assert.equal(codeProblem({ name: "AuthRetryableFetchError", status: 0 }), "unavailable");
});

test("a code is taken as it is pasted", () => {
  for (const pasted of ["482915", "482 915", "482-915", " Code: 482915 ", "4829157"]) assert.equal(codeDigits(pasted), "482915", pasted);
  for (const none of ["", "abc", null, 482915]) assert.equal(codeDigits(none), "");
});

test("asking again within a minute is not a failure: the last code still works", () => {
  assert.ok(isJustSent({ code: "over_email_send_rate_limit", status: 429, message: "For security purposes, you can only request this after 42 seconds." }));
  assert.ok(!isJustSent({ code: "over_email_send_rate_limit", status: 429, message: "email rate limit exceeded" }));
});

test("only an answer from the service signs anyone out", () => {
  for (const error of [{ name: "AuthRetryableFetchError", status: 0 }, { status: 503 }, { status: 429 }]) assert.ok(isOutage(error));
  for (const error of [{ code: "session_not_found", status: 403 }, { code: "refresh_token_not_found", status: 400 }, { name: "AuthInvalidJwtError", status: 400 }]) assert.ok(!isOutage(error));
});

test("a new password has 8 characters or more, and fits the hash", () => {
  assert.equal(passwordProblem("1234567"), "passwordShort");
  assert.equal(passwordProblem("12345678"), null);
  assert.equal(passwordProblem("a".repeat(72)), null);
  assert.equal(passwordProblem("ş".repeat(37)), "passwordLong");
});

test("an email address is trimmed, and one that cannot work is refused", () => {
  assert.equal(readEmail(" a@b.co "), "a@b.co");
  for (const bad of ["", "a", "a@b", "a b@c.de", "a@b@c.de", 5, null]) assert.equal(readEmail(bad), null);
});
