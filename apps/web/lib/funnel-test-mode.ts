/**
 * Funnel test mode: lets the sign-in funnel be run again and again.
 * While on, nothing about it is remembered:
 *   - the Supabase session lives in memory only (a reload shows the login form)
 *   - the Workspace saves nothing (portfolio list, layout, workspaces)
 *
 * Off by default: logins and Workspace data are kept. Set
 * NEXT_PUBLIC_FUNNEL_TEST_MODE=1 (build time) to turn it on again.
 */
export const FUNNEL_TEST_MODE = (process.env.NEXT_PUBLIC_FUNNEL_TEST_MODE ?? "0").trim() === "1";
