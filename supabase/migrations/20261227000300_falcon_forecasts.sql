-- Falcon's data foundation, third part: option_snapshots, locks and lock_results.
-- To undo: supabase/rollbacks/20261227000300_falcon_forecasts.sql

begin;

-- One snapshot (15:45 New York) per company per session in the ten sessions before earnings.
create table falcon.option_snapshots (
  cik bigint not null references falcon.companies (cik),
  session date not null,
  ticker text not null,
  as_of timestamptz,
  earnings_date date,
  earnings_time text check (earnings_time in ('before_open', 'during', 'after_close', 'unknown')),
  -- (call + put) / share price at the strike nearest the share price.
  implied_move double precision,
  expiry date,
  strike double precision,
  call_mid double precision,
  put_mid double precision,
  spot double precision,
  -- Sessions from the snapshot to the expiry.
  sessions_to_expiry integer,
  -- Why there is no number. The day was paid for either way and is not bought again.
  skip text,
  created_at timestamptz not null default now(),
  primary key (cik, session),
  check ((implied_move is null) <> (skip is null))
);
create index option_snapshots_session on falcon.option_snapshots (session);

-- ------------------------------------------------------------------ locks

create table falcon.locks (
  seq bigint primary key,
  kind text not null check (kind in ('view', 'observation', 'earnings_forecast')),
  -- What makes the lock unique, for example 'falcon-v2:AAPL:2027-01-28'. Locking twice does nothing.
  key text not null unique,
  cik bigint references falcon.companies (cik),
  ticker text,
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  locked_at timestamptz not null,
  -- The hash of the lock before it; 64 zeros for the first.
  prev_hash text not null unique,
  hash text not null unique
);
create index locks_locked_at on falcon.locks (locked_at desc);

create table falcon.lock_results (
  lock_seq bigint primary key references falcon.locks (seq),
  status text not null,
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  measured_at timestamptz not null default now()
);

create function falcon.lock_hash(seq bigint, kind text, key text, cik bigint, ticker text, payload jsonb, locked_at timestamptz, prev_hash text)
returns text language sql immutable set search_path = '' as $$
  select pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    pg_catalog.jsonb_build_array(seq, kind, key, cik, ticker, payload, extract(epoch from locked_at), prev_hash)::text, 'UTF8')), 'hex')
$$;

-- The database fills in the number, the time and both hashes, whatever the caller sent. The advisory lock makes
-- writers wait for each other until commit, so the chain never forks; the unique prev_hash would refuse a fork anyway.
create function falcon.chain_lock() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  last record;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('falcon.locks', 0));
  select l.seq, l.hash into last from falcon.locks l order by l.seq desc limit 1;
  new.seq := coalesce(last.seq, 0) + 1;
  new.prev_hash := coalesce(last.hash, pg_catalog.repeat('0', 64));
  new.locked_at := pg_catalog.clock_timestamp();
  new.hash := falcon.lock_hash(new.seq, new.kind, new.key, new.cik, new.ticker, new.payload, new.locked_at, new.prev_hash);
  return new;
end;
$$;
create trigger chain before insert on falcon.locks for each row execute function falcon.chain_lock();

create function falcon.refuse_change() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'falcon.% is insert only: % refused', tg_table_name, lower(tg_op) using errcode = 'insufficient_privilege';
end;
$$;
create trigger refuse_change before update or delete on falcon.locks for each row execute function falcon.refuse_change();
create trigger refuse_truncate before truncate on falcon.locks for each statement execute function falcon.refuse_change();
create trigger refuse_change before update or delete on falcon.lock_results for each row execute function falcon.refuse_change();
create trigger refuse_truncate before truncate on falcon.lock_results for each statement execute function falcon.refuse_change();
-- 'always': also when a session switches ordinary triggers off (session_replication_role = replica).
alter table falcon.locks enable always trigger chain;
alter table falcon.locks enable always trigger refuse_change;
alter table falcon.locks enable always trigger refuse_truncate;
alter table falcon.lock_results enable always trigger refuse_change;
alter table falcon.lock_results enable always trigger refuse_truncate;

-- Recomputes the whole chain. broken_at is the first lock that does not fit, null when all do.
create function falcon.verify_locks() returns table (checked bigint, broken_at bigint, last_seq bigint, last_hash text)
language sql stable set search_path = '' as $$
  with c as (
    select l.seq, l.hash,
      l.seq = pg_catalog.row_number() over w
      and l.prev_hash = coalesce(pg_catalog.lag(l.hash) over w, pg_catalog.repeat('0', 64))
      and l.hash = falcon.lock_hash(l.seq, l.kind, l.key, l.cik, l.ticker, l.payload, l.locked_at, l.prev_hash) as fits
    from falcon.locks l
    window w as (order by l.seq)
  )
  select count(*), min(c.seq) filter (where not c.fits), max(c.seq), (select x.hash from c x order by x.seq desc limit 1) from c
$$;

-- ------------------------------------------------------------------ access

alter table falcon.option_snapshots enable row level security;
alter table falcon.locks enable row level security;
alter table falcon.lock_results enable row level security;

revoke all on falcon.option_snapshots, falcon.locks, falcon.lock_results from public, anon, authenticated, service_role;
revoke all on function falcon.lock_hash(bigint, text, text, bigint, text, jsonb, timestamptz, text), falcon.chain_lock(), falcon.refuse_change(), falcon.verify_locks() from public, anon, authenticated, service_role;

grant select on falcon.option_snapshots, falcon.locks, falcon.lock_results to falcon_reader, falcon_jobs;
grant insert on falcon.option_snapshots, falcon.lock_results to falcon_jobs;
grant insert (kind, key, cik, ticker, payload) on falcon.locks to falcon_jobs;
grant execute on function falcon.lock_hash(bigint, text, text, bigint, text, jsonb, timestamptz, text), falcon.verify_locks() to falcon_jobs, falcon_reader;

create policy read on falcon.option_snapshots for select to falcon_jobs, falcon_reader using (true);
create policy add on falcon.option_snapshots for insert to falcon_jobs with check (true);
create policy read on falcon.locks for select to falcon_jobs, falcon_reader using (true);
create policy add on falcon.locks for insert to falcon_jobs with check (true);
create policy read on falcon.lock_results for select to falcon_jobs, falcon_reader using (true);
create policy add on falcon.lock_results for insert to falcon_jobs with check (true);

commit;
