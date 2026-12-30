-- The private Storage bucket for the Workflows page's data and for what its next build needs. No policy is added, so only
-- the service key, which the jobs hold on the server, can list, read or write it.
-- To undo: supabase/rollbacks/20261227000500_workflow_packs_bucket.sql

insert into storage.buckets (id, name, public) values ('workflow-packs', 'workflow-packs', false);
