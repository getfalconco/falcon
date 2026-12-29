-- Undoes supabase/migrations/20261230130000_falcon_projections.sql. Deletes the projections and what came of them, which
-- cannot be made again with their old times: copy falcon.projections and falcon.projection_results first. The weekly
-- locks stay in falcon.locks, where nothing can be deleted without breaking the chain; without their rows they only say
-- that there was a week. The job's runs go: the check on the job names would refuse them.

begin;

drop function if exists falcon.projection_record(), falcon.verify_projections(), falcon.lock_projections(text, text, date, jsonb, jsonb), falcon.projection_key(text, text, date), falcon.projection_now();
drop table if exists falcon.projection_results;
drop function if exists falcon.projection_text(falcon.projections);
drop table if exists falcon.projections;
delete from falcon.runs where job = 'projection';
alter table falcon.runs drop constraint runs_job_check;
alter table falcon.runs add constraint runs_job_check check (job in ('companies', 'events', 'prices', 'options', 'results', 'pack', 'import', 'backfill'));

commit;
