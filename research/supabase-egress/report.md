# Supabase egress: what drives it and how to get under 5.5 GB per cycle

Date: 2026-12-12. Investigation only: no code, workflow, schedule, env or schema was changed. Target: from 2027-01-11, egress under 5.5 GB per billing cycle.

## TL;DR

- The usage dashboard was **not reachable**: no Supabase access token, CLI login or Management API credential exists locally or in the repo secrets (names: ANTHROPIC_API_KEY, DATABASE_URL, DATABENTO_API_KEY, EIA_API_KEY, NETLIFY_AUTH_TOKEN, NETLIFY_SITE_ID). Everything below comes from code plus `pg_stat_statements` (reset 2026-11-08 19:34 UTC, so 33.95 days of data; 2,600 entries against a max of 5,000, so nothing was evicted).
- At today's rates egress is roughly **125 to 165 GB per month**, about 25x the target. One job (news-classify live, every 15 minutes) is about 110 GB of that, and nearly all of it is one step that re-reads three whole tables on every run. The rest is mainly the Today brief, the Sightings feed and a few small per-minute reads.
- Seven code-only fixes (no migration needed) bring it to about **4.9 GB per month**: under the cap, with little margin. Running research scripts against a local snapshot brings it to about **3.6 GB**.

## Method

- `pg_stat_statements` gives calls and rows per statement for every role. Rows sent over a direct Postgres connection (role `postgres`: GitHub Actions jobs, Netlify functions and API routes using DATABASE_URL, local scripts and dev servers) leave Supabase, so they are egress.
- Bytes per row: measured by sampling (`TABLESAMPLE` / `LIMIT`) the exact column list of each query, taking `octet_length(row::text)` and adding about 4 bytes of wire framing per column. The Postgres wire protocol is uncompressed text, so these are close to the real figures (TLS adds 1 to 3 %).
- PostgREST (role `service_role`, supabase-js) reports 1 row per call (the JSON body), so for those a representative body was measured with `json_agg`. These are **upper bounds**: if the gateway gzips responses to the Node clients, real egress is 3 to 5x lower.
- Internal traffic is not counted: PostgREST schema-cache reloads (`authenticator`) and Supavisor's `pgbouncer.get_auth`. Auth (21k tiny statements), Storage (143 calls) and Realtime (unused) are negligible. There are no browser-side data queries: `anon` ran 12 statements, `authenticated` none.
- Runs per day come from `.github/scripts/ticker.mjs` (the Ticker dispatches the workflows; their own crons are fallbacks). Checked against the DB: `news_classify_runs` shows 97 to 100 live runs a day since 2026-12-03.

## Table sizes (largest)

| table | total | rows | note |
|---|---|---|---|
| prices_daily | 475 MB | 3.07 M | ~46 B/row as OHLCV text |
| portfolio_snapshots | 106 MB | 777 | mostly index/bloat |
| short_interest | 71 MB | 314 k | |
| historical_events | 53 MB | 54 k | |
| news_filings | 32 MB | 24 k | `documents` jsonb, `summary` |
| options_daily | 30 MB | 33 k | `metrics` jsonb ~780 B |
| news_items | 25 MB | 34 k | |
| news_stories | 23 MB | 28 k | 664 B/row with `body` |
| news_classifications | 20 MB | 30.6 k | 382 B/row as `select *` |
| news_processing | 17 MB | 1.6 k | `result` jsonb 24 KB/row |
| news_outcomes | 12 MB | 47.9 k | 197 B/row |

Wide single values that are read often:
- `filing_sweep_state.ciks` (jsonb): 258 KB as text.
- `news_sweep_state.universe` (text[]): 25.5 KB.
- `sightings_cards.card` (jsonb): 6 KB each; the 162 live cards total 1.0 MB.

## Top 10 offenders (current rate, GB per month; month = 30 days)

### 1. news-classify live: measurePending, ~98 GB/month

`packages/engine/src/news/pipeline.ts` `measurePending()` runs at the end of every live run (`cli/news-classify.ts` `cmdLive`), 97 runs a day (ticker.mjs `7,22,37,52 * * * *`). Per run:

| read | code | rows now | bytes/row | per run |
|---|---|---|---|---|
| `select * from news_classifications order by id` | `PgSink.readClassifications` | 30,600 | ~466 | 14.3 MB |
| all of `news_outcomes` | `PgSink.readOutcomes` | 47,900 | ~257 | 12.3 MB |
| stories of every pending label, with `body` | `PgSink.readStories(ids)` | 11,100 | ~615 | 6.8 MB |
| prices of pending tickers | `readStockBars` | ~6,600 | ~46 | 0.3 MB |
| **total** | | | | **~33.7 MB** |

33.7 MB x 97 runs x 30 = **~98 GB/month**, and it grows with the tables (about +1.2k labels and +3k outcomes a day).

Why it is waste: every ok label already has its 1-session outcome rows. All 11,115 pending labels are 5-session windows from the last week, which cannot close before the next prices update. New outcomes can only appear once a day, yet the step downloads about 34 MB 97 times a day.

Cross-check against the cumulative stats (everything since live started 2026-12-03, 9.3 days):
- classifications: 16.6 M rows x 466 B = 7.8 GB
- outcomes: 16.7 M x 257 B = 4.3 GB
- stories by id: 8.0 M x 736 B (older `select *`) + 2.9 M x 615 B = 7.7 GB
- total: 19.8 GB in 9.3 days = 2.1 GB/day, averaged over a period when the tables were smaller

Confidence: high.

### 2. /api/today/brief template, 6 to 39 GB/month

`apps/web/lib/today/brief-server.ts` `loadStories()` selects large jsonb subtrees of `news_processing.result` for every processed story in the edition window:
- `affected`: 6.4 KB on average
- `facts`: 4.4 KB
- `market.moves`: 3.0 KB
- `story`: 0.4 KB

That is 15.8 KB/row x 1,288 rows (last 3 days) = **20 MB per call**.

`today_briefs` is empty and no workflow runs `today-brief`, so `servedBrief()` always falls back to the template. The only protection is a 5-minute in-memory cache per warm instance plus `s-maxage=60`.

Observed: 209 calls since the file was created on 2026-12-10, about 100 a day at ~13 MB average. That figure includes local `next dev` against production, which also counts as egress.
- Production only: 10 to 30 calls a day x 20 MB = 6 to 18 GB/month.
- At the observed rate: about 39 GB/month.

Confidence: high on the size per call, low on the call rate.

### 3. news-classify live: other reads, ~10 GB/month

Per run:
- `readKnownStories`: about 10,500 rows x 262 B = 2.75 MB
- `PgSink.classified()`, which reads every story id ever labeled: 8k on average, about 27k now, x 26 B = 0.2 to 0.7 MB
- `readUniverse` (`ciks` + `universe`): 0.28 MB

3.3 to 3.7 MB x 97 x 30 = **~10 GB/month**. Check: `readKnownStories` alone was 9.4 M rows x 262 B = 2.5 GB in 9.3 days. Confidence: high.

### 4. /api/sightings, ~6.6 GB/month (upper bound)

- The route (`app/api/sightings/route.ts`) reads up to 200 full `card` jsonb rows per request: 0.997 MB.
- `lib/workspace/sightings.ts` polls every 5 minutes in every open Workspace tab, hidden tabs included.
- The requests use `cache: "no-store"`, carry an Authorization header and are keyed per `?tickers=`, so the CDN rarely helps.
- The cards only change when the sightings job writes (up to 4 times a weekday).

7,495 calls / 33.95 days = 221 a day x 1.0 MB x 30 = **6.6 GB/month**, or about 1.5 GB if the gateway gzips. Confidence: medium.

### 5. chokepoint-ais hourly rebuildDaily, 1.2 GB/month now, ~7.8 GB/month by mid-February

`chokepoint-ais/run.ts` `rebuildDaily()` runs every hour and reads all crossings since `DAILY_DAYS + 30` = 70 days back.
- Today that is the whole table: 9,167 rows (about 1,000 a day) x ~150 B = 1.4 MB, plus a 48 h read of 0.3 MB. 1.7 MB x 24 x 30 = **1.2 GB/month**.
- Once the 70-day window fills (about 70k rows): 10.8 MB x 24 x 30 = **~7.8 GB/month**, above the cap on its own.

Confidence: high.

### 6. news-sweep lease returns `universe` every minute, ~1.1 GB/month

`apps/web/lib/news/store.ts` `acquire()` runs `update news_sweep_state ... returning universe, ...` 1,440 times a day: 25.5 KB x 1,440 x 30 = **1.1 GB/month**. The filings lease already avoids this: it returns `ciks_at` and keeps `ciks` in a warm-instance cache.

The other per-minute reads are small: the tier query in `lib/news/schedule.ts` (~3 KB, about 0.13 GB/month) and the filings lease (about 0.03 GB). Confidence: high.

### 7. `filing_sweep_state.ciks` (258 KB) read whole, ~1.0 GB/month

There were 2,164 reads:
- the engine's `readUniverse` (every news-classify run, and news-score)
- `apps/web/lib/news/process/run.ts` (30-minute cache)
- `readTickerNames` in the sweep (hourly cache per warm instance)

About 130 a day x 258 KB x 30 = **~1.0 GB/month**. The callers only need ticker -> name (and ticker -> CIK).

Already fixed: the old filings lease returned `ciks` on every run (6,902 x 258 KB = 1.8 GB since 2026-11-08). Confidence: medium.

### 8. Local research and one-off scripts, ~1.3 GB/month (bursty)

From `research/earnings-forecast/*.ts` and `packages/engine/scripts/*`, which no workflow runs:
- OHLCV for all tickers over a date range: 6 calls, 10.0 M rows x 74 B = 0.74 GB
- the whole `prices_daily`: 3 calls, 2.85 M x 74 B = 0.21 GB
- closes for ticker lists: 8.3 M x 37 B = 0.31 GB
- `historical_events` scans: 0.12 GB

About 1.4 GB in 34 days. Confidence: medium.

### 9. Stock, prices and options routes (PostgREST), ~0.5 GB/month (upper bound)

- `lib/prices-api.ts` full OHLCV history: 4,982 x ~60 KB = 0.30 GB
- `lib/earnings-move-server.ts` per ticker: 8,681 x ~17 KB = 0.15 GB
- `options_latest` whole view: 174 x 570 KB = 0.10 GB
- Stock page chart, news, link-stats and profile: narrow queries with CDN caching, under 0.05 GB together
- `/api/graph` and `/api/tickers`: read bundled files, not the DB

Totals above are per 34 days. Confidence: medium.

### 10. Small recurring jobs, ~0.7 GB/month

- options-daily store: `metrics` for about 1,200 tickers per call, 0.26 GB/month
- `/api/news/process` and news-process-auto: the full 26 KB `result` per lookup, 0.23 GB/month
- the sweep tier query: 0.13 GB/month
- everything else: under 0.05 GB each

### Summary

| # | offender | GB/month now | confidence |
|---|---|---|---|
| 1 | news-classify live: measurePending | ~98 (growing) | high |
| 2 | /api/today/brief template | 6 to 39 | size high, rate low |
| 3 | news-classify live: other reads | ~10 | high |
| 4 | /api/sightings | ~6.6 (upper bound) | medium |
| 5 | chokepoint-ais rebuildDaily | 1.2, then ~7.8 | high |
| 6 | news-sweep lease `universe` | ~1.1 | high |
| 7 | `ciks` reads | ~1.0 | medium |
| 8 | local research scripts | ~1.3 | medium |
| 9 | stock/prices/options routes | ~0.5 | medium |
| 10 | small recurring jobs | ~0.7 | medium |
| | **total** | **~125 to 165** | |

## Fixes, ranked by GB saved per effort (S = under an hour, M = a few hours)

| # | fix | saves GB/month | effort | migration |
|---|---|---|---|---|
| F1 | measurePending: SQL anti-join, only for windows that can close, only when prices moved | ~97 | S to M | no |
| F2 | Today brief: fewer fields, top N stories, longer cache (or fill `today_briefs`) | 6 to 39 | S (+M) | no |
| F3 | news-classify: filter known stories by symbol, check candidate ids only, cache universe/ciks | ~9 | S | no |
| F4 | Sightings: in-function cache keyed on `max(generated_at)`, 15-minute polling in visible tabs only | ~6 | S | no |
| F5 | chokepoint-ais: rebuild daily once a day, or count in SQL | 1.1 now, 7.5 later | S | no |
| F6 | news-sweep lease: return `universe_at` and cache `universe` (as `readCiks` does) | ~1.05 | S | no |
| F7 | `ciks`: cache by `ciks_at`, or read only the needed keys | ~0.9 | S (M with a table) | optional |
| F8 | research scripts: read a local snapshot of prices_daily and historical_events | ~1.2 | S | no |
| F9 | small items: options store keys, stock range only, process `result` only once done | ~0.5 | S each | no |

### F1 (saves ~97 GB)

- Replace `readClassifications()`, `readOutcomes()` and the JS diff with one anti-join that returns only the missing (classification, story, ticker, window) pairs. The primary key `news_outcomes_pkey (classification_id, ticker, window_sessions)` already covers this.
- Keep only pairs whose window can close by `lastPriceDate`, and read stories without `body`.
- Skip the step entirely when `max(prices_daily.date)` has not changed. That can be derived from the data, or kept as a watermark column (which needs a migration).
- After the fix: about 1 heavy run a day; residual under 0.3 GB/month.
- Stopgap (a schedule change, so the user decides): running live every 30 or 60 minutes halves or quarters items 1 and 3.

### F2 (saves 6 to 39 GB)

- Select only the needed fields and sub-keys (probably the primary's move, not all of `affected` or `market.moves`), and rank and limit in SQL to 40 to 60 stories.
- Raise `TEMPLATE_TTL_MS` from 5 to 15 minutes and `s-maxage` from 60 to 300.
- Best option: schedule `today-brief` on the Ticker (a workflow change) so the route reads one row. The table already exists.
- Avoid running local dev against production for the Today page.

### F3 (saves ~9 GB)

- `readKnownStories`: add `and symbols && $2::text[]` with the new rows' symbols.
- `classified()`: limit it to the candidate ids. `readUnclassifiedStories` already excludes labeled stories.
- `readUniverse`: use the Actions cache keyed by `ciks_at` / `universe_at`, or see F7.

### F4 (saves ~6 GB)

- Cache the cards in module memory, and re-read only when `select max(generated_at) from sightings_cards` changes.
- In `useSightings`: poll only while the tab is visible, and raise `REFRESH_MS` from 5 to 15 minutes.
- Optional: send a slim card in the list and the full card per id.

### F5 (saves 1.1 GB now, 7.5 GB at steady state)

- Rebuild daily rows once a day, either in code (when the newest daily row is older than today) or by passing `--no-daily` on all hours but one (a workflow change).
- Or group in SQL by gate, day, direction and category with `count(distinct mmsi)`.

### F6 (saves ~1.05 GB)

- Return only `universe_at, last_symbol, lease_owner, lease_until`, and cache `universe` by `universe_at`.
- Or slice the next N symbols after `last_symbol` in SQL.

### F7 (saves ~0.9 GB)

- Cache by `ciks_at` everywhere, or read only the needed keys.
- With a migration: a `sec_tickers(ticker, cik, name)` table.

### F8 (saves ~1.2 GB)

- Snapshot the big tables to a local file (gitignored `research/.cache`), and fetch only the newer days from production.

## Would this get under 5.5 GB per cycle?

Yes, with F1 to F7. Expected residual per month:

| part | GB/month after fixes |
|---|---|
| news-classify | ~0.8 |
| today brief | ~0.3 |
| sightings | ~0.3 |
| chokepoint (daily rebuild at steady state) | ~0.3 |
| sweeps + ciks | ~0.3 |
| stock/prices/options routes | ~0.5 |
| small jobs | ~0.7 |
| research (without F8) | ~1.3 |
| tail | ~0.4 |
| **total** | **~4.9** (about 3.6 with F8) |

- F1 and F2 alone take it from about 150 to about 25 GB; F1 to F4 take it under about 10.
- The current cycle will go over regardless; ship F1 first.
- Re-run these read-only pg_stat queries weekly to catch new hot queries.
- A Supabase personal access token would let the Management API usage numbers confirm these estimates.

## Things that need a migration (ask the user)

None of F1 to F6 or F8 needs one. Optional ones:
1. A `sec_tickers` table instead of the 258 KB `ciks` jsonb (F7).
2. A "measured through" watermark on `news_classify_runs` or a one-row state table (an F1 variant).
3. A table for stored daily chokepoint counts (an F5 variant; check `chokepoint_transits_ais` first).

These change workflows or schedules, so they need the user's approval too:
- putting `today-brief` on the Ticker (F2)
- passing `--no-daily` to chokepoint-ais (F5)
- running news-classify less often (the F1 stopgap)

## Side findings

- Every workflow run re-applies the migration files (prices 545 times, options 547, news classification 449). That triggered 9,441 PostgREST schema-cache reloads in 34 days: not billed egress, but wasted CPU. Checking `schema_migrations` before running a file would stop it.
- `news_processing` has no done rows after 2026-12-10 (114 that day, 693 the day before). This matches the Anthropic credit running out on 2026-12-11.
