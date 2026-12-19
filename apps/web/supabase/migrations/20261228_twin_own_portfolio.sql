-- The Twin builds its own portfolio (2026-12-19): instead of copying a member's
-- holdings, Falcon starts with the same money (the book's start value) and
-- builds a portfolio of its own in one build round, then manages it.
--
--   twin_books.built_at        when the book's build round filled (null: not built yet)
--   twin_books.last_build_day  the New York day of the last build round (one a day per book)
--   twin_trades.build          a fill of a build round: exempt from the 3 a day and 10 in 7 days
--                              counts (and not counted in them), allowed only on the book's build day
--
-- Additive and idempotent: no row is changed or removed. The no-short rule and
-- the insert-only guard stay as they were.

alter table public.twin_books add column if not exists built_at timestamptz;
alter table public.twin_books add column if not exists last_build_day date;
alter table public.twin_trades add column if not exists build boolean not null default false;

create or replace function public.twin_trades_before_insert() returns trigger
  language plpgsql set search_path = '' as $$
declare
  v_held numeric;
begin
  perform pg_advisory_xact_lock(hashtextextended('twin_book:' || new.book_id::text, 0));
  if (select user_id from public.twin_books where id = new.book_id) is distinct from new.user_id then
    raise exception 'twin_trades: book % is not this member''s', new.book_id;
  end if;
  if new.build then
    -- A build round's fills: only on the day the book's build round ran, at most 60 that day.
    if (select last_build_day from public.twin_books where id = new.book_id) is distinct from new.day then
      raise exception 'twin_trades: no build round ran for this book on %', new.day;
    end if;
    if (select count(*) from public.twin_trades where book_id = new.book_id and day = new.day and build) >= 60 then
      raise exception 'twin_trades: the build round already made 60 trades on %', new.day;
    end if;
  else
    if (select count(*) from public.twin_trades where book_id = new.book_id and day = new.day and not build) >= 3 then
      raise exception 'twin_trades: the copy already made 3 trades on %', new.day;
    end if;
    if (select count(*) from public.twin_trades where book_id = new.book_id and day > new.day - 7 and day <= new.day and not build) >= 10 then
      raise exception 'twin_trades: the copy already made 10 trades in the 7 days to %', new.day;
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
