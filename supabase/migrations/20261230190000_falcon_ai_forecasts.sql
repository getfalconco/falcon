-- The AI's price forecasts (packages/data-jobs/src/ai-forecast): what was asked, what came, what it cost, and later what the
-- price did. NOT applied: until it is, the forecasts are in files.
--
-- Each forecast is one lock in falcon.locks, of kind 'view', with the hash of its row, as with falcon.price_forecasts. The
-- row has the formula's forecast from the same close next to it; the close itself is "no change". A rejected answer is kept
-- too. Nothing is ever changed or deleted, and nobody can write an old day or another time.
--
-- The money: every call is reserved here before it is sent, under one lock, so two runs cannot both take the month's last dollars.
--
-- It needs falcon.locks, falcon.companies, falcon.refuse_change() and public.demo_follows, and changes none of them.
-- To undo: supabase/rollbacks/20261230190000_falcon_ai_forecasts.sql

begin;

-- What was sent, word for word, once for each hash.
create table falcon.ai_forecast_requests (
  sha256 text primary key check (sha256 = pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(request, 'UTF8')), 'hex')),
  request text not null
);

create table falcon.ai_forecasts (
  lock_seq bigint primary key references falcon.locks (seq),
  cik integer not null references falcon.companies (cik),
  ticker text not null,
  -- The session whose close it starts from, and that close as printed that day.
  day date not null,
  close double precision not null check (close > 0),
  -- The session 12 months later.
  until date not null check (until > day),
  made_at timestamptz not null,
  -- What it was asked with. Two versions of the words are never counted as one.
  model text not null check (model <> ''),
  prompt text not null check (prompt <> ''),
  effort text not null,
  -- Why it was asked, and what was new since the last one. Not in the request.
  why text[] not null check (why <@ array['first', 'filing', 'news', 'results', 'price'] and cardinality(why) > 0),
  changed jsonb not null check (jsonb_typeof(changed) = 'array'),
  -- The ids of the items in the request.
  items text[] not null,
  request_sha256 text not null references falcon.ai_forecast_requests (sha256),
  status text not null check (status in ('forecast', 'rejected', 'failed')),
  reason text not null default '',
  -- change, low and high in percent, the same as prices, whether the AI found nothing new, and the reasons with their sources.
  months3 jsonb,
  months12 jsonb,
  previous jsonb,
  formula3 double precision check (formula3 > 0),
  formula12 double precision check (formula12 > 0),
  formula_none text not null default '',
  tokens jsonb,
  cost_usd double precision not null check (cost_usd >= 0),
  answer text not null,
  -- For the results: one row each, as falcon.price_forecast_results has them.
  unique (lock_seq, cik),
  check ((status = 'forecast') = (reason = '') and (status = 'forecast') = (months3 is not null) and (status = 'forecast') = (months12 is not null)),
  check ((formula3 is null) = (formula12 is null) and (formula12 is null) = (formula_none <> '')),
  check (status <> 'forecast' or ((months3 ->> 'price')::float8 > 0 and (months12 ->> 'price')::float8 > 0
    and (months3 ->> 'low_price')::float8 <= (months3 ->> 'price')::float8 and (months3 ->> 'price')::float8 <= (months3 ->> 'high_price')::float8
    and (months12 ->> 'low_price')::float8 <= (months12 ->> 'price')::float8 and (months12 ->> 'price')::float8 <= (months12 ->> 'high_price')::float8))
);
create index ai_forecasts_newest on falcon.ai_forecasts (cik, lock_seq desc);
-- One answer for a stock and a day. One that failed may be asked again.
create unique index ai_forecasts_once on falcon.ai_forecasts (cik, day) where status <> 'failed';

-- What came, with the columns of falcon.price_forecast_results, so that the same code writes both.
create table falcon.ai_forecast_results (
  lock_seq bigint not null,
  cik integer not null,
  price real check (price > 0),
  priced_on date,
  sessions smallint not null check (sessions in (63, 252)),
  early boolean not null default false,
  reason text not null default '',
  primary key (sessions, lock_seq, cik),
  foreign key (lock_seq, cik) references falcon.ai_forecasts (lock_seq, cik),
  check ((price is null) = (reason <> '') and (price is null) = (priced_on is null))
);

-- ------------------------------------------------------------------ the money

create table falcon.ai_spend (
  id bigint generated always as identity primary key,
  at timestamptz not null default clock_timestamp(),
  usd double precision not null check (usd > 0),
  what text not null
);
-- What it came to. Without a row the whole reservation counts: it may have been billed.
create table falcon.ai_spend_settled (
  id bigint primary key references falcon.ai_spend (id),
  usd double precision not null check (usd >= 0),
  at timestamptz not null default clock_timestamp()
);

-- The clock. A function of its own so that a test can stand in another week.
create function falcon.ai_forecast_now() returns timestamptz language sql volatile set search_path = '' as $$ select pg_catalog.clock_timestamp() $$;

-- What this month (UTC) has cost, with everything that is still reserved.
create function falcon.ai_spent() returns double precision language sql stable set search_path = '' as $$
  select coalesce(pg_catalog.sum(coalesce(d.usd, s.usd)), 0) from falcon.ai_spend s left join falcon.ai_spend_settled d on d.id = s.id
  where pg_catalog.date_trunc('month', s.at at time zone 'UTC') = pg_catalog.date_trunc('month', falcon.ai_forecast_now() at time zone 'UTC')
$$;

create function falcon.reserve_ai_spend(usd double precision, cap double precision, what text) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  spent double precision;
  its_id bigint;
begin
  if usd is null or cap is null or not (usd > 0) or usd = 'Infinity' or not (cap >= 0) then
    raise exception 'a reservation needs its dollars and the cap of the month';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('falcon.ai_spend', 0));
  spent := falcon.ai_spent();
  if spent + usd > cap + 1e-9 then
    raise exception 'the month has $% of its $% spent or reserved, and this may cost $%', pg_catalog.round(spent::numeric, 2), pg_catalog.round(cap::numeric, 2), pg_catalog.round(usd::numeric, 2);
  end if;
  insert into falcon.ai_spend (at, usd, what) values (falcon.ai_forecast_now(), reserve_ai_spend.usd, reserve_ai_spend.what) returning id into its_id;
  return its_id;
end;
$$;

-- ------------------------------------------------------------------ saving

create function falcon.ai_forecast_text(f falcon.ai_forecasts) returns text language sql stable set search_path = '' set extra_float_digits = 1 set timezone = 'UTC' as $$
  select pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to((pg_catalog.to_jsonb(f) - 'lock_seq')::text, 'UTF8')), 'hex')
$$;

-- Saves one answer with its lock, all or nothing. `results_from`: the first pack that has the results in it, by horizon.
-- An old day is refused: the AI may know what came after it.
create function falcon.save_ai_forecast(row_said jsonb, request text) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  at timestamptz := falcon.ai_forecast_now();
  today date := (at at time zone 'America/New_York')::date;
  f falcon.ai_forecasts;
  seq bigint;
begin
  f := pg_catalog.jsonb_populate_record(null::falcon.ai_forecasts, row_said || pg_catalog.jsonb_build_object('lock_seq', null, 'made_at', at));
  if f.day is null or f.day > today or f.day < today - 7 then
    raise exception 'a forecast of % is not saved on %', f.day, today;
  end if;
  if (row_said #>> '{results_from,63}')::date <= f.day or (row_said #>> '{results_from,252}')::date <= (row_said #>> '{results_from,63}')::date or not (row_said -> 'results_from' ?& array['63', '252']) then
    raise exception 'a forecast needs the days of its results';
  end if;
  insert into falcon.ai_forecast_requests (sha256, request) values (f.request_sha256, save_ai_forecast.request) on conflict do nothing;
  insert into falcon.locks (kind, key, cik, ticker, payload)
  values ('view', pg_catalog.concat_ws(':', 'ai-forecast', f.model, f.prompt, f.cik, pg_catalog.to_char(at at time zone 'UTC', 'YYYY-MM-DD"T"HH24-MI-SS.US')), f.cik, f.ticker, pg_catalog.jsonb_build_object(
    'day', f.day, 'model', f.model, 'prompt', f.prompt, 'status', f.status, 'projected', case when f.status = 'forecast' then 1 else 0 end,
    'results_from', row_said -> 'results_from', 'row_sha256', falcon.ai_forecast_text(f)))
  returning locks.seq into seq;
  f.lock_seq := seq;
  insert into falcon.ai_forecasts select f.*;
  return seq;
end;
$$;

-- Hashes each row anew. broken_at: the first lock that its row does not fit, null when all do.
create function falcon.verify_ai_forecasts() returns table (forecasts bigint, broken_at bigint) language sql stable set search_path = '' as $$
  select pg_catalog.count(*), pg_catalog.min(l.seq) filter (where f.lock_seq is null or falcon.ai_forecast_text(f) is distinct from l.payload ->> 'row_sha256')
  from falcon.locks l left join falcon.ai_forecasts f on f.lock_seq = l.seq where l.key like 'ai-forecast:%'
$$;

-- ------------------------------------------------------------------ the record

-- The three next to each other, for each model, version of the words and horizon: the AI, the formula and "no change". Only
-- forecasts that all three have are in the errors, so none of them gets the easier stocks. An error is the median of how far
-- the price was from the forecast, as a share of the forecast. `ai_said`: how many had a direction.
create function falcon.ai_forecast_record() returns table (
  model text, prompt text, sessions smallint, finished bigint, compared bigint, ai_error double precision, formula_error double precision, no_change_error double precision,
  ai_said bigint, ai_right bigint, formula_right bigint, rose bigint, below bigint, above bigint, early bigint, unknown bigint)
language sql stable set search_path = '' as $$
  with x as (
    select f.model, f.prompt, r.sessions, r.price::float8 as price, r.early, f.close, (h.said ->> 'price')::float8 as ai, (h.said ->> 'low_price')::float8 as low, (h.said ->> 'high_price')::float8 as high,
      case when r.sessions = 63 then f.formula3 else f.formula12 end as formula, r.price is not null and f.formula12 is not null as all_three
    from falcon.ai_forecast_results r join falcon.ai_forecasts f on f.lock_seq = r.lock_seq
      cross join lateral (select case when r.sessions = 63 then f.months3 else f.months12 end as said) h
  )
  select x.model, x.prompt, x.sessions, pg_catalog.count(x.price), pg_catalog.count(*) filter (where all_three),
    pg_catalog.percentile_cont(0.5) within group (order by pg_catalog.abs(price / ai - 1)) filter (where all_three),
    pg_catalog.percentile_cont(0.5) within group (order by pg_catalog.abs(price / formula - 1)) filter (where all_three),
    pg_catalog.percentile_cont(0.5) within group (order by pg_catalog.abs(price / close - 1)) filter (where all_three),
    pg_catalog.count(*) filter (where all_three and ai <> close),
    pg_catalog.count(*) filter (where all_three and ((ai > close and price > close) or (ai < close and price < close))),
    pg_catalog.count(*) filter (where all_three and ((formula > close and price > close) or (formula < close and price < close))),
    pg_catalog.count(*) filter (where all_three and price > close),
    pg_catalog.count(*) filter (where price < low), pg_catalog.count(*) filter (where price > high),
    pg_catalog.count(*) filter (where early and price is not null), pg_catalog.count(*) - pg_catalog.count(price)
  from x group by 1, 2, 3 order by 1, 2, 3
$$;

-- ------------------------------------------------------------------ whose stocks

-- The one account whose followed companies get a forecast. Its owner writes it by hand, once:
--   insert into falcon.ai_forecast_owner (user_id) select id from auth.users where email = '<the owner''s address>';
create table falcon.ai_forecast_owner (
  one boolean primary key default true check (one),
  user_id uuid not null references auth.users (id) on delete cascade
);

-- Its followed companies that have a price in Falcon, the first ones followed first, 50 at most. The jobs get these numbers and nothing else of an account.
create function falcon.ai_forecast_ciks() returns table (cik integer) language sql stable security definer set search_path = '' as $$
  select c.cik from falcon.ai_forecast_owner o join public.demo_follows w on w.user_id = o.user_id join falcon.companies c on c.cik = w.cik
  order by w.followed_at, c.cik limit 50
$$;

-- ------------------------------------------------------------------ protection and access

create trigger refuse_change before update or delete on falcon.ai_forecast_requests for each row execute function falcon.refuse_change();
create trigger refuse_truncate before truncate on falcon.ai_forecast_requests for each statement execute function falcon.refuse_change();
create trigger refuse_change before update or delete on falcon.ai_forecasts for each row execute function falcon.refuse_change();
create trigger refuse_truncate before truncate on falcon.ai_forecasts for each statement execute function falcon.refuse_change();
create trigger refuse_change before update or delete on falcon.ai_forecast_results for each row execute function falcon.refuse_change();
create trigger refuse_truncate before truncate on falcon.ai_forecast_results for each statement execute function falcon.refuse_change();
create trigger refuse_change before update or delete on falcon.ai_spend for each row execute function falcon.refuse_change();
create trigger refuse_truncate before truncate on falcon.ai_spend for each statement execute function falcon.refuse_change();
create trigger refuse_change before update or delete on falcon.ai_spend_settled for each row execute function falcon.refuse_change();
create trigger refuse_truncate before truncate on falcon.ai_spend_settled for each statement execute function falcon.refuse_change();
alter table falcon.ai_forecast_requests enable always trigger refuse_change;
alter table falcon.ai_forecast_requests enable always trigger refuse_truncate;
alter table falcon.ai_forecasts enable always trigger refuse_change;
alter table falcon.ai_forecasts enable always trigger refuse_truncate;
alter table falcon.ai_forecast_results enable always trigger refuse_change;
alter table falcon.ai_forecast_results enable always trigger refuse_truncate;
alter table falcon.ai_spend enable always trigger refuse_change;
alter table falcon.ai_spend enable always trigger refuse_truncate;
alter table falcon.ai_spend_settled enable always trigger refuse_change;
alter table falcon.ai_spend_settled enable always trigger refuse_truncate;

alter table falcon.ai_forecast_requests enable row level security;
alter table falcon.ai_forecasts enable row level security;
alter table falcon.ai_forecast_results enable row level security;
alter table falcon.ai_spend enable row level security;
alter table falcon.ai_spend_settled enable row level security;
alter table falcon.ai_forecast_owner enable row level security;

revoke all on falcon.ai_forecast_requests, falcon.ai_forecasts, falcon.ai_forecast_results, falcon.ai_spend, falcon.ai_spend_settled, falcon.ai_forecast_owner from public, anon, authenticated, service_role;
revoke all on function falcon.ai_forecast_now(), falcon.ai_spent(), falcon.reserve_ai_spend(double precision, double precision, text), falcon.ai_forecast_text(falcon.ai_forecasts), falcon.save_ai_forecast(jsonb, text),
  falcon.verify_ai_forecasts(), falcon.ai_forecast_record(), falcon.ai_forecast_ciks() from public, anon, authenticated, service_role;

grant select on falcon.ai_forecasts, falcon.ai_forecast_results to falcon_reader, falcon_jobs;
grant select on falcon.ai_forecast_requests, falcon.ai_spend, falcon.ai_spend_settled to falcon_jobs;
-- No insert on the forecasts, the requests and the reservations: they come through the functions.
grant insert on falcon.ai_forecast_results, falcon.ai_spend_settled to falcon_jobs;
grant execute on function falcon.save_ai_forecast(jsonb, text), falcon.reserve_ai_spend(double precision, double precision, text), falcon.ai_forecast_ciks(), falcon.ai_spent(), falcon.ai_forecast_now() to falcon_jobs;
grant execute on function falcon.ai_forecast_text(falcon.ai_forecasts), falcon.verify_ai_forecasts(), falcon.ai_forecast_record() to falcon_jobs, falcon_reader;

create policy read on falcon.ai_forecasts for select to falcon_jobs, falcon_reader using (true);
create policy read on falcon.ai_forecast_results for select to falcon_jobs, falcon_reader using (true);
create policy add on falcon.ai_forecast_results for insert to falcon_jobs with check (true);
create policy read on falcon.ai_forecast_requests for select to falcon_jobs using (true);
create policy read on falcon.ai_spend for select to falcon_jobs using (true);
create policy read on falcon.ai_spend_settled for select to falcon_jobs using (true);
create policy add on falcon.ai_spend_settled for insert to falcon_jobs with check (true);

commit;
