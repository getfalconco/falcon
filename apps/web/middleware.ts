import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { SITE_URL, isAdminHost, isAppHost } from "./lib/app-host";

/**
 * The old web app's addresses: the app, its sign-in and sign-up pages, and
 * the older names that used to lead to them. The member app is being rebuilt
 * as a desktop app, so they go to the home page for now.
 */
const RETIRED_APP = /^\/(app|sign-in|sign-up|login|signup|welcome|early-access|membership|invite)(\/|$)/;

/** The old app's service worker address: public/sw.js there removes the worker from installed copies. */
const SERVICE_WORKER = "/sw.js";

/** Temporary (307) on purpose: browsers must not remember it, the app host may be used again. */
const toHome = () => NextResponse.redirect(`${SITE_URL}/`, 307);

export function middleware(request: NextRequest) {
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  const { pathname } = request.nextUrl;

  // The admin is gone: nothing lives on its host. Next answers its 404 page with a 404 status.
  if (isAdminHost(host)) return NextResponse.rewrite(new URL("/404", request.url));

  if (isAppHost(host)) return pathname === SERVICE_WORKER ? NextResponse.next() : toHome();

  return RETIRED_APP.test(pathname) ? toHome() : NextResponse.next();
}

export const config = {
  // Skip Next internals.
  matcher: ["/((?!_next/).*)"],
};
