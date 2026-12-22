# Options and order-flow core

Data and math for the options hypotheses (4 to 7) and the stock-flow
hypotheses (1, 3) in the vault note `Falcon/Engine/Options Signals.md`.
Everything is pure and tested except the fetchers in `client.ts` and
`rates.ts`.

| File | What |
| --- | --- |
| `cost.ts` | Spend guard: shared ledger, lock, budgets, on-disk response cache |
| `client.ts` | Databento HTTP client (the only way to pull), record parsers, day-level fetchers |
| `math.ts` | Normal CDF, Black-Scholes-Merton with dividend yield, Greeks, Brent, IV, quote screen |
| `american.ts` | Bjerksund-Stensland 2002, CRR tree, bivariate normal, American IV |
| `rates.ts` | FRED DTB3 risk-free rate, Yahoo trailing dividend yield |
| `surface.ts` | Per underlying-day features from an end-of-day snapshot |
| `cards.ts` | The Sightings card block (`RippleOptions`): implied moves raw and beyond the market, matched comparison with a hit's record, beta |
| `chains.ts` | Shared core: snapshot choice, batched quote pulls (caps, account refusals, deadline), per-ticker records |
| `sightings-options.ts` | Shared helpers from the old Sightings options job (`capFromEnv`, skip reasons, `attachOptions`), used by `daily.ts` and the prices job |
| `daily.ts` | The daily universe job: graph tickers, liquidity gate, caps in Supabase, store writes |
| `store.ts` | Supabase `options_daily` (records, skips, IV percentile) and `options_spend` (persistent ledger) |

Tests: `test/options-math.test.ts`, `test/options-cost.test.ts`,
`test/options-surface.test.ts`; fixtures (real KLAC records, trimmed) live
locally in `test/fixtures/options/` and are not committed (Databento licence);
the suites that need them skip when the files are missing.

## Options on Sightings cards (removed)

The Sightings run that priced the tickers on its cards was removed on
2026-12-22 with the rest of the Sightings engine (git history has it). The
blocks already stored on the cards stay; `sightings-options.ts` keeps only
the helpers the daily job still uses.

## Options for the whole universe, daily

`daily.ts` (`pnpm --filter @falcon/engine run options-daily`, workflow
`.github/workflows/options-daily.yml`, weekdays 22:00 UTC plus 05:30 UTC
Tuesday to Saturday) prices every US-listed graph ticker (`data/graph.json`,
about 1,600) that passes the liquidity gate (price > $5, 20-day median dollar
volume >= $5M, Yahoo closes as of the session) with the same snapshot and the
same per-ticker record as the cards (`chains.ts`, shared with
`sightings-options.ts`). It stores one row per ticker and session in Supabase
`public.options_daily` (`store.ts`; migration
`apps/web/supabase/migrations/20261119_options_daily.sql`): the card block
(`RippleOptions`, plus `ivPct`), the numbers to rebuild the block for any
window (term structure to the first expiry past 120 days), and the IV
percentile of today's ATM IV among the ticker's stored days (from 20 days on;
over the last 92 days; rows are kept forever, never pruned: they are the
track record's raw material). Unusable chains are stored as skips
(no quotes, poor chain) so they are not bought again that session. The
`/api/options` serves the store
(apps/web `lib/options-api.ts`).

Requests: 4 parents each, 6 in flight (a request takes about 10 s plus its
size; a batch of large chains can pass Databento's gateway timeout, so a batch
gets one attempt and then goes name by name). Quote window [15:40, 15:46):
cbbo-1m only carries a contract in a minute its quote changed, so thin chains
need the lookback.

Caps: `OPTIONS_DAILY_RUN_CAP_USD` (default $7, this run's caller) and
`OPTIONS_DAILY_MONTH_CAP_USD` (default $110: every `options-daily` line in
Supabase `public.options_spend` this UTC month plus this run's). The file
ledger still guards every pull under its lock; each batch's lines are copied
to `options_spend` as it ends, so the monthly tally cannot reset with a lost
cache. A cap, a 100-minute time limit, or Databento refusing for account
reasons (HTTP 401/402/403 or an answer naming billing, credit or payment:
the free credit used up) stops the pulls quietly; the run exits 0 with a
warning annotation.

### Display licensing (open question)

Shown to all users from 2026-11-15 by founder decision. Showing numbers
derived from OPRA quotes to outside users may need exchange and vendor display
licensing: OPRA's vendor and subscriber agreements (fees for displaying OPRA
data, including derived data, to non-professional and professional users) and
Databento's redistribution terms for the plan in use. This must be resolved
before public launch. `OPTIONS_DISPLAY` (Netlify env, `all` by default) is
read by `/api/sightings`; set `OPTIONS_DISPLAY=off` (nobody; `admin` now
means nobody too, the founder admin session is gone) in Netlify to restrict it, in which case the API strips
`options` from every card and hit for anyone not allowed (apps/web
`lib/sightings-options.ts`). The blocks are stored in Supabase with the cards
(the table is not readable by clients). The iPhone app reads the same API.

## Spending money: the rules

- Every pull goes through `DatabentoClient.getRange(req, { caller, maxCallUsd, maxCallerUsd, dryRun })`.
  Order: disk cache (free, no call at all) -> `metadata.get_cost` -> dry run
  stops here -> budget check and ledger line under one lock -> pull -> cache.
- Ledger: `packages/engine/.cache/databento/spend.ndjson`, append-only,
  one line per paid pull: `{at, kind, dataset, schema, symbols: {count, first}, start, end, costUsd, caller, key}`.
  A pull that fails after it was charged gets a `refund` line (negative cost).
  Any 2xx answer is a success: Databento's 206 Partial Content (some symbols
  did not resolve) comes back with `partial: true` and its X-Warning. A
  dropped or undecodable body is downloaded again (up to 4 attempts, with
  backoff) under the same single ledger line; only when every attempt fails
  is it refunded.
- Budgets: total `DATABENTO_BUDGET_USD` (default 90, env or `apps/web/.env.local`)
  over the whole ledger; `maxCallUsd` per pull; `maxCallerUsd` over the
  ledger lines with your caller name. Use a distinct caller name per agent
  (`options-h4`, `flow-h1`, ...). A refusal throws `BudgetError` (`reason`:
  `per_call`, `per_caller`, `total`) and writes nothing.
- The lock is an exclusive `mkdir` of `.cache/databento/spend.lock`, safe
  across processes; a lock older than 60 s is broken.
- Cache files: `.cache/databento/data/<key>.json.zst` plus `.meta.json`.
  The key is a hash of dataset, schema, sorted symbols, start and end as UTC
  instants, `stype_in` and `limit`, so `"2026-11-13"` and
  `"2026-11-13T00:00:00Z"` are the same request. Never delete the cache.
- Ledger costs are Databento's estimates, rounded up to 10-minute blocks
  (UTC midnight for `definition`): a 2-minute window is recorded at the
  10-minute price. The real bill is by bytes and is lower.
- The API key is read with `env("DATABENTO_API_KEY")` and only ever goes into
  the Authorization header.
- Always run a pull plan with `--dry-run` (or `dryRun: true`) first.

## Measured costs (get_cost, KLAC, 2026-11-13)

| Pull | Records | USD |
| --- | ---: | ---: |
| OPRA `definition`, 1 day | 2,694 | 0.0045 |
| OPRA `statistics`, 1 day | 228,640 | 0.1499 |
| OPRA `statistics`, 00:00 UTC to the open (open interest only) | 53,760 | 0.0352 |
| OPRA `ohlcv-1d`, 1 day | 1,499 | 0.0469 |
| OPRA `ohlcv-1d`, 2 days in one request | | 36.57 (!) |
| OPRA `ohlcv-1d`, 5 days in one request | | 77.07 (!) |
| OPRA `cbbo-1m`, 2 minutes (priced as one 10-minute block) | 4,137 pulled | 0.0031 |
| OPRA `cbbo-1m`, 1 day | 894,143 | 0.1332 |
| OPRA `trades`, 1 day / `tcbbo`, 1 day | 2,901 | 0.0363 / 0.0454 |
| Stock trades XNAS.ITCH, 1 day (side on ~23% of Nasdaq volume) | 54,383 | 0.0146 |
| Stock trades EQUS.MINI, 1 day (98% side N) | 9,080 | 0.0024 |
| Stock trades DBEQ.BASIC, 1 day (99.9% side N) | 9,090 | 0.0065 |
| Stock trades XNAS.BASIC, 1 day (consolidated incl. TRF, 100% side N) | 112,661 | 0.0302 |
| Stock `tcbbo` XNAS.BASIC, session | 110,280 | 0.0493 |
| Stock `ohlcv-1d` EQUS.SUMMARY, 1 day / 1 year | 1 | 0.000002 / 0.0004 |
| XNAS.ITCH trades KLAC, 1 year | | 3.44 |

Other names, same day: NVDA options `definition` 0.0073, `cbbo-1m` 10 min
0.0063, `statistics` 0.27, `ohlcv-1d` 0.93. Five semis at once (KLAC, LRCX,
AMAT, MU, AMD): `cbbo-1m` 0.037, `definition` 0.045, OI window 0.348,
`ohlcv-1d` 1.93. XNAS.ITCH trades for 10 semis incl. NVDA, one session: 0.40.
Older days are cheaper (KLAC 2023-06-15: `cbbo-1m` 0.0022, OI 0.0146,
`ohlcv-1d` 0.011).

Rules that follow: request `ohlcv-1d` on OPRA parents one day per request;
take open interest from the pre-open statistics window only; take quotes as
a 6-minute `cbbo-1m` window, not whole days; one parent or many per request
costs the same per byte.

## Data sources and conventions

- **Options** (`fetchOptionDay`): OPRA.PILLAR with `stype_in=parent`
  (`KLAC.OPT`). Definitions: `definition` (one record per contract; OPRA
  leaves the multiplier fields undefined, so 100). Expiration arrives as the
  expiry date at 00:00 UTC; contracts expire at the 16:00 New York close.
  Open interest: `statistics` with `stat_type` 9, published ~06:30 ET, one
  identical record per exchange (20 publishers). Volume: `ohlcv-1d`, one bar
  per contract per exchange, summed. Quotes: `cbbo-1m` in [15:40, 15:46) ET,
  the last sample at or before 15:45 ET per contract (a contract with no
  sample in the window has no quote; 92% of KLAC contracts had one). On
  early-close days pass `snapshotMin: 12 * 60 + 45`.
- **Spot**: close of the XNAS.ITCH 1-minute bar ending at the snapshot
  (`fetchStockSpot`); the surface reports the put-call-parity spot as a check.
- **Stock volume**: EQUS.SUMMARY `ohlcv-1d` (consolidated, from 2024-07-01;
  before that only venue datasets exist).
- **Trade side**: Databento `side` B = buyer-initiated, A = seller-initiated,
  N = none. Only XNAS.ITCH has a usable side: on KLAC 2026-11-13, 1.07M of
  4.64M Nasdaq shares were signed (the closing cross alone was 2.78M, the
  rest N is hidden-order executions); consolidated volume was 12.5M. The
  consolidated alternatives (EQUS.MINI, DBEQ.BASIC, XNAS.BASIC) carry N on
  almost everything. N trades can be signed by the tick rule (auction
  prints excluded) for XNAS.BASIC; on that day the given-side imbalance was -15.8% (ITCH), tick-rule -9.0% (ITCH) and
  -9.6% (XNAS.BASIC): same sign, different scale. Treat them as different
  measures.
- **Risk-free rate**: FRED DTB3 (3-month bill, discount basis) converted to a
  continuous rate, one flat rate for all expiries.
- **Dividends**: trailing 12-month cash dividends from Yahoo (`events=div`),
  split adjusted, over Yahoo's split-adjusted close: q = ln(1 + D/S). It
  ignores discrete ex-dates (matters for American calls just before one).

## Math

- `math.ts`: BSM with continuous yield; theta per year, vega and rho per 1.00.
  `normCdf` is Hart/West double precision (|err| < 1e-14). IV by Brent on
  [0.0001, 5], null outside the European no-arbitrage bounds.
- `american.ts`: Bjerksund-Stensland 2002 (Haug's formulation, Genz
  bivariate normal), put by put-call transformation. Within 1% of a
  2000-step CRR tree on the test grid; it slightly underprices (it is a
  lower bound), so American IVs read a hair high (~0.4% relative at the
  money). A call with q <= 0 is BSM exactly. `impliedVolAmerican` is null
  when the mid has no time value over intrinsic (deep ITM) or is out of
  bounds. `ivModel: "crr"` (100-step tree) and `"european"` are available
  for checks; on KLAC the three give ATM IV30 within 0.15 vol points.
- Greeks used for GEX are BSM Greeks at the contract's own (American) IV.

## Surface features (`surfaceFeatures`)

Input: snapshot quotes, definitions, optional OI and volume, spot, rate,
yield, stock volume. Each contract gets an IV only if bid > 0 (a missing
bid is 0), ask > bid, (ask - bid) / mid <= 0.5, the quote is within 15 min
of the snapshot, and it has at least 1 day left. Flags per contract:
`no_quote`, `stale_quote`, `zero_bid`, `no_ask`, `crossed`, `wide`,
`too_short`, `no_iv`; counts in `quality.flags`, problems in
`quality.warnings`.

| Feature | Definition |
| --- | --- |
| `atmIv30/60/90` | per expiry: mean of call and put IV per strike, linear in strike to spot (the 2 strikes around spot); then total variance linear in time to 30/60/90 days, flat beyond the ends; expiries under 2 days left out |
| `termSlope` | `atmIv30 - atmIv90` (positive = inverted, an event priced near term) |
| `impliedMoves` | per target date, the first expiry on/after it: `straddlePct` = (call + put mid at the strike closest to spot) / spot; `ivAbsPct` = ATM IV x sqrt(T) x sqrt(2/pi) (the same quantity from IV); `ivSdPct` = ATM IV x sqrt(T) (one sd). Default target: next expiry |
| `skew` | Xing, Zhang & Zhao (2010): IV of the put with K/S in [0.80, 0.95] closest to 0.95 minus IV of the call with K/S in [0.95, 1.05] closest to 1, same expiry, 10 to 60 days; headline at the expiry closest to 30 days, `skewMean` over all, `skewByExpiry` each |
| `callPutSpread` | Cremers & Weinbaum (2010): mean of (call IV - put IV) over same-strike, same-expiry pairs, weighted by the pair's mean OI (both legs OI >= 1); 7 to 365 days, K/S 0.8 to 1.2; equal weights and `callPutUnweighted` when OI was not pulled |
| `oToS` | Johnson & So (2012): total option contracts / (stock shares / 100) |
| `gex` | naive dealer gamma, $ per 1% move: sum of gamma x OI x 100 x S^2 x 0.01, calls +, puts -. Assumes dealers are long calls and short puts, which is often wrong; a rough regime flag only. Contracts without their own IV borrow the nearest strike's IV in the same expiry (`gexIvFallbacks`) |

Single-contract IVs are noisy: the XZZ skew on KLAC ranged from 0.6 to 8.6
points across expiries on one day. Prefer `skewMean`, or changes in a
name's own skew over time, to cross-sectional levels.

## KLAC 2026-11-13 (validation pull)

Spot 151.38 (15:44 bar close), r 4.22%, q 0.55%, 2,694 contracts, 2,480
quoted, 1,831 with IV. ATM IV 30/60/90 63.1% / 60.3% / 61.7%, slope +1.4
pts; XZZ skew 3.4 pts (mean 3.5); CW spread -3.75 pts over 256 pairs;
option volume 10,566 vs 12.5M shares, O/S 0.084; GEX -$7.5M per 1%
(calls +$32.4M, puts -$39.9M); implied move to 2026-11-20 (7 days) 7.46%
by straddle and by IV. Flow (XNAS.ITCH): buy 451k, sell 620k, unknown 3.57M
shares (2.85M auction), net -$25.7M, imbalance -15.8%.

## Usage

```ts
import { DatabentoClient, fetchOptionDay, fetchStockDaily, fetchStockSpot } from "./client.ts";
import { surfaceFeatures } from "./surface.ts";
import { fetchDtb3, fetchDividends, rateOn, dividendYieldOn } from "./rates.ts";

const client = new DatabentoClient();
const pull = { caller: "options-h4", maxCallUsd: 0.5, maxCallerUsd: 20 };
const day = await fetchOptionDay(client, { parents: ["KLAC.OPT"], date, volume: false, pull });
// ... spot, rate, yield, then surfaceFeatures({...})
```
