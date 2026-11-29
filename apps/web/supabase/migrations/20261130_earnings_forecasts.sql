-- Falcon v2's earnings forecasts, locked: the number the ticker page's
-- earnings card shows (apps/web/lib/earnings-move.ts), written by the daily
-- options job (packages/engine/src/forecast/earnings-lock-store.ts, run from
-- the options-daily CLI after the snapshot) and scored once the reaction
-- session has closed. The math is packages/engine/src/forecast/
-- earnings-lock.ts computeFalconV2, the same function the card calls.
--
-- One row per model, ticker and report date, scored = true: written only
-- when the session processed is the release's lock session (the last session
-- before the earliest reaction session: AMC on D locks on D, BMO on D on the
-- session before D) and only from that session's stored Databento straddle
-- at 15:45 New York (12:45 on early-close days;
-- options_daily.metrics.earnings_straddle_daily, else earnings_straddle),
-- exactly as in the backtest. Any other session writes nothing, whenever the
-- job runs.
--
-- written_before_reaction: the row was inserted before the reaction session
-- opened. Databento publishes a session's quotes only after its close, so a
-- row is written in the evening; every input is from the snapshot or before
-- (closes to the session before, reactions before the snapshot, the
-- committed params file). A catch-up run after the reaction opened still
-- writes the row, flagged false, and falcon_scoreboard leaves it out.
--
-- Units: fractions of spot (0.05 = 5%). Realized: close(reaction session) /
-- close(session before) - 1 from prices_daily raw closes (the backtest's
-- window: AMC report day close to next close, BMO prior close to report day
-- close); abnormal: minus the sector ETF's return over the same closes (SPY
-- without a sector). Errors: |forecast - |realized||.
--
-- Immutable: rows are inserted with `on conflict (key) do nothing`; the
-- trigger below refuses any update of a creation column, and allows the
-- outcome columns to be filled exactly once (while resolved_at is null).
-- Delete and truncate are refused (track_record_no_delete, migration
-- 20261129_track_record_no_delete.sql). A deliberate one-off fix goes through
-- in a transaction that opts in first:
--
--   begin;
--   set local falcon.allow_track_record_delete = 'on';   -- delete / truncate
--   set local falcon.allow_forecast_rewrite = 'on';      -- update
--   ...
--   commit;
--
-- Internal research data: RLS on, no policies, nothing granted to anon or
-- authenticated; falcon_scoreboard reads it with the service role.
-- Additive and idempotent; applied by `pnpm --filter @falcon/engine run migrate`
-- (the options-daily workflow runs it before every run).
--
-- Rollback:
--   drop table if exists public.earnings_forecasts;
--   drop function if exists public.earnings_forecasts_immutable();

create table if not exists public.earnings_forecasts (
  key text primary key,
  event_key text not null,
  model text not null,
  model_version text not null,
  lock_version text not null,
  params_as_of date not null,
  params_fit_month text not null,
  params_generated timestamptz,
  params_sha256 text,
  params jsonb not null,

  ticker text not null,
  report_date date not null,
  report_time text not null check (report_time in ('before_open', 'during', 'after_close', 'unknown')),
  react_earliest date not null,
  react_latest date not null,
  snapshot_session date not null,
  as_of timestamptz not null,
  scored boolean not null,
  written_at timestamptz not null,
  written_before_reaction boolean not null,
  recorded_at timestamptz not null default now(),

  -- The forecast and the market's numbers (fractions).
  forecast double precision not null,
  lo80 double precision not null,
  hi80 double precision not null,
  lo50 double precision not null,
  hi50 double precision not null,
  event_implied double precision not null,
  straddle_raw double precision not null,
  naive double precision not null,

  -- Every input.
  expiry date not null,
  strike double precision not null,
  call_mid double precision not null,
  put_mid double precision not null,
  spot double precision not null,
  t1 int not null,
  v1 double precision not null,
  s2 double precision not null,
  s2_returns int not null,
  e2 double precision not null,
  fallback boolean not null,
  naive_n int not null,
  naive_moves jsonb not null,
  c double precision not null,
  w double precision not null,
  q_lo double precision not null,
  q_hi double precision not null,
  q_lo50 double precision not null,
  q_hi50 double precision not null,
  n_fit int not null,
  n_resid int not null,
  straddle jsonb not null,

  -- The outcome (null until the reaction session has closed and is stored).
  react_day date,
  base_day date,
  status text,
  realized_raw double precision,
  realized_abs double precision,
  benchmark text,
  benchmark_return double precision,
  realized_abn double precision,
  abn_abs double precision,
  price_source text,
  err_v2 double precision,
  err_implied double precision,
  err_naive double precision,
  err_straddle double precision,
  in50 boolean,
  in80 boolean,
  resolve_version text,
  resolved_at timestamptz,

  unique (model, ticker, report_date, snapshot_session)
);

-- One scored row per release and model, and one row of any kind.
create unique index if not exists earnings_forecasts_scored_uniq on public.earnings_forecasts (model, ticker, report_date) where scored;
create unique index if not exists earnings_forecasts_release_uniq on public.earnings_forecasts (model, ticker, report_date);
create index if not exists earnings_forecasts_open_idx on public.earnings_forecasts (react_latest) where resolved_at is null;
create index if not exists earnings_forecasts_ticker_idx on public.earnings_forecasts (ticker, report_date desc);

alter table public.earnings_forecasts enable row level security;
revoke all on table public.earnings_forecasts from anon, authenticated;

comment on table public.earnings_forecasts is
  'Falcon v2 earnings forecasts as the ticker page card shows them, locked once per release from the 15:45 snapshot of the session before the reaction and scored after the reaction. Insert-only (packages/engine forecast/earnings-lock-store.ts). Internal.';

-- Creation columns are frozen; the outcome is written once.
create or replace function public.earnings_forecasts_immutable() returns trigger
  language plpgsql as $$
declare
  outcome text[] := array['react_day', 'base_day', 'status', 'realized_raw', 'realized_abs', 'benchmark', 'benchmark_return',
    'realized_abn', 'abn_abs', 'price_source', 'err_v2', 'err_implied', 'err_naive', 'err_straddle', 'in50', 'in80',
    'resolve_version', 'resolved_at'];
begin
  if coalesce(current_setting('falcon.allow_forecast_rewrite', true), '') = 'on' then
    return new;
  end if;
  if old.resolved_at is not null then
    raise exception 'earnings_forecasts row % is resolved and cannot change (track record). To change it on purpose, run "set local falcon.allow_forecast_rewrite = ''on''" in the same transaction first.', old.key;
  end if;
  if (to_jsonb(new) - outcome) is distinct from (to_jsonb(old) - outcome) then
    raise exception 'earnings_forecasts row % is locked: only its outcome can be filled (track record).', old.key;
  end if;
  return new;
end $$;

drop trigger if exists earnings_forecasts_immutable on public.earnings_forecasts;
create trigger earnings_forecasts_immutable
  before update on public.earnings_forecasts
  for each row execute function public.earnings_forecasts_immutable();

drop trigger if exists earnings_forecasts_no_delete on public.earnings_forecasts;
create trigger earnings_forecasts_no_delete
  before delete on public.earnings_forecasts
  for each row execute function public.track_record_no_delete();

drop trigger if exists earnings_forecasts_no_truncate on public.earnings_forecasts;
create trigger earnings_forecasts_no_truncate
  before truncate on public.earnings_forecasts
  for each statement execute function public.track_record_no_delete();
