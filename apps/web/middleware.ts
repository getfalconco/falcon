import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { SIGNUP_URL, SITE_URL, isAdminHost, isAppHost } from "./lib/app-host";
import { ADMIN_COOKIE, adminBase, verifyAdminSession } from "./lib/admin/session";
import { memberDestination } from "./lib/onboarding";

/**
 * Paths the app host serves as-is: the auth flow (/sign-in signs in, /sign-up
 * creates the account; reset password and email codes run inside them), the
 * Workspace (/app) members land in, and the API routes they call, plus the
 * offline page the installed app falls back to.
 */
const APP_HOST_PATHS = [/^\/offline$/, /^\/sign-in(\/|$)/, /^\/sign-up(\/|$)/, /^\/app(\/|$)/, /^\/api(\/|$)/];

/**
 * The auth pages' old addresses (/login, /signup): permanent redirects to
 * /sign-in and /sign-up with the query kept, so old links, bookmarks and
 * emails still work. Not on the admin host, whose /login is the admin's own.
 */
const LEGACY_AUTH = /^\/(login|signup)(\/.*)?$/;
const LEGACY_AUTH_TARGET: Record<string, string> = { login: "/sign-in", signup: "/sign-up" };

/**
 * The retired early access, membership tier and invite pages: permanent redirects to the sign-up page on the app host
 * (SIGNUP_URL), which sends a signed-in member on to /app. Not on the admin host.
 */
const RETIRED_WAITLIST = /^\/(early-access|membership|invite)(\/.*)?$/;

/**
 * The retired welcome page (/welcome): a permanent redirect to where members
 * land after signing in (its `next`, else the Workspace), so old links still
 * work. Not on the admin host.
 */
const RETIRED_WELCOME = /^\/welcome(\/.*)?$/;

/** The admin's pages (app/admin) and API (app/api/admin): served only by the admin host. */
const ADMIN_PAGES = /^\/admin(\/|$)/;
const ADMIN_API = /^\/api\/admin(\/|$)/;
/** The Kestrel operations panel (app/admin/(panel)/kestrel): 404, not the sign-in page, without an admin session. */
const KESTREL_PAGES = /^\/admin\/kestrel(\/|$)/;
/** The one admin API that works signed out (it signs in); it checks the session itself otherwise. */
const ADMIN_SESSION_API = /^\/api\/admin\/session\/?$/;

/**
 * The data APIs behind the admin's Database pages (app/admin/(panel)): the
 * tables, and the Graph's filing graph and options data (/api/graph,
 * /api/options). The admin host serves them to a signed-in admin only.
 */
const DATABASE_API = /^\/api\/(news|news\/process|vessels|chokepoints|attention|short-interest|graph|options)\/?$/;
/**
 * Of those, the ones nothing outside the admin calls: every other host answers
 * 404 (localhost under `next dev` serves them to a signed-in admin, for
 * localhost:3000/admin). /api/news stays public elsewhere (the news-watch
 * workflow reads it on getfalcon.co) and /api/chokepoints too (Falcon AI's map
 * card in the app draws the chokepoints from it), as do /api/graph and
 * /api/options (stock pages, Falcon AI and the iPhone app read them). The
 * admin-only routes check the admin session again (lib/admin/api.ts).
 */
const ADMIN_ONLY_API = /^\/api\/(news\/process|vessels|attention|short-interest)\/?$/;

/** Static files (fonts, images, icons) are shared by every host. */
const STATIC_FILE = /\.[^/]+$/;

/** Read per request (Next inlines it at build time), so tests can switch it. */
const isDev = () => process.env.NODE_ENV === "development";

function notFound(request: NextRequest): NextResponse {
  // No page lives here: Next answers its 404 page with a 404 status.
  return NextResponse.rewrite(new URL("/404", request.url));
}

async function hasAdminSession(request: NextRequest): Promise<boolean> {
  return (await verifyAdminSession(request.cookies.get(ADMIN_COOKIE)?.value)) !== null;
}

/**
 * The admin, gated. `page` is the admin page path under /admin, `base` where
 * the admin's pages show in the address bar on this host.
 */
async function adminPage(request: NextRequest, page: string, base: { home: string; login: string }, rewrite: boolean): Promise<NextResponse> {
  const signedIn = await hasAdminSession(request);
  const isLogin = page === "/admin/login";
  if (!signedIn && KESTREL_PAGES.test(page)) return notFound(request);
  if (!signedIn && !isLogin) return NextResponse.redirect(new URL(base.login, request.url));
  if (signedIn && isLogin) return NextResponse.redirect(new URL(base.home, request.url));
  const url = request.nextUrl.clone();
  url.pathname = page;
  const response = rewrite ? NextResponse.rewrite(url) : NextResponse.next();
  response.headers.set("X-Robots-Tag", "noindex, nofollow");
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

async function adminApi(request: NextRequest, pathname: string): Promise<NextResponse> {
  if (!ADMIN_SESSION_API.test(pathname) && !(await hasAdminSession(request))) {
    return NextResponse.json({ error: "Not signed in." }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }
  const response = NextResponse.next();
  response.headers.set("X-Robots-Tag", "noindex, nofollow");
  return response;
}

export async function middleware(request: NextRequest) {
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  const hostname = (host ?? "").split(":")[0].toLowerCase();
  const { pathname, search } = request.nextUrl;

  // admin.getfalcon.co (admin.localhost in development): the admin only, at the root.
  if (isAdminHost(host)) {
    if (STATIC_FILE.test(pathname)) return NextResponse.next();
    if (ADMIN_API.test(pathname) || DATABASE_API.test(pathname)) return adminApi(request, pathname);
    if (pathname.startsWith("/api/")) return notFound(request);
    // One address per page: /admin/login shows as /login here.
    if (ADMIN_PAGES.test(pathname)) return NextResponse.redirect(new URL(`${pathname.slice("/admin".length) || "/"}${search}`, request.url), 308);
    return adminPage(request, pathname === "/" ? "/admin" : `/admin${pathname}`, adminBase(true), true);
  }

  if (RETIRED_WAITLIST.test(pathname)) {
    return NextResponse.redirect(new URL(SIGNUP_URL, request.url), 308);
  }

  if (RETIRED_WELCOME.test(pathname)) {
    return NextResponse.redirect(new URL(memberDestination(request.nextUrl.searchParams.get("next")), request.url), 308);
  }

  const legacy = LEGACY_AUTH.exec(pathname);
  if (legacy) {
    const url = request.nextUrl.clone();
    url.pathname = `${LEGACY_AUTH_TARGET[legacy[1]]}${legacy[2] ?? ""}`;
    return NextResponse.redirect(url, 308);
  }

  // Everywhere else the admin does not exist, except at localhost:3000/admin under `next dev`.
  if (ADMIN_PAGES.test(pathname) || ADMIN_API.test(pathname) || ADMIN_ONLY_API.test(pathname)) {
    const devFallback = isDev() && (hostname === "localhost" || hostname === "127.0.0.1");
    if (!devFallback) return notFound(request);
    return ADMIN_PAGES.test(pathname) ? adminPage(request, pathname, adminBase(false), false) : adminApi(request, pathname);
  }

  if (!isAppHost(host)) {
    // The Workspace lives on the app host; getfalcon.co/app goes there.
    if (/^\/app(\/|$)/.test(pathname) && /^(www\.)?getfalcon\.co$/i.test(hostname)) {
      return NextResponse.redirect(`https://app.getfalcon.co${pathname}${search}`, 308);
    }
    return NextResponse.next();
  }

  if (STATIC_FILE.test(pathname)) return NextResponse.next();

  let response: NextResponse;

  if (pathname === "/") {
    const url = request.nextUrl.clone();
    url.pathname = "/sign-in";
    response = NextResponse.rewrite(url);
  } else if (APP_HOST_PATHS.some((re) => re.test(pathname))) {
    response = NextResponse.next();
  } else {
    // Marketing pages live on the main site.
    return NextResponse.redirect(`${SITE_URL}${pathname}${search}`, 308);
  }

  response.headers.set("X-Robots-Tag", "noindex");
  return response;
}

export const config = {
  // Skip Next internals; static files are let through above.
  matcher: ["/((?!_next/).*)"],
};
