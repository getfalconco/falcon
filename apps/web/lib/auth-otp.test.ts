// Run: cd packages/engine && node --import tsx --test ../../apps/web/lib/auth-otp.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { continueWithEmailPassword, resendOtpForType, verifyEmailCode } from "./auth";
import { RATE_LIMIT_COOLDOWN_SECONDS, SendCodeError } from "./otp";

type Call = { method: string; args: unknown };

function fakeClient(answers: {
  signIn?: unknown;
  resend?: unknown;
  verify?: (args: { type: string; token: string }) => unknown;
}): { client: SupabaseClient; calls: Call[] } {
  const calls: Call[] = [];
  const auth = {
    async signInWithPassword(args: unknown) {
      calls.push({ method: "signInWithPassword", args });
      return answers.signIn;
    },
    async resend(args: unknown) {
      calls.push({ method: "resend", args });
      return answers.resend ?? { data: {}, error: null };
    },
    async verifyOtp(args: { type: string; token: string }) {
      calls.push({ method: "verifyOtp", args });
      return answers.verify?.(args) ?? { data: { session: null, user: null }, error: new Error("Token has expired or is invalid") };
    },
  };
  return { client: { auth } as unknown as SupabaseClient, calls };
}

const UNCONFIRMED = {
  data: { session: null, user: null },
  error: Object.assign(new Error("Email not confirmed"), { code: "email_not_confirmed", status: 400 }),
};

test("sign-in of an unconfirmed account sends a signup code and opens the code step", async () => {
  const { client, calls } = fakeClient({ signIn: UNCONFIRMED });
  const result = await continueWithEmailPassword(client, { email: " a@b.co ", password: "x", signInOnly: true });
  assert.deepEqual(result, { type: "confirm_email", email: "a@b.co" });
  assert.deepEqual(calls[1], { method: "resend", args: { type: "signup", email: "a@b.co" } });
});

test("a failed code email is reported instead of opening a code step that never gets an email", async () => {
  const { client } = fakeClient({
    signIn: UNCONFIRMED,
    resend: { data: {}, error: Object.assign(new Error("Error sending confirmation email"), { status: 500 }) },
  });
  await assert.rejects(
    continueWithEmailPassword(client, { email: "a@b.co", password: "x", signInOnly: true }),
    /couldn't send the verification email/,
  );
});

test("the one-minute resend guard still opens the code step (the last code is valid)", async () => {
  const { client } = fakeClient({
    signIn: UNCONFIRMED,
    resend: {
      data: {},
      error: Object.assign(new Error("For security purposes, you can only request this after 40 seconds."), { status: 429 }),
    },
  });
  const result = await continueWithEmailPassword(client, { email: "a@b.co", password: "x", signInOnly: true });
  assert.equal(result.type, "confirm_email");
});

test("verifyEmailCode sends the cleaned code and falls back from signup to email", async () => {
  const session = { access_token: "t" };
  const { client, calls } = fakeClient({
    verify: ({ type }) =>
      type === "email"
        ? { data: { session, user: { id: "u" } }, error: null }
        : { data: { session: null, user: null }, error: new Error("Token has expired or is invalid") },
  });
  const verified = await verifyEmailCode(client, { email: "a@b.co ", token: " 482 915 ", type: "signup" });
  assert.equal(verified.session, session);
  assert.equal(verified.recovery, false);
  assert.deepEqual(
    calls.map((c) => c.args),
    [
      { email: "a@b.co", token: "482915", type: "signup" },
      { email: "a@b.co", token: "482915", type: "email" },
    ],
  );
});

test("a recovery code verifies only as recovery and says so", async () => {
  const session = { access_token: "t" };
  const { client, calls } = fakeClient({
    verify: ({ type }) =>
      type === "recovery" ? { data: { session, user: null }, error: null } : { data: { session: null }, error: new Error("x") },
  });
  const verified = await verifyEmailCode(client, { email: "a@b.co", token: "123456", type: "recovery" });
  assert.equal(verified.recovery, true);
  assert.equal(calls.length, 1);
});

test("a wrong code gives the invalid-code message", async () => {
  const { client } = fakeClient({});
  await assert.rejects(
    verifyEmailCode(client, { email: "a@b.co", token: "000000", type: "signup" }),
    /verification code is invalid/,
  );
});

/* Resend on the code screen: Supabase answers are mocked, no email is sent. */

function resendClient(error: unknown): { client: SupabaseClient; calls: string[] } {
  const calls: string[] = [];
  const answer = async (method: string) => {
    calls.push(method);
    return { data: {}, error };
  };
  const auth = {
    resend: () => answer("resend"),
    signInWithOtp: () => answer("signInWithOtp"),
    resetPasswordForEmail: () => answer("resetPasswordForEmail"),
  };
  return { client: { auth } as unknown as SupabaseClient, calls };
}

test("resend: a sent code resolves and makes one request", async () => {
  const { client, calls } = resendClient(null);
  await resendOtpForType(client, { email: " a@b.co ", type: "signup" });
  assert.deepEqual(calls, ["resend"]);
});

test("resend: Supabase's one-minute guard says to wait and carries its seconds", async () => {
  const { client } = resendClient(
    Object.assign(new Error("For security purposes, you can only request this after 42 seconds."), { status: 429 }),
  );
  const err = await resendOtpForType(client, { email: "a@b.co", type: "signup" }).catch((e: unknown) => e);
  assert.ok(err instanceof SendCodeError);
  assert.equal(err.retryAfter, 42);
  assert.match(err.message, /just sent/);
});

test("resend: the project-wide email limit (429) keeps Resend off for minutes", async () => {
  const { client } = resendClient(
    Object.assign(new Error("Email rate limit exceeded"), { status: 429, code: "over_email_send_rate_limit" }),
  );
  const err = await resendOtpForType(client, { email: "a@b.co", type: "recovery" }).catch((e: unknown) => e);
  assert.ok(err instanceof SendCodeError);
  assert.equal(err.retryAfter, RATE_LIMIT_COOLDOWN_SECONDS);
  assert.match(err.message, /Too many/);
});

test("resend: a mail provider failure is a plain message with no wait", async () => {
  const { client } = resendClient(Object.assign(new Error("Error sending confirmation email"), { status: 500 }));
  const err = await resendOtpForType(client, { email: "a@b.co", type: "email" }).catch((e: unknown) => e);
  assert.ok(err instanceof SendCodeError);
  assert.equal(err.retryAfter, null);
  assert.match(err.message, /couldn't send the verification email/);
});

test("resend: an invite is never re-sent from the code screen", async () => {
  const { client, calls } = resendClient(null);
  await assert.rejects(resendOtpForType(client, { email: "a@b.co", type: "invite" }), /admin/);
  assert.equal(calls.length, 0);
});
