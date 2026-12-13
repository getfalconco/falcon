-- Audit log of what admins do to members' data from the admin's Database >
-- Users page (app/admin/(panel)/users).
--
-- action:
--   view_portfolio      "View portfolio": POST /api/admin/users/portfolio
--                       writes the row in the same request and BEFORE it
--                       reads the holdings (lib/admin/users/server.ts
--                       viewPortfolio); target_email stays null
--   delete_user         "Delete user": DELETE /api/admin/users/[id] writes the
--                       row BEFORE anything is deleted (lib/admin/users/delete.ts),
--                       with target_email = the account's email at that time,
--                       so the log still says who was deleted
--   delete_user_failed  the deletion after a delete_user row failed
-- When the insert fails, or while this table is missing, nothing is shown
-- and nothing is deleted. The Users page lists the rows newest first
-- (GET /api/admin/users/audit).
--
-- admin_email is the signed-in admin's email from the admin session cookie
-- (on ADMIN_EMAILS); admins have no other id. target_user_id has no foreign
-- key to auth.users on purpose: the trail outlives a deleted account.
--
-- Service role only: RLS on with no policies, and no grants to anon or
-- authenticated. The app writes it over DATABASE_URL (table owner).
--
-- Idempotent; applied by packages/engine/scripts/migrate.ts.

create table if not exists public.admin_audit_log (
  id bigint generated always as identity primary key,
  admin_email text not null check (char_length(admin_email) between 3 and 320),
  action text not null check (action in ('view_portfolio', 'delete_user', 'delete_user_failed')),
  target_user_id uuid not null,
  target_email text check (char_length(target_email) <= 320),
  created_at timestamptz not null default now()
);

create index if not exists admin_audit_log_created_at_idx on public.admin_audit_log (created_at desc);
create index if not exists admin_audit_log_target_idx on public.admin_audit_log (target_user_id, action);

alter table public.admin_audit_log enable row level security;
revoke all on table public.admin_audit_log from public, anon, authenticated;
grant all on table public.admin_audit_log to service_role;

notify pgrst, 'reload schema';
