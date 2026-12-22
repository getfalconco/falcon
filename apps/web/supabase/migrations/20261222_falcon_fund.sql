-- Falcon Fund: the virtual investment office's tables that are still kept.
--
-- The fund's runner, pages and its other tables (fund_runs, fund_messages,
-- fund_nav, fund_wakes, fund_slots, fund_state) were removed on 2026-12-22.
-- The Analyst Office still reads the fund's analysis documents from fund_docs
-- (through the office_doc_index view, migration 20261226_analyst_office.sql),
-- and fund_trades keeps the old paper fills. Nothing writes either any more.
-- Every record is kept whole in `body`; the other columns are for filtering
-- and order.
--
--   fund_docs      data packs, macro views, idea notes, quant reports,
--                  proposals, risk reviews, compliance records, executions,
--                  daily reports, committee minutes, letters, wake triages
--   fund_trades    paper fills (insert only)

create table if not exists public.fund_docs (
  id text primary key,
  day date not null,
  at timestamptz not null,
  body jsonb not null,
  updated_at timestamptz not null default now()
);
create index if not exists fund_docs_day_idx on public.fund_docs (day, at);
create index if not exists fund_docs_kind_idx on public.fund_docs ((body->>'kind'), at desc);

create table if not exists public.fund_trades (
  id text primary key,
  day date not null,
  at timestamptz not null,
  body jsonb not null,
  updated_at timestamptz not null default now()
);
create index if not exists fund_trades_day_idx on public.fund_trades (day, at);

-- Fills are the fund's book of record: never changed or removed.
create or replace function public.fund_trades_immutable() returns trigger
  language plpgsql as $$
begin
  raise exception 'fund_trades is the paper book of record: % refused. Book a correcting trade instead.', tg_op;
end $$;

drop trigger if exists fund_trades_no_update on public.fund_trades;
create trigger fund_trades_no_update before update or delete on public.fund_trades
  for each row execute function public.fund_trades_immutable();

-- Server only: the website reads with the service role.
alter table public.fund_docs enable row level security;
alter table public.fund_trades enable row level security;
revoke all on public.fund_docs, public.fund_trades from anon, authenticated, public;
grant all on public.fund_docs, public.fund_trades to service_role;

notify pgrst, 'reload schema';
