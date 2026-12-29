/** The library for signing in tries again for up to half a minute. Nobody waits that long for a page. */
export const WAIT = 6000;

/** In a file of its own, without the library: what the jobs load of the app (lib/emails) has only these files. */
export async function inTime<T>(work: Promise<T>, ms = WAIT): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error("The sign-in service took too long")), ms)));
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}
