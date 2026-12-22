import { NextResponse } from "next/server";
import { getAdminSession } from "@/lib/admin/server";
import { ADMIN_COOKIE, adminAuthConfigured, adminCookieOptions, isAdminEmail, signAdminSession } from "@/lib/admin/session";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { clientIp, rateLimit, tooManyRequests } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * The admin session (lib/admin/session.ts):
 *
 *   GET     -> 200 { email } with a valid admin cookie, else 401
 *   POST    { accessToken } of a Supabase sign-in -> 200 and the cookie when
 *           the account's confirmed email is on ADMIN_EMAILS; 401 / 403 otherwise
 *   DELETE  -> 200, cookie cleared (sign out)
 *
 * Only the admin host (and the development fallback) reaches this route;
 * middleware.ts answers 404 everywhere else.
 */

const NO_STORE = { "Cache-Control": "no-store" };

export async function GET() {
  const session = await getAdminSession();
  if (!session) return NextResponse.json({ error: "Not signed in." }, { status: 401, headers: NO_STORE });
  return NextResponse.json({ email: session.email }, { headers: NO_STORE });
}

export async function POST(request: Request) {
  const limit = rateLimit(`admin-session:${clientIp(request)}`, { limit: 10, windowMs: 5 * 60_000 });
  if (!limit.ok) return tooManyRequests(limit.retryAfter);

  if (!adminAuthConfigured()) {
    return NextResponse.json({ error: "Admin sign-in is not configured on this server." }, { status: 503, headers: NO_STORE });
  }

  let accessToken = "";
  try {
    const body = (await request.json()) as { accessToken?: unknown };
    accessToken = typeof body.accessToken === "string" ? body.accessToken.trim() : "";
  } catch {
    // Handled below.
  }
  if (!accessToken || accessToken.length > 8192) {
    return NextResponse.json({ error: "Missing session." }, { status: 401, headers: NO_STORE });
  }

  try {
    const { data, error } = await getSupabaseAdmin().auth.getUser(accessToken);
    const user = data?.user;
    if (error || !user) return NextResponse.json({ error: "Invalid session." }, { status: 401, headers: NO_STORE });
    if (!user.email || !user.email_confirmed_at || !isAdminEmail(user.email)) {
      return NextResponse.json({ error: "This account does not have admin access." }, { status: 403, headers: NO_STORE });
    }
    const token = await signAdminSession(user.email, Date.now(), user.id);
    if (!token) return NextResponse.json({ error: "Admin sign-in is not configured on this server." }, { status: 503, headers: NO_STORE });
    const res = NextResponse.json({ ok: true }, { headers: NO_STORE });
    res.cookies.set(ADMIN_COOKIE, token, adminCookieOptions());
    return res;
  } catch (err) {
    console.error("[api/admin/session]", err instanceof Error ? err.message : String(err));
    return NextResponse.json({ error: "Could not sign in. Try again." }, { status: 500, headers: NO_STORE });
  }
}

export async function DELETE() {
  const res = NextResponse.json({ ok: true }, { headers: NO_STORE });
  res.cookies.set(ADMIN_COOKIE, "", adminCookieOptions(0));
  return res;
}
