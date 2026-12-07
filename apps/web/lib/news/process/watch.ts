/**
 * News processing, step 6: whether the macro releases (FOMC rate decisions,
 * CPI) belong in "What to watch". They do only for a company that is
 * specifically rate- or inflation-sensitive: by its SIC industry (banks and
 * thrifts, lenders and mortgage companies, REITs and real estate, utilities,
 * homebuilders, life insurers) or when the story itself is about rates or
 * inflation. Otherwise the list keeps the company and peer catalysts only.
 *
 * Pure.
 */

const RATE_SIC: { from: number; to: number; what: string }[] = [
  { from: 6000, to: 6099, what: "a bank or thrift" },
  { from: 6100, to: 6199, what: "a lender" },
  { from: 6311, to: 6311, what: "a life insurer" },
  { from: 6500, to: 6553, what: "a real estate company" },
  { from: 6798, to: 6798, what: "a REIT" },
  { from: 4900, to: 4949, what: "a utility" },
  { from: 4960, to: 4991, what: "a utility" },
  { from: 1520, to: 1531, what: "a homebuilder" },
  { from: 2451, to: 2452, what: "a manufactured home builder" },
];

const RATE_TEXT = /\b(interest rates?|rate (cut|cuts|hike|hikes|decision)|federal reserve|the fed\b|fomc|inflation|consumer price index|cpi\b|mortgage rates?|net interest (income|margin)|treasury yields?|bond yields?)\b/i;

/** Rate or inflation sensitivity of the primary company, with the reason, or null when it is not. Pure. */
export function rateSensitivity(sic: number | null | undefined, text: string): string | null {
  if (typeof sic === "number") {
    const hit = RATE_SIC.find((r) => sic >= r.from && sic <= r.to);
    if (hit) return `the company is ${hit.what} (SIC ${sic})`;
  }
  const m = RATE_TEXT.exec(text);
  return m ? `the story is about ${m[0].toLowerCase()}` : null;
}

/** Macro releases kept for a sensitive company. */
export const RATE_MACRO = /\b(fomc|cpi)\b/i;
