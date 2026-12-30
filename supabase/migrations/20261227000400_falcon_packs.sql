-- The Workflows page's data, made anew after every trading day: one row per pack, with a link to each of its files in
-- the private bucket of 20261227000500_workflow_packs_bucket.sql.
--
-- The page's server has no key to the bucket: it reads the links here with the read-only role it already has. A link
-- opens one file and runs out after 30 days. The price licence allows no copy outside the server, so nobody else may
-- see this table.
-- To undo: supabase/rollbacks/20261227000400_falcon_packs.sql

begin;

create table falcon.packs (
  -- When it was built. The newest one counts.
  built timestamptz primary key,
  -- The last session with prices in it.
  last_day date not null,
  -- {"events": "2026-12-28", "insider": null, ...}: per kind the last day that is whole, null when it has no file.
  through jsonb not null check (jsonb_typeof(through) = 'object'),
  -- Where the files are in the bucket.
  folder text not null,
  -- [{"name", "url", "sha256", "bytes"}], sha256 and bytes of the unpacked file.
  files jsonb not null check (jsonb_typeof(files) = 'array')
);

alter table falcon.runs drop constraint runs_job_check;
alter table falcon.runs add constraint runs_job_check check (job in ('companies', 'events', 'prices', 'options', 'results', 'pack', 'import', 'backfill'));

alter table falcon.packs enable row level security;
revoke all on falcon.packs from public, anon, authenticated, service_role;
grant select on falcon.packs to falcon_reader, falcon_jobs;
grant insert, delete on falcon.packs to falcon_jobs;
create policy read on falcon.packs for select to falcon_jobs, falcon_reader using (true);
create policy add on falcon.packs for insert to falcon_jobs with check (true);
create policy remove on falcon.packs for delete to falcon_jobs using (true);

commit;
