/**
 * How often one visitor may ask the sign-in service, and switch emails off from a link. The service has limits for each address that asks, and that is our
 * server's for everybody: without this, one visitor with 30 wrong passwords keeps all others from signing in. It counts
 * in this process only, so it slows an attack from one address down and does not end one from many.
 */
const WINDOW = 5 * 60_000;

/** What counts together, and how often in that time. The service takes 30 at once, and in that time 150 of the first two together and 30 of each other one. */
const LIMITS: readonly { asks: RegExp; most: number }[] = [
  { asks: /^POST \/auth\/v1\/token\?.*grant_type=refresh_token/, most: 14 },
  { asks: /^POST \/auth\/v1\/token\?/, most: 15 },
  { asks: /^\w+ \/auth\/v1\/verify\b/, most: 10 },
  { asks: /^(POST \/auth\/v1\/(signup|resend|recover|otp)|PUT \/auth\/v1\/user)\b/, most: 10 },
  // The links in our emails, open without an account. One mail program may ask for many people from one address.
  { asks: /^POST \/rest\/v1\/rpc\/stop_demo_emails\b/, most: 60 },
];
/** So many visitors are remembered; the oldest goes first. */
const REMEMBERED = 10_000;

/** Pages, routes and actions are built apart: one count for all of them. */
const counts = ((globalThis as { falconAsked?: Map<string, { n: number; until: number }> }).falconAsked ??= new Map());

/** Whether this visitor may ask that now. Somebody whose address is not known is not held back: they would all be one. */
export function mayAsk(visitor: string | null, method: string, url: string, now = Date.now()): boolean {
  if (!visitor) return true;
  const { pathname, search } = new URL(url);
  const kind = LIMITS.findIndex(({ asks }) => asks.test(`${method.toUpperCase()} ${pathname}${search}`));
  if (kind < 0) return true;
  const key = `${kind} ${visitor}`;
  let count = counts.get(key);
  if (!count || count.until <= now) {
    counts.delete(key);
    counts.set(key, (count = { n: 0, until: now + WINDOW }));
    if (counts.size > REMEMBERED) counts.delete(counts.keys().next().value!);
  }
  return ++count.n <= LIMITS[kind].most;
}

/** The visitor's address as Netlify gives it, which a visitor cannot write. Of the newer kind only the half that a connection keeps. */
export function visitorOf(headers: Pick<Headers, "get">, ip?: string): string | null {
  const address = (ip || headers.get("x-nf-client-connection-ip"))?.trim().toLowerCase();
  if (!address) return null;
  if (!address.includes(":") || address.includes(".")) return address;
  const [before, after] = address.split("::");
  const [left, right] = [before.split(":").filter(Boolean), (after ?? "").split(":").filter(Boolean)];
  return [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right].slice(0, 4).map((part) => part.replace(/^0+(?=.)/, "")).join(":");
}
