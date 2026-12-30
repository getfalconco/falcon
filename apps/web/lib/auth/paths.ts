/** Which addresses the app host has, and where sign-in may lead. */
import { APP_URL, SITE_URL, isAppHost } from "../app-host";
import { STOP_PATH } from "../emails/kinds";

/** Open without an account. The address, then the page behind it. */
export const AUTH_PAGES: Record<string, string> = {
  "/sign-in": "/account/sign-in",
  "/sign-up": "/account/sign-up",
  "/forgot-password": "/account/forgot-password",
  "/reset-password": "/account/reset-password",
  "/auth/confirm": "/account/confirm",
  "/auth/sign-out": "/account/sign-out",
  // For everybody with an account, let in or not, so that all can delete theirs. The page asks who it is.
  "/account": "/account/me",
  "/account-deleted": "/account/deleted",
  // From a link in our emails. Not a page of React: it also answers what mail programs post.
  [STOP_PATH]: "/account/stop-emails",
};

/** Shown instead of a page while it is not known who asks for it. */
export const UNAVAILABLE_PAGE = "/account/unavailable";
/** Shown instead of a page to an account that is not let in (access.ts), under the address that was asked for. */
export const NOT_OPEN_PAGE = "/account/not-open";

/** Set by the middleware on every request to the app: the address that was asked for. */
export const PATH_HEADER = "x-falcon-path";

/**
 * Where to go after signing in: a path on this host, or the app's first page. Anything that a browser could read as
 * another host is refused, and so are the sign-in pages themselves.
 */
export function safeNext(next: unknown): string {
  if (typeof next !== "string" || !next.startsWith("/") || next.length > 1000) return "/";
  let url: URL;
  try {
    url = new URL(next, APP_URL);
  } catch {
    return "/";
  }
  // Parsed like a browser would: "/\evil.com" and "/<tab>/evil.com" are other hosts, "/.//evil.com" becomes one.
  if (url.origin !== APP_URL || url.pathname.startsWith("//") || Object.hasOwn(AUTH_PAGES, url.pathname)) return "/";
  return url.pathname + url.search + url.hash;
}

export const signInPath = (next: unknown, page = "/sign-in") => {
  const path = safeNext(next);
  return path === "/" ? page : `${page}?next=${encodeURIComponent(path)}`;
};

/** The app's origin as this visitor sees it. The Host header only decides between the two known ones. */
export function appOrigin(host: string | null | undefined): string {
  return isAppHost(host) && isLocalApp(host) ? `http://${host!.toLowerCase()}` : APP_URL;
}

/** A development server: there is no https there. */
export const isLocalApp = (host: string | null | undefined) => /^app\.localhost(:\d{1,5})?$/i.test(host ?? "");

/** A page of the site. A development server has it on its own host. */
export const siteUrl = (host: string | null | undefined, path: string) => (isLocalApp(host) ? `http://${host!.toLowerCase().slice("app.".length)}` : SITE_URL) + path;

export const waitlistUrl = (host: string | null | undefined) => siteUrl(host, "/waitlist");

/** The host the visitor asked for, also behind Netlify's proxy. */
export const hostOf = (headers: Pick<Headers, "get">) => headers.get("x-forwarded-host") ?? headers.get("host");
