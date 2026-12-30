-- The Falcon Forecast (packages/data-jobs/src/price-forecast.ts), locked once a week and measured later
-- (packages/data-jobs/src/price-forecast-locks.ts).
--
-- A week of ONE model is one lock in falcon.locks, of kind 'view': the chain, the clock, the protection and
-- falcon.verify_locks() are the ones of the earnings forecasts and are not changed. The rows are in falcon.price_forecasts
-- and the lock holds their hash, as with falcon.projections. Another model, or another version, has its own lock and rows
-- in the same week, next to this one: nothing is ever put in the place of an older row.
--
-- The closes and everything worked out from them are licensed for internal use: only falcon_reader reads these tables.
-- Only new things: no table, column, check or function that was there before changes. It needs falcon.locks,
-- falcon.companies and falcon.refuse_change(), and nothing of the projections.
-- To undo: supabase/rollbacks/20261230180000_falcon_price_forecasts.sql

begin;

-- One stock in one week, with a forecast or the reason for none. Some 300,000 rows a year, so the numbers are short ones
-- (seven digits) and what is empty is '' where it can be.
create table falcon.price_forecasts (
  lock_seq integer not null references falcon.locks (seq),
  cik integer not null references falcon.companies (cik),
  -- The close it starts from, as printed that day. With a reason it can be missing.
  close real check (close > 0),
  -- The price after 12 months, in the shares of the first day: the range, the forecast, and the point after 3 months.
  low real check (low > 0),
  mid real check (mid > 0),
  high real check (high >= mid),
  months3 real check (months3 > 0),
  -- By what it is measured: a name in the lock's `rows`, which has the names of the table's rows.
  measured text not null default '' check (measured in ('', 'profit', 'sales', 'lender')),
  -- The table as it is shown: the last 12 months, low, forecast, high, each from the top down; between two numbers a |.
  cells text not null default '',
  -- What was written off in one go was left out of the profit.
  one_time boolean not null default false,
  -- What the forecast was made from and what the model made of it, in the order of the lock's `inputs`. Null: not known.
  inputs real[],
  -- SHA-256 of everything the model was given.
  inputs_sha256 bytea not null check (octet_length(inputs_sha256) = 32),
  reason text not null default '',
  primary key (lock_seq, cik),
  check (num_nonnulls(low, mid, high, months3, inputs) = case when reason = '' then 5 else 0 end),
  check ((reason = '') = (measured <> '') and (reason = '') = (cells <> '') and (reason <> '' or close is not null)),
  check (low <= mid)
);

-- What came. A new row next to the forecast, which stays as it was.
create table falcon.price_forecast_results (
  lock_seq integer not null,
  cik integer not null,
  -- The last close up to that session, in the shares of the forecast's first day. Null: not known, and `reason` says why.
  price real check (price > 0),
  priced_on date,
  sessions smallint not null check (sessions in (63, 252)),
  -- It left the market or stopped trading before: its last price counts.
  early boolean not null default false,
  reason text not null default '',
  primary key (sessions, lock_seq, cik),
  foreign key (lock_seq, cik) references falcon.price_forecasts (lock_seq, cik),
  check ((price is null) = (reason <> '') and (price is null) = (priced_on is null))
);

-- ------------------------------------------------------------------ locking

-- New York's wall clock. A function of its own so that a test can stand in another week.
create function falcon.price_forecast_now() returns timestamp language sql stable set search_path = '' as $$
  select pg_catalog.clock_timestamp() at time zone 'America/New_York'
$$;

-- One key for each model, version and week, whatever day of the week it is asked with. A missed week has it too.
create function falcon.price_forecast_key(day date, model text, version text) returns text language sql stable set search_path = '' as $$
  select 'price-forecast:' || model || ':' || version || ':' || pg_catalog.to_char(day, 'IYYY-"W"IW')
$$;

-- What is hashed of a stock. The setting: every digit of the numbers, whatever the session has.
create function falcon.price_forecast_text(p falcon.price_forecasts) returns text
language sql stable set search_path = '' set extra_float_digits = 1 as $$
  select pg_catalog.jsonb_build_array(p.cik, p.close, p.low, p.mid, p.high, p.months3, p.measured, p.cells, p.one_time, p.inputs, pg_catalog.encode(p.inputs_sha256, 'hex'), p.reason)::text
$$;

-- Locks one week of one model: all of its stocks at once, or nothing. Null when that week is locked or missed already.
-- `about`: the model's `name` and `version`, the names of the `inputs`, and the `rows` of the table.
create function falcon.lock_price_forecasts(day date, about jsonb, stocks jsonb) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  now_there timestamp := falcon.price_forecast_now();
  its_key text := falcon.price_forecast_key(day, about ->> 'name', about ->> 'version');
  said record;
  seq bigint;
  added bigint;
begin
  if its_key is null then
    raise exception 'a lock needs the name and the version of its model';
  end if;
  if day > now_there::date or pg_catalog.date_trunc('week', day::timestamp) <> pg_catalog.date_trunc('week', now_there) then
    raise exception 'the week of % is not this week: it is not locked', day;
  end if;
  -- The one that falcon.chain_lock takes: whoever is second waits here and then finds the first one's week.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('falcon.locks', 0));
  if exists (select 1 from falcon.locks l where l.key = its_key) then
    return null;
  end if;
  select pg_catalog.count(*) as n, pg_catalog.count(*) filter (where r.reason = '') as projected,
    pg_catalog.count(*) filter (where r.reason = '' and (
      pg_catalog.cardinality(r.inputs) is distinct from pg_catalog.jsonb_array_length(about -> 'inputs')
      or pg_catalog.cardinality(pg_catalog.string_to_array(r.cells, '|')) is distinct from 4 * pg_catalog.jsonb_array_length(about -> 'rows' -> r.measured))) as odd,
    pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.string_agg(falcon.price_forecast_text(r), E'\n' order by r.cik), 'UTF8')), 'hex') as hash
  into said from pg_catalog.jsonb_populate_recordset(null::falcon.price_forecasts, stocks) r;
  if said.n = 0 then
    raise exception 'there are no stocks to lock';
  end if;
  if said.odd > 0 then
    raise exception '% stocks do not fit the lock''s inputs and rows', said.odd;
  end if;
  insert into falcon.locks (kind, key, payload)
  values ('view', its_key, about || pg_catalog.jsonb_build_object(
    'day', day, 'stocks', said.n, 'projected', said.projected, 'rows_sha256', said.hash,
    -- After the open of the next day somebody could have known more than the forecast did.
    'late', now_there > day + interval '33 hours 30 minutes'))
  returning locks.seq into seq;
  insert into falcon.price_forecasts
  select seq, r.cik, r.close, r.low, r.mid, r.high, r.months3, r.measured, r.cells, r.one_time, r.inputs, r.inputs_sha256, r.reason
  from pg_catalog.jsonb_populate_recordset(null::falcon.price_forecasts, stocks) r;
  get diagnostics added = row_count;
  if added <> said.n then
    raise exception 'only % of % stocks were saved', added, said.n;
  end if;
  return seq;
end;
$$;

-- Hashes the rows of each lock anew. broken_at is the first one that does not fit, null when all do. That the locks
-- themselves are whole is falcon.verify_locks().
create function falcon.verify_price_forecasts() returns table (weeks bigint, broken_at bigint)
language sql stable set search_path = '' as $$
  select pg_catalog.count(*), pg_catalog.min(l.seq) filter (where now_there.hash is distinct from l.payload ->> 'rows_sha256' or now_there.n is distinct from (l.payload ->> 'stocks')::bigint)
  from falcon.locks l
  cross join lateral (
    select pg_catalog.count(*) as n, pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.string_agg(falcon.price_forecast_text(p), E'\n' order by p.cik), 'UTF8')), 'hex') as hash
    from falcon.price_forecasts p where p.lock_seq = l.seq
  ) now_there
  where l.key like 'price-forecast:%' and l.payload ? 'rows_sha256'
$$;

create trigger refuse_change before update or delete on falcon.price_forecasts for each row execute function falcon.refuse_change();
create trigger refuse_truncate before truncate on falcon.price_forecasts for each statement execute function falcon.refuse_change();
create trigger refuse_change before update or delete on falcon.price_forecast_results for each row execute function falcon.refuse_change();
create trigger refuse_truncate before truncate on falcon.price_forecast_results for each statement execute function falcon.refuse_change();
alter table falcon.price_forecasts enable always trigger refuse_change;
alter table falcon.price_forecasts enable always trigger refuse_truncate;
alter table falcon.price_forecast_results enable always trigger refuse_change;
alter table falcon.price_forecast_results enable always trigger refuse_truncate;

-- ------------------------------------------------------------------ the record

-- How the forecasts turned out, for each model, version and horizon, from what was locked. `right`: the price went the way the
-- forecast said (no move counts for neither), `rose`: how often "always up" was right. `middle_error`: the median of how far
-- the price was from the forecast, as a share of the forecast; `close_error`: the same for the last close as the forecast.
create function falcon.price_forecast_record() returns table (
  model text, version text, sessions smallint, weeks bigint, finished bigint, "right" bigint, rose bigint, middle_error double precision,
  close_error double precision, below bigint, above bigint, early bigint, unknown bigint)
language sql stable set search_path = '' as $$
  select l.payload ->> 'name', l.payload ->> 'version', r.sessions, pg_catalog.count(distinct l.seq), pg_catalog.count(r.price),
    pg_catalog.count(*) filter (where (p.mid > p.close and r.price > p.close) or (p.mid < p.close and r.price < p.close)),
    pg_catalog.count(*) filter (where r.price > p.close),
    pg_catalog.percentile_cont(0.5) within group (order by pg_catalog.abs(r.price::float8 / case when r.sessions = 63 then p.months3 else p.mid end - 1)),
    pg_catalog.percentile_cont(0.5) within group (order by pg_catalog.abs(r.price::float8 / p.close - 1)),
    -- The range is one for 12 months.
    pg_catalog.count(*) filter (where r.sessions = 252 and r.price < p.low), pg_catalog.count(*) filter (where r.sessions = 252 and r.price > p.high),
    pg_catalog.count(*) filter (where r.early and r.price is not null), pg_catalog.count(*) - pg_catalog.count(r.price)
  from falcon.price_forecast_results r
    join falcon.price_forecasts p on p.lock_seq = r.lock_seq and p.cik = r.cik
    join falcon.locks l on l.seq = r.lock_seq
  group by 1, 2, 3 order by 1, 2, 3
$$;

-- ------------------------------------------------------------------ the job, and access

-- The runs of this one job, with the columns of falcon.runs that src/runs.ts and src/alerts.ts use, so that both work with it.
create table falcon.price_forecast_runs (
  id bigint generated always as identity primary key,
  job text not null default 'forecast' check (job = 'forecast'),
  -- The last session of the pack that the run read, or the first one of a week that was missed.
  due_for date,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  status text not null default 'running' check (status in ('running', 'ok', 'failed', 'missed')),
  rows_in integer not null default 0 check (rows_in >= 0),
  rows_saved integer not null default 0 check (rows_saved >= 0),
  error text,
  note text,
  alerts text[] not null default '{}'
);
create unique index price_forecast_runs_one_running on falcon.price_forecast_runs (job) where status = 'running';

alter table falcon.price_forecasts enable row level security;
alter table falcon.price_forecast_results enable row level security;
alter table falcon.price_forecast_runs enable row level security;

revoke all on falcon.price_forecasts, falcon.price_forecast_results, falcon.price_forecast_runs from public, anon, authenticated, service_role;
revoke all on function falcon.price_forecast_now(), falcon.price_forecast_key(date, text, text), falcon.price_forecast_text(falcon.price_forecasts),
  falcon.lock_price_forecasts(date, jsonb, jsonb), falcon.verify_price_forecasts(), falcon.price_forecast_record() from public, anon, authenticated, service_role;

grant select on falcon.price_forecasts, falcon.price_forecast_results, falcon.price_forecast_runs to falcon_reader, falcon_jobs;
-- No insert on falcon.price_forecasts: a week comes whole through the function, and nothing is added to it afterwards.
grant insert on falcon.price_forecast_results to falcon_jobs;
grant insert, update on falcon.price_forecast_runs to falcon_jobs;
grant execute on function falcon.lock_price_forecasts(date, jsonb, jsonb), falcon.price_forecast_key(date, text, text) to falcon_jobs;
grant execute on function falcon.price_forecast_text(falcon.price_forecasts), falcon.verify_price_forecasts(), falcon.price_forecast_record() to falcon_jobs, falcon_reader;

create policy read on falcon.price_forecasts for select to falcon_jobs, falcon_reader using (true);
create policy read on falcon.price_forecast_results for select to falcon_jobs, falcon_reader using (true);
create policy add on falcon.price_forecast_results for insert to falcon_jobs with check (true);
create policy read on falcon.price_forecast_runs for select to falcon_reader using (true);
create policy work on falcon.price_forecast_runs for all to falcon_jobs using (true) with check (true);

commit;
