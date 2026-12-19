-- One screenshot account per broker account: the account id check allows
-- 'screenshot-' + the broker's key (+ the account's last 4, + a number when
-- needed) beside the plain 'screenshot', e.g. 'screenshot-wio',
-- 'screenshot-wio-1234', 'screenshot-2'. Which account a screenshot goes to:
-- apps/web/lib/portfolio-holdings.ts screenshotPlacement.
--
-- Only the check changes: no row is touched, and every id allowed before is
-- still allowed ('screenshot', 'csv', 'paper', 'b_' + 24 hex).
--
-- Rollback (run by hand if needed; fails while a 'screenshot-...' row exists):
--   alter table public.portfolio_accounts drop constraint if exists portfolio_accounts_id_check;
--   alter table public.portfolio_accounts add constraint portfolio_accounts_id_check
--     check (id ~ '^(screenshot|csv|paper|b_[0-9a-f]{24})$');
--   notify pgrst, 'reload schema';

alter table public.portfolio_accounts drop constraint if exists portfolio_accounts_id_check;
alter table public.portfolio_accounts add constraint portfolio_accounts_id_check
  check (id ~ '^(screenshot(-[a-z0-9]{1,24}){0,3}|csv|paper|b_[0-9a-f]{24})$');

notify pgrst, 'reload schema';
