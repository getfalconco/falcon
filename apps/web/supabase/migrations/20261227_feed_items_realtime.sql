-- The Today feed listens for its own new items (feed_items) through Supabase
-- Realtime instead of polling (apps/web/app/app/_components/today/TodayFeed.tsx,
-- apps/web/lib/office/README.md). Realtime only sends a row to a subscriber
-- whose RLS policy lets them read it (feed_items_read: the owner), so each
-- member hears only their own items.
--
-- Adds the table to the supabase_realtime publication; no row, column or
-- policy changes. Idempotent: registered in packages/engine/scripts/migrate.ts.
--
-- Rollback:
--   alter publication supabase_realtime drop table public.feed_items;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'feed_items') then
    alter publication supabase_realtime add table public.feed_items;
  end if;
end
$$;
