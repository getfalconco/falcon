-- News processing: an explicit reprocess of a story already processed
-- (apps/web/lib/news/process/store.ts PgProcessStore.reprocess, engine CLI
-- `news-process-auto -- reprocess --story <id>`; admin only, never the auto
-- job, the batch step or a member's open).
--
-- A story is still processed once by every normal path: the claim inserts
-- with ON CONFLICT DO NOTHING against news_processing_live_story_idx, which
-- now leaves out reprocess attempts but still holds the story's original
-- attempt. A reprocess inserts a new attempt (attempt + 1) whose
-- `supersedes` names the newest done attempt of the same story; at most one
-- live (pending, running or done) attempt may supersede a given attempt, so
-- two reprocess runs of one story cannot start together. The superseded row
-- is never changed (the guard still refuses any edit of a done row), it
-- stays with its claims and links as history. Readers take the newest done
-- attempt per story (lib/news/process/current.ts NEWEST_DONE).
--
-- Additive: one nullable column, the live index rebuilt under the same name
-- with one more condition, one new partial unique index, and the guard
-- function made to keep `supersedes` unchanged too. No row is rewritten.
-- Idempotent; registered in packages/engine/scripts/migrate.ts.
--
-- Rollback (by hand; only while no story has two live attempts):
--   drop index if exists public.news_processing_supersedes_live_idx;
--   drop index if exists public.news_processing_live_story_idx;
--   create unique index news_processing_live_story_idx on public.news_processing (story_id) where status <> 'failed';
--   alter table public.news_processing drop column if exists supersedes;

alter table public.news_processing add column if not exists supersedes bigint references public.news_processing (id);

comment on column public.news_processing.supersedes is
  'A reprocess attempt: the done attempt of the same story it replaces for readers (newest done attempt per story wins). Null for every normal attempt.';

drop index if exists public.news_processing_live_story_idx;
create unique index news_processing_live_story_idx on public.news_processing (story_id) where status <> 'failed' and supersedes is null;

create unique index if not exists news_processing_supersedes_live_idx on public.news_processing (supersedes) where status <> 'failed' and supersedes is not null;

create or replace function public.news_processing_guard() returns trigger
  language plpgsql as $$
begin
  if new.story_id is distinct from old.story_id or new.attempt is distinct from old.attempt
     or new.source_key is distinct from old.source_key or new.created_at is distinct from old.created_at
     or new.trigger is distinct from old.trigger or new.supersedes is distinct from old.supersedes then
    raise exception 'news_processing: story_id, attempt, source_key, trigger, supersedes and created_at never change';
  end if;
  if old.status = 'pending' and new.status in ('running', 'failed') then return new; end if;
  if old.status = 'running' and new.status in ('done', 'failed') then return new; end if;
  raise exception 'news_processing is immutable once processed: % -> % refused (a failed attempt is retried as a new row)', old.status, new.status;
end $$;
