/** The session on the server, for pages, actions and routes. */
import { cookies, headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { isLetIn } from "./access";
import { inTime, supabaseFor } from "./client";
import { isOutage } from "./messages";
import { isOwner } from "./owner";
import { PATH_HEADER, hostOf, signInPath } from "./paths";

export function serverClient() {
  const jar = cookies();
  return supabaseFor(hostOf(headers()), {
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

/** The user, for routes. An account that is not let in (access.ts) counts as signed out: the middleware has told it why. */
export async function currentUser(): Promise<User | null | "unknown"> {
  const user = await accountUser();
  return user && user !== "unknown" && !isLetIn(user, process.env) ? null : user;
}

/** The user, or the way to /sign-in. Everything that reads or writes someone's data starts here. */
export async function requireUser(): Promise<User> {
  const user = await accountUser();
  if (user === "unknown") throw new Error("The sign-in service did not answer");
  if (!user) redirect(signInPath(headers().get(PATH_HEADER)));
  // The layout has said why instead of showing the page. Not to /sign-in, which leads someone with a session back here.
  if (!isLetIn(user, process.env)) notFound();
  return user;
}

/** The owner. Every other account gets the 404 page. */
export async function requireOwner(): Promise<User> {
  const user = await requireUser();
  if (!isOwner(user, process.env)) notFound();
  return user;
}
