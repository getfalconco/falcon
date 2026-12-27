-- The private Storage bucket for every raw file paid for at Databento. No policy is added, so only the service key,
-- which the jobs hold on the server, can read or write it.
-- To undo: supabase/rollbacks/20261227000100_databento_raw_bucket.sql

insert into storage.buckets (id, name, public) values ('databento-raw', 'databento-raw', false);
