-- Falcon Duo is off until the member starts it (2026-12-19), and it starts as
-- a paper copy of the member's portfolio that Falcon improves in their style.
--
--   twin_books.enabled_at        when the member started Duo (null: off; no build, no rounds)
--   twin_books.archived_at       when a Reset retired this book (status 'archived'); its trades stay
--   twin_books.prompt_hidden_at  when the member chose Not now on the Activate popup
--   twin_books.seed_cash         the US dollar cash the copy started with (its style's cash share)
--   twin_books.status            adds 'archived': a reset book, read only; one book a member is not archived
--
-- Additive: no row is changed or removed. Existing books have enabled_at null,
-- so they are off until their member starts Duo. The one-book-per-member
-- unique constraint becomes a partial unique index over books that are not
-- archived, so a Reset can keep the old book (twin_trades stays immutable).

alter table public.twin_books add column if not exists enabled_at timestamptz;
alter table public.twin_books add column if not exists archived_at timestamptz;
alter table public.twin_books add column if not exists prompt_hidden_at timestamptz;
alter table public.twin_books add column if not exists seed_cash numeric(18, 4);

alter table public.twin_books drop constraint if exists twin_books_status_check;
alter table public.twin_books add constraint twin_books_status_check check (status in ('active', 'paused', 'archived'));

alter table public.twin_books drop constraint if exists twin_books_user_id_key;
create unique index if not exists twin_books_user_live_idx on public.twin_books (user_id) where status <> 'archived';
create index if not exists twin_books_user_idx on public.twin_books (user_id, created_at desc);

-- No fill into a book that is off or archived (code checks too; this is the floor).
create or replace function public.twin_trades_before_insert() returns trigger
  language plpgsql set search_path = '' as $$
declare
  v_held numeric;
  v_book record;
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
    -- A build round's fills: only on the day the book's build round ran, at most 60 that day.
    if v_book.last_build_day is distinct from new.day then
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

-- Reset: the member's live book is archived and a new one starts as a copy of
-- their portfolio now, switched on, in one transaction (the transaction
-- pooler runs one statement at a time). p: { user_id, currency, start_value,
-- seed, seed_cash }. Returns the new book.
create or replace function public.office_twin_reset(p jsonb) returns jsonb
  language plpgsql set search_path = '' as $$
declare
  v_user uuid := (p->>'user_id')::uuid;
  v_new public.twin_books;
begin
  perform pg_advisory_xact_lock(hashtextextended('twin_member:' || v_user::text, 0));
  update public.twin_books set status = 'archived', archived_at = now(), updated_at = now()
    where user_id = v_user and status <> 'archived';
  insert into public.twin_books (user_id, currency, start_value, seed, seed_cash, cash, positions, enabled_at)
    values (v_user, coalesce(p->>'currency', 'USD'), greatest(0, coalesce((p->>'start_value')::numeric, 0)), coalesce(p->'seed', '[]'::jsonb),
            coalesce((p->>'seed_cash')::numeric, 0), coalesce((p->>'seed_cash')::numeric, 0), coalesce(p->'seed', '[]'::jsonb), now())
    returning * into v_new;
  return to_jsonb(v_new);
end $$;

revoke all on function public.office_twin_reset(jsonb) from public, anon, authenticated;
