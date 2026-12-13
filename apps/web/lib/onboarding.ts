/**
 * The welcome questionnaire's options (the iPhone app asks them) and which
 * values POST /api/onboarding accepts, plus the portfolio list's limits and
 * where a member lands after signing in.
 */

type Option<Id extends string> = { readonly id: Id; readonly label: string };

export const GOALS = [
  { id: "grow_wealth", label: "Grow my wealth faster" },
  { id: "catch_big_moves", label: "Stop missing big moves" },
  { id: "protect_portfolio", label: "Protect my portfolio" },
  { id: "smarter_investor", label: "Become a smarter investor" },
] as const satisfies readonly Option<string>[];

export const TENURES = [
  { id: "less_than_one_year", label: "Less than 1 year" },
  { id: "one_to_three_years", label: "1 to 3 years" },
  { id: "three_to_ten_years", label: "3 to 10 years" },
  { id: "ten_plus_years", label: "10+ years" },
] as const satisfies readonly Option<string>[];

/** Used for pricing: only these four values are ever stored. */
export const PORTFOLIO_SIZES = [
  { id: "under_10k", label: "Under $10K" },
  { id: "10k_50k", label: "$10K to $50K" },
  { id: "50k_250k", label: "$50K to $250K" },
  { id: "250k_plus", label: "$250K+" },
] as const satisfies readonly Option<string>[];

export const FRUSTRATIONS = [
  { id: "news_too_late", label: "I hear about news too late" },
  { id: "too_much_noise", label: "Too much noise" },
  { id: "unclear_impact", label: "I don't know how news hits my stocks" },
  { id: "emotional_trading", label: "I trade on emotion" },
] as const satisfies readonly Option<string>[];

export const MISSED_MOVES = [
  { id: "often", label: "Often" },
  { id: "sometimes", label: "Sometimes" },
  { id: "rarely", label: "Rarely" },
] as const satisfies readonly Option<string>[];

export const RESEARCH_TIMES = [
  { id: "under_15_min", label: "Under 15 min" },
  { id: "15_to_60_min", label: "15 to 60 min" },
  { id: "over_1_hour", label: "1h+" },
] as const satisfies readonly Option<string>[];

export const SECTORS = [
  { id: "technology", label: "Technology" },
  { id: "semiconductors", label: "Semiconductors" },
  { id: "healthcare", label: "Healthcare" },
  { id: "financials", label: "Financials" },
  { id: "energy", label: "Energy" },
  { id: "consumer", label: "Consumer" },
  { id: "industrials", label: "Industrials" },
  { id: "communication", label: "Communication" },
  { id: "real_estate", label: "Real estate" },
  { id: "utilities", label: "Utilities" },
  { id: "materials", label: "Materials" },
  { id: "crypto", label: "Crypto" },
] as const satisfies readonly Option<string>[];

export const HEARD_ABOUT = [
  { id: "x_twitter", label: "X / Twitter" },
  { id: "reddit", label: "Reddit" },
  { id: "youtube", label: "YouTube" },
  { id: "tiktok", label: "TikTok" },
  { id: "friend", label: "A friend" },
  { id: "search", label: "Search" },
  { id: "other", label: "Other" },
] as const satisfies readonly Option<string>[];

export const NOTIFICATION_ANSWERS = ["granted", "denied", "default", "unsupported", "skipped"] as const;

/** A holding from a portfolio import; shares and value only when the source had them. */
export type PickedStock = { ticker: string; name: string; shares?: number; value?: number };

/** Tickers in the portfolio list (the account's `watchlist`); positions are capped at the same 200 (lib/portfolio-holdings.ts). */
export const MAX_STOCKS = 200;
export const MAX_OTHER_LENGTH = 80;
export const TICKER_PATTERN = /^[A-Z][A-Z0-9.-]{0,9}$/;

export function isOneOf<Id extends string>(options: readonly Option<Id>[], value: unknown): value is Id {
  return typeof value === "string" && options.some((option) => option.id === value);
}

/**
 * Only allow same-origin, root-relative redirect targets. Rejects absolute
 * URLs (`https://evil.com`), protocol-relative (`//evil.com`), and the
 * backslash trick (`/\evil.com`) that browsers normalise to a host.
 */
export function safeInternalPath(path: string | null | undefined, fallback: string): string {
  if (typeof path !== "string" || !path.startsWith("/")) return fallback;
  if (path.startsWith("//") || path.startsWith("/\\")) return fallback;
  return path;
}

/** The member home: the Workspace, where members land after signing in. */
export const WORKSPACE_PATH = "/app";

/**
 * Where a member goes after signing in: `next` when it names another member
 * page, otherwise the Workspace. The site root, the login, the retired
 * welcome page (/welcome) and the admin area all mean "home".
 */
export function memberDestination(next: string | null | undefined): string {
  const dest = safeInternalPath(next, WORKSPACE_PATH);
  if (dest === "/" || /^\/(welcome|sign-in|sign-up|login|signup|admin)(\/|\?|$)/.test(dest)) return WORKSPACE_PATH;
  return dest;
}
