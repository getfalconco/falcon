-- Approved by the owner on 2026-12-22. Idempotent (if not exists / or
-- replace), because packages/engine/scripts/migrate.ts reruns every file.
--
-- Kestrel: the six-month, pre-registered live experiment (four arms: S&P 500,
-- single LLM, Falcon workflow, 20-day momentum; several paper portfolios per
-- arm; weekly decisions; daily NAV) and its operations panel at
-- /admin/kestrel (apps/web/app/admin/(panel)/kestrel, reader
-- apps/web/lib/kestrel/db.ts). Rationale: research/kestrel-ops/EXISTING.md.
--
-- Tables
--   kestrel_experiment      one row, written once at the start: dates, budget,
--                           model id, prompt hashes, config and its hash, the
--                           pre-registration path, commit and file hash
--   kestrel_portfolios      the paper portfolios, per arm
--   kestrel_runs            every job run (weekly_decision, daily_nav), per arm
--   kestrel_decisions       one row per portfolio per weekly decision: the
--                           input snapshot and its asOf, raw output,
--                           validation, target weights, fallback
--   kestrel_trades          paper fills (book of record)
--   kestrel_nav             daily NAV per portfolio
--   kestrel_costs           model usage and dollars per call
--   kestrel_freeze_checks   the daily freeze check: committed vs running
--   kestrel_deviations      the deviation log
--   kestrel_status_events   pause and resume, each tied to its deviation entry
--   kestrel_alerts          alert keys already sent (dedupe)
--   kestrel_positions       VIEW: positions rebuilt from trades (never stored)
--
-- Protection (enforced in the database, not only in the UI)
--   * A trigger refuses UPDATE and DELETE (row level) and TRUNCATE (statement
--     level) on every table except kestrel_runs, for every role, the table
--     owner included. Triggers cannot be skipped by grants; only a superuser
--     who drops the trigger or sets session_replication_role could.
--   * kestrel_runs: DELETE and TRUNCATE refused; UPDATE allowed only from
--     status 'running' (a job finishing its own run), and only for
--     finished_at, status, portfolios_processed, retries and error. A finished
--     run never changes again.
--   * The website's role kestrel_web gets SELECT only, plus EXECUTE on three
--     functions. It has no INSERT, UPDATE or DELETE grant on any Kestrel table.
--   * The jobs' role kestrel_engine gets INSERT on what the jobs write and the
--     column-level UPDATE above on kestrel_runs only.
--   * anon and authenticated get nothing; service_role gets SELECT only.
--
-- Writes from the panel (the only two actions), each one transaction:
--   kestrel_set_status(status, reason, author_id, author_email)
--       pause or resume; inserts the deviation entry (type 'pause') and the
--       status event together
--   kestrel_add_deviation(type, description, author_id, author_email)
--   kestrel_claim_alert(key, kind, message)  -> true once per key
--
-- After applying: set a password for kestrel_web and kestrel_engine
-- (ALTER ROLE ... LOGIN PASSWORD '...', done by hand, never committed), put
-- the panel's connection string in KESTREL_DATABASE_URL (Netlify env and
-- apps/web/.env.local), and the jobs' in their own env.
-- ============================================================================

begin;

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- roles
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'kestrel_web') then
    create role kestrel_web nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'kestrel_engine') then
    create role kestrel_engine nologin;
  end if;
end $$;

-- ---------------------------------------------------------------- tables
create table if not exists public.kestrel_experiment (
  id text primary key,
  start_date date not null,
  duration_days integer not null default 182 check (duration_days between 1 and 400),
  prereg_path text not null,
  prereg_commit text not null check (prereg_commit ~ '^[0-9a-f]{40}$'),
  prereg_sha256 text not null check (prereg_sha256 ~ '^[0-9a-f]{64}$'),
  model_id text not null,
  prompt_hashes jsonb not null,
  config jsonb not null,
  config_hash text not null check (config_hash ~ '^[0-9a-f]{64}$'),
  budget_usd numeric(12, 2) not null check (budget_usd > 0),
  arms text[] not null,
  portfolios_per_arm integer not null check (portfolios_per_arm between 1 and 50),
  created_at timestamptz not null default now()
);

create table if not exists public.kestrel_portfolios (
  id text primary key,
  experiment_id text not null references public.kestrel_experiment (id),
  arm text not null check (arm in ('sp500', 'single_llm', 'falcon', 'momentum20')),
  seq integer not null,
  label text not null,
  initial_capital numeric(14, 2) not null check (initial_capital > 0),
  created_at timestamptz not null default now(),
  unique (experiment_id, arm, seq)
);

create table if not exists public.kestrel_runs (
  id uuid primary key default gen_random_uuid(),
  experiment_id text not null references public.kestrel_experiment (id),
  job text not null check (job in ('weekly_decision', 'daily_nav')),
  arm text not null check (arm in ('sp500', 'single_llm', 'falcon', 'momentum20')),
  scheduled_for timestamptz not null,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  status text not null default 'running' check (status in ('running', 'ok', 'failed', 'partial')),
  portfolios_expected integer not null check (portfolios_expected >= 0),
  portfolios_processed integer not null default 0 check (portfolios_processed >= 0),
  retries integer not null default 0 check (retries >= 0),
  error text check (char_length(error) <= 4000),
  -- What the job ran with (the freeze check compares these with the pre-registration).
  model_id text,
  prompt_hashes jsonb,
  config_hash text,
  code_commit text,
  created_at timestamptz not null default now(),
  check ((status = 'running') = (finished_at is null))
);
create index if not exists kestrel_runs_slot_idx on public.kestrel_runs (job, arm, scheduled_for);
create index if not exists kestrel_runs_started_idx on public.kestrel_runs (started_at desc);

create table if not exists public.kestrel_decisions (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.kestrel_runs (id),
  portfolio_id text not null references public.kestrel_portfolios (id),
  arm text not null check (arm in ('sp500', 'single_llm', 'falcon', 'momentum20')),
  week_start date not null,
  as_of timestamptz not null,
  input_snapshot jsonb not null,
  input_sha256 text not null check (input_sha256 ~ '^[0-9a-f]{64}$'),
  raw_output text,
  validation jsonb not null,
  target_weights jsonb not null,
  fallback_fired boolean not null default false,
  fallback_reason text,
  model_id text,
  created_at timestamptz not null default now(),
  unique (portfolio_id, week_start, run_id),
  check (fallback_fired = (fallback_reason is not null))
);
create index if not exists kestrel_decisions_pick_idx on public.kestrel_decisions (arm, portfolio_id, week_start);

create table if not exists public.kestrel_trades (
  id uuid primary key default gen_random_uuid(),
  decision_id uuid not null references public.kestrel_decisions (id),
  portfolio_id text not null references public.kestrel_portfolios (id),
  at timestamptz not null,
  ticker text not null,
  side text not null check (side in ('buy', 'sell')),
  shares numeric(18, 6) not null check (shares > 0),
  price numeric(14, 4) not null check (price > 0),
  notional numeric(16, 2) not null,
  commission numeric(10, 2) not null default 0,
  quote_at timestamptz,
  quote_source text,
  created_at timestamptz not null default now()
);
create index if not exists kestrel_trades_decision_idx on public.kestrel_trades (decision_id);
create index if not exists kestrel_trades_portfolio_idx on public.kestrel_trades (portfolio_id, at);

create table if not exists public.kestrel_nav (
  portfolio_id text not null references public.kestrel_portfolios (id),
  day date not null,
  at timestamptz not null,
  nav numeric(16, 2) not null,
  cash numeric(16, 2) not null,
  positions jsonb not null,
  benchmark_close numeric(14, 4),
  run_id uuid references public.kestrel_runs (id),
  created_at timestamptz not null default now(),
  primary key (portfolio_id, day)
);

create table if not exists public.kestrel_costs (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.kestrel_runs (id),
  decision_id uuid references public.kestrel_decisions (id),
  arm text not null check (arm in ('sp500', 'single_llm', 'falcon', 'momentum20')),
  portfolio_id text references public.kestrel_portfolios (id),
  model_id text not null,
  at timestamptz not null default now(),
  input_tokens integer not null default 0 check (input_tokens >= 0),
  output_tokens integer not null default 0 check (output_tokens >= 0),
  cache_read_tokens integer not null default 0 check (cache_read_tokens >= 0),
  cache_write_tokens integer not null default 0 check (cache_write_tokens >= 0),
  cost_usd numeric(12, 6) not null check (cost_usd >= 0),
  created_at timestamptz not null default now()
);
create index if not exists kestrel_costs_run_idx on public.kestrel_costs (run_id);
create index if not exists kestrel_costs_at_idx on public.kestrel_costs (at);

create table if not exists public.kestrel_freeze_checks (
  id bigint generated always as identity primary key,
  day date not null,
  checked_at timestamptz not null default now(),
  committed jsonb not null,
  running jsonb not null,
  ok boolean not null,
  mismatches jsonb not null default '[]'::jsonb
);
create index if not exists kestrel_freeze_checks_day_idx on public.kestrel_freeze_checks (day);

create table if not exists public.kestrel_deviations (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  type text not null check (type in ('job_failure', 'data_outage', 'pause', 'manual_action', 'other')),
  description text not null check (char_length(btrim(description)) between 1 and 4000),
  author_id uuid,
  author_email text check (char_length(author_email) <= 320),
  run_id uuid references public.kestrel_runs (id)
);
create index if not exists kestrel_deviations_at_idx on public.kestrel_deviations (at);

create table if not exists public.kestrel_status_events (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  status text not null check (status in ('running', 'paused')),
  reason text not null check (char_length(btrim(reason)) between 1 and 2000),
  author_id uuid,
  author_email text check (char_length(author_email) <= 320),
  deviation_id bigint not null unique references public.kestrel_deviations (id)
);

create table if not exists public.kestrel_alerts (
  id bigint generated always as identity primary key,
  key text not null unique check (char_length(key) <= 300),
  kind text not null,
  message text not null,
  claimed_at timestamptz not null default now()
);

create or replace view public.kestrel_positions with (security_invoker = true) as
  select portfolio_id, ticker, sum(case side when 'buy' then shares else -shares end) as shares
  from public.kestrel_trades
  group by portfolio_id, ticker
  having sum(case side when 'buy' then shares else -shares end) <> 0;

-- ---------------------------------------------------------------- immutability
create or replace function public.kestrel_reject_change() returns trigger
  language plpgsql as $$
begin
  raise exception 'Kestrel: % on % is not allowed. Kestrel records are append-only; add a deviation entry instead.', tg_op, tg_table_name
    using errcode = 'insufficient_privilege';
end $$;

do $$
declare
  t text;
begin
  foreach t in array array[
    'kestrel_experiment', 'kestrel_portfolios', 'kestrel_decisions', 'kestrel_trades', 'kestrel_nav',
    'kestrel_costs', 'kestrel_freeze_checks', 'kestrel_deviations', 'kestrel_status_events', 'kestrel_alerts'
  ] loop
    execute format('create or replace trigger %I before update or delete on public.%I for each row execute function public.kestrel_reject_change()', t || '_no_change', t);
    execute format('create or replace trigger %I before truncate on public.%I for each statement execute function public.kestrel_reject_change()', t || '_no_truncate', t);
  end loop;
end $$;

-- kestrel_runs: a job may finish its own running run once; nothing else changes.
create or replace function public.kestrel_runs_guard() returns trigger
  language plpgsql as $$
begin
  if tg_op <> 'UPDATE' then
    raise exception 'Kestrel: % on kestrel_runs is not allowed.', tg_op using errcode = 'insufficient_privilege';
  end if;
  if old.status <> 'running' then
    raise exception 'Kestrel: run % is finished (%); past runs cannot change.', old.id, old.status using errcode = 'insufficient_privilege';
  end if;
  if (new.id, new.experiment_id, new.job, new.arm, new.scheduled_for, new.started_at, new.portfolios_expected,
      new.model_id, new.prompt_hashes, new.config_hash, new.code_commit, new.created_at)
     is distinct from
     (old.id, old.experiment_id, old.job, old.arm, old.scheduled_for, old.started_at, old.portfolios_expected,
      old.model_id, old.prompt_hashes, old.config_hash, old.code_commit, old.created_at) then
    raise exception 'Kestrel: only finished_at, status, portfolios_processed, retries and error of a running run may change.' using errcode = 'insufficient_privilege';
  end if;
  return new;
end $$;

create or replace trigger kestrel_runs_guard before update or delete on public.kestrel_runs
  for each row execute function public.kestrel_runs_guard();
create or replace trigger kestrel_runs_no_truncate before truncate on public.kestrel_runs
  for each statement execute function public.kestrel_reject_change();

-- ---------------------------------------------------------------- the panel's writes
create or replace function public.kestrel_set_status(p_status text, p_reason text, p_author_id uuid, p_author_email text)
  returns bigint
  language plpgsql
  security definer
  set search_path = public, pg_temp
as $$
declare
  v_current text;
  v_dev bigint;
begin
  if p_status not in ('running', 'paused') then
    raise exception 'Kestrel: unknown status %', p_status;
  end if;
  if p_reason is null or char_length(btrim(p_reason)) = 0 then
    raise exception 'Kestrel: a reason is required';
  end if;
  -- One status change at a time.
  perform pg_advisory_xact_lock(hashtext('kestrel_status'));
  select status into v_current from public.kestrel_status_events order by at desc, id desc limit 1;
  if coalesce(v_current, 'running') = p_status then
    raise exception 'Kestrel: the experiment is already %', p_status;
  end if;
  insert into public.kestrel_deviations (type, description, author_id, author_email)
    values ('pause', (case when p_status = 'paused' then 'Paused: ' else 'Resumed: ' end) || btrim(p_reason), p_author_id, p_author_email)
    returning id into v_dev;
  insert into public.kestrel_status_events (status, reason, author_id, author_email, deviation_id)
    values (p_status, btrim(p_reason), p_author_id, p_author_email, v_dev);
  return v_dev;
end $$;

create or replace function public.kestrel_add_deviation(p_type text, p_description text, p_author_id uuid, p_author_email text)
  returns bigint
  language plpgsql
  security definer
  set search_path = public, pg_temp
as $$
declare
  v_id bigint;
begin
  if p_type = 'pause' then
    raise exception 'Kestrel: pause entries are written by kestrel_set_status only';
  end if;
  insert into public.kestrel_deviations (type, description, author_id, author_email)
    values (p_type, btrim(p_description), p_author_id, p_author_email)
    returning id into v_id;
  return v_id;
end $$;

create or replace function public.kestrel_claim_alert(p_key text, p_kind text, p_message text)
  returns boolean
  language plpgsql
  security definer
  set search_path = public, pg_temp
as $$
declare
  v_id bigint;
begin
  insert into public.kestrel_alerts (key, kind, message) values (p_key, p_kind, p_message)
    on conflict (key) do nothing
    returning id into v_id;
  return v_id is not null;
end $$;

-- ---------------------------------------------------------------- grants
alter table public.kestrel_experiment enable row level security;
alter table public.kestrel_portfolios enable row level security;
alter table public.kestrel_runs enable row level security;
alter table public.kestrel_decisions enable row level security;
alter table public.kestrel_trades enable row level security;
alter table public.kestrel_nav enable row level security;
alter table public.kestrel_costs enable row level security;
alter table public.kestrel_freeze_checks enable row level security;
alter table public.kestrel_deviations enable row level security;
alter table public.kestrel_status_events enable row level security;
alter table public.kestrel_alerts enable row level security;

revoke all on public.kestrel_experiment, public.kestrel_portfolios, public.kestrel_runs, public.kestrel_decisions,
  public.kestrel_trades, public.kestrel_nav, public.kestrel_costs, public.kestrel_freeze_checks,
  public.kestrel_deviations, public.kestrel_status_events, public.kestrel_alerts, public.kestrel_positions
  from public, anon, authenticated, service_role, kestrel_web, kestrel_engine;

-- Read policies for the two Kestrel roles and service_role (RLS is on; no policy, no rows).
do $$
declare
  t text;
begin
  foreach t in array array[
    'kestrel_experiment', 'kestrel_portfolios', 'kestrel_runs', 'kestrel_decisions', 'kestrel_trades', 'kestrel_nav',
    'kestrel_costs', 'kestrel_freeze_checks', 'kestrel_deviations', 'kestrel_status_events', 'kestrel_alerts'
  ] loop
    execute format('drop policy if exists %I on public.%I', t || '_read', t);
    execute format('create policy %I on public.%I for select to kestrel_web, kestrel_engine, service_role using (true)', t || '_read', t);
  end loop;
end $$;
-- The jobs insert (RLS policies for insert).
do $$
declare
  t text;
begin
  foreach t in array array['kestrel_runs', 'kestrel_decisions', 'kestrel_trades', 'kestrel_nav', 'kestrel_costs', 'kestrel_freeze_checks', 'kestrel_deviations'] loop
    execute format('drop policy if exists %I on public.%I', t || '_engine_insert', t);
    execute format('create policy %I on public.%I for insert to kestrel_engine with check (true)', t || '_engine_insert', t);
  end loop;
end $$;
drop policy if exists kestrel_runs_engine_finish on public.kestrel_runs;
create policy kestrel_runs_engine_finish on public.kestrel_runs for update to kestrel_engine using (status = 'running') with check (true);

grant usage on schema public to kestrel_web, kestrel_engine;

-- The website: read only, plus the three functions.
grant select on public.kestrel_experiment, public.kestrel_portfolios, public.kestrel_runs, public.kestrel_decisions,
  public.kestrel_trades, public.kestrel_nav, public.kestrel_costs, public.kestrel_freeze_checks,
  public.kestrel_deviations, public.kestrel_status_events, public.kestrel_alerts, public.kestrel_positions
  to kestrel_web, kestrel_engine, service_role;

-- The jobs: insert what they produce; finish their own runs.
grant insert on public.kestrel_runs, public.kestrel_decisions, public.kestrel_trades, public.kestrel_nav,
  public.kestrel_costs, public.kestrel_freeze_checks, public.kestrel_deviations to kestrel_engine;
grant update (finished_at, status, portfolios_processed, retries, error) on public.kestrel_runs to kestrel_engine;

-- The panel reads the agents' data through its own asOf reader (apps/web/lib/kestrel/asof.ts) over DATABASE_URL, not as kestrel_web.

-- Functions run as their owner; only these roles may call them (Postgres grants EXECUTE to PUBLIC by default).
revoke all on function public.kestrel_set_status(text, text, uuid, text) from public, anon, authenticated;
revoke all on function public.kestrel_add_deviation(text, text, uuid, text) from public, anon, authenticated;
revoke all on function public.kestrel_claim_alert(text, text, text) from public, anon, authenticated;
revoke all on function public.kestrel_reject_change() from public, anon, authenticated;
revoke all on function public.kestrel_runs_guard() from public, anon, authenticated;
grant execute on function public.kestrel_set_status(text, text, uuid, text) to kestrel_web;
grant execute on function public.kestrel_add_deviation(text, text, uuid, text) to kestrel_web, kestrel_engine;
grant execute on function public.kestrel_claim_alert(text, text, text) to kestrel_web, kestrel_engine;

commit;

notify pgrst, 'reload schema';
