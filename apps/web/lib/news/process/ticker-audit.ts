/**
 * Ticker audit of the point-in-time filing graph (graph-pit.json): does the
 * ticker on each link's counterparty (`to`) belong to the company the filing
 * names (`toName`) at the time the filing named it?
 *
 * Checked, per link, against SEC data only:
 *   - the SEC company_tickers_exchange map (ticker -> CIK, title, exchange);
 *   - that CIK's former names (submissions JSON `formerNames`), so a company
 *     renamed since the filing still matches ("Pure Storage" -> Everpure, P);
 *   - prices_listings cuts: a ticker whose current security listed after the
 *     link was first stated was reused (the link names the earlier holder);
 *   - the graph resolver's own alias table (packages/engine/src/graph/resolve.ts).
 *
 * Verdicts:
 *   ok_name      the filing's name and the SEC title agree word for word
 *   ok_alias     a resolver alias maps the name to this ticker (brands, subsidiaries)
 *   renamed      the name matches one of the CIK's former names (kept; the
 *                company is the same, only its name or ticker changed)
 *   listed_later the link was stated before the ticker's SEC registrant first
 *                filed (a private or foreign company that listed later, a
 *                holding-company reorganization, or a business relisted
 *                under a new registrant: ARM, MBLY, INGM). Kept and flagged:
 *                the company is the one named, and the measured history only
 *                counts sessions the stock has prices for
 *   reused       the ticker's current security listed after the link was stated
 *   not_listed   the ticker is not in the SEC map (delisted or changed)
 *   mismatch     none of the above: the name and the ticker's company disagree
 *
 * links.ts drops `reused` links and the `mismatch` links a person confirmed as
 * wrong (data/graph-ticker-audit.json `drop`); `not_listed` links have no
 * prices, so they cost nothing. Pure.
 */

import { ALIASES, listingAgrees } from "../../../../../packages/engine/src/graph/resolve.ts";
import { normalizeCompanyName } from "../../../../../packages/engine/src/feed/companies.ts";

export type AuditVerdict = "ok_name" | "ok_alias" | "renamed" | "listed_later" | "reused" | "not_listed" | "mismatch";

export type SecCompany = { cik: string; name: string; exchange: string | null; formerNames: { name: string; from: string; to: string }[] };

export type AuditInput = {
  /** The counterparty as the filing names it. */
  toName: string | null;
  /** The ticker the graph gave it. */
  ticker: string;
  /** YYYY-MM-DD the link was first stated. */
  firstSeen: string;
  /** The SEC company the ticker belongs to today, or null when SEC lists no such ticker. */
  sec: SecCompany | null;
  /** prices_listings: the first session of the security now trading under the ticker (status 'cut'), or null. */
  listedFrom: string | null;
  /** The ticker's SEC registrant's first filing (YYYY-MM-DD), or null when unknown. */
  firstFiled?: string | null;
};

export type AuditResult = { verdict: AuditVerdict; reason: string };

const WRONG: ReadonlySet<AuditVerdict> = new Set(["listed_later", "reused", "not_listed", "mismatch"]);
/** Verdicts that need a look (the link may point at the wrong company). Pure. */
export const isSuspect = (v: AuditVerdict) => WRONG.has(v);

/** The ticker a resolver alias gives a name, "-" for a name that must stay unresolved, or null. Pure. */
export function aliasTicker(name: string): string | null {
  const n = name.trim();
  for (const [re, t] of ALIASES) if (re.test(n)) return t;
  return null;
}

/**
 * Whether a filing's name and an SEC title name the same company: the
 * resolver's listing agreement (resolve.ts listingAgrees), the same letters without spaces ("Global
 * Foundries" is GLOBALFOUNDRIES), or the name is the title's initials ("UMC"
 * is United Microelectronics Corp). Pure.
 */
export function sameCompany(name: string, title: string): boolean {
  // The resolver's own test: the words agree and any word the name adds is a subsidiary word ("American Express GBT" is not AXP).
  if (listingAgrees(name, { name: title, ticker: "" }, "")) return true;
  const a = normalizeCompanyName(name);
  const b = normalizeCompanyName(title);
  if (a.length < 3 || b.length < 3) return false;
  if (a.replace(/ /g, "") === b.replace(/ /g, "")) return true;
  const initials = title
    .toLowerCase()
    .replace(/[^a-z ]/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w[0])
    .join("");
  return /^[a-z]{2,5}$/.test(a) && initials.startsWith(a) && initials.length - a.length <= 1;
}

/** The verdict for one link's counterparty ticker. Pure. */
export function auditTicker(x: AuditInput): AuditResult {
  const t = x.ticker.toUpperCase();
  if (!x.sec) return { verdict: "not_listed", reason: `${t} is not in SEC company_tickers_exchange (delisted or changed)` };
  const name = (x.toName ?? "").trim();
  if (!name) return { verdict: "ok_name", reason: "no name stored; the filer's own ticker" };
  const alias = aliasTicker(name);
  const byAlias = !!alias && alias !== "-" && alias.replace(/[.-]/g, "") === t.replace(/[.-]/g, "");
  const current = !byAlias && sameCompany(name, x.sec.name);
  const former = byAlias || current ? null : x.sec.formerNames.find((f) => sameCompany(name, f.name));
  const named = byAlias || current || !!former;
  if (x.listedFrom && x.listedFrom > x.firstSeen) {
    // The ticker's bars before listedFrom are another security's (prices_listings cuts them).
    if (!named) return { verdict: "reused", reason: `${t} has belonged to ${x.sec.name} since ${x.listedFrom}, after the link naming "${name}" was first stated (${x.firstSeen})` };
    return { verdict: "listed_later", reason: `"${name}" was stated ${x.firstSeen}, before ${x.sec.name} listed as ${t} (${x.listedFrom}); earlier ${t} bars are another security's` };
  }
  if (named && x.firstFiled && x.firstSeen < x.firstFiled) return { verdict: "listed_later", reason: `"${name}" was stated ${x.firstSeen}, before ${t}'s SEC registrant ${x.sec.name} first filed (${x.firstFiled})` };
  if (byAlias) return { verdict: "ok_alias", reason: `resolver alias for "${name}"` };
  if (current) return { verdict: "ok_name", reason: `"${name}" is ${x.sec.name}` };
  if (former) return { verdict: "renamed", reason: `"${name}" is the former name of ${x.sec.name} (CIK ${x.sec.cik}, renamed ${former.to.slice(0, 10)})` };
  if (alias === "-") return { verdict: "mismatch", reason: `"${name}" must stay unresolved (resolver alias), yet the link carries ${t} (${x.sec.name})` };
  return { verdict: "mismatch", reason: `"${name}" does not match ${t}'s SEC title ${x.sec.name} or its former names` };
}

/** What data/graph-ticker-audit.json holds (written by scripts/graph-ticker-audit.ts). */
export type TickerAuditFile = {
  generatedAt: string;
  method: string;
  counts: Record<AuditVerdict, number> & { links: number; tickers: number };
  /** Link ids (graph-pit.json `id`) the loader drops: reused tickers and mismatches confirmed wrong. */
  drop: { id: string; ticker: string; toName: string | null; verdict: AuditVerdict; reason: string }[];
  /** Links flagged for a look but kept (listed later, not in the SEC map, or a name that only an abbreviation matches). */
  flagged: { id: string; ticker: string; toName: string | null; verdict: AuditVerdict; reason: string }[];
  /** Tickers whose company was renamed since a link named it: ticker -> former name (shown beside the ticker). */
  renamed: Record<string, string>;
};
