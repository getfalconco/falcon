-- Falcon's data foundation, second part: events, the output of `collect events` (packages/collectors/EVENTS.md says how
-- good its rules are). A row is the verdict of the rules on the day they read the filing and is never changed: the jobs
-- may only insert. Filings the rules leave out are not here; their numbers are in falcon.runs.judged.
-- To undo: supabase/rollbacks/20261227000200_falcon_events.sql

begin;

create table falcon.events (
  accession text primary key,
  cik bigint references falcon.companies (cik),
  ticker text not null,
  symbols text[] not null default '{}',
  company text not null,
  form text not null,
  items text[] not null default '{}',
  -- What the rules made of it. 'unsorted': they cannot tell (item 7.01 and 8.01 mostly); about 3 in 10 matter.
  type text not null,
  strength text not null check (strength in ('strong', 'medium', 'earnings', 'unsorted')),
  rule text not null,
  -- Which version of the rules: the first 12 characters of a hash of their files. Rows of different versions differ in
  -- more than time.
  rules text,
  reason text not null,
  evidence text,
  also jsonb not null default '[]',
  url text not null,
  document_url text,
  ex991 text,
  ex992 text,
  -- The three times: when it happened (as the filing says), when SEC accepted it, when Falcon first saw it. A filing
  -- read long after its day was never seen in time, so its seen_at is empty.
  happened_on date,
  happened jsonb,
  accepted_at timestamptz not null,
  seen_at timestamptz,
  size_group text not null default 'unknown',
  price jsonb,
  price_source text,
  news jsonb,
  judged_as_of timestamptz,
  -- Strong or medium, no news found, small price move so far. A weak sign: 0 of 7 and 4 of 7 checked by hand mattered,
  -- and Finnhub covers small companies thinly. Never use it alone; its parts are in price and news.
  -- Empty for a filing read long after its day.
  fresh boolean,
  -- 'live': read by the events job as it came. 'backfill': an old filing read later by the same rules. 'import': an
  -- earnings release from the old database, never judged by these rules.
  origin text not null default 'live' check (origin in ('live', 'backfill', 'import')),
  created_at timestamptz not null default now(),
  check ((origin = 'live') = (seen_at is not null)),
  check ((origin = 'live') = (fresh is not null))
);
create index events_accepted on falcon.events (accepted_at desc);
create index events_cik on falcon.events (cik, accepted_at desc);

alter table falcon.events enable row level security;
revoke all on falcon.events from public, anon, authenticated, service_role;
grant select on falcon.events to falcon_reader, falcon_jobs;
grant insert on falcon.events to falcon_jobs;
create policy read on falcon.events for select to falcon_jobs, falcon_reader using (true);
create policy add on falcon.events for insert to falcon_jobs with check (true);

commit;
