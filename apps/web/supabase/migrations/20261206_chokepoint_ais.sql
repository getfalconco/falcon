-- Falcon's own chokepoint transit count from live AIS (the "nowcast"):
-- ships crossing a gate line drawn across each of the 28 IMF PortWatch
-- chokepoints (packages/engine/src/chokepoint-ais/gates.ts), counted from
-- Open Waters AIS by the GitHub Actions workflow
-- .github/workflows/chokepoint-ais.yml (hourly,
-- packages/engine/src/cli/chokepoint-ais.ts). GET /api/chokepoints shows the
-- calibrated daily estimate as preliminary for the days after PortWatch's
-- last complete day; PortWatch's own number replaces it once published.
--
-- public.chokepoint_ais_crossings   one row per ship passage through a gate.
--   chokepoint_id    PortWatch id ("chokepoint3").
--   crossed_at       when the track crossed the gate line (interpolated).
--   direction        +1 / -1: ended up left / right of the gate's a->b line;
--                    direction_label names it ("northbound").
--   ship_type        AIS ship and cargo type code; category: tanker (80-89),
--                    cargo (70-79), other.
--   length_m, beam_m from the ship's static AIS data.
--   method           snapshot (two hourly fixes either side), track (the
--                    ship's Open Waters track), backfill (a one-off
--                    historical pass; not used for the nowcast).
--   One passage per ship and gate within 6 hours (deduped by the job).
--
-- public.chokepoint_ais_runs   one row per job run: the time window it
--   watched (window_from, window_to) and its gates (gate_ids, null for all),
--   used for each day's observed hours.
--
-- public.chokepoint_transits_ais   one row per chokepoint and UTC day,
--   rebuilt for the last 40 days on every run.
--   n_total          the raw count: commercial crossings (cargo + tanker),
--                    PortWatch's n_total definition.
--   n_tanker, n_cargo, n_other (non-commercial, not compared).
--   by_type          {"direction": {label: n}, "size": {class: n}} (commercial).
--   observed_hours   hours of that day the job watched (a day under 20 is
--                    incomplete and gets no estimate).
--   calibrated       round(n_total * factor): the nowcast; calibrated_tanker
--                    the same for tankers. Null when coverage is insufficient.
--   factor           median PortWatch / ours over up to 28 earlier days both
--                    have (point in time: never the day itself or later).
--   status           ok | insufficient (AIS coverage too thin or unstable to
--                    calibrate) | incomplete (day not fully watched).
--   coverage         the calibration's inputs: overlap days, ratio median and
--                    quartiles, spread, our median daily count, zero days,
--                    share of PortWatch's traffic seen, reason when refused.
--
-- Server only (DATABASE_URL / service role): RLS on with no policies, nothing
-- granted to anon or authenticated. Additive and idempotent; applied by
-- `pnpm --filter @falcon/engine run migrate`.
--
-- Rollback:
--   drop table if exists public.chokepoint_transits_ais;
--   drop table if exists public.chokepoint_ais_runs;
--   drop table if exists public.chokepoint_ais_crossings;

create table if not exists public.chokepoint_ais_crossings (
  chokepoint_id text not null,
  mmsi bigint not null,
  crossed_at timestamptz not null,
  direction smallint not null check (direction in (-1, 1)),
  direction_label text not null default '',
  ship_type smallint,
  category text not null check (category in ('tanker', 'cargo', 'other')),
  length_m real,
  beam_m real,
  name text,
  method text not null check (method in ('snapshot', 'track', 'backfill')),
  detected_at timestamptz not null default now(),
  primary key (chokepoint_id, mmsi, crossed_at)
);

create index if not exists chokepoint_ais_crossings_time_idx on public.chokepoint_ais_crossings (crossed_at);

create table if not exists public.chokepoint_ais_runs (
  id bigint generated always as identity primary key,
  window_from timestamptz not null,
  window_to timestamptz not null,
  mode text not null default 'live' check (mode in ('live', 'backfill')),
  calls integer not null default 0,
  tracks integer not null default 0,
  crossings integer not null default 0,
  gate_ids text[],
  created_at timestamptz not null default now()
);

create index if not exists chokepoint_ais_runs_to_idx on public.chokepoint_ais_runs (window_to);

create table if not exists public.chokepoint_transits_ais (
  chokepoint_id text not null,
  date date not null,
  n_total integer not null check (n_total >= 0),
  n_tanker integer not null default 0,
  n_cargo integer not null default 0,
  n_other integer not null default 0,
  by_type jsonb not null default '{}'::jsonb,
  observed_hours real not null default 0,
  calibrated integer,
  calibrated_tanker integer,
  factor double precision,
  status text not null check (status in ('ok', 'insufficient', 'incomplete')),
  coverage jsonb not null default '{}'::jsonb,
  computed_at timestamptz not null default now(),
  primary key (chokepoint_id, date)
);

create index if not exists chokepoint_transits_ais_date_idx on public.chokepoint_transits_ais (date);

alter table public.chokepoint_ais_crossings enable row level security;
alter table public.chokepoint_ais_runs enable row level security;
alter table public.chokepoint_transits_ais enable row level security;
revoke all on table public.chokepoint_ais_crossings from anon, authenticated;
revoke all on table public.chokepoint_ais_runs from anon, authenticated;
revoke all on table public.chokepoint_transits_ais from anon, authenticated;

comment on table public.chokepoint_transits_ais is
  'Falcon AIS nowcast: daily commercial ship crossings per IMF PortWatch chokepoint from Open Waters AIS, raw and calibrated to PortWatch; preliminary until PortWatch publishes the day.';
