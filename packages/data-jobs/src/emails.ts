/**
 * What Falcon tells by email (EMAILS.md): a run of every quarter hour, and what is deleted once a day. The work is done by
 * the web app's own files, so that the emails count as the pages do. They are loaded when they are needed and not
 * imported: this package has no types of them, and a mistake there stops no other job. The image has a copy (Dockerfile).
 */

import type { Send } from "./alerts.ts";
import { newYork } from "./calendar.ts";
import type { Db } from "./db.ts";

/** As apps/web/lib/emails/run.ts has them. `pack` and `sender` are for tests. */
type Ran = { noted: number; sent: number; left: number; failed: string[] };
type Run = { runEmails: (o: { query: Db["query"]; env: NodeJS.ProcessEnv; now: number; log: (line: string) => void; pack?: () => Promise<unknown>; sender?: unknown }) => Promise<Ran | null> };
export const WEB = new URL("../../../apps/web/", import.meta.url);

type Deps = { db: Db; send: Send; log: (line: string) => void; nowMs?: number; env?: NodeJS.ProcessEnv; pack?: () => Promise<unknown>; sender?: unknown };

/** What failed is told in the first run after 9 in New York, as nothing keeps what was said. The log has all of it. */
const TELL = [9 * 60, 9 * 60 + 15];

/** Never throws. Neither a person nor an address is in a message. */
async function telling(d: Omit<Deps, "pack">, what: string, work: () => Promise<string[]>): Promise<void> {
  const failed = await work().catch((err) => [err instanceof Error ? err.message.replace(/\S+@\S+/g, "<address>").slice(0, 200) : "unknown"]);
  if (!failed.length) return;
  d.log(`emails: ${what}: ${failed.join("; ")}`);
  const { minute } = newYork(d.nowMs ?? Date.now());
  if (minute >= TELL[0]! && minute < TELL[1]!) await d.send(`Falcon emails: ${what}. ${[...new Set(failed)].join("; ").slice(0, 500)}`).catch(() => d.log("emails: Discord could not be told"));
}

/** Notes and sends what is due. Without its settings and tables it does nothing. */
export async function emailsJob(d: Deps): Promise<void> {
  const env = d.env ?? process.env;
  // Nothing of the web app is loaded for nothing.
  if (!d.sender && !env.MAIL_FOLDER && !(env.RESEND_API_KEY && env.MAIL_FROM)) return;
  await telling(d, "something went wrong", async () => {
    const { runEmails } = (await import(new URL("lib/emails/run.ts", WEB).href)) as Run;
    const ran = await runEmails({ query: d.db.query, env, now: d.nowMs ?? Date.now(), log: d.log, ...(d.pack && { pack: d.pack }), ...(d.sender ? { sender: d.sender } : {}) });
    if (ran && (ran.noted || ran.sent || ran.left)) d.log(`emails: ${ran.noted} things noted, ${ran.sent} mails sent${ran.left ? `, ${ran.left} left` : ""}`);
    return ran?.failed ?? [];
  });
}

/** What was told more than 14 days ago is deleted. A database without the tables has nothing to delete. */
export async function deleteOldEmails(d: Pick<Deps, "db" | "send" | "log" | "nowMs">): Promise<void> {
  await telling(d, "what was told more than 14 days ago could not be deleted", async () => {
    if (!(await d.db.query(`select to_regprocedure('falcon.delete_old_emails()') is not null as there`))[0]!.there) return [];
    const gone = (await d.db.query(`select falcon.delete_old_emails() as n`))[0]!.n as number;
    if (gone) d.log(`emails: ${gone} notes older than 14 days deleted`);
    return [];
  });
}
