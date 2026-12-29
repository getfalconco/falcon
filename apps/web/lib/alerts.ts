/**
 * Messages to the owner's private Discord channels. What is said of an error is put together from safe parts: where it
 * happened in the app's own words, its kind, the place in the code and the version. Never its message, which can hold an
 * address, a key or what somebody typed.
 */

/** Digits and letters, as in 42501, ECONNREFUSED, over_email_send_rate_limit or TypeError. */
const isWord = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9_]{2,40}$/.test(value);

/** The error's code, or its class. */
export function kindOf(error: unknown): string {
  const { code, name, message } = (typeof error === "object" && error !== null ? error : {}) as { code?: unknown; name?: unknown; message?: unknown };
  if (isWord(code)) return code;
  // Our own errors about the database end with its code.
  const told = typeof message === "string" ? /\((\d[0-9A-Z]{4}|PGRST\d{1,4})\)$/.exec(message)?.[1] : undefined;
  return told ?? (isWord(name) ? name : "Error");
}

/** The first place in our own built code that a stack names, without its folder: "page-1f2e3d.js:1:2345". */
export function spotOf(stack: unknown): string | null {
  if (typeof stack !== "string") return null;
  for (const line of stack.split("\n")) {
    if (/node_modules|node:/.test(line)) continue;
    const found = /[/\\]([\w.-]{1,60}\.[cm]?[jt]sx?):(\d{1,7}):(\d{1,7})\)?$/.exec(line.trim());
    if (found) return found.slice(1).join(":");
  }
  return null;
}
export const isSpot = (value: unknown): value is string => typeof value === "string" && /^[\w.-]{1,60}\.[cm]?[jt]sx?:\d{1,7}:\d{1,7}$/.test(value);

/** Whether Next.js threw it to show another page. */
export const isWay = (error: unknown) => /^(NEXT_|DYNAMIC_|BAILOUT_)/.test(String((error as { digest?: unknown } | null)?.digest ?? ""));

export const isVersion = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9._-]{1,64}$/.test(value);
/** As people read it: the first seven characters of a commit. */
export const shortVersion = (version: string) => (/^[0-9a-f]{40}$/.test(version) ? version.slice(0, 7) : version);

export type Trouble = { where: string; kind: string; spot?: string | null; version: string };

export function alertText({ where, kind, spot, version }: Trouble, times: number): string {
  const often = times > 1 ? ` It happened ${times.toLocaleString("en-US")} times since the last message.` : "";
  return `Falcon app error: ${where}, ${kind}${spot ? ` at ${spot}` : ""}, version ${shortVersion(version)}.${often}`;
}

/** Discord takes 2,000 characters. */
const MOST = 1900;
/** Never through the middle of an emoji. */
export const cut = (text: string, most: number, end = "") => (text.length <= most ? text : text.slice(0, most - end.length).replace(/[\uD800-\uDBFF]$/, "") + end);

/** Posts to a webhook. Nobody is pinged and no link unfolds. The webhook's address is a secret: it is never part of an error. */
export async function discord(webhook: string, text: string, http: typeof fetch = fetch): Promise<void> {
  // 4: no previews of links.
  const body = JSON.stringify({ content: cut(text, MOST), allowed_mentions: { parse: [] }, flags: 4 });
  const status = await http(webhook, { method: "POST", headers: { "Content-Type": "application/json" }, body, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(4_000) }).then(
    (r) => r.status,
    () => 0,
  );
  if (status < 200 || status >= 300) throw Object.assign(new Error("Discord did not take a message"), { code: status ? `HTTP_${status}` : "NO_ANSWER" });
}

type Alerter = {
  /** Asks the database, for all processes: null is "not now", else how often it happened since it was told last. */
  claim: (what: string, times: number) => Promise<number | null>;
  send: (text: string) => Promise<void>;
  now?: () => number;
};
const HOUR = 3_600_000;
/** An error in a loop asks the database once in this time. */
const QUIET = 60_000;
/** While the database does not answer, one process says this many things an hour. */
const ALONE = 5;

/**
 * Tells an error, the same one at most once an hour. The database remembers that for all processes. While it does not
 * answer, each process remembers for itself: an outage must not go unsaid. It never throws.
 */
export function alerter({ claim, send, now = Date.now }: Alerter) {
  const seen = new Map<string, { quietUntil: number; held: number }>();
  let alone: number[] = [];
  return async function tell(trouble: Trouble): Promise<void> {
    const what = cut(`${trouble.where}: ${trouble.kind}`, 160);
    const mine = seen.get(what) ?? { quietUntil: 0, held: 0 };
    seen.set(what, mine);
    mine.held++;
    if (now() < mine.quietUntil) return;
    mine.quietUntil = now() + QUIET;
    const times = mine.held;
    mine.held = 0;
    let told: number | null;
    try {
      told = await claim(what, times);
    } catch {
      alone = alone.filter((at) => at > now() - HOUR);
      told = alone.length < ALONE ? times : null;
      if (told !== null) alone.push(now());
      mine.quietUntil = now() + HOUR;
    }
    if (told !== null) await send(alertText(trouble, told)).catch(() => undefined);
  };
}
