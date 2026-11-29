# Earnings move forecast, Phase 1 backtest

Re-run (from the repo root, reads Supabase with SELECT only and writes only this folder):

```bash
pnpm --dir packages/engine exec node --import tsx ../../research/earnings-forecast/run.ts
# no look-ahead unit test:
pnpm --dir packages/engine exec node --import tsx --test ../../research/earnings-forecast/model.test.ts
```

Generated 2026-11-29 by research/earnings-forecast/run.ts. Every number below comes from that script; nothing was written by hand or by a language model.

## Verdict: GO

- Falcon v1 beats the implied move on MAE with a 95% interval that excludes zero: yes (difference -1.18 points, interval -1.30 to -1.06 clustered by reaction session, -1.30 to -1.06 clustered by calendar report date).
- The 80% interval covers between 70% and 90% of realized moves: yes (79.9%).

Read the GO with these limits in mind:

- The gain over the implied move is mostly a correction of a known bias of the implied measure: the straddle's expiry is more than a week after the reaction for 62.5% of events, so it prices more than the earnings day. On straddles expiring within 7 days the gain shrinks to -0.41 points (interval -0.53 to -0.28).
- Against the naive forecast the edge is small: -0.10 points (interval -0.16 to -0.04), 2.0% of naive's MAE.
- The direction of k carries no information beyond the base rate: when k < 1 the realized move is below implied 73.4% of the time, against 73.3% for every scored event; the 118 calls of k > 1 were right 30.5% of the time.

## Summary in plain English

We scored 8824 earnings reactions of 1297 US stocks, with reaction days from 2025-01-17 to 2026-11-16. For each one we compared three forecasts of the absolute one-day move with what actually happened: the options market's implied move (the pre-earnings at-the-money straddle divided by spot), a naive forecast (the median of the stock's previous 8 earnings moves), and Falcon v1 (the implied move times a shrunken historical ratio of realized to implied).

Falcon v1's mean absolute error is 4.69 percentage points, against 5.88 for the implied move and 4.79 for the naive forecast. That is 20.1% lower than the implied move and 2.0% lower than naive. The gap to the implied move is -1.18 points with a 95% interval of -1.30 to -1.06, which is significant (the whole 95% interval is below zero). The gap to naive is -0.10 points (-0.16 to -0.04), significant (the whole 95% interval is below zero).

On average the options market overprices the one-day earnings move: across all 9142 usable events the median ratio of realized to implied is 0.569 (95% interval 0.551 to 0.588), and 73.3% of realized moves were smaller than the implied move. Part of this is mechanical: the straddle is priced to the first listed expiry on or after the reaction day, which for 62.5% of events is more than a week out, so it also prices the ordinary days after the release. Most of Falcon v1's gain comes from scaling that down. A single universe-wide scale (implied times the universe median ratio, no stock or sector detail) does about as well: Falcon v1's MAE minus that scale's is 0.01 points (interval -0.02 to 0.04), so the stock and sector shrinkage adds nothing measurable.

The 80% interval is well calibrated: it contains 79.9% of realized moves (target 80%; 10.6% fall below it, 9.5% above it). When Falcon says the move will be smaller than implied (k below 1, 8706 events), it is right 73.4% of the time (Wilson 95% lower bound 72.4%; the base rate of realized below implied in this set is 73.3%). When it says larger (k above 1, 118 events), it is right 30.5% of the time (lower bound 22.9%).

## Data

- Source of events: public.historical_events, event_kind 'earnings' (8-K item 2.02 results releases), one per ticker and reaction session (0 same-session duplicates dropped, the first filed kept).
- Options window: 2024-12-01 to 2026-11-16. options_daily itself only holds sessions from 2026-11-13 (about 90 days are kept and the job started recently), so the implied moves come from the same 15:45 New York straddle stored per release in forecast_matchups (bought for past releases by packages/engine/scripts/backfill-straddle.ts, same strike and expiry rule as the daily job), with options_daily.metrics.earnings_straddle used first where it exists. The window starts at the first month in which at least half the releases have a snapshot; 121 older or later straddles are left out.
- Releases in the window: 10733 (1390 stocks). Usable (timing known, snapshot present, all hygiene checks passed): 9142 (1325 stocks).
- Lost to warm-up (fewer than 100 past usable events in the universe): 104. Lost because the naive model had fewer than 4 past moves: 214. Scored: 8824 events, 1297 stocks, reaction days 2025-01-17 to 2026-11-16, 409 reaction sessions.
- Implied method: pre_earnings_implied_move does not exist anywhere in the schema or the code, so every implied move is the ATM straddle method ((call mid + put mid) / spot, strike nearest spot, first expiry on or after the reaction session). Sources among scored events: 8822 from the backfill, 2 from options_daily.
- Prices: Databento EQUS.SUMMARY unadjusted closes from public.prices_daily (latest 2026-11-27). Naive history: historical_events.stock_return_d0 since 2016 (Databento, or Yahoo adjusted before 2024-07).

Events by outcome (each event counted once, under the first reason that applies):

| Outcome | Events |
| --- | --- |
| usable | 9142 |
| no options | 1423 |
| excluded: timing unknown (8-K accepted during market hours) | 153 |
| excluded: data quality flag (amended) | 8 |
| excluded: stock split within 5 sessions of window | 4 |
| excluded: data quality flag (price_source_disagree) | 3 |

## Headline results (same event set for all three models)

| Model | MAE (pp) | Median abs error (pp) |
| --- | --- | --- |
| Implied (straddle / spot) | 5.88 | 4.60 |
| Naive (median of last 8 moves) | 4.79 | 3.16 |
| Falcon v1 (implied x k) | 4.69 | 3.19 |

Paired cluster bootstrap of MAE differences, in percentage points (10000 draws; negative means Falcon v1 is better):

| Difference | Clustered by reaction session | Clustered by calendar report date |
| --- | --- | --- |
| Falcon minus implied | -1.18 [-1.30, -1.06] | -1.18 [-1.30, -1.06] |
| Falcon minus naive | -0.10 [-0.16, -0.04] | -0.10 [-0.16, -0.04] |
| Naive minus implied | -1.09 [-1.22, -0.95] |  |
| Falcon minus a constant scale (implied x k_all) | 0.01 [-0.02, 0.04] |  |

## Calibration and directional calls

| Measure | Value |
| --- | --- |
| Share of realized moves inside the 80% interval | 79.9% (Wilson 95%: 79.0% to 80.7%) |
| Below the interval / above the interval | 10.6% / 9.5% |
| Falcon calls realized < implied (k < 1) | 8706 events, hit rate 73.4%, Wilson lower bound 72.4% |
| Falcon calls realized > implied (k > 1) | 118 events, hit rate 30.5%, Wilson lower bound 22.9% |
| Base rate realized < implied (scored set) | 73.3% |
| Universe median r = realized / implied, all usable events | 0.569 [0.551, 0.588] |
| Universe median r, scored events | 0.569 [0.551, 0.588] |
| Mean r, all usable events | 0.734 |
| Falcon k: 10th / 50th / 90th percentile | 0.453 / 0.614 / 0.804 |
| Median past events of the stock behind k_stock (n) | 3 |
| Scored events whose shrink target was the universe (sector had < 20 past events) | 154 |

## Breakdowns

Differences in percentage points with 95% cluster bootstrap intervals (2000 draws, clustered by reaction session).

### By sector (SPDR sector ETF of historical_events)

| Sector | n | MAE implied | MAE naive | MAE Falcon | Falcon minus implied [95% CI] | Falcon minus naive [95% CI] | 80% coverage | median r |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Information Technology | 1885 | 6.99 | 6.28 | 6.19 | -0.80 [-0.96, -0.64] | -0.09 [-0.23, 0.05] | 80.4% | 0.672 |
| Industrials | 1670 | 5.38 | 4.70 | 4.57 | -0.81 [-1.00, -0.61] | -0.13 [-0.26, 0.00] | 79.9% | 0.604 |
| Health Care | 1354 | 8.30 | 5.60 | 5.80 | -2.50 [-2.84, -2.12] | 0.20 [-0.00, 0.42] | 79.3% | 0.484 |
| Consumer Discretionary | 1039 | 5.41 | 4.79 | 4.43 | -0.98 [-1.26, -0.70] | -0.36 [-0.49, -0.23] | 80.3% | 0.589 |
| Financials | 843 | 4.52 | 3.54 | 3.42 | -1.11 [-1.38, -0.82] | -0.12 [-0.29, 0.06] | 79.7% | 0.486 |
| Materials | 512 | 4.96 | 4.23 | 4.15 | -0.81 [-1.07, -0.55] | -0.08 [-0.26, 0.09] | 79.9% | 0.599 |
| Consumer Staples | 423 | 4.22 | 3.85 | 3.56 | -0.65 [-0.92, -0.39] | -0.29 [-0.49, -0.09] | 80.9% | 0.605 |
| Real Estate | 323 | 3.90 | 2.47 | 2.38 | -1.52 [-1.85, -1.18] | -0.08 [-0.21, 0.05] | 78.0% | 0.437 |
| Utilities | 292 | 3.15 | 2.12 | 1.96 | -1.19 [-1.46, -0.91] | -0.16 [-0.33, -0.01] | 77.4% | 0.407 |
| Energy | 280 | 4.59 | 2.77 | 2.88 | -1.71 [-2.16, -1.23] | 0.12 [-0.05, 0.30] | 81.4% | 0.471 |
| Communication Services | 203 | 6.08 | 5.16 | 4.91 | -1.17 [-1.66, -0.68] | -0.26 [-0.70, 0.18] | 79.8% | 0.590 |

### By market cap (SEC shares outstanding known before the snapshot x snapshot spot)

| Market cap | n | MAE implied | MAE naive | MAE Falcon | Falcon minus implied [95% CI] | Falcon minus naive [95% CI] | 80% coverage | median r |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| <2B | 1208 | 10.01 | 7.35 | 7.48 | -2.52 [-2.87, -2.17] | 0.14 [-0.16, 0.43] | 78.6% | 0.498 |
| 2-10B | 3175 | 6.47 | 5.17 | 5.04 | -1.43 [-1.60, -1.26] | -0.13 [-0.23, -0.02] | 79.8% | 0.528 |
| >10B | 4371 | 4.29 | 3.80 | 3.66 | -0.63 [-0.73, -0.52] | -0.14 [-0.20, -0.08] | 80.3% | 0.620 |
| unknown | 70 | 6.76 | 4.90 | 4.96 | -1.81 [-2.76, -0.82] | 0.06 [-0.59, 0.74] | 80.0% | 0.435 |

### By implied move

| Implied move | n | MAE implied | MAE naive | MAE Falcon | Falcon minus implied [95% CI] | Falcon minus naive [95% CI] | 80% coverage | median r |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| <4% | 420 | 2.00 | 1.80 | 1.71 | -0.29 [-0.45, -0.13] | -0.09 [-0.23, 0.03] | 74.5% | 0.588 |
| 4-6% | 1327 | 2.88 | 2.51 | 2.41 | -0.47 [-0.57, -0.36] | -0.10 [-0.17, -0.03] | 79.5% | 0.608 |
| 6-8% | 1754 | 3.94 | 3.40 | 3.29 | -0.65 [-0.78, -0.52] | -0.11 [-0.18, -0.03] | 80.5% | 0.600 |
| 8-12% | 2827 | 5.64 | 4.67 | 4.51 | -1.13 [-1.27, -0.99] | -0.16 [-0.25, -0.08] | 80.6% | 0.555 |
| >=12% | 2496 | 9.75 | 7.62 | 7.60 | -2.15 [-2.39, -1.91] | -0.02 [-0.19, 0.16] | 79.8% | 0.534 |

### BMO vs AMC

| Timing | n | MAE implied | MAE naive | MAE Falcon | Falcon minus implied [95% CI] | Falcon minus naive [95% CI] | 80% coverage | median r |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BMO | 4182 | 5.36 | 4.39 | 4.30 | -1.06 [-1.20, -0.92] | -0.09 [-0.17, 0.01] | 79.8% | 0.574 |
| AMC | 4642 | 6.34 | 5.15 | 5.04 | -1.29 [-1.44, -1.15] | -0.11 [-0.19, -0.02] | 79.9% | 0.565 |

### By straddle expiry (calendar days from the snapshot)

| Expiry | n | MAE implied | MAE naive | MAE Falcon | Falcon minus implied [95% CI] | Falcon minus naive [95% CI] | 80% coverage | median r |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| expiry within 7 days | 3260 | 5.04 | 4.93 | 4.63 | -0.41 [-0.54, -0.28] | -0.30 [-0.40, -0.20] | 77.7% | 0.700 |
| 8 to 14 days | 1367 | 6.38 | 5.21 | 5.19 | -1.19 [-1.50, -0.93] | -0.02 [-0.16, 0.15] | 80.5% | 0.574 |
| more than 14 days | 4197 | 6.36 | 4.55 | 4.58 | -1.78 [-1.95, -1.60] | 0.03 [-0.05, 0.13] | 81.4% | 0.480 |

## Sensitivity checks

| Variant | n | MAE implied | MAE naive | MAE Falcon | Falcon minus implied [95% CI] | 80% coverage |
| --- | --- | --- | --- | --- | --- | --- |
| Main run | 8824 | 5.88 | 4.79 | 4.69 | -1.18 [-1.30, -1.06] | 79.9% |
| Reaction days in the last 12 months only (after 2025-11-29) | 4535 | 6.06 | 4.88 | 4.74 | -1.32 [-1.48, -1.16] | 80.9% |
| 8-Ks accepted during market hours kept (window as BMO) | 8949 | 5.85 | 4.76 | 4.66 | -1.19 [-1.31, -1.07] | 79.9% |

## No look-ahead

- Unit test (research/earnings-forecast/model.test.ts, run with the second command above): on a synthetic universe, every prediction made on session D is identical when all data dated after D is removed (events whose snapshot is after D dropped, outcomes after D blanked, history after D dropped); changing a future outcome leaves every earlier prediction unchanged.
- The same check on the real data inside this run: 5 sessions spread over the window, 108 predictions recomputed from the truncated data, 0 mismatches.
- Every parameter for an event uses only events whose reaction session is strictly before its snapshot session. An event that reacts on the snapshot session itself closes at 16:00, after the 15:45 snapshot, so it is not used.

## Definitions and the conservative choices made

- Timing comes from the 8-K acceptance time (filed_at) in New York time: before 09:30 on a trading day is BMO (window: prior close to that day's close), at or after the close (16:00, or 13:00 on early-close days) is AMC (window: that day's close to the next close). Acceptances during market hours and on weekends or holidays are treated as timing unknown and dropped (counted above), although the window would be the same as BMO for most of them; the sensitivity table shows the result with the intraday ones kept. Events whose computed reaction session differs from historical_events.event_date are dropped too.
- The 8-K can be filed after the press release. A release before the open filed after the close the same day would be read as AMC and measured on the wrong day. filed_at cannot detect this; it would bias realized moves down for those events.
- Implied move: the snapshot is the 15:45 New York straddle of the last session before the reaction window (for both BMO and AMC that is the session before the reaction session). pre_earnings_implied_move does not exist, so the straddle method is used for every event and recorded per row. The straddle's expiry is the first listed one on or after the reaction session, often a week or more later; the straddle then also prices those extra days, which raises the implied move against a one-day realized move. The spec's definition was kept as written, and the expiry breakdown shows the effect.
- The spec says the window covered by options_daily (about 12 months). options_daily only reaches back to 2026-11-13, so the window is that of the stored straddles of the same method, which is longer (see Data); the last-12-months row in the sensitivity table follows the spec's window literally.
- Point in time is strict: past events must have closed before the snapshot (reaction session before the snapshot session), not just be dated before the predicted event.
- k_stock uses all of the stock's past usable ratios (n in the shrink formula is their count); with n = 0, k is the sector (or universe) median. The sector is the SPDR sector ETF from historical_events; stocks without one form an 'Unknown' sector. The 80% interval uses the sector's past log ratios (universe when the sector has fewer than 20), as the spec says, without the stock's own history.
- The naive model uses the stock's previous 8 earnings reaction-day moves from historical_events.stock_return_d0 (since 2016), whether or not they had options, skipping rows with data quality flags. Those moves follow the same event-day rule as the scored windows.
- Report date clusters: the bootstrap is run twice, by reaction session (events sharing the same close-to-close window share a market shock) and by calendar report date; the gate uses the wider interval.
- Hygiene: a split detected or entered in prices_splits within 5 sessions of the window excludes the event (wider than the window itself). There is no halt feed; a halt is taken to be a zero-volume day at either end of the window, and a missing daily bar counts as missing price. Intraday halts that end before the close do not change a close-to-close return and are kept. Rows flagged cik_mismatch, price_source_disagree, before_first_price or amended are dropped, as are events whose straddle spot is more than 10% from the snapshot close, or whose prices_daily return differs from historical_events.stock_return_d0 by more than 0.5 points. Large moves flagged suspicious_move are kept when both price sources agree, since they are real reactions.
- Realized move is the raw close-to-close return from unadjusted prices (splits are excluded, so no adjustment is needed). The abnormal return (stock minus its sector ETF on the reaction day, historical_events.abnormal_return_d0) is stored in predictions.csv for reference only.
- Market cap is approximate: SEC XBRL dei EntityCommonStockSharesOutstanding (latest filing before the snapshot, share classes summed when one filing lists several; diluted weighted shares when the cover-page count is missing) times the snapshot spot. Multi-class companies whose classes are only reported with dimensions may be understated or land in 'unknown'.

## Files

- predictions.csv: one row per release in the window, with its status (scored, warm-up, no naive history, no options, or the exclusion reason), the implied method and source, all three forecasts, k and its parts, the 80% interval, the realized move, the raw and abnormal returns.
- run.ts (pipeline and report), load.ts (read-only data loading), model.ts (models and statistics), model.test.ts (no look-ahead test).

Run time: 138 s.
