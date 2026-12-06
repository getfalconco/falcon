import { createNewsPool } from "../../lib/news/store.ts";
import { processAttempt } from "../../lib/news/process/run.ts";
import { PgProcessStore, processTablesExist } from "../../lib/news/process/store.ts";

/**
 * Netlify background function (the "-background" name: Netlify answers the
 * caller 202 at once and lets this run for up to 15 minutes): runs one
 * claimed news-processing attempt (lib/news/process/run.ts).
 *
 *   POST /.netlify/functions/news-process-background { id }
 *
 * Called by POST /api/news/process right after it claims a story (and again
 * by a poll when an attempt stays pending). It only runs an attempt that is
 * still pending, moving it to running in one atomic update, so a repeated or
 * stray call does nothing; the result or the error is stored on the row.
 * Never throws (a thrown error would make Netlify retry the call).
 *
 * Cost: Netlify bills wall time at 1024 MB, 10 credits per GB-hour; a run
 * takes about 40 to 90 seconds, about 0.1 to 0.25 credits.
 * Needs DATABASE_URL and ANTHROPIC_API_KEY.
 */

export default async (req: Request): Promise<void> => {
  let id = "";
  try {
    const body = (await req.json()) as { id?: unknown };
    id = typeof body.id === "string" || typeof body.id === "number" ? String(body.id) : "";
  } catch {
    id = "";
  }
  if (!/^\d{1,18}$/.test(id)) {
    console.log("[news-process] no attempt id");
    return;
  }
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error("[news-process] DATABASE_URL is not set");
    return;
  }
  const pool = createNewsPool(url, 3);
  try {
    if (!(await processTablesExist(pool))) {
      console.error("[news-process] the news_processing table is missing");
      return;
    }
    const outcome = await processAttempt(new PgProcessStore(pool), id, { pool, log: (l) => console.log(l) });
    console.log(`[news-process] attempt ${id}: ${outcome}`);
  } catch (err) {
    console.error(`[news-process] attempt ${id}: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    await pool.end().catch(() => undefined);
  }
};
