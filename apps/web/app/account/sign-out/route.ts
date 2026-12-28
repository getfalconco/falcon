import { cookies, headers } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { appOrigin, hostOf } from "@/lib/auth/paths";
import { serverClient } from "@/lib/auth/server";
import { RESET_COOKIE } from "../reset";

/** /auth/sign-out: ends this browser's session and loads /sign-in anew, so nothing of the user stays in the page. */
export async function POST(request: NextRequest) {
  const origin = appOrigin(hostOf(headers()));
  // Another site's page must not sign anyone out.
  if (request.headers.get("origin") !== origin) return new NextResponse(null, { status: 403 });
  // The cookies go first, whether or not the service can be told.
  await serverClient().auth.signOut({ scope: "local" }).catch(() => {});
  cookies().delete(RESET_COOKIE);
  return NextResponse.redirect(`${origin}/sign-in`, { status: 303, headers: { "Cache-Control": "private, no-store" } });
}
