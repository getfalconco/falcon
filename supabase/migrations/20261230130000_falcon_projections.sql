-- Falcon projections, locked once a week and measured later (packages/data-jobs/src/projection-locks.ts).
--
-- A week is ONE lock in falcon.locks, of kind 'view', for all versions of the model: the chain, the clock, the protection and falcon.verify_locks() are
-- the ones of the earnings forecasts and are not changed. What the lock says of each stock is in falcon.projections, and
-- the lock holds the hash of those rows, so a changed, missing or added row is found (falcon.verify_projections). Both
-- come in through one function, by the database's clock, and only while their week lasts.
--
-- The closes and everything worked out from them are licensed for internal use: only falcon_reader reads these tables.
-- Only new things: no table, column, check or function that was there before changes. So the job's runs have a table of
-- their own, falcon.projection_runs, and falcon.runs does not know this job.
-- To undo: supabase/rollbacks/20261230130000_falcon_projections.sql

begin;

-- One stock in one week, with a projection or the reason for none. Some 280,000 rows a year, so the numbers are short
-- ones (seven digits of a price), all versions of the model are in one row, and `reason` is empty instead of null.
create table falcon.projections (
  lock_seq integer not null references falcon.locks (seq),
  cik integer not null references falcon.companies (cik),
  -- The close it starts from, as printed that day. With a reason it can be missing.
  close real check (close > 0),
  -- The plain width of one day over the last year: with it and the lock's `b` the simple method it is compared with can be counted.
  own_width real check (own_width > 0),
  -- Twelve numbers for each of the lock's `models`, in their order: the 10, 25, 50, 75 and 90 percent points of the price after
  -- 63 sessions, in the shares of the first day, and the chance to be above the close; then the same after 252.
  points real[] check (0 < all (points)),
  -- SHA-256 of everything the models were given.
  inputs bytea not null check (octet_length(inputs) = 32),
  reason text not null default '',
  primary key (lock_seq, cik),
  check (num_nonnulls(own_width, points) = case when reason = '' then 2 else 0 end),
  check (reason <> '' or close is not null)
);

-- What came. A new row next to the projection, which stays as it was.
create table falcon.projection_results (
  lock_seq integer not null,
  cik integer not null,
  -- The last close up to that session, in the shares of the projection's first day. Null: not known, and `reason` says why.
  price real check (price > 0),
  priced_on date,
  sessions smallint not null check (sessions in (63, 252)),
  -- It left the market or stopped trading before: its last price counts.
  early boolean not null default false,
  reason text not null default '',
  -- In this order the index is filled from one side and stays small.
  primary key (sessions, lock_seq, cik),
  foreign key (lock_seq, cik) references falcon.projections (lock_seq, cik),
  check ((price is null) = (reason <> '') and (price is null) = (priced_on is null))
);

-- ------------------------------------------------------------------ locking

-- New York's wall clock. A function of its own so that a test can stand in another week.
create function falcon.projection_now() returns timestamp language sql stable set search_path = '' as $$
  select pg_catalog.clock_timestamp() at time zone 'America/New_York'
$$;

-- One key for each week, whatever day of the week it is asked with. A missed week has it too, so it can never be locked later.
create function falcon.projection_key(day date) returns text language sql stable set search_path = '' as $$
  select 'projection:' || pg_catalog.to_char(day, 'IYYY-"W"IW')
$$;

-- What is hashed of a stock. The setting: every digit of the numbers, whatever the session has.
create function falcon.projection_text(p falcon.projections) returns text
language sql stable set search_path = '' set extra_float_digits = 1 as $$
  select pg_catalog.jsonb_build_array(p.cik, p.close, p.own_width, p.points, pg_catalog.encode(p.inputs, 'hex'), p.reason)::text
$$;

-- Locks one week: all of its stocks at once, or nothing. Null when the week is locked or missed already. `about` names the models.
create function falcon.lock_projections(day date, about jsonb, stocks jsonb) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  now_there timestamp := falcon.projection_now();
  its_key text := falcon.projection_key(day);
  said record;
  seq bigint;
  added bigint;
begin
  if day > now_there::date or pg_catalog.date_trunc('week', day::timestamp) <> pg_catalog.date_trunc('week', now_there) then
    raise exception 'the week of % is not this week: it is not locked', day;
  end if;
  -- The one that falcon.chain_lock takes: whoever is second waits here and then finds the first one's week.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('falcon.locks', 0));
  if exists (select 1 from falcon.locks l where l.key = its_key) then
    return null;
  end if;
  select pg_catalog.count(*) as n, pg_catalog.count(*) filter (where r.reason = '') as projected,
    pg_catalog.count(*) filter (where pg_catalog.cardinality(r.points) <> 12 * pg_catalog.jsonb_array_length(about -> 'models')) as odd,
    pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.string_agg(falcon.projection_text(r), E'\n' order by r.cik), 'UTF8')), 'hex') as hash
  into said from pg_catalog.jsonb_populate_recordset(null::falcon.projections, stocks) r;
  if said.n = 0 then
    raise exception 'there are no stocks to lock';
  end if;
  if coalesce(pg_catalog.jsonb_array_length(about -> 'models'), 0) = 0 or said.odd > 0 then
    raise exception 'the points do not fit the models';
  end if;
  insert into falcon.locks (kind, key, payload)
  values ('view', its_key, about || pg_catalog.jsonb_build_object(
    'day', day, 'rows', said.n, 'projected', said.projected, 'rows_sha256', said.hash,
    -- After the open of the next day somebody could have known more than the projection did.
    'late', now_there > day + interval '33 hours 30 minutes'))
  returning locks.seq into seq;
  insert into falcon.projections
  select seq, r.cik, r.close, r.own_width, r.points, r.inputs, r.reason
  from pg_catalog.jsonb_populate_recordset(null::falcon.projections, stocks) r;
  get diagnostics added = row_count;
  if added <> said.n then
    raise exception 'only % of % stocks were saved', added, said.n;
  end if;
  return seq;
end;
$$;

-- Hashes the rows of each week anew. broken_at is the first week that does not fit its lock, null when all do. That the
-- locks themselves are whole is falcon.verify_locks().
create function falcon.verify_projections() returns table (weeks bigint, broken_at bigint)
language sql stable set search_path = '' as $$
  select pg_catalog.count(*), pg_catalog.min(l.seq) filter (where now_there.hash is distinct from l.payload ->> 'rows_sha256' or now_there.n is distinct from (l.payload ->> 'rows')::bigint)
  from falcon.locks l
  cross join lateral (
    select pg_catalog.count(*) as n, pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.string_agg(falcon.projection_text(p), E'\n' order by p.cik), 'UTF8')), 'hex') as hash
    from falcon.projections p where p.lock_seq = l.seq
  ) now_there
  where l.key like 'projection:%' and l.payload ? 'rows_sha256'
$$;

create trigger refuse_change before update or delete on falcon.projections for each row execute function falcon.refuse_change();
create trigger refuse_truncate before truncate on falcon.projections for each statement execute function falcon.refuse_change();
create trigger refuse_change before update or delete on falcon.projection_results for each row execute function falcon.refuse_change();
create trigger refuse_truncate before truncate on falcon.projection_results for each statement execute function falcon.refuse_change();
alter table falcon.projections enable always trigger refuse_change;
alter table falcon.projections enable always trigger refuse_truncate;
alter table falcon.projection_results enable always trigger refuse_change;
alter table falcon.projection_results enable always trigger refuse_truncate;

-- ------------------------------------------------------------------ the record

-- How often the price ended inside the ranges, and inside those of the simple method: the last close with the stock's own
-- width of the last year. Everything from what was locked. Edges count as inside.
create function falcon.projection_record() returns table (
  model text, version text, sessions smallint, weeks bigint, finished bigint, in50 bigint, in80 bigint, simple50 bigint, simple80 bigint, early bigint, unknown bigint)
language sql stable set search_path = '' as $$
  with weeks as (
    select l.seq, h.sessions, m.model ->> 'name' as model, m.model ->> 'version' as version, (m.place::integer - 1) * 12 + h.after as after,
      -- The simple method's points for a stock with a width of 1.
      array(select z::float8 * pg_catalog.sqrt(h.sessions::float8) from pg_catalog.jsonb_array_elements_text(l.payload -> 'b') with ordinality as b(z, n) order by n) as b
    from falcon.locks l cross join (values (63::smallint, 0), (252::smallint, 6)) as h(sessions, after)
      cross join lateral pg_catalog.jsonb_array_elements(l.payload -> 'models') with ordinality as m(model, place)
    where l.key like 'projection:%' and l.payload ? 'rows_sha256'
  ),
  -- Week by week, so that nothing has to be sorted.
  counted as (
    select w.model, w.version, w.sessions, c.* from weeks w cross join lateral (
      select pg_catalog.count(*) as n, pg_catalog.count(e.price) as finished,
        pg_catalog.count(*) filter (where e.price between e.p25 and e.p75) as in50, pg_catalog.count(*) filter (where e.price between e.p10 and e.p90) as in80,
        pg_catalog.count(*) filter (where e.moved between w.b[2] and w.b[4]) as simple50, pg_catalog.count(*) filter (where e.moved between w.b[1] and w.b[5]) as simple80,
        pg_catalog.count(*) filter (where e.early and e.price is not null) as early
      from (
        select r.price, r.early, pg_catalog.ln(r.price::float8 / p.close) / p.own_width as moved,
          p.points[w.after + 1] as p10, p.points[w.after + 2] as p25, p.points[w.after + 4] as p75, p.points[w.after + 5] as p90
        from falcon.projection_results r join falcon.projections p on p.lock_seq = r.lock_seq and p.cik = r.cik
        where r.lock_seq = w.seq and r.sessions = w.sessions
      ) e
    ) c where c.n > 0
  )
  select c.model, c.version, c.sessions, pg_catalog.count(*), sum(c.finished)::bigint, sum(c.in50)::bigint, sum(c.in80)::bigint, sum(c.simple50)::bigint, sum(c.simple80)::bigint, sum(c.early)::bigint, sum(c.n - c.finished)::bigint
  from counted c group by c.model, c.version, c.sessions order by 1, 2, 3
$$;

-- ------------------------------------------------------------------ the job, and access

-- The runs of this one job, with the columns of falcon.runs that src/runs.ts and src/alerts.ts use, so that both work with it.
create table falcon.projection_runs (
  id bigint generated always as identity primary key,
  job text not null default 'projection' check (job = 'projection'),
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
create unique index projection_runs_one_running on falcon.projection_runs (job) where status = 'running';

alter table falcon.projections enable row level security;
alter table falcon.projection_results enable row level security;
alter table falcon.projection_runs enable row level security;

revoke all on falcon.projections, falcon.projection_results, falcon.projection_runs from public, anon, authenticated, service_role;
revoke all on function falcon.projection_now(), falcon.projection_key(date), falcon.projection_text(falcon.projections),
  falcon.lock_projections(date, jsonb, jsonb), falcon.verify_projections(), falcon.projection_record() from public, anon, authenticated, service_role;

grant select on falcon.projections, falcon.projection_results, falcon.projection_runs to falcon_reader, falcon_jobs;
-- No insert on falcon.projections: a week comes whole through the function, and nothing is added to it afterwards.
grant insert on falcon.projection_results to falcon_jobs;
grant insert, update on falcon.projection_runs to falcon_jobs;
grant execute on function falcon.lock_projections(date, jsonb, jsonb), falcon.projection_key(date) to falcon_jobs;
grant execute on function falcon.projection_text(falcon.projections), falcon.verify_projections(), falcon.projection_record() to falcon_jobs, falcon_reader;

create policy read on falcon.projections for select to falcon_jobs, falcon_reader using (true);
create policy read on falcon.projection_results for select to falcon_jobs, falcon_reader using (true);
create policy add on falcon.projection_results for insert to falcon_jobs with check (true);
create policy read on falcon.projection_runs for select to falcon_reader using (true);
create policy work on falcon.projection_runs for all to falcon_jobs using (true) with check (true);

commit;
