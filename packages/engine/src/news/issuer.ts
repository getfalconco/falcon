/**
 * Link hygiene: whether two tickers are securities of one issuer, or a
 * parent and its spin-off, so no candidate or graph link is ever made
 * between them (news-score, related.ts) and no corporate relation is
 * promoted into the ripple graph (link-learning.ts promotion).
 *
 *   same_issuer         one SEC CIK (share classes such as WLY and WLYB,
 *                       GOOG and GOOGL, BRK.A and BRK.B); dotted share
 *                       classes of one root (HEI and HEI.A) when the CIK is
 *                       unknown; an ADR and its ordinary shares (a 5-letter
 *                       root ending in Y and the same root ending in F); or
 *                       the same SEC company name once legal suffixes and
 *                       class words are stripped.
 *   corporate_relation  a parent and a company it spun off or manages: a
 *                       short curated list (KNOWN_SPINOFFS) plus a cautious
 *                       rule: one ticker starts with the other and the
 *                       shorter one's whole SEC name (legal suffixes
 *                       stripped) begins the other's (FDX "FedEx Corp" and
 *                       FDXF "FedEx Freight Holding Company"; GS and its BDC
 *                       GSBD). Namesakes it would catch (FOX and FOXF) are
 *                       listed in KNOWN_UNRELATED; a miss costs only that
 *                       the pair is never promoted.
 *
 * Two different known CIKs are never one issuer by name alone (Graham
 * Holdings and Graham Corp are two companies); the name rule applies only
 * when a CIK is missing (an OTC ordinary share line, for instance).
 *
 * The issuer data is the SEC company_tickers map the news sweeps keep in
 * public.filing_sweep_state.ciks ({cik: [name, tickers]}); see issuerInfo.
 * Pure. No model is involved.
 */

export type IssuerRelationKind = "same_issuer" | "corporate_relation";
export type IssuerRelation = { kind: IssuerRelationKind; reason: string };

/** Issuer facts for a ticker (dotted, e.g. BRK.B): SEC CIK and SEC company name, or null when unknown. */
export type IssuerInfo = { cikOf: (ticker: string) => string | null; nameOf: (ticker: string) => string | null };

export const ISSUER_RULE_VERSION = "issuer-v1";

/** Parent and spin-off pairs (parent first), kept out of ripple promotion. Small and conservative. */
export const KNOWN_SPINOFFS: readonly (readonly [string, string])[] = [
  ["FDX", "FDXF"],
  ["GE", "GEV"],
  ["GE", "GEHC"],
  ["MMM", "SOLV"],
  ["JNJ", "KVUE"],
  ["DHR", "VLTO"],
  ["J", "AMTM"],
  ["HON", "SOLS"],
];

/** Namesakes the ticker-root rule would tie together that are separate companies. */
export const KNOWN_UNRELATED: readonly (readonly [string, string])[] = [
  ["FOX", "FOXF"],
  ["PTC", "PTCT"],
];

/** First words too common to tie two companies together. */
const GENERIC_FIRST = new Set(
  "american first general united national bank global international new great southern western eastern northern pacific atlantic capital community citizens peoples home energy royal standard security premier central federal mid west east north south us usa".split(" "),
);

/** Legal suffixes and class words stripped before comparing names. */
const NAME_NOISE = new Set(
  "the inc incorporated corp corporation co company companies ltd limited plc sa nv ag se llc lp holdings holding group class a b c ordinary shares share common stock adr ads depositary sponsored".split(" "),
);

const dotted = (t: string | null | undefined) => (t ?? "").trim().toUpperCase().replace(/-/g, ".");

/** Name words, lower case, punctuation and "/DE/"-style state tags removed. Pure. */
export function nameWords(name: string | null | undefined): string[] {
  if (!name) return [];
  return name
    .toLowerCase()
    .replace(/\/[a-z]{2,3}\//g, " ")
    .replace(/&/g, " and ")
    .replace(/\./g, "")
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

/** The name with legal suffixes and class words removed ("john wiley and sons"). Pure. */
export function issuerNameKey(name: string | null | undefined): string {
  return nameWords(name)
    .filter((w) => !NAME_NOISE.has(w))
    .join(" ");
}

/** "HEI.A" -> "HEI"; "BRK.B" -> "BRK"; plain tickers unchanged. Pure. */
const classRoot = (t: string) => (/^[A-Z]+\.[A-Z]$/.test(t) ? t.slice(0, t.indexOf(".")) : t);

/** An ADR (XXXXY) and its ordinary shares (XXXXF) on one 4-letter root. Pure. */
function adrPair(a: string, b: string): boolean {
  if (a.length !== 5 || b.length !== 5 || a.slice(0, 4) !== b.slice(0, 4)) return false;
  const ends = new Set([a[4], b[4]]);
  return ends.has("Y") && ends.has("F");
}

/**
 * How `a` and `b` are tied as companies, or null when they are separate
 * issuers. Order does not matter. Pure.
 */
export function issuerRelation(a: string | null | undefined, b: string | null | undefined, info: IssuerInfo): IssuerRelation | null {
  const x = dotted(a);
  const y = dotted(b);
  if (!x || !y || x === y) return x && x === y ? { kind: "same_issuer", reason: `${x} is the same ticker` } : null;
  const cx = info.cikOf(x);
  const cy = info.cikOf(y);
  if (cx && cy && cx === cy) return { kind: "same_issuer", reason: `${x} and ${y} are securities of one issuer (SEC CIK ${cx})` };
  const differentCik = !!(cx && cy && cx !== cy);
  if (!differentCik && classRoot(x) === classRoot(y) && (x !== classRoot(x) || y !== classRoot(y))) return { kind: "same_issuer", reason: `${x} and ${y} are share classes of one issuer` };
  if (adrPair(x, y)) return { kind: "same_issuer", reason: `${x} and ${y} are an ADR and the ordinary shares of one issuer` };
  const nx = info.nameOf(x);
  const ny = info.nameOf(y);
  const kx = issuerNameKey(nx);
  const ky = issuerNameKey(ny);
  if (!differentCik && kx && kx === ky) return { kind: "same_issuer", reason: `${x} and ${y} have the same issuer name (${nx})` };
  const spin = KNOWN_SPINOFFS.find(([p, c]) => (p === x && c === y) || (p === y && c === x));
  if (spin) return { kind: "corporate_relation", reason: `${spin[1]} was spun off from ${spin[0]} (corporate relation, not a business link)` };
  if (KNOWN_UNRELATED.some(([p, q]) => (p === x && q === y) || (p === y && q === x))) return null;
  // The shorter ticker is the parent candidate; its whole stripped name must begin the other's.
  const [ps, cs, pk, ck] = x.length <= y.length ? [x, y, kx, ky] : [y, x, ky, kx];
  const first = pk.split(" ")[0] ?? "";
  if (ps.length >= 2 && cs.startsWith(ps) && pk && ck !== pk && (ck + " ").startsWith(pk + " ") && first.length >= 3 && !GENERIC_FIRST.has(first)) {
    return { kind: "corporate_relation", reason: `${cs} looks like a spin-off or affiliate of ${ps} (the ticker extends ${ps}, the name extends "${info.nameOf(ps)}"); corporate relation, not a business link` };
  }
  return null;
}

/** IssuerInfo from the SEC map stored in public.filing_sweep_state.ciks ({cik: [name, tickers]}). Pure. */
export function issuerInfo(ciks: Readonly<Record<string, readonly [string, readonly string[]]>> | null | undefined): IssuerInfo {
  const cik = new Map<string, string>();
  const name = new Map<string, string>();
  for (const [c, [n, tickers]] of Object.entries(ciks ?? {})) {
    for (const t of tickers ?? []) {
      const d = dotted(t);
      if (!cik.has(d)) cik.set(d, c);
      if (!name.has(d)) name.set(d, n);
    }
  }
  return { cikOf: (t) => cik.get(dotted(t)) ?? null, nameOf: (t) => name.get(dotted(t)) ?? null };
}

/** No issuer data (only the ticker-shape rules and KNOWN_SPINOFFS apply). */
export const NO_ISSUER_INFO: IssuerInfo = { cikOf: () => null, nameOf: () => null };

export type CandidateFlag = { flag: IssuerRelationKind; action: "removed" | "not_promotable"; reason: string };

/**
 * What link hygiene does with a candidate pair: a same-issuer pair is
 * removed (never written, soft-removed when already stored), a corporate
 * relation is kept but never promoted, anything else passes (null). Pure.
 */
export function candidateFlagOf(primary: string, ticker: string, info: IssuerInfo): CandidateFlag | null {
  const r = issuerRelation(primary, ticker, info);
  if (!r) return null;
  return { flag: r.kind, action: r.kind === "same_issuer" ? "removed" : "not_promotable", reason: r.reason };
}
