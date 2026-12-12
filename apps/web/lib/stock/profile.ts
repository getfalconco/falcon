/**
 * The stock page's Info block (app/app/_components/stock/StockOverview.tsx),
 * fed by GET /api/stock/[symbol]/profile (lib/stock/profile-server.ts).
 *
 * Website and social accounts come from Wikidata (CC0) for the companies
 * whose Wikidata item Falcon already stores (public.attention_subjects):
 * official website (P856), X username (P2002), LinkedIn company id (P4264).
 * No description source is wired yet, so `description` is null and the
 * paragraph stays hidden.
 *
 * Pure; type-only TypeScript syntax, so node --test can run it through tsx.
 */

export type CompanyProfile = {
  ticker: string;
  /** Official website URL, null when unknown. */
  website: string | null;
  /** The website's host without "www.", for the link text. */
  domain: string | null;
  /** https://x.com/<handle>, null when unknown. */
  x: string | null;
  /** https://www.linkedin.com/company/<id>, null when unknown. */
  linkedin: string | null;
  /** A plain description from a stored source; null while none is wired. */
  description: string | null;
  /** Where the fields came from ("wikidata:Q182477"), null when nothing was found. */
  source: string | null;
};

export function emptyProfile(ticker: string): CompanyProfile {
  return { ticker, website: null, domain: null, x: null, linkedin: null, description: null, source: null };
}

/** A Wikidata statement as wbgetentities returns it (the parts read here). */
export type WikidataClaim = {
  rank?: string;
  mainsnak?: { datavalue?: { value?: unknown } };
  qualifiers?: Record<string, Array<{ datavalue?: { value?: unknown } }>>;
};

const ENGLISH = "Q1860";

/** Statements still in force: not deprecated, no end time (P582). Preferred rank first. Pure. */
export function liveClaims(claims: readonly WikidataClaim[] | undefined): WikidataClaim[] {
  return (claims ?? [])
    .filter((c) => c.rank !== "deprecated" && !c.qualifiers?.P582?.length)
    .sort((a, b) => Number(b.rank === "preferred") - Number(a.rank === "preferred"));
}

const stringValue = (c: WikidataClaim) => (typeof c.mainsnak?.datavalue?.value === "string" ? (c.mainsnak.datavalue.value as string).trim() : "");

/** The language items (P407) a statement is qualified with. */
function languages(c: WikidataClaim): string[] {
  return (c.qualifiers?.P407 ?? []).map((q) => (q.datavalue?.value as { id?: string } | undefined)?.id ?? "").filter(Boolean);
}

/**
 * The main official website among P856 statements: preferred rank first,
 * then statements with no language or English, then a bare home page ("/"),
 * then a generic domain over a country one (nvidia.com over nvidia.cn), then
 * the shortest. Only http(s) URLs. Pure.
 */
export function pickWebsite(claims: readonly WikidataClaim[] | undefined): string | null {
  const live = liveClaims(claims);
  const scored = live
    .map((c, i) => {
      const url = stringValue(c);
      let u: URL;
      try {
        u = new URL(url);
      } catch {
        return null;
      }
      if (u.protocol !== "https:" && u.protocol !== "http:") return null;
      const langs = languages(c);
      const score =
        (c.rank === "preferred" ? 0 : 1000) + (langs.length === 0 || langs.includes(ENGLISH) ? 0 : 100) + (u.pathname === "/" || u.pathname === "" ? 0 : 10) + (/\.[a-z]{2}$/i.test(u.hostname) ? 5 : 0) + url.length / 1000 + i / 1e6;
      return { url, score };
    })
    .filter((x): x is { url: string; score: number } => x !== null)
    .sort((a, b) => a.score - b.score);
  return scored[0]?.url ?? null;
}

/** "nvidia.com" from "https://www.nvidia.com/": the link text. Pure. */
export function websiteDomain(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

const HANDLE = /^[A-Za-z0-9_]{1,15}$/;
const LINKEDIN_ID = /^[A-Za-z0-9][A-Za-z0-9\-_.%]{0,99}$/;

/** The first live X username (P2002) as a profile URL. Pure. */
export function pickX(claims: readonly WikidataClaim[] | undefined): string | null {
  const handle = liveClaims(claims).map(stringValue).find((h) => HANDLE.test(h));
  return handle ? `https://x.com/${handle}` : null;
}

/** The first live LinkedIn company id (P4264) as a page URL. Pure. */
export function pickLinkedIn(claims: readonly WikidataClaim[] | undefined): string | null {
  const id = liveClaims(claims).map(stringValue).find((v) => LINKEDIN_ID.test(v));
  return id ? `https://www.linkedin.com/company/${id}` : null;
}

/** The profile from a Wikidata entity's claims. Pure. */
export function profileFromWikidata(ticker: string, qid: string, claims: Record<string, WikidataClaim[] | undefined>): CompanyProfile {
  const website = pickWebsite(claims.P856);
  const x = pickX(claims.P2002);
  const linkedin = pickLinkedIn(claims.P4264);
  return { ticker, website, domain: websiteDomain(website), x, linkedin, description: null, source: website || x || linkedin ? `wikidata:${qid}` : null };
}
