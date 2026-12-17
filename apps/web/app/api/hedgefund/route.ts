import { NextResponse } from "next/server";
import { clientIp, rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { cachedFundView } from "@/lib/fund/cache";

export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * Falcon Fund's public state for getfalcon.co/hedgefund.
 *
 *   GET /api/hedgefund            ->  200 FundView (lib/fund/server.ts)
 *   GET /api/hedgefund?v=1        ->  200 { version, generatedAt }: the page polls this and refetches on change
 *
 * Reads stored state only (Postgres fund tables, or the local folder in
 * development). Never calls a model or a market data API. Cached for 20
 * seconds per server instance.
 */
export async function GET(request: Request) {
  const limited = rateLimit(`hedgefund:${clientIp(request)}`, { limit: 120, windowMs: 60_000 });
  if (!limited.ok) return tooManyRequests(limited.retryAfter);
  const view = await cachedFundView();
  const headers = { "Cache-Control": "public, max-age=10, s-maxage=20, stale-while-revalidate=40" };
  if (new URL(request.url).searchParams.get("v")) return NextResponse.json({ version: view.version, generatedAt: view.generatedAt }, { headers });
  return NextResponse.json(view, { headers });
}
