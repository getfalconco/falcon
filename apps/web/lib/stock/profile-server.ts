import { submissionsForTicker } from "@/lib/sec";
import { sectorFor } from "../../scripts/sic-sectors.mjs";
import { db } from "./chart-server";
import { emptyProfile, factsFromSec, profileFromWikidata, websiteDomain, wikidataTickers, type CompanyProfile, type SecSubmissions, type WikidataClaim } from "./profile";

/**
 * Reads for the stock page's Info block (GET /api/stock/[symbol]/profile).
 *
 *   item      the company's Wikidata item from public.attention_subjects
 *             (stored for the companies the attention tracker follows); a
 *             private company there that has since listed (SpaceX as SPCX)
 *             is matched by the ticker its Wikidata item lists (P414 / P249)
 *   claims    Wikidata's public API (wbgetentities, CC0, no key): official
 *             website, X username, LinkedIn company id
 *   facts     the SEC submissions record (data.sec.gov, public domain, lib/sec.ts):
 *             SIC code and description, exchange, business address, fiscal
 *             year end, and its website field (a fallback; usually empty)
 *
 * No paid calls, no model. Held in memory per server instance for a day
 * (misses and failures for 10 minutes); the route adds a day at the CDN.
 */

const UA = "Falcon/1.0 (https://getfalcon.co; research@getfalcon.co)";
const TTL_MS = 24 * 3_600_000;
const MISS_TTL_MS = 10 * 60_000;
const TIMEOUT_MS = 6_000;

const cache = new Map<string, { at: number; profile: CompanyProfile }>();
let listed: { at: number; byTicker: Map<string, string> } | null = null;

type Claims = Record<string, WikidataClaim[] | undefined>;

async function entities(ids: string[]): Promise<Record<string, Claims> | null> {
  if (!ids.length) return {};
  const url = `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${ids.join("|")}&props=claims&format=json`;
  try {
    const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) return null;
    const body = (await res.json()) as { entities?: Record<string, { claims?: Claims }> };
    const out: Record<string, Claims> = {};
    for (const [id, e] of Object.entries(body.entities ?? {})) out[id] = e.claims ?? {};
    return out;
  } catch {
    return null;
  }
}

/** Ticker -> item for the stored private companies whose Wikidata item now lists a ticker (one call for all, a day). */
async function listedPrivates(): Promise<Map<string, string>> {
  if (listed && Date.now() - listed.at < TTL_MS) return listed.byTicker;
  const byTicker = new Map<string, string>();
  const p = db();
  let ok = false;
  if (p) {
    try {
      const { rows } = await p.query<{ wikidata: string }>(
        `select wikidata from public.attention_subjects
          where grp = 'private' and wikidata ~ '^Q[0-9]+$' and ticker is null order by sort limit 50`,
      );
      const got = await entities(rows.map((r) => r.wikidata));
      if (got) {
        ok = true;
        for (const [id, claims] of Object.entries(got)) for (const t of wikidataTickers(claims.P414)) if (!byTicker.has(t)) byTicker.set(t, id);
      }
    } catch {
      ok = false;
    }
  }
  listed = { at: ok ? Date.now() : Date.now() - TTL_MS + MISS_TTL_MS, byTicker };
  return byTicker;
}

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
    if (q && /^Q\d+$/.test(q)) return q;
  } catch {
    return null;
  }
  return (await listedPrivates()).get(ticker) ?? null;
}

async function wikidataProfile(ticker: string): Promise<CompanyProfile | null> {
  const qid = await wikidataItem(ticker);
  if (!qid) return null;
  const claims = (await entities([qid]))?.[qid];
  return claims ? profileFromWikidata(ticker, qid, claims) : null;
}

async function secFacts(ticker: string) {
  try {
    const sub = await submissionsForTicker<SecSubmissions>(ticker);
    if (!sub) return null;
    return { ...factsFromSec(sub, (sic) => (sectorFor(ticker, sic) as string | null) ?? null), cik: sub.cik ?? null };
  } catch {
    return null;
  }
}

/** The Info block for a ticker: links from Wikidata, facts from SEC; the empty shape when unknown. Never throws. */
export async function getCompanyProfile(ticker: string): Promise<CompanyProfile> {
  const hit = cache.get(ticker);
  if (hit && Date.now() - hit.at < (hit.profile.source ? TTL_MS : MISS_TTL_MS)) return hit.profile;
  const [wiki, sec] = await Promise.all([wikidataProfile(ticker), secFacts(ticker)]);
  const profile = wiki ?? emptyProfile(ticker);
  if (sec) {
    profile.facts = sec.facts;
    if (!profile.website && sec.website) {
      profile.website = sec.website;
      profile.domain = websiteDomain(sec.website);
    }
  }
  const sources = [wiki?.source, sec && Object.values(sec.facts).some(Boolean) ? `sec:${sec.cik ?? ""}` : null].filter(Boolean);
  profile.source = sources.length ? sources.join(" ") : null;
  // Both sources answered (or had nothing): a day; a failed SEC read is retried sooner.
  cache.set(ticker, { at: sec ? Date.now() : Date.now() - TTL_MS + MISS_TTL_MS, profile });
  if (cache.size > 2000) cache.delete(cache.keys().next().value!);
  return profile;
}
