-- Undoes supabase/migrations/20261230130000_falcon_projections.sql. Deletes the projections and what came of them, which
-- cannot be made again with their old times: copy falcon.projections and falcon.projection_results first. The weekly
-- locks stay in falcon.locks, where nothing can be deleted without breaking the chain; without their rows they only say
-- that there was a week. Nothing else that was there before is touched.

begin;

drop function if exists falcon.projection_record(), falcon.verify_projections(), falcon.lock_projections(date, jsonb, jsonb), falcon.projection_key(date), falcon.projection_now();
drop table if exists falcon.projection_runs;
drop table if exists falcon.projection_results;
drop function if exists falcon.projection_text(falcon.projections);
drop table if exists falcon.projections;

commit;
