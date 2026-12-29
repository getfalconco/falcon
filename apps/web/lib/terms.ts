/**
 * The day of the text on /terms and /privacy, which both pages show. A change of what they mean gets a new day, not in
 * the future: then everybody is asked again on their next visit. The table that keeps it is account_terms (supabase/migrations).
 */
export const TERMS_VERSION = "2026-12-30";

/** The two ticks under a sign-up. `terms` is the version that was on the page. */
export type Ticks = { adult: boolean; terms: string | null };

/** Read again on the server, where anything can arrive. */
export const isAgreed = (ticks: Partial<Ticks> | null | undefined) => ticks?.adult === true && ticks.terms === TERMS_VERSION;
