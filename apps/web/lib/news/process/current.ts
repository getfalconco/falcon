/**
 * Which news_processing row a reader takes for a story. A story is processed
 * once, except for an explicit reprocess (store.ts PgProcessStore.reprocess,
 * migration 20261223): that inserts a newer attempt and the older done one
 * stays as history. Readers take the newest done attempt of each story.
 */

/** SQL condition: `alias` is the newest done attempt of its story (no later attempt of the same story is done). */
export const NEWEST_DONE = (alias: string) =>
  `not exists (select 1 from public.news_processing newer where newer.story_id = ${alias}.story_id and newer.status = 'done' and newer.attempt > ${alias}.attempt)`;

/** SQL expression: when the story was first processed (its first done attempt), so a reprocess keeps the story where it first landed in time windows. */
export const FIRST_FINISHED = (alias: string) =>
  `coalesce((select min(earliest.finished_at) from public.news_processing earliest where earliest.story_id = ${alias}.story_id and earliest.status = 'done'), ${alias}.finished_at)`;

