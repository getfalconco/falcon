-- Falcon Fund: the virtual investment office at getfalcon.co/hedgefund.
--
-- Written by the engine CLI packages/engine/src/cli/falcon-fund.ts (GitHub
-- Actions workflow falcon-fund.yml), read by the website's
-- apps/web/lib/fund/server.ts. Every record is kept whole in `body` (the
-- engine's types in packages/engine/src/fund/types.ts); the other columns
-- are for filtering and order. Before this migration is applied the engine
-- and the local website use the file store (<repo>/.falcon-fund).
--
-- NOT registered in packages/engine/scripts/migrate.ts on purpose: apply it
-- by hand once the experiment is approved.
--
--   fund_runs      every agent run: inputs (time-stamped), thinking summary,
--                  reasoning, outputs, model, tokens, cost
--   fund_messages  messages between departments
--   fund_docs      data packs, macro views, idea notes, quant reports,
--                  proposals, risk reviews, compliance records, executions,
--                  daily reports, committee minutes, letters, wake triages
--   fund_trades    paper fills (insert only)
--   fund_nav       daily fund value against the S&P 500
--   fund_wakes     news wake-ups and the stories that caused them
--   fund_slots     the daily schedule's slots and their status
--   fund_state     one row: inception, limits in force, wake cursor

create table if not exists public.fund_runs (
  id text primary key,
  day date not null,
  at timestamptz not null,
  body jsonb not null,
  updated_at timestamptz not null default now()
);
create index if not exists fund_runs_day_idx on public.fund_runs (day, at);
create index if not exists fund_runs_agent_idx on public.fund_runs ((body->>'agentId'), at desc);

create table if not exists public.fund_messages (
  id text primary key,
  day date not null,
  at timestamptz not null,
  body jsonb not null,
  updated_at timestamptz not null default now()
);
create index if not exists fund_messages_day_idx on public.fund_messages (day, at);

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

create table if not exists public.fund_nav (
  id text primary key,
  day date not null,
  at timestamptz not null,
  body jsonb not null,
  updated_at timestamptz not null default now()
);
create index if not exists fund_nav_day_idx on public.fund_nav (day, at);

create table if not exists public.fund_wakes (
  id text primary key,
  day date not null,
  at timestamptz not null,
  body jsonb not null,
  updated_at timestamptz not null default now()
);
create index if not exists fund_wakes_day_idx on public.fund_wakes (day, at);

create table if not exists public.fund_slots (
  id text primary key,
  day date not null,
  at timestamptz not null,
  body jsonb not null,
  updated_at timestamptz not null default now()
);
create index if not exists fund_slots_day_idx on public.fund_slots (day, at);

create table if not exists public.fund_state (
  key text primary key,
  body jsonb not null,
  updated_at timestamptz not null default now()
);

-- Fills are the fund's book of record: never changed or removed.
create or replace function public.fund_trades_immutable() returns trigger
  language plpgsql as $$
begin
  raise exception 'fund_trades is the paper book of record: % refused. Book a correcting trade instead.', tg_op;
end $$;

drop trigger if exists fund_trades_no_update on public.fund_trades;
create trigger fund_trades_no_update before update or delete on public.fund_trades
  for each row execute function public.fund_trades_immutable();

-- Server only: the engine (DATABASE_URL) writes, the website reads with the service role.
alter table public.fund_runs enable row level security;
alter table public.fund_messages enable row level security;
alter table public.fund_docs enable row level security;
alter table public.fund_trades enable row level security;
alter table public.fund_nav enable row level security;
alter table public.fund_wakes enable row level security;
alter table public.fund_slots enable row level security;
alter table public.fund_state enable row level security;
revoke all on public.fund_runs, public.fund_messages, public.fund_docs, public.fund_trades, public.fund_nav, public.fund_wakes, public.fund_slots, public.fund_state from anon, authenticated, public;
grant all on public.fund_runs, public.fund_messages, public.fund_docs, public.fund_trades, public.fund_nav, public.fund_wakes, public.fund_slots, public.fund_state to service_role;

notify pgrst, 'reload schema';
