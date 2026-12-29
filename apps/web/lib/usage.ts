/**
 * What is noted of the use of the web app: these events and nothing else (the privacy page names them, and the database
 * refuses any other one). Which page was opened, but no search words, no ticker, no contents, no address.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

export const EVENTS = ["signed-in", "page", "company", "workflow-created", "workflow-counted", "workflow-on", "workflow-off", "feedback", "error"] as const;
export type UsageEvent = (typeof EVENTS)[number];

/** What a page may tell the server. The server itself notes signing in, feedback and errors that were reported. */
export const FROM_PAGE: readonly UsageEvent[] = ["page", "company", "workflow-created", "workflow-counted", "workflow-on", "workflow-off", "error"];

/** The pages, by address, with their short names in the database. */
const PAGES = new Map([
  ["/", "portfolio"],
  ["/events", "events"],
  ["/workflows", "workflows"],
  ["/data", "data"],
  ["/data/testers", "testers"],
]);
/** "company" stands for every company's page: which one is never noted. "other" is a page that is missing above. */
export const pageOf = (path: string) => PAGES.get(path) ?? (path.startsWith("/company/") ? "company" : "other");
const NAMES = [...PAGES.values(), "company", "other"];
export const isPage = (name: unknown): name is string => typeof name === "string" && NAMES.includes(name);

/** Notes one event of whoever `db` is signed in as. False when there were too many, null when it could not be noted: never an error. */
export async function noteUsage(db: Pick<SupabaseClient, "rpc">, event: UsageEvent, page: string | null = null): Promise<boolean | null> {
  try {
    const { data, error } = await db.rpc("note_demo_usage", { event, page });
    return error ? null : data === true;
  } catch {
    return null;
  }
}
