// Run: cd packages/engine && node --import tsx --test ../../apps/web/lib/otp.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { OTP_LENGTH, isResendCooldown, normalizeOtpCode, otpTypesToTry, sendErrorMessage } from "./otp";

test("normalizeOtpCode keeps only the digits, cut to the code length", () => {
  assert.equal(OTP_LENGTH, 6);
  assert.equal(normalizeOtpCode("482915"), "482915");
  assert.equal(normalizeOtpCode("482 915"), "482915");
  assert.equal(normalizeOtpCode(" 482-915 "), "482915");
  assert.equal(normalizeOtpCode("Your code: 482915."), "482915");
  assert.equal(normalizeOtpCode("4829156"), "482915");
  assert.equal(normalizeOtpCode("48a2"), "482");
  assert.equal(normalizeOtpCode(""), "");
});

test("otpTypesToTry: signup codes try signup then email; recovery and email change only their own", () => {
  assert.deepEqual(otpTypesToTry("signup"), ["signup", "email"]);
  assert.deepEqual(otpTypesToTry("email"), ["email", "signup"]);
  assert.deepEqual(otpTypesToTry("magiclink"), ["magiclink", "signup", "email"]);
  assert.deepEqual(otpTypesToTry("recovery"), ["recovery"]);
  assert.deepEqual(otpTypesToTry("email_change"), ["email_change"]);
});

test("isResendCooldown spots the one-minute resend guard only", () => {
  assert.equal(
    isResendCooldown({ message: "For security purposes, you can only request this after 42 seconds.", status: 429 }),
    true,
  );
  assert.equal(isResendCooldown({ message: "Email rate limit exceeded", code: "over_email_send_rate_limit" }), false);
  assert.equal(isResendCooldown({ message: "Error sending confirmation email" }), false);
  assert.equal(isResendCooldown(null), false);
});

test("sendErrorMessage names a failed send and a rate limit plainly", () => {
  assert.match(sendErrorMessage({ message: "Error sending confirmation email", status: 500 }), /couldn't send/);
  assert.match(sendErrorMessage({ message: "Error sending recovery email", status: 500 }), /couldn't send/);
  assert.match(sendErrorMessage({ message: "Email rate limit exceeded", code: "over_email_send_rate_limit" }), /Too many/);
  assert.match(sendErrorMessage({ message: "For security purposes, you can only request this after 9 seconds." }), /just sent/);
  assert.equal(sendErrorMessage({ message: "Signups not allowed for otp" }), "Signups not allowed for otp");
});
