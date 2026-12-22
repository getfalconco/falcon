# Kestrel operations panel: what exists, what is missing

Survey of 2026-12-22 (repo at 240a738 plus local changes, Supabase read with
read-only SELECTs only).

## What exists

- **Kestrel itself: only the public write-up.** `apps/web/app/research/kestrel/page.tsx`
  (and the card on `/research`). It says three approaches (S&P 500, a single
  model, the model inside Falcon's system) start in January 2027. The brief's
  fourth arm (20-day momentum) is not on that page yet.
- **No Kestrel tables.** `information_schema` has no `kestrel_*` table, view
  or function. No `pgboss` schema either: pg-boss is not installed and no
  Railway service is in the repo (the old workers were removed on 2026-11-08).
- **No Kestrel jobs.** Scheduled work runs on GitHub Actions
  (`.github/workflows/*.yml`) and one Netlify scheduled function (news
  sweep). None is Kestrel's.
- **No Kestrel run or cost records.** Kestrel is a separate experiment and
  shares no tables with other Falcon features.
- **No Kestrel pre-registration file**, so no commit hash to freeze against.
  Existing pre-registrations: `packages/engine/data/preregistration/`
  (`events-v1.json`, `events-v2-nt10k.json`, `flow-v1.json`, `options-v1.json`).
- **asOf data layer: Kestrel's own.** `apps/web/lib/kestrel/asof.ts`
  (`pgAsOfReader`) reads the underlying tables with an explicit asOf cutoff,
  each query in a read-only transaction: `lastBarDay` (prices_daily, a
  session's bar readable from 18:00 New York) and `lastStoryAt` (news_stories
  with an ok classification in news_classifications, published and classified
  by asOf). **No reader for options, insiders or short interest** (the tables
  exist: `options_daily`, `news_filings` form 4, `short_interest`).
- **Immutable trades and NAV:** Kestrel's proposed tables keep trades as the
  book of record (a trigger refuses UPDATE, DELETE and TRUNCATE), store NAV
  per day, and rebuild positions from trades in a view, with role grants on
  top.
- **Admin auth:** `lib/admin/session.ts` signed cookie after a Supabase
  sign-in whose email is on `ADMIN_EMAILS`. It carried no user id, so
  `ADMIN_USER_IDS` could not be checked; see "Changes to existing files".
- **New York clock and NYSE calendar:** `apps/web/lib/kestrel/clock.ts`
  (`nyClock`, `lastReadableSession`), over the engine's shared date helpers
  (`packages/engine/src/study/abnormal.ts` for holidays, `edgar-time.ts` for
  the New York offset), used for missed-run detection and freshness. Kestrel
  imports nothing from the Falcon Fund code (`packages/engine/src/fund`);
  a test in `lib/kestrel/kestrel.test.ts` enforces it.

## What is missing (and what the panel does meanwhile)

| Needed | Status | Panel now |
|---|---|---|
| Kestrel tables (experiment, portfolios, runs, decisions, trades, NAV, costs, freeze checks, deviations, status events, alerts) | missing: proposed migration below | seeded example data outside production; "not set up" notice in production |
| Pre-registration file `packages/engine/data/preregistration/kestrel-v1.json` with `modelId`, `prompts[{path, sha256}]`, `config` | missing (not created: it is the experiment's design, yours to write) | freeze check reads it when present, else the values stored in `kestrel_experiment` |
| Kestrel prompt files | missing | seeded hashes |
| Jobs: weekly decision, daily NAV, daily freeze check | missing | missed-run detection works from the schedule in `lib/kestrel/config.ts` |
| asOf readers for options, insiders, short interest in `lib/kestrel/asof.ts` | missing | shown as "No reader" (amber), not read around the layer |
| `ADMIN_USER_IDS` env var | not set in `.env.local` or Netlify | without it nobody gets in (404) |
| `KESTREL_ALERT_WEBHOOK_URL` | not set | Overview warning; nothing sent |

## Migration (applied 2026-12-22)

`apps/web/supabase/migrations/20261231_kestrel_ops.sql`, registered in
`packages/engine/scripts/migrate.ts` and made idempotent (it reruns with every
migrate). The two roles are created NOLOGIN; give them a password by hand to use
them.

- Eleven tables plus a `kestrel_positions` view rebuilt from trades.
- A trigger refuses UPDATE and DELETE (row) and TRUNCATE (statement) on every
  table except `kestrel_runs`, for every role including the owner.
- `kestrel_runs`: no DELETE/TRUNCATE; UPDATE only while `status = 'running'`
  and only `finished_at, status, portfolios_processed, retries, error` (a job
  finishing its own run). A finished run never changes.
- Roles: `kestrel_web` (the panel: SELECT only plus EXECUTE on three
  functions), `kestrel_engine` (the jobs: INSERT, plus the column UPDATE on
  runs). anon/authenticated get nothing, service_role SELECT only. RLS on.
- Functions (SECURITY DEFINER, EXECUTE revoked from PUBLIC):
  `kestrel_set_status` (pause or resume plus its `pause` deviation entry in one
  transaction, advisory lock, refuses blank reason and no-op changes),
  `kestrel_add_deviation` (refuses type `pause`), `kestrel_claim_alert`
  (alert dedupe, true once per key).
- After applying: give both roles a login password by hand and set
  `KESTREL_DATABASE_URL` for the panel.

## Changes to existing files

- `apps/web/lib/admin/session.ts`: the admin cookie also carries `uid` (the
  Supabase user id); `signAdminSession(email, now, uid?)`. Old cookies keep
  working for the rest of the admin; Kestrel needs a fresh sign-in.
- `apps/web/app/api/admin/session/route.ts`: passes `user.id` when signing.
- `apps/web/middleware.ts`: `/admin/kestrel*` (and `/kestrel*` on the admin
  host) answers 404, not the sign-in redirect, without an admin session.
- `apps/web/app/admin/_components/AdminShell.tsx`: "Kestrel" in the Main rail
  (the old "Falcon Duo" admin page was removed).
