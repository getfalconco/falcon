"use server";

import { cookies, headers } from "next/headers";
import { isLetIn, joining } from "@/lib/auth/access";
import { accountUser, serverClient } from "@/lib/auth/server";
import { inTime, sessionCookie } from "@/lib/auth/client";
import { CODE_LENGTH, codeDigits, codeProblem, isJustSent, passwordProblem, problemOf, readEmail, type AuthFailure, type Problem } from "@/lib/auth/messages";
import { appOrigin, hostOf, safeNext } from "@/lib/auth/paths";
import { kindOf } from "@/lib/alerts";
import { tell } from "@/lib/report";
import { noteUsage } from "@/lib/usage";
import { RESET_COOKIE, RESET_SECONDS } from "./reset";

/** `goTo` is a path on this host. `sent` means a code comes by email, or would if the address could get one. */
export type Answer = { goTo: string } | { sent: true } | { problem: Problem };

/** Our emails have a code. Should a template have a link instead, it leads here. */
const confirmUrl = () => `${appOrigin(hostOf(headers()))}/auth/confirm`;

/** For the log: never the address, the password or the code. */
const note = (what: string, { name, code, status }: AuthFailure) => {
  console.error(`auth: ${what} failed`, { name, code, status });
  // Not waited for: how long an answer takes must not say whether an address has an account.
  return tell({ where: `Sign-in pages, ${what}`, kind: kindOf({ name, code }) });
};

async function attempt(work: () => Promise<Answer>): Promise<Answer> {
  try {
    return await work();
  } catch (error) {
    await note("request", error as AuthFailure);
    return { problem: "unavailable" };
  }
}

/** What an address that may not have an account gets to hear, or null for one that may. An invited one hears the same. */
function refusal(address: string): Answer | null {
  const may = joining(address, process.env);
  return may === "yes" ? null : may === "closed" ? { problem: "closed" } : { sent: true };
}

/** The usage note of a sign-in, for somebody who is let in. Nobody waits longer than a second for it. */
async function noteSignIn(client: ReturnType<typeof serverClient>, user: { id: string; email?: string } | null) {
  if (user && isLetIn({ id: user.id, email: user.email ?? "", verified: true }, process.env)) await inTime(noteUsage(client, "signed-in"), 1000).catch(() => null);
}

export async function signIn(email: string, password: string, next: string): Promise<Answer> {
  return attempt(async () => {
    const address = readEmail(email);
    if (!address) return { problem: "email" };
    if (typeof password !== "string" || !password) return { problem: "passwordMissing" };
    const client = serverClient();
    const { data, error } = await client.auth.signInWithPassword({ email: address, password });
    if (!error) return await noteSignIn(client, data.user), { goTo: safeNext(next) };
    const problem = problemOf(error);
    if (problem !== "unconfirmed") return { problem };
    // Confirming is the last step of signing up.
    const refused = refusal(address);
    if (refused) return refused;
    // The password was right, so this may be told: the address still has to be confirmed.
    const { error: unsent } = await sendCode(address);
    if (!unsent || isJustSent(unsent)) return { sent: true };
    note("sending a code", unsent);
    return { problem: problemOf(unsent) };
  });
}

const sendCode = (address: string) => serverClient().auth.resend({ type: "signup", email: address, options: { emailRedirectTo: confirmUrl() } });

export async function signUp(email: string, password: string, next: string): Promise<Answer> {
  return attempt(async () => {
    const address = readEmail(email);
    if (!address) return { problem: "email" };
    const weak = passwordProblem(password);
    if (weak) return { problem: weak };
    const refused = refusal(address);
    if (refused) return refused;
    const { data, error } = await serverClient().auth.signUp({ email: address, password, options: { emailRedirectTo: confirmUrl() } });
    if (error && isJustSent(error)) return { sent: true };
    if (error) {
      note("sign-up", error);
      return { problem: problemOf(error) };
    }
    // Without a session the address has to be confirmed first. For one that has an account the service answers the same.
    return data.session ? { goTo: safeNext(next) } : { sent: true };
  });
}

/**
 * A code for an address that is not confirmed yet, or for a forgotten password. Limits per address apply only to
 * those that have an account, so a refused email looks like a sent one and is only logged.
 */
async function sendQuietly(email: string, send: (address: string) => Promise<{ error: AuthFailure | null }>): Promise<Answer> {
  return attempt(async () => {
    const address = readEmail(email);
    if (!address) return { problem: "email" };
    const { error } = await send(address);
    if (error) {
      note("sending a code", error);
      const problem = problemOf(error);
      if (problem === "tooMany" || problem === "unavailable") return { problem };
    }
    return { sent: true };
  });
}

export async function resendConfirmation(email: string): Promise<Answer> {
  const address = readEmail(email);
  return (address && refusal(address)) || sendQuietly(email, sendCode);
}

export async function sendReset(email: string): Promise<Answer> {
  return sendQuietly(email, (address) => serverClient().auth.resetPasswordForEmail(address, { redirectTo: confirmUrl() }));
}

/** The code from the sign-up email: it confirms the address and signs in. */
export async function confirmEmail(email: string, code: string, next: string): Promise<Answer> {
  return attempt(async () => {
    const address = readEmail(email);
    if (!address) return { problem: "email" };
    const token = codeDigits(code);
    if (token.length !== CODE_LENGTH) return { problem: "codeMissing" };
    const refused = refusal(address);
    // Nobody got a code for an address that is not invited, so any code is a wrong one.
    if (refused) return "sent" in refused ? { problem: "code" } : refused;
    const client = serverClient();
    const { data, error } = await client.auth.verifyOtp({ email: address, token, type: "email" });
    if (error) return { problem: codeProblem(error) };
    await noteSignIn(client, data.user);
    return { goTo: safeNext(next) };
  });
}

/**
 * The code from the email for a forgotten password, and the new one. A code works once: when the password is then
 * refused, the reset cookie lets the same person try another one.
 */
export async function resetPassword(email: string, code: string, password: string): Promise<Answer> {
  return attempt(async () => {
    const address = readEmail(email);
    if (!address) return { problem: "email" };
    const token = codeDigits(code);
    if (token.length !== CODE_LENGTH) return { problem: "codeMissing" };
    const weak = passwordProblem(password);
    if (weak) return { problem: weak };
    const user = await accountUser();
    if (user === "unknown") return { problem: "unavailable" };
    if (user && user.email.toLowerCase() === address.toLowerCase() && mayReset(user.id)) return save(serverClient(), password);
    const client = serverClient();
    const { data, error } = await client.auth.verifyOtp({ email: address, token, type: "recovery" });
    if (error || !data.user) return { problem: error ? codeProblem(error) : "other" };
    cookies().set(RESET_COOKIE, data.user.id, { ...sessionCookie(hostOf(headers())), maxAge: RESET_SECONDS });
    await noteSignIn(client, data.user);
    return save(client, password);
  });
}

const mayReset = (userId: string) => cookies().get(RESET_COOKIE)?.value === userId;

async function save(client: ReturnType<typeof serverClient>, password: string): Promise<Answer> {
  const { error } = await client.auth.updateUser({ password });
  if (error) return { problem: problemOf(error) };
  cookies().set(RESET_COOKIE, "", { ...sessionCookie(hostOf(headers())), maxAge: 0 });
  return { goTo: "/" };
}

/** Only for someone who has just come from a link in an email (./confirm/route.ts). */
export async function setPassword(password: string): Promise<Answer> {
  return attempt(async () => {
    const weak = passwordProblem(password);
    if (weak) return { problem: weak };
    const user = await accountUser();
    if (user === "unknown") return { problem: "unavailable" };
    return user && mayReset(user.id) ? save(serverClient(), password) : { problem: "expired" };
  });
}
