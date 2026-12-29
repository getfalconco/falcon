"use server";

import { cookies, headers } from "next/headers";
import { kindOf } from "@/lib/alerts";
import { isLetIn, joining } from "@/lib/auth/access";
import { keepAgreement } from "@/lib/auth/agreement";
import { evenly, isUp, noSooner } from "@/lib/auth/even";
import { accountUser, serverClient } from "@/lib/auth/server";
import { inTime, sessionCookie, supabaseFor } from "@/lib/auth/client";
import { CODE_LENGTH, codeDigits, codeProblem, isJustSent, isMixed, passwordProblem, problemOf, readEmail, type AuthFailure, type Problem } from "@/lib/auth/messages";
import { visitorOf } from "@/lib/auth/limit";
import { PATH_HEADER, appOrigin, hostOf, safeNext } from "@/lib/auth/paths";
import { report, tell } from "@/lib/report";
import { isAgreed, type Ticks } from "@/lib/terms";
import { noteUsage } from "@/lib/usage";
import { RESET_COOKIE, RESET_SECONDS } from "./reset";

/** `goTo` is a path on this host. `sent` means a code comes by email, or would if the address could get one. */
export type Answer = { goTo: string } | { sent: true } | { problem: Problem };

/** Our emails have a code. Should a template have a link instead, it leads here. */
const confirmUrl = () => `${appOrigin(hostOf(headers()))}/auth/confirm`;

/** For the log: never the address, the password or the code. */
const note = (what: string, { name, code, status }: AuthFailure) => {
  console.error(`auth: ${what} failed`, { name, code, status });
  // A wrong code or a weak password is no error of ours. Too many emails at once is.
  if (status && status < 500 && status !== 429) return null;
  // Not waited for: how long an answer takes must not say whether an address has an account.
  return tell({ where: `Sign-in pages, ${what}`, kind: kindOf({ name, code }) });
};

/** The usage note of a sign-in, for somebody who is let in. Nobody waits longer than a second for it. */
async function noteSignIn(client: ReturnType<typeof serverClient>, user: { id: string; email?: string } | null) {
  if (user && isLetIn({ id: user.id, email: user.email ?? "", verified: true }, process.env)) await inTime(noteUsage(client, "signed-in"), 1000).catch(() => null);
}

async function attempt(work: () => Promise<Answer>): Promise<Answer> {
  try {
    return await work();
  } catch (error) {
    await note("request", error as AuthFailure);
    return { problem: "unavailable" };
  }
}

/**
 * Does `work` for an address that may have an account. Every other one hears the same after the same time, so nobody
 * learns who is invited. That is why `work` says nothing of its own: what the service refuses is only in the log.
 */
async function quietly(address: string, work: () => Promise<{ goTo: string } | void>): Promise<Answer> {
  const may = joining(address, process.env);
  if (may === "closed") return { problem: "closed" };
  if (!(await isUp())) return { problem: "unavailable" };
  return evenly<Answer>({ sent: true }, may === "yes" ? work().catch((error) => void note("request", error as AuthFailure)) : null);
}

export async function signIn(email: string, password: string, next: string): Promise<Answer> {
  return attempt(async () => {
    const address = readEmail(email);
    if (!address) return { problem: "email" };
    if (typeof password !== "string" || !password) return { problem: "passwordMissing" };
    const client = serverClient();
    const { data, error } = await client.auth.signInWithPassword({ email: address, password });
    if (!error) {
      await noteSignIn(client, data.user);
      return { goTo: safeNext(next) };
    }
    const problem = problemOf(error);
    if (problem !== "unconfirmed") return { problem };
    // Confirming is the last step of signing up.
    return quietly(address, () => sendCode(address));
  });
}

async function sendCode(address: string) {
  const { error } = await serverClient().auth.resend({ type: "signup", email: address, options: { emailRedirectTo: confirmUrl() } });
  if (error && !isJustSent(error)) note("sending a code", error);
}

export async function signUp(email: string, password: string, next: string, ticks: Ticks): Promise<Answer> {
  return attempt(async () => {
    const address = readEmail(email);
    if (!address) return { problem: "email" };
    const weak = passwordProblem(password) ?? (isMixed(password) ? null : "passwordWeak");
    if (weak) return { problem: weak };
    if (!isAgreed(ticks)) return { problem: "ticks" };
    return quietly(address, async () => {
      const client = serverClient();
      const { data, error } = await client.auth.signUp({ email: address, password, options: { emailRedirectTo: confirmUrl() } });
      if (error && !isJustSent(error)) note("sign-up", error);
      // Without a session the address has to be confirmed first. For one that has an account the service answers the same.
      if (!data.session) return;
      await keepAgreement(client);
      return { goTo: safeNext(next) };
    });
  });
}

export async function resendConfirmation(email: string): Promise<Answer> {
  return attempt(async () => {
    const address = readEmail(email);
    return address ? quietly(address, () => sendCode(address)) : { problem: "email" };
  });
}

/** Limits per address apply only to those that have an account, so a refused email looks like a sent one and is only logged. */
export async function sendReset(email: string): Promise<Answer> {
  return noSooner(
    attempt(async () => {
      const address = readEmail(email);
      if (!address) return { problem: "email" };
      const { error } = await serverClient().auth.resetPasswordForEmail(address, { redirectTo: confirmUrl() });
      if (error) {
        note("sending a code", error);
        const problem = problemOf(error);
        if (problem === "tooMany" || problem === "unavailable") return { problem };
      }
      return { sent: true };
    }),
  );
}

/**
 * The code from the sign-up email: it confirms the address and signs in. Only now is there a session that may write, so
 * the ticks of the sign-up come once more with the code and are kept here. Without them the app asks on the first page.
 */
export async function confirmEmail(email: string, code: string, next: string, ticks: Ticks | null): Promise<Answer> {
  return noSooner(
    attempt(async () => {
      const address = readEmail(email);
      if (!address) return { problem: "email" };
      const token = codeDigits(code);
      if (token.length !== CODE_LENGTH) return { problem: "codeMissing" };
      const may = joining(address, process.env);
      if (may === "closed") return { problem: "closed" };
      if (!(await isUp())) return { problem: "unavailable" };
      // Nobody got a code for an address that is not invited, so any code is a wrong one.
      if (may === "unlisted") return { problem: "code" };
      const client = serverClient();
      const { data, error } = await client.auth.verifyOtp({ email: address, token, type: "email" });
      if (error) {
        note("confirming", error);
        return { problem: "code" };
      }
      if (isAgreed(ticks)) await keepAgreement(client);
      await noteSignIn(client, data.user);
      return { goTo: safeNext(next) };
    }),
  );
}

/** For accounts that have not agreed to today's text (app/app/layout.tsx). */
export async function agree(ticks: Ticks): Promise<Answer> {
  return attempt(async () => {
    if (!isAgreed(ticks)) return { problem: "ticks" };
    const user = await accountUser();
    if (user === "unknown") return { problem: "unavailable" };
    if (!user) return { goTo: "/sign-in" };
    return (await keepAgreement(serverClient())) ? { goTo: safeNext(headers().get(PATH_HEADER)) } : { problem: "notKept" };
  });
}

/** The old app kept a photo of some accounts here. Storage has no foreign keys, and only its own address deletes files. */
const PHOTOS = (userId: string) => ["png", "jpg", "webp"].map((type) => `${userId}/avatar.${type}`);

/**
 * Deletes the signed-in account and everything it has. The password signs in once more, on the side: the database
 * (delete_my_account in supabase/migrations) deletes only for a session that began just now, and only that session's account.
 */
export async function deleteAccount(password: string, word: string): Promise<Answer> {
  return attempt(async () => {
    if (typeof word !== "string" || word.trim().toUpperCase() !== "DELETE") return { problem: "deleteWord" };
    if (typeof password !== "string" || !password) return { problem: "passwordMissing" };
    const user = await accountUser();
    if (user === "unknown") return { problem: "unavailable" };
    if (!user) return { goTo: "/sign-in" };
    const host = hostOf(headers());
    const proof = supabaseFor(host, visitorOf(headers()), { getAll: () => [], setAll: () => {} });
    const { data, error } = await proof.auth.signInWithPassword({ email: user.email, password });
    if (error) {
      const problem = problemOf(error);
      return { problem: problem === "wrong" ? "passwordWrong" : problem };
    }
    if (data.user.id !== user.id) return { problem: "other" };
    const { error: kept } = await proof.rpc("delete_my_account");
    if (kept) {
      note("deleting the account", kept);
      await proof.auth.signOut({ scope: "local" });
      return { problem: "notDeleted" };
    }
    // The token still counts for a while, also for this.
    const { error: photos } = await proof.storage.from("avatars").remove(PHOTOS(user.id));
    if (photos) await report("Delete my account, an old photo", photos);
    for (const { name } of cookies().getAll()) if (name.startsWith("sb-") || name === RESET_COOKIE) cookies().set(name, "", { ...sessionCookie(host), maxAge: 0 });
    return { goTo: "/account-deleted" };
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
