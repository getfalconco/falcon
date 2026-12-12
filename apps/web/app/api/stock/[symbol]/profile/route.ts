import { NextResponse } from "next/server";
import { normalizeTicker } from "@/lib/prices-api";
import { clientIp, rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { getCompanyProfile } from "@/lib/stock/profile-server";

export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * The stock page's Info block: website, social links and facts (lib/stock/profile.ts).
 *
 *   GET /api/stock/NVDA/profile  ->  200 CompanyProfile (fields null when unknown)
 *
 * No paid calls, no model. The answer changes rarely: a day in the browser
 * and at the CDN; an empty answer only 10 minutes.
 */
export async function GET(request: Request, { params }: { params: { symbol: string } }) {
  const limit = rateLimit(`stock-profile:${clientIp(request)}`, { limit: 120, windowMs: 60_000 });
  if (!limit.ok) return tooManyRequests(limit.retryAfter);
  const ticker = normalizeTicker(decodeURIComponent(params.symbol ?? ""));
  if (!ticker) return NextResponse.json({ error: "Bad symbol" }, { status: 400, headers: { "Cache-Control": "no-store" } });
  const profile = await getCompanyProfile(ticker);
  return NextResponse.json(profile, {
    headers: {
      "Cache-Control": profile.source ? "public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800" : "public, max-age=600, s-maxage=600",
      // The client adds ?v= when the shape changes; the CDN keys on it.
      "Netlify-Vary": "query=v",
    },
  });
}
