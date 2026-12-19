/**
 * The admin trigger from a terminal (the same work as POST
 * /api/admin/office/notes): runs one member's morning note, one story's
 * alert or one document's thesis checks now, while OFFICE_SCHEDULES is off
 * and there is no worker. Prints the outcome and the dollars spent (from
 * office_jobs and office_runs); never prints member data beyond the note
 * it wrote for that member.
 *
 *   cd apps/web
 *   node_modules/.bin/tsx --env-file=.env.local scripts/office-notes.ts morning --user <member id> [--now]
 *   node_modules/.bin/tsx --env-file=.env.local scripts/office-notes.ts alert --story news:123
 *   node_modules/.bin/tsx --env-file=.env.local scripts/office-notes.ts thesis --doc od_20261219_ab12cd34ef
 *   node_modules/.bin/tsx --env-file=.env.local scripts/office-notes.ts drain
 *
 * --now posts the note at once instead of at the member's morning time.
 */

import { enqueueStoryAlert } from "../../../packages/engine/src/office/handlers/alert.ts";
import { enqueueMorningNote } from "../../../packages/engine/src/office/handlers/morning.ts";
import { enqueueThesisChecks } from "../../../packages/engine/src/office/handlers/thesis.ts";
import { officeConfig, openOfficeDb, readDoc, type Job } from "../../../packages/engine/src/office/index.ts";
import { drainQueues, driveJob, installMorningSource } from "../lib/office/notes-server.ts";

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] ?? "" : null;
};

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set (run with --env-file=.env.local)");
  const db = openOfficeDb(url, 3);
  const config = officeConfig(process.env);
  installMorningSource(db);
  const cmd = process.argv[2];
  const costOf = async (jobs: (Job | null)[]) => {
    const ids = jobs.flatMap((j) => (j ? [j.id] : []));
    const r = await db.query<{ usd: number }>("select coalesce(sum(cost_usd), 0)::float8 as usd from public.office_runs where job_id = any($1::uuid[])", [ids]);
    return r.rows[0]?.usd ?? 0;
  };
  try {
    if (cmd === "morning") {
      const userId = arg("user");
      if (!userId || !/^[0-9a-f-]{36}$/i.test(userId)) throw new Error("--user <member id>");
      const e = await enqueueMorningNote(db, userId, config, { source: "user", deliverNow: process.argv.includes("--now") });
      if (e.outcome === "refused") throw new Error(`refused: ${e.reason}`);
      const r = await driveJob(db, e.job.id, 90_000);
      console.log(JSON.stringify({ enqueue: e.outcome, job: r.job?.state, error: r.job?.error ?? null, steps: r.outcomes, costUsd: Number((await costOf([r.job])).toFixed(6)) }));
      if (r.job?.resultDocId) {
        const d = await readDoc(db, r.job.resultDocId, { userId: null, system: true }, 0);
        const item = await db.query<{ show_at: string; body: string; data: unknown }>("select show_at::text, body, data from public.feed_items where doc_id = $1", [r.job.resultDocId]);
        console.log(`\n${d?.doc.title} (${d?.doc.status}, facts ${d?.doc.facts.length})\nshow_at ${item.rows[0]?.show_at}\n\n${item.rows[0]?.body ?? ""}`);
      }
    } else if (cmd === "alert") {
      const story = arg("story");
      if (!story) throw new Error("--story <story id>");
      const e = await enqueueStoryAlert(db, story, config);
      if (e.outcome === "skipped" || e.outcome === "refused") return console.log(JSON.stringify(e.outcome === "skipped" ? e : { outcome: e.outcome, reason: e.reason }));
      const r = await driveJob(db, e.job.id, 90_000);
      console.log(JSON.stringify({ enqueue: e.outcome, job: r.job?.state, error: r.job?.error ?? null, members: r.children.length, children: r.children.map((c) => c.state), costUsd: Number((await costOf([r.job, ...r.children])).toFixed(6)) }));
    } else if (cmd === "thesis") {
      const docId = arg("doc");
      if (!docId) throw new Error("--doc <document id>");
      const d = await readDoc(db, docId, { userId: null, system: true }, 0);
      if (!d) throw new Error("no such document");
      console.log(JSON.stringify(await enqueueThesisChecks(db, d.doc, config)));
      console.log(JSON.stringify(await drainQueues(db, ["thesis", "alert"], 90_000)));
    } else if (cmd === "drain") {
      console.log(JSON.stringify(await drainQueues(db, ["thesis", "alert", "morning"], 90_000)));
    } else {
      throw new Error("usage: office-notes.ts morning --user <id> [--now] | alert --story <id> | thesis --doc <id> | drain");
    }
  } finally {
    await db.end();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message.replace(/postgres(ql)?:\/\/\S+/g, "postgres://***") : err);
  process.exit(1);
});
