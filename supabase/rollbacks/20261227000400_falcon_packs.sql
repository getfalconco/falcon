-- Undoes supabase/migrations/20261227000400_falcon_packs.sql. Pages keep the last pack they fetched. The runs of the pack
-- job go too: the check on the job names would refuse them.

begin;

drop table if exists falcon.packs;
delete from falcon.runs where job = 'pack';
alter table falcon.runs drop constraint runs_job_check;
alter table falcon.runs add constraint runs_job_check check (job in ('companies', 'events', 'prices', 'options', 'results', 'import', 'backfill'));

commit;
