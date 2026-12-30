import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { APP_URL, SITE_URL, isAdminHost, isAppHost, isLocalHost } from "./lib/app-host";
import { AUTH_PAGES, appOrigin, hostOf } from "./lib/auth/paths";
import { withSession } from "./lib/auth/session";
import { STOP_PATH } from "./lib/emails/kinds";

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
  // Not a page: the daily candles of one company. Only for those who may see prices.
  ["/company/candles", "/app/company/candles"],
  // Not a page: why the signals of one led to no trade. Only answers POST.
  ["/workflows/skipped", "/app/workflows/skipped"],
  // Not a page: gives, saves and deletes the workflows of the account.
  ["/workflows/save", "/app/workflows/save"],
  // Only for those who may see what comes from prices: the page itself checks that.
  ["/projection", "/app/projection"],
  ["/events", "/app/events"],
  // Not a page: how many events are newer than the ones on the page.
  ["/events/new", "/app/events/new"],
  // Not a page: what came after past events of one kind. Only for those who may see what comes from prices.
  ["/events/after", "/app/events/after"],
  // Not a page: why the signals of all workflows of the account led to no trade.
  ["/skipped", "/app/skipped"],
  // Trades that somebody decided on by hand.
  ["/decisions", "/app/decisions"],
  // Not a page: keeps one, and what is added to it afterwards. Only answers POST.
  ["/decisions/save", "/app/decisions/save"],
  // Not a page: the companies that the top bar's search finds.
  ["/search", "/app/search"],
  // Not a page: all companies there are, for the browser to search in by itself.
  ["/search/list", "/app/search/list"],
  // Not a page: follows a company, or no longer. Only answers POST.
  ["/follow", "/app/follow"],
  // Not a page: the first questions of a new account, and the past of the ready workflow for the answers.
  ["/first", "/app/first"],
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

/** Temporary (307) on purpose: browsers must not remember it, these addresses may be used again. No cache may keep it either. */
const redirect = (url: string) => NextResponse.redirect(url, { status: 307, headers: { "Cache-Control": "no-store" } });

/** What our forms send to a server action is a few words. */
const MOST_BYTES = 20_000;

/**
 * Next.js reads what is posted to a page before the page or the action can say no, and version 14 can be kept busy with
 * that. So what no page of ours sends is refused here: the site has no actions at all, and those of the app come as
 * short text and never as a form with parts. Only a mail program may send one to the address for stopping emails
 * (RFC 8058 lets it choose): that is a route, which reads nothing of it.
 */
function refused(request: NextRequest, onApp: boolean): number | null {
  if (request.method !== "POST") return null;
  const parts = /^\s*multipart\//i.test(request.headers.get("content-type") ?? "");
  const action = request.headers.has("next-action");
  if (!onApp) return parts || action ? 405 : null;
  if (parts) return !action && request.nextUrl.pathname === STOP_PATH ? null : 415;
  return action && !(Number(request.headers.get("content-length") ?? 0) <= MOST_BYTES) ? 413 : null;
}

export async function middleware(request: NextRequest) {
  const response = await respond(request);
  // No search engine shows anything of the app: also said for redirects, routes and files, which have no page to say it.
  if (isAppHost(hostOf(request.headers))) response.headers.set("X-Robots-Tag", "noindex, nofollow");
  return response;
}

async function respond(request: NextRequest): Promise<NextResponse> {
  const host = hostOf(request.headers);
  const { pathname } = request.nextUrl;

  // The admin is gone: nothing lives on its host. Next answers its 404 page with a 404 status.
  if (isAdminHost(host)) return NextResponse.rewrite(new URL("/404", request.url));

  const no = refused(request, isAppHost(host));
  if (no) return new NextResponse(null, { status: no, headers: { "Cache-Control": "no-store" } });

  // The app host has only the app's pages, for those who are signed in, and the sign-in pages. The marketing pages and
  // the old app's addresses lead to the first of them. Only this host does anything about sessions.
  if (isAppHost(host)) {
    if (APP_HOST_FILE.test(pathname)) return NextResponse.next();
    const page = pageOf(pathname);
    if (page) return withSession(request, { page, open: false, origin: appOrigin(host) });
    if (Object.hasOwn(AUTH_PAGES, pathname)) return withSession(request, { page: AUTH_PAGES[pathname], open: true, origin: appOrigin(host) });
    return redirect(`${appOrigin(host)}/`);
  }

  if (APP_PATH.test(pathname)) {
    // Not on the live site, where a header could say that it is a development server.
    return process.env.NODE_ENV !== "production" && isLocalHost(host) && pageOf(pathname.slice("/app".length) || "/") ? NextResponse.next() : redirect(`${APP_URL}/`);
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
