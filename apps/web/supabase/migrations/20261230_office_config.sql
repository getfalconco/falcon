-- Editable office settings (2026-12-19): Falcon Duo's working mechanism
-- (prompts, models, schedule, limits, sizing; packages/engine/src/office/duo-config.ts)
-- edited from the admin's Falcon Duo page.
--
--   office_config          one row per settings key ("duo"): value, version (optimistic lock), who saved it
--   office_config_history  every saved version, insert only (the admin's history and revert)
--
-- Additive. With no row stored the code runs on its defaults, which are the
-- values it had before this migration. The Twin's fill guard now reads its
-- trade counts from office_config "duo" limits (tradesPerDay, tradesPerWeek,
-- buildMaxFills), clamped to 0..20, 0..100 and 1..200, with the old 3, 10
-- and 60 when nothing is stored. Service role only (RLS on, no policies).

create table if not exists public.office_config (
  key text primary key,
  value jsonb not null default '{}'::jsonb,
  version integer not null default 1,
  updated_at timestamptz not null default now(),
  updated_by text
);

create table if not exists public.office_config_history (
  id bigserial primary key,
  key text not null,
  version integer not null,
  value jsonb not null,
  note text,
  created_at timestamptz not null default now(),
  created_by text
);
create unique index if not exists office_config_history_key_version_idx on public.office_config_history (key, version);

alter table public.office_config enable row level security;
alter table public.office_config_history enable row level security;
revoke all on public.office_config, public.office_config_history from anon, authenticated;

-- History is insert only.
create or replace function public.office_config_history_guard() returns trigger
  language plpgsql set search_path = '' as $$
begin
  raise exception 'office_config_history is insert only';
end $$;
drop trigger if exists office_config_history_guard on public.office_config_history;
create trigger office_config_history_guard before update or delete on public.office_config_history
  for each row execute function public.office_config_history_guard();
revoke all on function public.office_config_history_guard() from public, anon, authenticated;

-- A Duo limit from the stored settings, clamped; the default when none is stored or it is not a number.
create or replace function public.office_duo_limit(p_key text, p_default integer, p_min integer, p_max integer) returns integer
  language plpgsql stable set search_path = '' as $$
declare
  v text;
begin
  select c.value->'limits'->>p_key into v from public.office_config c where c.key = 'duo';
  if v is null or v !~ '^\s*-?\d+(\.\d+)?\s*$' then
    return p_default;
  end if;
  return least(p_max, greatest(p_min, round(v::numeric)::integer));
end $$;
revoke all on function public.office_duo_limit(text, integer, integer, integer) from public, anon, authenticated;

-- 20261229_twin_opt_in.sql's guard with the counts from the settings.
create or replace function public.twin_trades_before_insert() returns trigger
  language plpgsql set search_path = '' as $$
declare
  v_held numeric;
  v_book record;
  v_day_max integer := public.office_duo_limit('tradesPerDay', 3, 0, 20);
  v_week_max integer := public.office_duo_limit('tradesPerWeek', 10, 0, 100);
  v_build_max integer := public.office_duo_limit('buildMaxFills', 60, 1, 200);
begin
  perform pg_advisory_xact_lock(hashtextextended('twin_book:' || new.book_id::text, 0));
  select user_id, status, enabled_at, last_build_day into v_book from public.twin_books where id = new.book_id;
  if v_book.user_id is distinct from new.user_id then
    raise exception 'twin_trades: book % is not this member''s', new.book_id;
  end if;
  if v_book.status = 'archived' or v_book.enabled_at is null then
    raise exception 'twin_trades: book % is off or archived', new.book_id;
  end if;
  if new.build then
    -- A build round's fills: only on the day the book's build round ran, at most buildMaxFills that day.
    if v_book.last_build_day is distinct from new.day then
      raise exception 'twin_trades: no build round ran for this book on %', new.day;
    end if;
    if (select count(*) from public.twin_trades where book_id = new.book_id and day = new.day and build) >= v_build_max then
      raise exception 'twin_trades: the build round already made % trades on %', v_build_max, new.day;
    end if;
  else
    if (select count(*) from public.twin_trades where book_id = new.book_id and day = new.day and not build) >= v_day_max then
      raise exception 'twin_trades: the copy already made % trades on %', v_day_max, new.day;
    end if;
    if (select count(*) from public.twin_trades where book_id = new.book_id and day > new.day - 7 and day <= new.day and not build) >= v_week_max then
      raise exception 'twin_trades: the copy already made % trades in the 7 days to %', v_week_max, new.day;
    end if;
  end if;
  if new.side = 'sell' then
    -- Held = the seed's shares plus net fills on record.
    select coalesce((
             select sum((x->>'shares')::numeric) from public.twin_books b, jsonb_array_elements(b.seed) x
             where b.id = new.book_id and upper(x->>'ticker') = new.ticker
           ), 0)
         + coalesce((
             select sum(case when t.side = 'buy' then t.shares else -t.shares end) from public.twin_trades t
             where t.book_id = new.book_id and t.ticker = new.ticker
           ), 0)
      into v_held;
    if new.shares > v_held + 0.000001 then
      raise exception 'twin_trades: sell of % % is more than the copy holds (no shorts)', new.shares, new.ticker;
    end if;
  end if;
  return new;
end $$;

revoke all on function public.twin_trades_before_insert() from public, anon, authenticated;
