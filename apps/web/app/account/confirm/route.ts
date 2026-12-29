import { cookies, headers } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { joining, signupsOf } from "@/lib/auth/access";
import { sessionCookie } from "@/lib/auth/client";
import { isOutage } from "@/lib/auth/messages";
import { appOrigin, hostOf } from "@/lib/auth/paths";
import { serverClient } from "@/lib/auth/server";
import { RESET_COOKIE, RESET_SECONDS } from "../reset";

/**
 * Our emails have a code, typed into the page that asked for it. This is for templates with a link instead, which
 * leads here, as /auth/confirm. Two kinds arrive: with a `token_hash`, which works in any
 * browser and needs our email templates, and with a `code`, from Supabase's own ones, which only works in the browser
 * that asked for it.
 */
export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams;
  const host = hostOf(headers());
  const go = (path: string) => NextResponse.redirect(appOrigin(host) + path, { status: 303, headers: { "Cache-Control": "private, no-store" } });
  const tokenHash = query.get("token_hash");
  const code = query.get("code");
  const type = query.get("type") === "recovery" ? "recovery" : "email";

  const { auth } = serverClient();
  try {
    let reset = type === "recovery";
    let result;
    // A link that finishes a sign-up is not even tried while there are none.
    if (tokenHash && !reset && signupsOf(process.env) === "closed") return go("/sign-up");
    if (tokenHash) result = await auth.verifyOtp({ type, token_hash: tokenHash });
    else if (code) {
      const exchanged = await auth.exchangeCodeForSession(code);
      // The library's own types leave this one out.
      reset = "redirectType" in exchanged.data && exchanged.data.redirectType === "recovery";
      result = exchanged;
    }
    if (result?.data.user) {
      if (!reset) {
        if (joining(result.data.user.email ?? "", process.env) === "yes") return go("/");
        await auth.signOut({ scope: "local" });
        return go("/sign-up");
      }
      cookies().set(RESET_COOKIE, result.data.user.id, { ...sessionCookie(host), maxAge: RESET_SECONDS });
      return go("/reset-password");
    }
    if (result?.error && isOutage(result.error)) return go("/sign-in?notice=unavailable");
  } catch {
    return go("/sign-in?notice=unavailable");
  }
  return go(type === "recovery" ? "/forgot-password?notice=expired" : "/sign-in?notice=expired");
}

/** Mail programs look a link up before anyone clicks it: that must not use it. */
export function HEAD() {
  return new Response(null, { headers: { "Cache-Control": "private, no-store" } });
}
