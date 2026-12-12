import { NextResponse } from "next/server";
import { clientIp, rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { TICKER_PATTERN } from "@/lib/onboarding";
import { sectorFor } from "../../../scripts/sic-sectors.mjs";
import companySic from "../../../../../packages/engine/data/company-sic.json";
import companyIndustry from "../../../../../packages/engine/data/company-industry.json";

export const dynamic = "force-dynamic";
export const revalidate = 0;

/** The files change when they are rebuilt by hand, so the CDN keeps an answer for a day. */
const CACHED = { "Cache-Control": "public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800", "Netlify-Vary": "query=ticker" };

const SIC: Record<string, number> = (companySic as { sic: Record<string, number> }).sic ?? {};
const INDUSTRY: Record<string, [number, number | null]> = (companyIndustry as unknown as { companies: Record<string, [number, number | null]> }).companies ?? {};

/** A ticker's SEC SIC code: the filing graph's company-sic.json, else the wider company-industry.json; share classes as BRK-B. */
function sicOf(ticker: string): number | null {
  const dashed = ticker.replace(/\./g, "-");
  return SIC[ticker] ?? SIC[dashed] ?? INDUSTRY[ticker]?.[0] ?? INDUSTRY[dashed]?.[0] ?? null;
}

/**
 * A company's sector for the stock page, from its SEC SIC code (public EDGAR
 * data committed in packages/engine/data, mapped to 11 GICS-like sectors by
 * scripts/sic-sectors.mjs). No network calls, no paid data.
 *
 *   GET /api/company?ticker=NVDA  ->  200 { ticker: "NVDA", sector: "Information Technology" }
 *                                     sector null when unknown
 */
export async function GET(request: Request) {
  const limit = rateLimit(`company:${clientIp(request)}`, { limit: 120, windowMs: 60_000 });
  if (!limit.ok) return tooManyRequests(limit.retryAfter);

  const ticker = (new URL(request.url).searchParams.get("ticker") ?? "").trim().toUpperCase();
  if (!TICKER_PATTERN.test(ticker)) return NextResponse.json({ error: "Invalid ticker." }, { status: 400, headers: { "Cache-Control": "no-store" } });
  const sic = sicOf(ticker);
  const sector = (sectorFor(ticker, sic ?? Number.NaN) as string | null) ?? null;
  return NextResponse.json({ ticker, sector }, { headers: CACHED });
}
