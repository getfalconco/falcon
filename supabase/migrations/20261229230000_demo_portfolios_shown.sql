-- What the Portfolio page showed last: its trades with their days and results in percent, no prices. When corrected data
-- changes one of them, the page says what it was and what it is. Only words come of it: every number is counted anew from
-- demo_workflow_times. Adds one column and changes no row.
-- To undo: supabase/rollbacks/20261229230000_demo_portfolios_shown.sql

begin;

alter table public.demo_portfolios add column shown jsonb check (jsonb_typeof(shown) = 'object' and octet_length(shown::text) <= 204800);

-- The policies of the table hold for it as well: everybody only in their own row.
grant insert (shown), update (shown) on table public.demo_portfolios to authenticated;

commit;
