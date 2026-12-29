/**
 * Whoever tries addresses must not find out by a clock which ones are invited or have an account: what is said about an
 * address comes after the same time for all of them.
 */
import { ask } from "./client";

/** How long. Longer than the service usually takes to make an account and send its email. */
export const pace = { ms: 3000 };

const sleep = () => new Promise<void>((resolve) => setTimeout(resolve, pace.ms));

/** `told`, after the same time, whatever becomes of `work` and also when there is none. Only when it answers itself, that comes at once. */
export async function evenly<T>(told: T, work: Promise<T | void> | null): Promise<T> {
  const later = sleep().then(() => told);
  // Work that takes longer is not waited for: its request is on the way.
  return work ? Promise.race([later, work.then((answer) => answer || later)]) : later;
}

/** The answer of `work`, but one that is not a success never comes before the others. */
export async function noSooner<T extends object>(work: Promise<T>): Promise<T> {
  const later = sleep();
  const done = await work;
  if (!("goTo" in done)) await later;
  return done;
}

/** Whether the sign-in service answers at all. Asked before anything depends on the address, so that everybody hears of an outage. */
export const isUp = () =>
  ask(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/health`, { headers: { apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY! } }).then(
    ({ status }) => status < 500,
    () => false,
  );
