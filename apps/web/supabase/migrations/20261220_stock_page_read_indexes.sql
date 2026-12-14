-- Indexes for the stock page's reads (research/overnight/2026-12-14-task7.md).
-- NOT APPLIED and not registered in packages/engine/scripts/migrate.ts: needs
-- approval first. Read-side only; no data changes. On a busy table, run each
-- statement by hand as CREATE INDEX CONCURRENTLY (outside a transaction).
--
-- 1. GET /api/stock/[symbol]/link-stats filters news_processing on
--    result->'story'->>'primary' with status 'done', newest finished first.
--    Today that is a sequential scan that detoasts every row's result
--    (~84 ms of execution at 1,613 rows / 17 MB, and it grows with the table).
create index if not exists news_processing_primary_done_idx
  on public.news_processing ((result -> 'story' ->> 'primary'), finished_at desc)
  where status = 'done';

-- 2. The News list's classifiedStories (lib/stock/news-server.ts) reads the
--    ticker's own stories of the last 30 days by primary_ticker; there is no
--    index on it, so news_stories is scanned in full.
create index if not exists news_stories_primary_ticker_idx
  on public.news_stories (primary_ticker, published_at desc)
  where kind = 'news';

-- 3. ... and the classifications that name the ticker
--    (affected @> [{"ticker": ...}]), today a full scan of
--    news_classifications. Together with 2, ~86 ms of execution for NVDA.
create index if not exists news_classifications_affected_idx
  on public.news_classifications using gin (affected jsonb_path_ops);
