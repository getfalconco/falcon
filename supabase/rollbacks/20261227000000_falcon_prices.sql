-- Undoes supabase/migrations/20261227000000_falcon_prices.sql, and with it everything else in the falcon schema: every
-- price and run, and the locks, which cannot be made again with their old times. Copy falcon.locks and
-- falcon.lock_results first if they exist. The old tables in `public` are not touched.
-- Kept outside migrations/ on purpose, like the other rollbacks.

begin;

drop schema if exists falcon cascade;
drop role if exists falcon_jobs;
drop role if exists falcon_reader;

commit;
