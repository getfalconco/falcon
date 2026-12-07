/**
 * Development only: sets processed stories aside in the dev file store
 * (packages/engine/.cache/news-process) so they can be processed again,
 * e.g. after a prompt change. The old attempts are kept, renamed. It never
 * touches the database: production attempts are immutable.
 *
 *   node --import tsx scripts/news-process-reset.mts (from packages/engine: node --import tsx ../../apps/web/scripts/news-process-reset.mts) news:144392423 news:144392385
 */

import { defaultFileDir, resetFileStory } from "../lib/news/process/store.ts";

const ids = process.argv.slice(2).filter((a) => /^(news|filing):\d{1,20}$/.test(a));
if (!ids.length) {
  console.error("usage: node --import tsx scripts/news-process-reset.mts (from packages/engine: node --import tsx ../../apps/web/scripts/news-process-reset.mts) news:<id> [filing:<id> ...]");
  process.exit(1);
}
const dir = process.env.NEWS_PROCESS_DIR || defaultFileDir();
for (const id of ids) console.log(`${id}: ${resetFileStory(dir, id) ? "set aside" : "no attempts stored"} (${dir})`);
