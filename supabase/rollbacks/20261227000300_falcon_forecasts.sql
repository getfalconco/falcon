-- Undoes supabase/migrations/20261227000300_falcon_forecasts.sql. Deletes the locks, which cannot be made again with
-- their old times: copy falcon.locks and falcon.lock_results first.

begin;

drop table if exists falcon.lock_results, falcon.locks, falcon.option_snapshots;
drop function if exists falcon.chain_lock(), falcon.refuse_change(), falcon.verify_locks(), falcon.lock_hash(bigint, text, text, bigint, text, jsonb, timestamptz, text);

commit;
