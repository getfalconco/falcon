/**
 * The stock page's Info block (app/app/_components/stock/StockOverview.tsx),
 * fed by GET /api/stock/[symbol]/profile (lib/stock/profile-server.ts).
 *
 * Website and social accounts come from Wikidata (CC0) for the companies
 * whose Wikidata item Falcon already stores (public.attention_subjects, and
 * the private companies there that have since listed, by their Wikidata
 * ticker): official website (P856), X username (P2002), LinkedIn company id
 * (P4264). The facts (sector, industry, exchange, headquarters, fiscal year
 * end, and the website when Wikidata has none) come from the company's SEC
 * EDGAR submissions record (public domain). The description paragraph has
 * its own route (lib/stock/description-server.ts), so `description` is null.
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
  /** Unused: the description comes from GET /api/stock/[symbol]/description (lib/stock/description-server.ts). */
  description: string | null;
  facts: CompanyFacts;
  /** Where the fields came from ("wikidata:Q182477 sec:0001045810"), null when nothing was found. */
  source: string | null;
};

/** The Info block's facts list, each null when unknown. */
export type CompanyFacts = {
  /** One of 11 GICS-like sectors from the SEC SIC code (scripts/sic-sectors.mjs). */
  sector: string | null;
  /** The SEC's SIC description ("Semiconductors & Related Devices"). */
  industry: string | null;
  /** "Nasdaq", "NYSE". */
  exchange: string | null;
  /** Business address city and state, or city and country abroad ("Santa Clara, CA"). */
  headquarters: string | null;
  /** "January 31". */
  fiscalYearEnd: string | null;
};

export const emptyFacts = (): CompanyFacts => ({ sector: null, industry: null, exchange: null, headquarters: null, fiscalYearEnd: null });

export function emptyProfile(ticker: string): CompanyProfile {
  return { ticker, website: null, domain: null, x: null, linkedin: null, description: null, facts: emptyFacts(), source: null };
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
  return { ticker, website, domain: websiteDomain(website), x, linkedin, description: null, facts: emptyFacts(), source: website || x || linkedin ? `wikidata:${qid}` : null };
}

/** Tickers an item lists on an exchange (P414 statements' P249 qualifiers), live statements only. Pure. */
export function wikidataTickers(claims: readonly WikidataClaim[] | undefined): string[] {
  const out = new Set<string>();
  for (const c of liveClaims(claims)) {
    for (const q of c.qualifiers?.P249 ?? []) {
      const v = typeof q.datavalue?.value === "string" ? q.datavalue.value.trim().toUpperCase() : "";
      if (/^[A-Z][A-Z0-9.\-]{0,9}$/.test(v)) out.add(v);
    }
  }
  return [...out];
}

// ---------------------------------------------------------------- SEC facts

/** The parts of data.sec.gov/submissions/CIK##########.json read here. */
export type SecSubmissions = {
  cik?: string;
  sic?: string;
  sicDescription?: string;
  exchanges?: Array<string | null>;
  fiscalYearEnd?: string | null;
  website?: string | null;
  addresses?: {
    business?: SecAddress | null;
  };
};
export type SecAddress = {
  city?: string | null;
  stateOrCountry?: string | null;
  stateOrCountryDescription?: string | null;
  isForeignLocation?: number | null;
};

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "January 31" from SEC's "0131"; null for anything else. Pure. */
export function fiscalYearEndLabel(mmdd: string | null | undefined): string | null {
  const m = /^(\d{2})(\d{2})$/.exec(mmdd ?? "");
  if (!m) return null;
  const month = Number(m[1]);
  const day = Number(m[2]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return `${MONTHS[month - 1]} ${day}`;
}

/** "Santa Clara" from "SANTA CLARA"; mixed case is kept. Pure. */
export function titleCase(text: string): string {
  const t = text.trim().replace(/\s+/g, " ");
  if (t !== t.toUpperCase()) return t;
  return t.toLowerCase().replace(/(^|[\s\-/(&.'])([a-z])/g, (_, a: string, b: string) => a + b.toUpperCase());
}

/** "Santa Clara, CA", or "Tokyo, Japan" abroad (SEC names the country). Pure. */
export function headquartersLabel(a: SecAddress | null | undefined): string | null {
  const city = a?.city?.trim() ? titleCase(a.city) : null;
  const code = a?.stateOrCountry?.trim() || null;
  const desc = a?.stateOrCountryDescription?.trim() || null;
  const usState = code && /^[A-Z]{2}$/.test(code) && !a?.isForeignLocation;
  const region = usState ? code : desc ? titleCase(desc) : null;
  if (city && region) return `${city}, ${region}`;
  return city ?? region;
}

/** The facts and SEC's own website field (often empty) from a submissions record. Pure. */
export function factsFromSec(sub: SecSubmissions, sectorOf: (sic: number) => string | null): { facts: CompanyFacts; website: string | null } {
  const sic = Number(sub.sic);
  const industry = sub.sicDescription?.trim() ? titleCase(sub.sicDescription) : null;
  const exchange = (sub.exchanges ?? []).map((e) => (e ?? "").trim()).find(Boolean) ?? null;
  let website: string | null = null;
  const raw = sub.website?.trim();
  if (raw) {
    try {
      const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
      if (u.hostname.includes(".")) website = u.toString();
    } catch {
      website = null;
    }
  }
  return {
    facts: {
      sector: Number.isFinite(sic) && sic > 0 ? sectorOf(sic) : null,
      industry,
      exchange,
      headquarters: headquartersLabel(sub.addresses?.business),
      fiscalYearEnd: fiscalYearEndLabel(sub.fiscalYearEnd),
    },
    website,
  };
}
