import { NextResponse } from "next/server";
import { clientIp, rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { bearerToken, userFromAccessToken } from "@/lib/waitlist-membership";
import { brokerHoldings, endBrokerAccess, readBrokerTicket, readPortalTicketForDiscard } from "@/lib/portfolio-server";
import { readBrokerCookie, writeBrokerCookie } from "../session";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * Reads the holdings from the member's SnapTrade accounts with the ticket
 * (body, or this host's cookie), then ends the access and clears the cookie:
 * the OAuth grant is revoked, or the portal's throwaway SnapTrade user is
 * deleted with its connection. Nothing stays linked.
 *
 * Portal imports also come here when the window was closed: `finished: false`
 * reads whatever got connected (usually nothing, a 409) and deletes the user
 * either way. `discard: true` only deletes it, without a sign-in, for a page
 * that is going away (navigator.sendBeacon); the sealed ticket is the proof.
 *
 * Nothing is stored here: the client saves the import it gets back through
 * POST /api/portfolio/holdings (lib/portfolio-store.ts).
 *
 *   POST /api/portfolio/broker/holdings { ticket? } -> 200 { holdings, import }
 *     holdings: [{ ticker, name, shares?, value? }] (one per ticker; the iPhone app reads it)
 *     import:   { source: "broker", accounts, positions } (lib/portfolio-holdings.ts)
 *   POST /api/portfolio/broker/holdings { ticket, discard: true } -> 204
 *   401 not signed in, 409 no connection in progress (or nothing connected), 502 SnapTrade failed
 */
export async function POST(request: Request) {
  const limit = rateLimit(`portfolio-holdings-ip:${clientIp(request)}`, { limit: 20, windowMs: 10 * 60_000 });
  if (!limit.ok) return tooManyRequests(limit.retryAfter);

  let body: { ticket?: unknown; finished?: unknown; discard?: unknown } = {};
  try {
    body = ((await request.json()) as typeof body) ?? {};
  } catch {
    body = {};
  }
  const bodyTicket = typeof body.ticket === "string" ? body.ticket : null;

  if (body.discard === true) {
    const portalUser = readPortalTicketForDiscard(bodyTicket ?? readBrokerCookie(request));
    if (portalUser) await endBrokerAccess({ kind: "portal", user: portalUser });
    const response = new NextResponse(null, { status: 204, headers: NO_STORE });
    writeBrokerCookie(response, request, null);
    return response;
  }

  const user = await userFromAccessToken(bearerToken(request)).catch(() => null);
  if (!user) {
    return NextResponse.json({ error: "Sign in again to connect a broker." }, { status: 401, headers: NO_STORE });
  }
  const access = readBrokerTicket(bodyTicket, user.id) ?? readBrokerTicket(readBrokerCookie(request), user.id);
  if (!access) {
    const response = NextResponse.json({ error: "Start the connection again." }, { status: 409, headers: NO_STORE });
    writeBrokerCookie(response, request, null);
    return response;
  }

  let response: NextResponse;
  try {
    const result = await brokerHoldings(access, user.id, { finished: body.finished !== false });
    response = result
      ? NextResponse.json(result, { headers: NO_STORE })
      : NextResponse.json({ error: "No broker was connected." }, { status: 409, headers: NO_STORE });
  } catch (error) {
    const status = (error as { response?: { status?: number } }).response?.status;
    console.error("[portfolio broker holdings]", status ?? (error instanceof Error ? error.name : "unknown error"));
    response = NextResponse.json(
      { error: "We couldn't read your broker holdings. Try again or use a CSV." },
      { status: 502, headers: NO_STORE },
    );
  }
  await endBrokerAccess(access);
  writeBrokerCookie(response, request, null);
  return response;
}
