-- Falcon's data foundation, first part: companies, prices, runs and Databento's monthly limit.
-- Their own schema, because the old site still uses ninety-odd tables in `public`: no name can clash, one drop undoes
-- it, and Supabase's web API does not serve a schema that is not listed in its settings. Nothing in `public` is read
-- or changed.
-- To undo: supabase/rollbacks/20261227000000_falcon_prices.sql

begin;

create schema falcon;
revoke all on schema falcon from public;

-- Two roles that can touch this schema and nothing else. They cannot sign in until somebody gives them a password
-- (alter role falcon_jobs login password '...'), which is a separate step on purpose: no password belongs in a file.
create role falcon_jobs nologin noinherit;
create role falcon_reader nologin noinherit;
alter role falcon_reader set statement_timeout = '8s';
alter role falcon_reader set default_transaction_read_only = on;
grant usage on schema falcon to falcon_jobs, falcon_reader;

-- ------------------------------------------------------------------ runs

create table falcon.runs (
  id bigint generated always as identity primary key,
  job text not null check (job in ('companies', 'events', 'prices', 'options', 'results', 'import', 'backfill')),
  -- The trading session or day the run is for. A day is finished when it has an 'ok' run.
  due_for date,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  -- 'missed' is not a run: it records that a day passed its deadline with nothing saved.
  status text not null default 'running' check (status in ('running', 'ok', 'failed', 'missed')),
  rows_in integer not null default 0 check (rows_in >= 0),
  rows_saved integer not null default 0 check (rows_saved >= 0),
  -- Dollars reserved for paid data before each purchase. Only falcon.reserve_usd and falcon.release_usd change it, so
  -- a run that crashes keeps what it had reserved: it counts as spent.
  cost_usd numeric(12, 6) not null default 0 check (cost_usd >= 0),
  error text,
  note text,
  -- The Discord messages sent from this run ('failed', 'missed', 'budget-80', 'budget-100').
  alerts text[] not null default '{}',
  -- Where the next events run goes on (feed position, filings not completed). Kept on the newest run only.
  state jsonb,
  -- Filings the events job read and left out, so it does not read them again.
  judged text[]
);
create unique index runs_one_running on falcon.runs (job) where status = 'running';
create index runs_job_started on falcon.runs (job, started_at desc);
create index runs_started on falcon.runs (started_at);
create index runs_judged on falcon.runs using gin (judged) where judged is not null;

-- ------------------------------------------------------------------ data

create table falcon.companies (
  cik bigint primary key,
  name text not null,
  -- The ticker prices and options are asked for, class shares with a dash (BRK-B); null once it is no longer listed.
  ticker text unique,
  -- Every ticker SEC lists for the company now.
  symbols text[] not null default '{}',
  -- [{"ticker": "META", "from": "2022-06-09" or null, "to": null}], oldest first. Bars before "from" belong to
  -- another holder of the ticker and are never stored.
  ticker_history jsonb not null default '[]' check (jsonb_typeof(ticker_history) = 'array'),
  sic integer,
  sector text,
  size_group text not null default 'unknown' check (size_group in ('small', 'mid', 'large', 'unknown')),
  market_cap_usd_bn double precision,
  -- The day the market value was read.
  size_as_of date,
  -- SPY is here only to compare results with the market.
  is_benchmark boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- One row per company per day, as printed (not adjusted for splits or dividends), Databento EQUS.SUMMARY.
create table falcon.prices (
  cik bigint not null references falcon.companies (cik),
  date date not null,
  open double precision not null,
  high double precision not null,
  low double precision not null,
  close double precision not null check (close > 0),
  volume bigint not null check (volume >= 0),
  -- New shares per old share on the day a split was detected (10 for 10-for-1, 0.05 for 1-for-20).
  split_ratio double precision check (split_ratio > 0),
  split_detail text,
  primary key (cik, date)
);
create index prices_date on falcon.prices (date);
create index prices_splits on falcon.prices (date) where split_ratio is not null;

-- ------------------------------------------------------------------ Databento's monthly limit

-- The one place the limit is set. Changing it takes a migration.
create function falcon.databento_limit_usd() returns numeric
language sql immutable set search_path = '' as $$ select 15.00 $$;

-- This calendar month (UTC): what was reserved, and the limit.
create function falcon.databento_month() returns table (month date, spent_usd numeric, limit_usd numeric)
language sql stable security definer set search_path = '' as $$
  select date_trunc('month', now() at time zone 'utc')::date,
    coalesce(sum(r.cost_usd), 0),
    falcon.databento_limit_usd()
  from falcon.runs r
  where r.started_at >= date_trunc('month', now() at time zone 'utc') at time zone 'utc'
$$;

-- Takes the price of one purchase from the month's budget, or returns false and takes nothing. Called before every
-- purchase; callers wait for each other, so two jobs cannot both take the last dollars.
create function falcon.reserve_usd(run_id bigint, usd numeric) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  m record;
  price numeric := ceil(usd * 1000000) / 1000000;
begin
  if price is null or price < 0 then
    raise exception 'reserve_usd: no usable price';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('falcon.databento', 0));
  select * into m from falcon.databento_month();
  if m.spent_usd + price > m.limit_usd then
    return false;
  end if;
  update falcon.runs set cost_usd = cost_usd + price where id = run_id and status = 'running'
    and started_at >= date_trunc('month', now() at time zone 'utc') at time zone 'utc';
  if not found then
    raise exception 'reserve_usd: run % is not running this month', run_id;
  end if;
  return true;
end;
$$;

-- Gives back a purchase Databento refused with an error, which it does not bill.
create function falcon.release_usd(run_id bigint, usd numeric) returns void
language sql security definer set search_path = '' as $$
  update falcon.runs set cost_usd = greatest(0, cost_usd - ceil(usd * 1000000) / 1000000) where id = run_id and status = 'running'
$$;

-- ------------------------------------------------------------------ access: these two roles, nobody else

alter table falcon.companies enable row level security;
alter table falcon.prices enable row level security;
alter table falcon.runs enable row level security;

revoke all on all tables in schema falcon from public, anon, authenticated, service_role;
revoke all on all functions in schema falcon from public, anon, authenticated, service_role;

grant select on falcon.companies, falcon.prices, falcon.runs to falcon_reader, falcon_jobs;
grant insert, update on falcon.companies, falcon.prices to falcon_jobs;
-- Not cost_usd and not started_at: the budget is counted from them.
grant insert (job, due_for, status, ended_at, error, note, alerts) on falcon.runs to falcon_jobs;
grant update (status, ended_at, rows_in, rows_saved, error, note, alerts, state, judged) on falcon.runs to falcon_jobs;
grant execute on function falcon.databento_month(), falcon.databento_limit_usd() to falcon_jobs, falcon_reader;
grant execute on function falcon.reserve_usd(bigint, numeric), falcon.release_usd(bigint, numeric) to falcon_jobs;

create policy read on falcon.companies for select to falcon_jobs, falcon_reader using (true);
create policy add on falcon.companies for insert to falcon_jobs with check (true);
create policy change on falcon.companies for update to falcon_jobs using (true) with check (true);
create policy read on falcon.prices for select to falcon_jobs, falcon_reader using (true);
create policy add on falcon.prices for insert to falcon_jobs with check (true);
create policy change on falcon.prices for update to falcon_jobs using (true) with check (true);
create policy read on falcon.runs for select to falcon_jobs, falcon_reader using (true);
create policy add on falcon.runs for insert to falcon_jobs with check (true);
create policy change on falcon.runs for update to falcon_jobs using (true) with check (true);

commit;
