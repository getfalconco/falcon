/** The session on the way in, for the middleware: refreshed when it is due, and checked before any page runs. */
import { NextResponse, type NextRequest } from "next/server";
import { isLetIn } from "./access";
import { inTime, supabaseFor } from "./client";
import { visitorOf } from "./limit";
import { isOutage } from "./messages";
import { NOT_OPEN_PAGE, PATH_HEADER, UNAVAILABLE_PAGE, hostOf, signInPath } from "./paths";

const NO_STORE = "private, no-store";

/**
 * Answers a request to the app host with `page`. Only `open` pages come without an account; every other one, also
 * one that is added later, leads to /sign-in and from there back. An account that is not let in gets a page that says so.
 */
export async function withSession(request: NextRequest, { page, open, origin }: { page: string; open: boolean; origin: string }): Promise<NextResponse> {
  const fresh: { cookies: Parameters<NextResponse["cookies"]["set"]>[]; headers: Record<string, string> } = { cookies: [], headers: {} };
  const asked = request.nextUrl.pathname + request.nextUrl.search;

  const answer = (make: (forward: { request: { headers: Headers } }) => NextResponse) => {
    const headers = new Headers(request.headers);
    headers.set(PATH_HEADER, asked);
    const response = make({ request: { headers } });
    for (const cookie of fresh.cookies) response.cookies.set(...cookie);
    for (const [name, value] of Object.entries(fresh.headers)) response.headers.set(name, value);
    response.headers.set("Cache-Control", NO_STORE);
    return response;
  };
  const show = (path: string, status?: number) => answer((forward) => NextResponse.rewrite(new URL(path + request.nextUrl.search, request.url), { ...forward, status }));

  const user = await check(request, fresh);
  if (open || user === "signed-in") return show(page);
  if (user === "unknown") return show(UNAVAILABLE_PAGE, 503);
  const looks = request.method === "GET" || request.method === "HEAD";
  // No redirect: /sign-in would send someone who is signed in back here.
  if (user === "not-let-in") return looks ? show(NOT_OPEN_PAGE, 403) : answer(() => new NextResponse(null, { status: 403 }));
  if (!looks) return answer(() => new NextResponse(null, { status: 401 }));
  return answer(() => NextResponse.redirect(origin + signInPath(asked), 307));
}

async function check(request: NextRequest, fresh: { cookies: Parameters<NextResponse["cookies"]["set"]>[]; headers: Record<string, string> }): Promise<"signed-in" | "not-let-in" | "signed-out" | "unknown"> {
  try {
    const supabase = supabaseFor(hostOf(request.headers), visitorOf(request.headers, request.ip), {
      getAll: () => request.cookies.getAll(),
      setAll: (cookies, headers) => {
        for (const { name, value, options } of cookies) {
          // Into the request as well: the page behind it must see the new session, not the old one.
          request.cookies.set(name, value);
          fresh.cookies.push([name, value, options]);
        }
        Object.assign(fresh.headers, headers);
      },
    });
    // Checks the token's signature, and refreshes one that has run out.
    const { data, error } = await inTime(supabase.auth.getClaims());
    // The token has the address, but not whether it was confirmed: lib/auth/server.ts asks the service that. What a
    // token says about its user in user_metadata was written by that user.
    if (data) return isLetIn({ id: data.claims.sub, email: data.claims.email ?? "", verified: true }, process.env) ? "signed-in" : "not-let-in";
    if (!error || !isOutage(error)) return "signed-out";
    // After "too many at once" the library drops the session. It may still be good: only a new one is told to the browser.
    if (!fresh.cookies.some(([, value]) => value)) fresh.cookies.length = 0;
    return "unknown";
  } catch {
    return "unknown";
  }
}
