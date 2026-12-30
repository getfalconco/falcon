import { createServerClient, type SetAllCookies } from "@supabase/ssr";
import { WAIT, inTime } from "../in-time";
import { mayAsk } from "./limit";
import { isLocalApp } from "./paths";

type Cookies = { getAll: () => { name: string; value: string }[]; setAll: SetAllCookies };

/**
 * A client for one request, never kept for another: it holds that visitor's session. The two public variables are
 * the only link to the project. The session cookies are out of reach for scripts and stay on the app's own host.
 * `visitor`: whose address the limits count for (limit.ts).
 */
export function supabaseFor(host: string | null | undefined, visitor: string | null, cookies: Cookies) {
  return createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    cookies,
    cookieOptions: sessionCookie(host),
    global: { fetch: (input, init) => (mayAsk(visitor, init?.method ?? "GET", String(input)) ? ask(input, init) : Promise.resolve(TOO_MANY())) },
  });
}

/** What the service itself says when there were too many. */
const TOO_MANY = () => Response.json({ code: 429, error_code: "over_request_rate_limit", msg: "Too many from this visitor" }, { status: 429 });

/**
 * Next keeps answers: `no-store` keeps them out of its cache, and a request with a signal is also not merged with an
 * earlier one for the same address, which would answer "no row yet" again after the row was made.
 */
export const ask: typeof fetch = (input, init) => fetch(input, { ...init, cache: "no-store", signal: init?.signal ?? AbortSignal.timeout(WAIT) });

export const sessionCookie = (host: string | null | undefined) => ({ path: "/", httpOnly: true, sameSite: "lax", secure: !isLocalApp(host) }) as const;

export { inTime };
