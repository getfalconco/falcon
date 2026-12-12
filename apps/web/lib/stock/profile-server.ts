import { db } from "./chart-server";
import { emptyProfile, profileFromWikidata, type CompanyProfile, type WikidataClaim } from "./profile";

/**
 * Reads for the stock page's Info block (GET /api/stock/[symbol]/profile).
 *
 *   item      the company's Wikidata item from public.attention_subjects
 *             (stored for the companies the attention tracker follows)
 *   claims    Wikidata's public API (wbgetentities, CC0, no key): official
 *             website, X username, LinkedIn company id
 *
 * No paid calls, no model. Held in memory per server instance for a day
 * (misses and failures for 10 minutes); the route adds a day at the CDN.
 */

const UA = "Falcon/1.0 (https://getfalcon.co; research@getfalcon.co)";
const TTL_MS = 24 * 3_600_000;
const MISS_TTL_MS = 10 * 60_000;
const TIMEOUT_MS = 6_000;

const cache = new Map<string, { at: number; profile: CompanyProfile }>();

async function wikidataItem(ticker: string): Promise<string | null> {
  const p = db();
  if (!p) return null;
  try {
    const { rows } = await p.query<{ wikidata: string | null }>(
      `select wikidata from public.attention_subjects
        where kind = 'company' and wikidata is not null and (ticker = $1 or $1 = any(tickers))
        order by (ticker = $1) desc, active desc limit 1`,
      [ticker],
    );
    const q = rows[0]?.wikidata ?? null;
    return q && /^Q\d+$/.test(q) ? q : null;
  } catch {
    return null;
  }
}

async function wikidataClaims(qid: string): Promise<Record<string, WikidataClaim[] | undefined> | null> {
  const url = `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${qid}&props=claims&format=json`;
  try {
    const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) return null;
    const body = (await res.json()) as { entities?: Record<string, { claims?: Record<string, WikidataClaim[]> }> };
    const claims = body.entities?.[qid]?.claims;
    return claims ? { P856: claims.P856, P2002: claims.P2002, P4264: claims.P4264 } : null;
  } catch {
    return null;
  }
}

/** The Info block's website and social links for a ticker; the empty shape when unknown. Never throws. */
export async function getCompanyProfile(ticker: string): Promise<CompanyProfile> {
  const hit = cache.get(ticker);
  if (hit && Date.now() - hit.at < (hit.profile.source ? TTL_MS : MISS_TTL_MS)) return hit.profile;
  const qid = await wikidataItem(ticker);
  const claims = qid ? await wikidataClaims(qid) : null;
  const profile = qid && claims ? profileFromWikidata(ticker, qid, claims) : emptyProfile(ticker);
  cache.set(ticker, { at: Date.now(), profile });
  if (cache.size > 2000) cache.delete(cache.keys().next().value!);
  return profile;
}
