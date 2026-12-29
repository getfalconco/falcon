/** What the pages and the browser know of the companies that somebody follows. A company is SEC's number (cik) here: tickers change. */

/** As the account has it. `at`: the server's time before it was read, so that it is known which of two answers is the later one. */
export type Known = { at: number; ciks: string[] };

/** So many for each account. The database refuses more (supabase/migrations). */
export const ROOM = 100;

export const isCik = (cik: unknown): cik is string => typeof cik === "string" && /^[1-9]\d{0,9}$/.test(cik);

/** Why a company could not be followed: no room, signed out, or it was not saved. */
export type Problem = "many" | "out" | "failed";
export const WORDS: Record<Problem, string> = {
  many: `You can follow ${ROOM} companies. Stop following one first.`,
  out: "You are signed out. Reload the page.",
  failed: "Not saved. Try again.",
};
