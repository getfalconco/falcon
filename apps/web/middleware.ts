import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { APP_URL, SITE_URL, isAdminHost, isAppHost, isLocalHost } from "./lib/app-host";
import { AUTH_PAGES, appOrigin } from "./lib/auth/paths";
import { withSession } from "./lib/auth/session";

/** The web app's pages in app/app, by the address visitors see on the app host. All of them need an account. */
const APP_PAGES = new Map([
  ["/", "/app"],
  // The owner's only: the page itself checks that.
  ["/data", "/app/data"],
  // The owner's only too: who of the testers came and what they said, and a picture that one of them sent.
  ["/data/testers", "/app/data/testers"],
  ["/data/testers/screenshot", "/app/data/testers/screenshot"],
  ["/workflows", "/app/workflows"],
  // Not a page: counts a workflow on the server's price data. Only answers POST.
  ["/workflows/run", "/app/workflows/run"],
  // Not a page: gives, saves and deletes the workflows of the account.
  ["/workflows/save", "/app/workflows/save"],
  ["/events", "/app/events"],
  // Not a page: how many events are newer than the ones on the page.
  ["/events/new", "/app/events/new"],
  // Not a page: the companies that the top bar's search finds.
  ["/search", "/app/search"],
  // Not pages, and they only answer POST: what somebody wrote with the Feedback button, what was used, and an error in the browser.
  ["/feedback", "/app/feedback"],
  ["/usage", "/app/usage"],
  ["/problem", "/app/problem"],
]);

/** One company, by its ticker. The page itself says when there is no such company. */
const COMPANY = /^\/company\/[^/]{1,60}$/;

/** Next answers a path that cannot be decoded with an error of its own, so the page gets a ticker that nobody has. */
function companyPage(pathname: string) {
  try {
    decodeURIComponent(pathname);
    return `/app${pathname}`;
  } catch {
    return "/app/company/%20";
  }
}

const pageOf = (pathname: string) => APP_PAGES.get(pathname) ?? (COMPANY.test(pathname) ? companyPage(pathname) : undefined);

/** getfalcon.co/app and everything below it, which belongs to the app host. */
const APP_PATH = /^\/app(\/|$)/;

/** The sign-in pages' inner addresses. Visitors only see them under the ones in lib/auth/paths.ts. */
const ACCOUNT_PATH = /^\/account(\/|$)/;

/** Sign-in and sign-up asked for on the site: they are on the app host. */
const MOVED = /^\/(sign-in|sign-up)$/;

/** The old web app's other addresses. */
const RETIRED = /^\/(sign-in|sign-up|login|signup|welcome|early-access|membership|invite)(\/|$)/;

/**
 * Files the app host serves as they are: the logo for the browser tab, the
 * mouse cursors, the old app's service worker address, where public/sw.js
 * removes the worker from installed copies, and which version this is.
 */
const APP_HOST_FILE = /^\/(sw\.js$|version$|brand\/|cursors\/)/;

/** Temporary (307) on purpose: browsers must not remember it, these addresses may be used again. */
const redirect = (url: string) => NextResponse.redirect(url, 307);

export async function middleware(request: NextRequest) {
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  const { pathname, protocol } = request.nextUrl;

  // The admin is gone: nothing lives on its host. Next answers its 404 page with a 404 status.
  if (isAdminHost(host)) return NextResponse.rewrite(new URL("/404", request.url));

  // The app host has only the app's pages, for those who are signed in, and the sign-in pages. The marketing pages and
  // the old app's addresses lead to the first of them. Only this host does anything about sessions.
  if (isAppHost(host)) {
    if (APP_HOST_FILE.test(pathname)) return NextResponse.next();
    const page = pageOf(pathname);
    if (page) return withSession(request, { page, open: false, origin: appOrigin(host) });
    if (Object.hasOwn(AUTH_PAGES, pathname)) return withSession(request, { page: AUTH_PAGES[pathname], open: true, origin: appOrigin(host) });
    // From the Host header: request.url names the server's own address, not the visitor's.
    const scheme = request.headers.get("x-forwarded-proto")?.split(",")[0].trim() ?? protocol.replace(":", "");
    return redirect(`${scheme}://${host}/`);
  }

  if (APP_PATH.test(pathname)) {
    return isLocalHost(host) && [...APP_PAGES.values()].includes(pathname) ? NextResponse.next() : redirect(`${APP_URL}/`);
  }

  if (ACCOUNT_PATH.test(pathname)) return redirect(`${APP_URL}/`);
  // A development server has its own app host.
  if (MOVED.test(pathname)) return redirect((isLocalHost(host) ? `http://app.localhost:${request.nextUrl.port || 80}` : APP_URL) + pathname);

  return RETIRED.test(pathname) ? redirect(`${SITE_URL}/`) : NextResponse.next();
}

export const config = {
  // Skip Next internals.
  matcher: ["/((?!_next/).*)"],
};
