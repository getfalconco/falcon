/** The session on the server, for pages, actions and routes. */
import { cookies, headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { isLetIn } from "./access";
import { agreementOf } from "./agreement";
import { inTime, supabaseFor } from "./client";
import { visitorOf } from "./limit";
import { isOutage } from "./messages";
import { isOwner } from "./owner";
import { PATH_HEADER, hostOf, signInPath } from "./paths";

export function serverClient() {
  const jar = cookies();
  const asked = headers();
  return supabaseFor(hostOf(asked), visitorOf(asked), {
    getAll: () => jar.getAll(),
    setAll: (all) => {
      try {
        for (const { name, value, options } of all) jar.set(name, value, options);
      } catch {
        // A page cannot set cookies. The middleware has already done it.
      }
    },
  });
}

/** `verified`: the address was confirmed by its owner. */
export type User = { id: string; email: string; verified: boolean };

/**
 * Whose session this is, let in or not: only for the sign-in pages and the app's layout. Asks the auth service, so a
 * session that was ended elsewhere no longer counts. Once per request. Null is signed out, "unknown" means the service
 * did not answer.
 */
export const accountUser = cache(async (): Promise<User | null | "unknown"> => {
  try {
    const { data, error } = await inTime(serverClient().auth.getUser());
    if (data.user) return { id: data.user.id, email: data.user.email ?? "", verified: Boolean(data.user.email_confirmed_at) };
    return error && isOutage(error) ? "unknown" : null;
  } catch {
    return "unknown";
  }
});

/** Accounts that agreed to today's text, as this process found. Nobody can take that back. */
const agreed = new Set<string>();

/**
 * Whether this account may use the app: let in (access.ts) and agreed to the terms. The layout says which one is missing,
 * but the pages below it are made and sent all the same, so they and the routes ask here.
 */
async function mayUse(user: User): Promise<boolean> {
  if (!isLetIn(user, process.env)) return false;
  if (agreed.has(user.id)) return true;
  const found = await agreementOf(user.id);
  // Without a time it was not read: asked again next time.
  if (found.agreed && found.since) agreed.add(user.id);
  return found.agreed;
}

/** The user, for routes. An account that may not use the app counts as signed out: the middleware or the layout has told it why. */
export async function currentUser(): Promise<User | null | "unknown"> {
  const user = await accountUser();
  return user && user !== "unknown" && !(await mayUse(user)) ? null : user;
}

/** The user, or the way to /sign-in. Everything that reads or writes someone's data starts here. */
export async function requireUser(): Promise<User> {
  const user = await accountUser();
  if (user === "unknown") throw new Error("The sign-in service did not answer");
  if (!user) redirect(signInPath(headers().get(PATH_HEADER)));
  // The layout has said why instead of showing the page. Not to /sign-in, which leads someone with a session back here.
  if (!(await mayUse(user))) notFound();
  return user;
}

/** The owner. Every other account gets the 404 page. */
export async function requireOwner(): Promise<User> {
  const user = await requireUser();
  if (!isOwner(user, process.env)) notFound();
  return user;
}
