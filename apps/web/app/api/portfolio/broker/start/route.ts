import { NextResponse } from "next/server";
import { clientIp, rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { bearerToken, userFromAccessToken } from "@/lib/waitlist-membership";
import { brokerAuthorizeUrl, brokerMode, startBrokerPortal } from "@/lib/portfolio-server";
import { BROKER_SLUG } from "@/lib/snaptrade-portal";
import { isAllowedReturnOrigin, writeBrokerCookie } from "../session";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * Where the result goes once SnapTrade sends the member to the done page:
 * "app" (the iPhone app's falcon:// deep link) or a Falcon web origin. The
 * caller says so in the body; otherwise the request's Origin, else the app host.
 */
async function readBody(request: Request): Promise<{ returnTo?: unknown; broker?: unknown }> {
  try {
    return ((await request.json()) as { returnTo?: unknown; broker?: unknown }) ?? {};
  } catch {
    return {};
  }
}

function returnTarget(request: Request, asked: unknown): string {
  if (asked === "app") return "app";
  if (typeof asked === "string" && isAllowedReturnOrigin(asked)) return asked;
  const origin = request.headers.get("origin");
  if (origin && isAllowedReturnOrigin(origin)) return origin;
  return "https://app.getfalcon.co";
}

/**
 * Starts a read-only SnapTrade connection for the signed-in member.
 *
 * Portal (partner keys set): a throwaway SnapTrade user and its Connection
 * Portal link, straight to `broker`'s login (a SnapTrade slug such as
 * ROBINHOOD), plus the sealed ticket the holdings route reads it with.
 * SnapTrade sends the window back to this host's done page.
 *
 * OAuth app (otherwise): SnapTrade's consent page link; the redirect always
 * goes to the one registered URI on the app host (see done/route.ts).
 *
 *   POST /api/portfolio/broker/start { returnTo?: "app" | origin, broker? } -> 200 { url, ticket? }
 *   400 unknown broker, 401 not signed in, 429 rate limited, 502 SnapTrade failed, 503 not configured
 */
export async function POST(request: Request) {
  const limit = rateLimit(`portfolio-broker-ip:${clientIp(request)}`, { limit: 10, windowMs: 10 * 60_000 });
  if (!limit.ok) return tooManyRequests(limit.retryAfter);

  const mode = brokerMode();
  if (!mode) {
    return NextResponse.json({ error: "Broker connections aren't available yet." }, { status: 503, headers: NO_STORE });
  }
  const user = await userFromAccessToken(bearerToken(request)).catch(() => null);
  if (!user) {
    return NextResponse.json({ error: "Sign in again to connect a broker." }, { status: 401, headers: NO_STORE });
  }

  const body = await readBody(request);
  const returnTo = returnTarget(request, body.returnTo);
  if (mode === "oauth") {
    const response = NextResponse.json({ url: brokerAuthorizeUrl(user.id, returnTo) }, { headers: NO_STORE });
    // A ticket left over from an earlier try is dropped.
    writeBrokerCookie(response, request, null);
    return response;
  }

  const broker = typeof body.broker === "string" && body.broker ? body.broker : undefined;
  if (broker && !BROKER_SLUG.test(broker)) {
    return NextResponse.json({ error: "We don't know that broker." }, { status: 400, headers: NO_STORE });
  }
  let portal: { url: string; ticket: string };
  try {
    portal = await startBrokerPortal(user.id, returnTo, {
      broker,
      doneUrl: new URL("/api/portfolio/broker/done", request.url).toString(),
    });
  } catch (error) {
    const status = (error as { response?: { status?: number } }).response?.status;
    console.error("[portfolio broker start]", status ?? (error instanceof Error ? error.name : "unknown error"));
    return NextResponse.json({ error: "We couldn't reach the broker service. Try again in a minute." }, { status: 502, headers: NO_STORE });
  }
  const response = NextResponse.json(portal, { headers: NO_STORE });
  writeBrokerCookie(response, request, portal.ticket);
  return response;
}
