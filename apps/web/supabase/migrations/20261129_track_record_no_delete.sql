-- The track record's raw material is kept forever: public.options_daily (the
-- daily OPRA snapshots, earnings straddles and term structures the scoreboard
-- reads) and public.forecast_matchups (the scoreboard itself). A past
-- session's snapshot cannot be bought again cheaply, so no job may prune them.
--
-- These triggers refuse DELETE and TRUNCATE on both tables. Inserts and
-- updates (the engine's upserts, the matchup resolver) are unaffected.
-- A deliberate one-off cleanup (a bad test run, say) can still go through in
-- a transaction that opts in first:
--
--   begin;
--   set local falcon.allow_track_record_delete = 'on';
--   delete from public.options_daily where ...;
--   commit;
--
-- packages/engine/test/track-record-retention.test.ts also fails on any
-- delete or truncate of these tables in the code.
--
-- Additive and idempotent; applied by `pnpm --filter @falcon/engine run migrate`.
--
-- Rollback:
--   drop trigger if exists options_daily_no_delete on public.options_daily;
--   drop trigger if exists options_daily_no_truncate on public.options_daily;
--   drop trigger if exists forecast_matchups_no_delete on public.forecast_matchups;
--   drop trigger if exists forecast_matchups_no_truncate on public.forecast_matchups;
--   drop function if exists public.track_record_no_delete();

create or replace function public.track_record_no_delete() returns trigger
  language plpgsql as $$
begin
  if coalesce(current_setting('falcon.allow_track_record_delete', true), '') = 'on' then
    return case when tg_level = 'ROW' then old else null end;
  end if;
  raise exception '% is kept forever (track record): % refused. To remove rows on purpose, run "set local falcon.allow_track_record_delete = ''on''" in the same transaction first.', tg_table_name, tg_op;
end $$;

drop trigger if exists options_daily_no_delete on public.options_daily;
create trigger options_daily_no_delete
  before delete on public.options_daily
  for each row execute function public.track_record_no_delete();

drop trigger if exists options_daily_no_truncate on public.options_daily;
create trigger options_daily_no_truncate
  before truncate on public.options_daily
  for each statement execute function public.track_record_no_delete();

drop trigger if exists forecast_matchups_no_delete on public.forecast_matchups;
create trigger forecast_matchups_no_delete
  before delete on public.forecast_matchups
  for each row execute function public.track_record_no_delete();

drop trigger if exists forecast_matchups_no_truncate on public.forecast_matchups;
create trigger forecast_matchups_no_truncate
  before truncate on public.forecast_matchups
  for each statement execute function public.track_record_no_delete();
