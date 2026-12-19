/**
 * When Today shows "Make Falcon yours" (today/TodayHome.tsx): until the member
 * finishes it, and again when a portfolio account appears that was not there
 * when they did (a new broker connection, screenshot import account,
 * Robinhood [TEST] import or paper account). Price moves, edits and re-syncs
 * of an account keep its id, and a removed account takes nothing away, so
 * none of them bring it back.
 *
 * The accounts a finished setup covers are user_metadata.analyst_setup_v1
 * .portfolio.knownAccountIds: every account present at Start Falcon, included
 * or not (accountIds keeps only the included ones). A setup saved before that
 * field has knownAccountIds null here: it covers whatever accounts exist when
 * it is first seen, and Today writes them in then (useSetupDue).
 */

/** A saved setup's covered accounts: null when there is no saved setup, known null for one saved before knownAccountIds. Pure. */
export function savedSetup(meta: unknown): { known: string[] | null } | null {
  if (!meta || typeof meta !== "object") return null;
  const portfolio = (meta as { portfolio?: unknown }).portfolio;
  const known = portfolio && typeof portfolio === "object" ? (portfolio as { knownAccountIds?: unknown }).knownAccountIds : undefined;
  return { known: Array.isArray(known) ? known.filter((id): id is string => typeof id === "string") : null };
}

/**
 * Whether the setup should show, given the saved setup (savedSetup) and the
 * current account ids (null while they load). No saved setup: yes. A saved one:
 * only when an account is new to it; an older setup without knownAccountIds,
 * or accounts not loaded yet, never. Pure.
 */
export function setupDue(saved: { known: string[] | null } | null, current: readonly string[] | null): boolean {
  if (!saved) return true;
  if (!saved.known || !current) return false;
  const known = new Set(saved.known);
  return current.some((id) => !known.has(id));
}
