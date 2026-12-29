/** Who gets past the sign-in, and who may make an account. A setting that is missing or misspelled closes, never opens. */
import { isOwner, list } from "./owner";

type Env = Readonly<Record<string, string | undefined>>;

/** FALCON_TESTERS: addresses with commas, spaces or lines between them, capitals or not. */
const isListed = (email: string, env: Env) => list(env.FALCON_TESTERS?.toLowerCase()).includes(email.toLowerCase());

/** The owner, and the confirmed addresses in FALCON_TESTERS. Everybody else has an account at most, and sees nothing with it. */
export const isLetIn = (user: { id: string; email: string; verified: boolean }, env: Env): boolean => isOwner(user, env) || (user.verified && isListed(user.email, env));

/** FALCON_SIGNUPS. "invite": the addresses in FALCON_TESTERS may make an account. Anything else is "closed": nobody may. */
export const signupsOf = (env: Env): "closed" | "invite" => (env.FALCON_SIGNUPS?.trim().toLowerCase() === "invite" ? "invite" : "closed");

/**
 * Whether this address may make an account, or finish one by confirming it. "unlisted" is for the server alone: the
 * answer to it must look like the one to an invited address, or anybody could find out who is on the list.
 */
export const joining = (email: string, env: Env): "yes" | "closed" | "unlisted" => (signupsOf(env) === "closed" ? "closed" : isListed(email, env) ? "yes" : "unlisted");
