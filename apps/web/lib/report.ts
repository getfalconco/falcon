/** Where the server catches an error: a line in its log and, from the live site, a message on Discord. Only for the server. */
import { alerter, discord, isWay, kindOf, spotOf, type Trouble } from "./alerts";
import { inTime } from "./auth/client";

export const VERSION = process.env.FALCON_VERSION ?? "development";
/** So long the page that failed waits for the database to say whether this may be told. */
const PATIENCE = 2_500;

/** One for the whole process: the pages and routes are built apart. */
const shared = globalThis as { falconAlerts?: ReturnType<typeof alerter> };

/** Tells an error on Discord, the same one at most once an hour. Without ALERTS_DISCORD_WEBHOOK_URL, and in development, nobody is told. */
export async function tell(trouble: Omit<Trouble, "version"> & { version?: string }): Promise<void> {
  const webhook = process.env.ALERTS_DISCORD_WEBHOOK_URL;
  if (!webhook || process.env.NODE_ENV !== "production") return;
  shared.falconAlerts ??= alerter({
    claim: async (what, times) => inTime((await import("./falcon/db")).claimAlert(what, times), PATIENCE),
    send: (text) => discord(webhook, text),
  });
  await shared.falconAlerts({ version: VERSION, ...trouble });
}

/**
 * Logs an error and tells it. Wait for it: Netlify stops a function as soon as it has answered. It never throws, and
 * gives null so that a page can go on without what failed. `where` is ours, never something that somebody typed.
 */
export async function report(where: string, error: unknown): Promise<null> {
  if (isWay(error)) return null;
  const kind = kindOf(error);
  const spot = spotOf((error as { stack?: unknown } | null)?.stack);
  console.error(`${where}: ${kind}${spot ? ` at ${spot}` : ""}`);
  await tell({ where, kind, spot });
  return null;
}
