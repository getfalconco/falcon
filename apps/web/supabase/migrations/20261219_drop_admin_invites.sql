-- Drops public.admin_invites: the single-use invite links that granted an
-- internal role and waitlist approval. Invites went with the waitlist
-- (2026-12-13) and nothing reads the table any more; its indexes go with it.
-- The table was created by hand (the retired supabase/admin_invites.sql), never
-- by scripts/migrate.ts, so no registered file re-creates it.
drop table if exists public.admin_invites;
