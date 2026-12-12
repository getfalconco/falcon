import { NextResponse } from "next/server";
import { normalizeTicker } from "@/lib/prices-api";
import { clientIp, rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { MIN_LINK_EVENTS } from "@/lib/news/process/types";

export const dynamic = "force-dynamic";
export const revalidate = 0;

/** How many of the ticker's latest processed stories are read. */
const STORIES = 60;

type Affected = { ticker?: unknown; role?: unknown; history?: { basis?: unknown; n?: unknown; hits?: unknown } | null };

export type LinkStat = { n: number; same: number };

/**
 * Measured co-movement for the stock page's Linked companies: for each
 * company linked to this ticker, how many of the ticker's past events were
 * measured and in how many the linked stock's abnormal move had the ticker's
 * own sign. Read from the news processing results already stored
 * (public.news_processing.result.affected[].history, claims-v3 rows only:
 * basis "same_direction", lib/news/process/links.ts), the latest story with
 * the ticker as its primary first; only links with n >= 10 measured events.
 * Read only, no model, no new data.
 *
 *   GET /api/stock/COST/link-stats  ->  200 { stats: { WMT: { n: 39, same: 26 }, ... } }   tickers dotted (BRK.B)
 */
export async function GET(request: Request, { params }: { params: { symbol: string } }) {
  const limit = rateLimit(`stock-link-stats:${clientIp(request)}`, { limit: 120, windowMs: 60_000 });
  if (!limit.ok) return tooManyRequests(limit.retryAfter);
  const ticker = normalizeTicker(decodeURIComponent(params.symbol ?? ""));
  if (!ticker) return NextResponse.json({ error: "Bad symbol" }, { status: 400, headers: { "Cache-Control": "no-store" } });
  const primary = ticker.replace(/-/g, ".");
  try {
    const { data, error } = await getSupabaseAdmin()
      .from("news_processing")
      .select("finished_at, affected:result->affected")
      .eq("status", "done")
      .eq("result->story->>primary", primary)
      .order("finished_at", { ascending: false })
      .limit(STORIES);
    if (error) throw error;
    const stats: Record<string, LinkStat> = {};
    for (const row of (data ?? []) as { affected: unknown }[]) {
      if (!Array.isArray(row.affected)) continue;
      for (const a of row.affected as Affected[]) {
        const t = typeof a.ticker === "string" ? a.ticker.toUpperCase().replace(/-/g, ".") : null;
        const h = a.history;
        if (!t || t === primary || stats[t] || !h || h.basis !== "same_direction") continue;
        const n = typeof h.n === "number" ? h.n : NaN;
        const same = typeof h.hits === "number" ? h.hits : NaN;
        if (Number.isInteger(n) && Number.isInteger(same) && n >= MIN_LINK_EVENTS && same >= 0 && same <= n) stats[t] = { n, same };
      }
    }
    return NextResponse.json({ ticker: primary, stats }, { headers: { "Cache-Control": "public, max-age=600, s-maxage=600, stale-while-revalidate=3600" } });
  } catch (error) {
    console.error("[api/stock/link-stats]", error instanceof Error ? error.message : String(error));
    return NextResponse.json({ ticker: primary, stats: {} }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}
