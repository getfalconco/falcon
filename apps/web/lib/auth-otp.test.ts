// Run: cd packages/engine && node --import tsx --test ../../apps/web/lib/auth-otp.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { continueWithEmailPassword, verifyEmailCode } from "./auth";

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
