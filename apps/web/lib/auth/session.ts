/** The session on the way in, for the middleware: refreshed when it is due, and checked before any page runs. */
import { NextResponse, type NextRequest } from "next/server";
import { inTime, supabaseFor } from "./client";
import { isOutage } from "./messages";
import { PATH_HEADER, UNAVAILABLE_PAGE, hostOf, signInPath } from "./paths";

const NO_STORE = "private, no-store";

/**
 * Answers a request to the app host with `page`. Only `open` pages come without an account; every other one, also
 * one that is added later, leads to /sign-in and from there back.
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
  if (request.method !== "GET" && request.method !== "HEAD") return answer(() => new NextResponse(null, { status: 401 }));
  return answer(() => NextResponse.redirect(origin + signInPath(asked), 307));
}

async function check(request: NextRequest, fresh: { cookies: Parameters<NextResponse["cookies"]["set"]>[]; headers: Record<string, string> }): Promise<"signed-in" | "signed-out" | "unknown"> {
  try {
    const supabase = supabaseFor(hostOf(request.headers), {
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
    if (data) return "signed-in";
    return error && isOutage(error) ? "unknown" : "signed-out";
  } catch {
    return "unknown";
  }
}
