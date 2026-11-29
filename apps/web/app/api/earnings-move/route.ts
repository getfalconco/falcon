import { NextResponse } from "next/server";
import { ADMIN_COOKIE_NAME, requireFounderAdmin } from "@/lib/admin-session";
import type { CardResult } from "@/lib/earnings-move";
import { loadEarningsMoveCard } from "@/lib/earnings-move-server";
import { clientIp, rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { canSeeOptions, optionsDisplayMode } from "@/lib/sightings-options";

export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * The ticker page's earnings card (lib/earnings-move.ts):
 *
 *   GET /api/earnings-move?ticker=NVDA  ->  200 { ticker, card: EarningsMoveCard | null, reason }
 *
 * `card` is null (and `reason` says why) unless the next report is within two
 * weeks and every input is there. Options-derived, so the OPTIONS_DISPLAY
 * rule of /api/options applies. The CDN keeps a card per ticker for 15
 * minutes (the straddle moves with the market; the rest changes daily), but a
 * "no card" answer for only a minute, so a card shows up soon after the daily
 * options job writes its straddle.
 */

const TICKER = /^[A-Z][A-Z0-9.-]{0,9}$/;
const CACHE_CARD = "public, max-age=300, s-maxage=900, stale-while-revalidate=3600";
const CACHE_NONE = "public, max-age=0, s-maxage=60";
const CACHE_ERROR = "public, max-age=0, s-maxage=60";

async function isFounderAdmin(): Promise<boolean> {
  try {
    return (await requireFounderAdmin()) !== null;
  } catch {
    return false;
  }
}

export async function GET(request: Request) {
  const limit = rateLimit(`earnings-move:${clientIp(request)}`, { limit: 120, windowMs: 60_000 });
  if (!limit.ok) return tooManyRequests(limit.retryAfter);

  const ticker = new URL(request.url).searchParams.get("ticker")?.trim().toUpperCase() ?? "";
  if (!TICKER.test(ticker)) return NextResponse.json({ error: "Use ?ticker=SYMBOL" }, { status: 400 });

  const mode = optionsDisplayMode();
  const admin = mode === "admin" ? await isFounderAdmin() : false;
  const personal = mode === "admin" && admin;

  let result: CardResult = { card: null, reason: "options data is not shown" };
  let cache = CACHE_NONE;
  if (canSeeOptions(mode, admin)) {
    try {
      result = await loadEarningsMoveCard(ticker, Date.now(), AbortSignal.any([request.signal, AbortSignal.timeout(12_000)]));
      cache = result.card ? CACHE_CARD : CACHE_NONE;
    } catch (error) {
      console.error("[api/earnings-move]", ticker, error instanceof Error ? error.message : String(error));
      result = { card: null, reason: "a source did not answer" };
      cache = CACHE_ERROR;
    }
  }

  const headers: Record<string, string> = {
    "Cache-Control": personal ? "private, no-store" : cache,
    "Netlify-Vary": `query=ticker,cookie=${ADMIN_COOKIE_NAME}`,
  };
  if (personal) headers["Netlify-CDN-Cache-Control"] = "no-store";
  return NextResponse.json({ ticker, ...result }, { headers });
}
