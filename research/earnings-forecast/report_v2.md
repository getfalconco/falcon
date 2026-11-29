# Earnings move forecast, Phase 1b backtest

Re-run (from the repo root; reads Supabase with SELECT only and writes only this folder):

```bash
pnpm --dir packages/engine exec node --import tsx ../../research/earnings-forecast/run_v2.ts
# no look-ahead unit tests (Phase 1 and Phase 1b):
pnpm --dir packages/engine exec node --import tsx --test ../../research/earnings-forecast/model.test.ts ../../research/earnings-forecast/model_v2.test.ts
```

Generated 2026-11-29 by research/earnings-forecast/run_v2.ts. Every number below comes from that script; nothing was written by hand or by a language model. Phase 1's report.md is unchanged.

## Verdict: GO

Falcon v2 beats both the event-only implied move and the naive forecast on MAE, with 95% intervals that exclude zero, and its 80% interval covers 79.2% of realized moves.

- v2 beats the event-only implied move: yes (-0.66 points; 95% interval -0.75 to -0.57 by reaction session, -0.75 to -0.57 by report date).
- v2 beats naive: yes (-0.21 points; -0.25 to -0.17 by reaction session, -0.25 to -0.17 by report date).
- 80% interval coverage between 70% and 90%: yes (79.2%).
- The event-only implied move here is Method B (one expiry, the stock's own recent daily variance). Method A (two expiries) is available for only 3 events, too few to decide anything (see Method A).

## Summary in plain English

We rescored the Phase 1 events (8384 events, 1296 stocks, reaction days 2025-02-10 to 2026-11-16) against a fairer rival: the options-implied move for the earnings day alone. The raw straddle prices every trading day up to its expiry; Method B removes the ordinary days using the stock's own daily variance over the 20 latest non-earnings sessions before the snapshot.

Mean absolute errors, in percentage points: raw straddle 5.94, event-only implied 5.28, naive 4.83, Falcon v1 4.72, Falcon v2 4.62. Removing the extra days improves the implied move by 0.66 points (significant). Falcon v2 is 0.66 points better than the event-only implied move (significant), 0.21 points better than naive (significant) and 0.10 points better than Falcon v1 (significant).

Does the market still overprice the earnings day once the extra days are removed? The median ratio of realized to event-only implied is 0.689 (95% interval 0.667 to 0.708) over 9140 usable events, and 65.2% of realized moves were below it. So yes: even the event-only number sits above the typical realized move. A median ratio below 1 is expected even for a fair price, because absolute moves are skewed: a few large moves pull the mean up while most moves are smaller. The mean ratio is 0.916.

The fitted blend is stable over the last 12 months: across 22 monthly refits c ranged from 0.60 to 0.75 and w from 0.50 to 0.85 (the widest swings are in the first months, when the fit had few events; over the last 12 months c stayed between 0.60 and 0.60 and w between 0.55 and 0.55); the last fit (2026-11) is c = 0.60 and w = 0.55, so v2 puts 55.0% of its weight on 0.60 x the event-only implied move and the rest on naive.

The v2 80% interval contains 79.2% of realized moves (Wilson 95% 78.3% to 80.0%; 10.2% below, 10.6% above).

The v2 50% interval (the 25th to 75th percentiles, the website card's likely range) contains 49.7% of realized moves (Wilson 95% 48.7% to 50.8%; 24.4% below, 25.9% above).

## Events and losses

| Step | Events |
| --- | --- |
| Phase 1 scored set (same timing, hygiene, warm-up and naive rules) | 8824 |
| Lost: no Method B daily variance (fewer than 15 usable non-earnings returns in the 20 before the snapshot) | 2 |
| Lost: v2 month without a fit (fewer than 100 past events before the month) | 205 |
| Lost: no v2 interval yet (fewer than 100 past v2 forecasts with outcomes) | 233 |
| Scored in Phase 1b (all models on this same set) | 8384 |

- E^2 <= 0 under Method B (flagged, raw straddle used instead): 512 of 9155 events with a Method B value (5.6%); 490 of the 8384 scored events.
- Method A (second expiry from the options_daily term structure of the snapshot session): 3 events have it, 0 of them with E^2 <= 0; 2 are in the scored set.

## Headline results (same event set for all models)

| Model | MAE (pp) | Median abs error (pp) |
| --- | --- | --- |
| Implied raw (straddle / spot) | 5.94 | 4.66 |
| Implied event-only (Method B) | 5.28 | 3.90 |
| Naive (median of last 8 moves) | 4.83 | 3.17 |
| Falcon v1 (implied raw x k, Phase 1) | 4.72 | 3.22 |
| Falcon v2 (w x c x event-only + (1 - w) x naive) | 4.62 | 3.00 |
| Reference: fixed 50/50 of Falcon v1 and naive | 4.65 | 3.15 |

Paired cluster bootstrap of MAE differences in percentage points (10000 draws; negative means the first model is better):

| Difference | Clustered by reaction session | Clustered by calendar report date |
| --- | --- | --- |
| v2 minus implied event-only | -0.66 [-0.75, -0.57] | -0.66 [-0.75, -0.57] |
| v2 minus naive | -0.21 [-0.25, -0.17] | -0.21 [-0.25, -0.17] |
| v2 minus v1 | -0.10 [-0.14, -0.06] |  |
| implied event-only minus implied raw | -0.66 [-0.73, -0.60] |  |

## Calibration of the v2 interval

Overall: 79.2% inside (Wilson 95% 78.3% to 80.0%), 10.2% below, 10.6% above.

By raw implied move (straddle / spot):

| Implied raw | n | inside | Wilson 95% | below | above |
| --- | --- | --- | --- | --- | --- |
| <4% | 393 | 77.9% | 73.5% to 81.7% | 12.5% | 9.7% |
| 4-6% | 1200 | 79.6% | 77.2% to 81.8% | 9.5% | 10.9% |
| 6-8% | 1639 | 78.8% | 76.7% to 80.7% | 9.3% | 11.9% |
| 8-12% | 2711 | 79.3% | 77.7% to 80.8% | 10.3% | 10.4% |
| >=12% | 2441 | 79.3% | 77.6% to 80.8% | 10.7% | 10.0% |

By event-only implied move:

| Implied event-only | n | inside | Wilson 95% | below | above |
| --- | --- | --- | --- | --- | --- |
| <4% | 1042 | 75.0% | 72.2% to 77.5% | 11.4% | 13.6% |
| 4-6% | 1677 | 79.5% | 77.5% to 81.4% | 8.6% | 11.9% |
| 6-8% | 1755 | 78.9% | 76.9% to 80.8% | 9.9% | 11.2% |
| 8-12% | 2280 | 80.3% | 78.6% to 81.8% | 10.1% | 9.6% |
| >=12% | 1630 | 80.2% | 78.2% to 82.1% | 11.5% | 8.2% |

By market cap:

| Market cap | n | inside | Wilson 95% | below | above |
| --- | --- | --- | --- | --- | --- |
| <2B | 1180 | 78.2% | 75.8% to 80.5% | 11.8% | 10.0% |
| 2-10B | 3032 | 78.7% | 77.2% to 80.1% | 10.6% | 10.8% |
| >10B | 4103 | 79.8% | 78.6% to 81.0% | 9.4% | 10.7% |
| unknown | 69 | 78.3% | 67.2% to 86.4% | 14.5% | 7.2% |

## Calibration of the v2 50% interval

The 50% interval is v2 x exp of the 25th and 75th percentiles of the same pool of past log(realized / v2) as the 80% interval (out of sample, point in time); the website card shows it as the likely range. Overall: 49.7% inside (Wilson 95% 48.7% to 50.8%), 24.4% below, 25.9% above.

By raw implied move (straddle / spot):

| Implied raw | n | inside | Wilson 95% | below | above |
| --- | --- | --- | --- | --- | --- |
| <4% | 393 | 46.8% | 41.9% to 51.8% | 27.7% | 25.4% |
| 4-6% | 1200 | 50.0% | 47.2% to 52.8% | 23.2% | 26.8% |
| 6-8% | 1639 | 50.7% | 48.3% to 53.1% | 22.5% | 26.8% |
| 8-12% | 2711 | 50.3% | 48.4% to 52.2% | 24.3% | 25.4% |
| >=12% | 2441 | 48.8% | 46.8% to 50.7% | 25.9% | 25.3% |

By event-only implied move:

| Implied event-only | n | inside | Wilson 95% | below | above |
| --- | --- | --- | --- | --- | --- |
| <4% | 1042 | 45.9% | 42.9% to 48.9% | 24.4% | 29.8% |
| 4-6% | 1677 | 50.0% | 47.6% to 52.4% | 21.8% | 28.1% |
| 6-8% | 1755 | 50.2% | 47.9% to 52.5% | 23.8% | 26.0% |
| 8-12% | 2280 | 50.8% | 48.7% to 52.8% | 24.6% | 24.6% |
| >=12% | 1630 | 49.9% | 47.5% to 52.3% | 27.4% | 22.8% |

## Universe median of realized / implied event-only

| Set | Median [95% CI] |
| --- | --- |
| All usable events with a Method B value (9140) | 0.689 [0.667, 0.708] |
| Scored events (8384) | 0.684 [0.658, 0.703] |
| Share of usable events with realized below event-only implied | 65.2% |
| Mean ratio, usable events | 0.916 |

## Fitted c and w by month

Refit at the start of each month on every past event that reacted before that day (expanding window). 22 months fitted; c from 0.60 to 0.75 (median 0.60), w from 0.50 to 0.85 (median 0.55); over the last 12 months c from 0.60 to 0.60 and w from 0.55 to 0.55.

| Month | Past events in the fit | c | w | In-sample MAE (pp) | Events scored that month |
| --- | --- | --- | --- | --- | --- |
| 2024-12 | 0 | n/a | n/a | n/a | 0 |
| 2025-01 | 79 | n/a | n/a | n/a | 0 |
| 2025-02 | 300 | 0.75 | 0.85 | 4.27 | 523 |
| 2025-03 | 1054 | 0.70 | 0.65 | 4.47 | 123 |
| 2025-04 | 1183 | 0.65 | 0.50 | 4.61 | 467 |
| 2025-05 | 1534 | 0.60 | 0.50 | 4.32 | 538 |
| 2025-06 | 2188 | 0.60 | 0.60 | 4.41 | 63 |
| 2025-07 | 2253 | 0.60 | 0.60 | 4.46 | 533 |
| 2025-08 | 2709 | 0.65 | 0.55 | 4.40 | 502 |
| 2025-09 | 3286 | 0.65 | 0.60 | 4.49 | 67 |
| 2025-10 | 3352 | 0.65 | 0.60 | 4.53 | 529 |
| 2025-11 | 3868 | 0.65 | 0.60 | 4.46 | 506 |
| 2025-12 | 4390 | 0.60 | 0.55 | 4.53 | 82 |
| 2026-01 | 4472 | 0.60 | 0.55 | 4.54 | 212 |
| 2026-02 | 4677 | 0.60 | 0.55 | 4.50 | 795 |
| 2026-03 | 5472 | 0.60 | 0.55 | 4.57 | 146 |
| 2026-04 | 5616 | 0.60 | 0.55 | 4.56 | 504 |
| 2026-05 | 6052 | 0.60 | 0.55 | 4.52 | 584 |
| 2026-06 | 6712 | 0.60 | 0.55 | 4.61 | 70 |
| 2026-07 | 6778 | 0.60 | 0.55 | 4.62 | 512 |
| 2026-08 | 7283 | 0.60 | 0.55 | 4.59 | 565 |
| 2026-09 | 7859 | 0.60 | 0.55 | 4.61 | 69 |
| 2026-10 | 7926 | 0.60 | 0.55 | 4.62 | 476 |
| 2026-11 | 8396 | 0.60 | 0.55 | 4.58 | 518 |

## Breakdowns

Differences in percentage points with 95% cluster bootstrap intervals (2000 draws, by reaction session).

### By sector

| Sector | n | MAE raw | MAE event-only | MAE naive | MAE v1 | MAE v2 | v2 minus event-only [95% CI] | v2 minus naive [95% CI] | v2 80% coverage | median realized / event-only |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Information Technology | 1793 | 7.03 | 6.45 | 6.34 | 6.21 | 6.09 | -0.36 [-0.51, -0.20] | -0.24 [-0.35, -0.15] | 79.8% | 0.788 |
| Industrials | 1574 | 5.46 | 4.90 | 4.77 | 4.62 | 4.52 | -0.38 [-0.55, -0.22] | -0.25 [-0.34, -0.17] | 78.6% | 0.730 |
| Health Care | 1319 | 8.41 | 7.46 | 5.66 | 5.86 | 5.63 | -1.83 [-2.18, -1.53] | -0.03 [-0.18, 0.13] | 77.3% | 0.579 |
| Consumer Discretionary | 984 | 5.43 | 4.93 | 4.81 | 4.47 | 4.52 | -0.41 [-0.61, -0.22] | -0.29 [-0.38, -0.20] | 79.4% | 0.703 |
| Financials | 778 | 4.52 | 3.83 | 3.52 | 3.38 | 3.30 | -0.54 [-0.75, -0.33] | -0.23 [-0.36, -0.08] | 82.3% | 0.612 |
| Materials | 479 | 4.98 | 4.39 | 4.22 | 4.13 | 4.09 | -0.30 [-0.54, -0.06] | -0.13 [-0.25, -0.01] | 80.4% | 0.756 |
| Consumer Staples | 402 | 4.30 | 3.76 | 3.91 | 3.57 | 3.52 | -0.24 [-0.44, -0.03] | -0.38 [-0.50, -0.27] | 77.4% | 0.732 |
| Real Estate | 312 | 3.96 | 3.06 | 2.47 | 2.41 | 2.28 | -0.78 [-1.02, -0.53] | -0.19 [-0.29, -0.10] | 80.8% | 0.562 |
| Utilities | 286 | 3.16 | 2.56 | 2.14 | 1.96 | 2.02 | -0.54 [-0.70, -0.37] | -0.12 [-0.24, -0.02] | 78.7% | 0.507 |
| Energy | 268 | 4.68 | 3.60 | 2.74 | 2.88 | 2.71 | -0.89 [-1.20, -0.57] | -0.02 [-0.12, 0.08] | 80.2% | 0.600 |
| Communication Services | 189 | 6.19 | 5.45 | 5.15 | 4.92 | 4.64 | -0.82 [-1.30, -0.34] | -0.52 [-0.84, -0.22] | 75.1% | 0.669 |

### By market cap

| Market cap | n | MAE raw | MAE event-only | MAE naive | MAE v1 | MAE v2 | v2 minus event-only [95% CI] | v2 minus naive [95% CI] | v2 80% coverage | median realized / event-only |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| <2B | 1180 | 10.02 | 8.90 | 7.33 | 7.46 | 7.14 | -1.76 [-2.10, -1.41] | -0.19 [-0.37, -0.01] | 78.2% | 0.607 |
| 2-10B | 3032 | 6.51 | 5.71 | 5.19 | 5.06 | 4.95 | -0.77 [-0.90, -0.64] | -0.25 [-0.32, -0.18] | 78.7% | 0.650 |
| >10B | 4103 | 4.34 | 3.91 | 3.84 | 3.69 | 3.65 | -0.26 [-0.34, -0.18] | -0.19 [-0.23, -0.15] | 79.8% | 0.726 |
| unknown | 69 | 6.76 | 5.65 | 4.90 | 4.99 | 4.76 | -0.88 [-1.71, 0.03] | -0.14 [-0.51, 0.22] | 78.3% | 0.502 |

### By raw implied move

| Implied raw | n | MAE raw | MAE event-only | MAE naive | MAE v1 | MAE v2 | v2 minus event-only [95% CI] | v2 minus naive [95% CI] | v2 80% coverage | median realized / event-only |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| <4% | 393 | 2.02 | 1.83 | 1.79 | 1.71 | 1.68 | -0.14 [-0.25, -0.04] | -0.11 [-0.19, -0.03] | 77.9% | 0.666 |
| 4-6% | 1200 | 2.90 | 2.58 | 2.51 | 2.40 | 2.39 | -0.20 [-0.29, -0.11] | -0.12 [-0.18, -0.07] | 79.6% | 0.718 |
| 6-8% | 1639 | 3.95 | 3.54 | 3.40 | 3.29 | 3.26 | -0.28 [-0.38, -0.18] | -0.14 [-0.20, -0.09] | 78.8% | 0.725 |
| 8-12% | 2711 | 5.64 | 4.99 | 4.66 | 4.48 | 4.44 | -0.55 [-0.66, -0.44] | -0.22 [-0.28, -0.16] | 79.3% | 0.679 |
| >=12% | 2441 | 9.75 | 8.65 | 7.61 | 7.58 | 7.31 | -1.34 [-1.55, -1.13] | -0.30 [-0.42, -0.19] | 79.3% | 0.643 |

### BMO vs AMC

| Timing | n | MAE raw | MAE event-only | MAE naive | MAE v1 | MAE v2 | v2 minus event-only [95% CI] | v2 minus naive [95% CI] | v2 80% coverage | median realized / event-only |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BMO | 3949 | 5.45 | 4.84 | 4.45 | 4.35 | 4.27 | -0.57 [-0.70, -0.45] | -0.18 [-0.24, -0.12] | 78.4% | 0.693 |
| AMC | 4435 | 6.38 | 5.67 | 5.17 | 5.05 | 4.94 | -0.74 [-0.85, -0.62] | -0.23 [-0.30, -0.17] | 79.9% | 0.672 |

### By straddle expiry

| Expiry | n | MAE raw | MAE event-only | MAE naive | MAE v1 | MAE v2 | v2 minus event-only [95% CI] | v2 minus naive [95% CI] | v2 80% coverage | median realized / event-only |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| expiry within 7 days | 3120 | 5.10 | 4.92 | 4.98 | 4.67 | 4.67 | -0.25 [-0.36, -0.14] | -0.32 [-0.38, -0.24] | 79.1% | 0.743 |
| 8 to 14 days | 1367 | 6.38 | 5.74 | 5.21 | 5.19 | 5.05 | -0.69 [-0.95, -0.48] | -0.16 [-0.26, -0.05] | 79.5% | 0.706 |
| more than 14 days | 3897 | 6.46 | 5.41 | 4.58 | 4.60 | 4.43 | -0.97 [-1.12, -0.83] | -0.14 [-0.19, -0.09] | 79.1% | 0.619 |

## Method A

Method A needs the straddle (or ATM volatility) of the second expiry at the same snapshot. The backfill that produced the past straddles (packages/engine/scripts/backfill-straddle.ts) bought quotes for every weekday expiry up to the Friday on or after the reaction and the first monthly expiry, but stored only the chosen straddle in forecast_matchups; the raw quotes stay in a Databento file cache that is not on this machine. options_daily keeps each session's term structure (expiry, days, ATM IV) but only from 2026-11-13. So Method A exists for 3 events (V2 = ATM IV squared x T2 / 252, from the next stored expiry after the straddle's), 2 of them scored.

With so few events no comparison is meaningful. For the record, over the 3 usable events with Method A: mean raw straddle 7.38%, mean event-only A 5.32%, mean event-only B 6.68%, mean realized 6.16%.

Buying the second expiry for the past events was not possible from here: there is no Databento API key on this machine (not in apps/web/.env.local or the environment; the options jobs run in GitHub Actions), so get_cost could not be called and nothing was bought. For scale, the whole first-expiry backfill of about 9,400 events cost $0.21 in total according to public.options_spend (1,373 charges, $0.07 refunded), so the second expiry would most likely cost well under $100. Running it means extending backfill-straddle.ts to keep the second expiry's straddle, with get_cost first, from a machine that has the key.

## No look-ahead

- Unit tests (second command above): model_v2.test.ts checks that c, w, the v2 forecast and the 80% and 50% interval quantiles made on session D (in the backtest and in the live parameters) are identical when the data after D is removed, that a changed later outcome leaves every earlier c, w, v2 and both intervals unchanged, that each monthly fit counts only events that reacted before the month, and that the Method B daily variance ignores prices after the session before the snapshot. model.test.ts (Phase 1) still passes.
- The same check on the real data inside this run, through both stages (Phase 1 naive, then c, w, v2 and both intervals): 5 sessions, 172 predictions recomputed from the truncated data, 0 mismatches.

## Definitions and the conservative choices made

- Everything from Phase 1 is kept: events, timing (BMO/AMC from the 8-K acceptance time, intraday acceptances dropped), hygiene exclusions, the strict point-in-time rule, the bootstrap and the no-look-ahead test. The Phase 1b scored set is the Phase 1 scored set minus the events listed under Events and losses, and every model is scored on it.
- T1 and T2 count trading sessions after the snapshot session up to and including the expiry (the snapshot is at 15:45, so the rest of that session is ignored). The reaction session is one of them, which is why (T - 1) ordinary days are removed.
- Method B daily variance: the mean squared close-to-close return (zero mean) of the 20 latest returns ending at the session before the snapshot (the snapshot session's own close comes after 15:45, so it is not used). Returns on any Item 2.02 reaction day of the stock (any event_kind, not just earnings), on split days and across a missing session are skipped. Fewer than 15 usable returns: no Method B value, and the event is dropped from the common set rather than given the raw straddle.
- Method B uses realized daily variance while the options price implied daily variance, which is usually higher. Method B therefore removes somewhat less than the options market's own non-event variance, which leaves the event-only rival slightly too high. Falcon v2's scale c absorbs this; the rival's MAE does not. Method A would avoid it.
- E^2 <= 0: flagged per event (fallback_B in predictions_v2.csv) and the raw straddle used for that event, as the spec says.
- Method A uses the next expiry after the straddle's in the stored term structure; its total variance comes from the stored ATM IV (V = IV^2 x T / 252) rather than a second straddle, since no second straddle is stored. The straddle conversion V = ((straddle / spot) / 0.798)^2 is used for the first expiry, as the spec says.
- c and w: refit at the first day of each calendar month on every past event whose reaction session is before that day (expanding window), only when at least 100 such events exist. Ties in the grid keep the smallest c, then the smallest w. Past events in the fit use their own point-in-time naive forecasts.
- The v2 80% interval uses the past events' own point-in-time v2 forecasts (genuine out-of-sample residuals), not residuals of the current fit, and needs at least 100 of them; this is wider and more honest than in-sample residuals. The 50% interval uses the 25th and 75th percentiles of the same residuals.
- The gate uses the wider of the two bootstrap intervals (by reaction session and by calendar report date).
- The implied-move buckets in the breakdowns use the raw straddle, as in Phase 1, so the tables line up; the calibration section shows both bucketings.

## Files

- predictions_v2.csv: one row per release in the window with the Phase 1 status, both event-only measures (T1, V1, s^2, E^2, the fallback flags; Method A where it exists), naive, Falcon v1, the month's c and w, Falcon v2 and its 80% and 50% intervals, realized, raw and abnormal returns.
- run_v2.ts (pipeline and report), model_v2.ts (event-only implied move, Falcon v2, fits), model_v2.test.ts (no look-ahead tests). Phase 1 files are unchanged.

Run time: 92 s.
