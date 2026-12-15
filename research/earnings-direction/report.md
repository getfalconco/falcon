# Earnings reaction direction: can we beat a coin flip?

Generated 2026-12-15 by research/earnings-direction/run.ts. Every number below comes from that script, from stored data only: no language model produced any number, no paid data was pulled, and the database was read with SELECT only inside a read-only transaction.

## Summary

- **Can we beat a coin flip?** No signal is above 50% after the Benjamini-Hochberg correction. No signal and no combined model beats the always-up baseline once its down calls are tested (McNemar, Bonferroni over 10 models).
- **Best overall model:** Linked suppliers and customers (point in time): 51.4% on 1637 events (Wilson 95% 49.0% to 53.9%; week-block bootstrap 49.1% to 53.6%; always-up on the same events 48.6%).
- **Best bucket with at least 200 events:** Linked suppliers and customers (point in time), Q5 (strongest): 54.8% on 305 events (Wilson 95% 49.1% to 60.2%; week-block bootstrap 50.3% to 58.8%; always-up on the same events 53.1%); BH q 0.8352.
- **Ship-worthy (a bucket right at least 60% of the time on 200+ out-of-sample events): NO.** No bucket of any signal or combined model reaches 60% on 200 or more events.
- **Options skew:** the stored put and call skew (options_daily) starts on 2026-11-13, so it covers only 93 usable events for the call-put spread and 91 for the put skew, far too few to judge. A full-sample stand-in, call IV minus put IV at the straddle strike, is available for 8353 events and is scored like the other signals.
- No row of the 60 tested passes BH at 5% above 50%.

Plain reading: earnings-day direction is close to unpredictable from these public pre-event signals. Stocks went up after 50.3% of all 8369 events, so always up is itself about a coin flip here, and every signal, alone or combined, lands within about 1.5 points of 50% out of sample. The strongest-looking bucket is the kind of result 60 tests produce by chance.

## Data coverage per signal

Event set: the v2 forecast backtest's scored events (8384; reaction days 2025-02-10 to 2026-11-16). 15 had a zero move and are dropped (no direction), leaving 8369. Out-of-sample months: 2025-06 to 2026-11 (6725 events; 50.6% up). Earlier months only train.

| Signal | Events with a value | Share | First event with a value | Scored out of sample | Definition |
| --- | --- | --- | --- | --- | --- |
| Pre-earnings drift, 5 sessions | 8359 | 99.9% | 2025-02-10 | 6700 | stock return over the 5 sessions to the snapshot close, in units of its own 60-session daily volatility |
| Pre-earnings drift, 20 sessions | 8359 | 99.9% | 2025-02-10 | 6708 | same over 20 sessions |
| Sector ETF, 5 sessions | 8369 | 100.0% | 2025-02-10 | 6720 | sector SPDR ETF return over the same 5 sessions, in units of the ETF's own volatility |
| Linked suppliers and customers (point in time) | 1741 | 20.8% | 2025-02-12 | 1637 | mean abnormal earnings-day move of suppliers and customers that reported in the 75 days before, using only links first seen in a filing on or before the snapshot |
| Linked competitors (point in time) | 2506 | 29.9% | 2025-02-11 | 2390 | same for competitors (extra, not in the brief) |
| Linked suppliers and customers (today's graph, look-ahead on links) | 3819 | 45.6% | 2025-02-11 | 3018 | same as linked but with every link in today's graph, even ones first filed after the event; results still strictly before the event. Sensitivity only |
| Options: call IV minus put IV at the straddle strike | 8353 | 99.8% | 2025-02-10 | 6711 | Black-Scholes IV of the stored ATM call minus that of the ATM put, same strike and expiry, 15:45 snapshot before the release |

- Sector ETFs: all eleven SPDR sector ETFs (XLK, XLF, XLV, XLY, XLP, XLE, XLI, XLB, XLU, XLRE, XLC) and SPY are stored in prices_daily (EQUS.SUMMARY), so no equal-weight stand-in was needed. Each event uses the sector_etf of its historical_events row.
- Linked companies: the point-in-time graph (apps/web/data/graph/_pit, 5306 distinct edges, 1661 supplier or customer, 2527 competitor). A link counts only when firstSeen is on or before the snapshot session and it had not ended. Most links were first read from filings in 2026 (the history pass covered few filers), so the point-in-time signal is sparse before 2026. Linked results come from historical_events (abnormal earnings-day move: stock minus its sector ETF), only reactions closed on or before the snapshot session and at most 75 days before the event.
- Options: the stored straddle (options_daily from 2026-11-13, otherwise the forecast_matchups backfill) keeps the ATM call and put mids at one strike. Their Black-Scholes IVs (flat 4% rate, no dividends) give call IV minus put IV, the one-strike version of Cremers and Weinbaum's spread; 16 events had a leg price outside the no-arbitrage range. options_daily also stores the XZZ skew (OTM put IV minus ATM call IV) and the full CW spread, but only from 2026-11-13.
- Options subset: 93 events with a snapshot on or after 2026-11-13 (2 from the v2 set, 91 added from options_daily's earnings straddles with the vendor's before-open or after-close timing, reactions to 2026-12-14); 189 extension candidates seen, dropped: inside the v2 window but not scored there 2, timing unknown 22, missing price or zero volume 45, reaction after the last stored price 29. Of these, 93 have the CW spread and 91 the XZZ skew at the snapshot.

## Method

- **Target:** the sign of the realised reaction-day move of the v2 backtest: close of the snapshot session to close of the reaction session (before-open releases react the same session, after-close releases the next one; timing from the 8-K acceptance time).
- **Point in time:** every input is known by the close of the snapshot session (the 15:45 New York quote for the options), which is before the release for both timings. Drifts use closes up to and including the snapshot session, put on one share basis with the stored splits.
- **Walk-forward:** for each test month M, everything is fitted on events whose reaction day is before the first day of M, then applied to M. A month is tested once at least 1000 earlier events exist, and a signal is used in a month only if it has at least 100 training events with a value. No shuffling across time.
- **No-fit rule per signal:** predict up when the signal is positive and down when it is negative, or the contrarian version; which one is chosen each month on training data (higher training hit rate). Strength = the absolute signal value; quintile edges of strength are fixed on the training data each month, and Q5 is "the signal at its strongest".
- **Combined models:** (1) ridge logistic regression (lambda 1) on drift 5, drift 20, sector 5, linked (point in time), competitors and the call-put IV gap, each winsorised at the training 1st and 99th percentiles and standardised on training data, missing values set to 0; with an intercept (it can learn the up drift) and without one (direction from the signals only). Confidence = |p - 0.5|, quintile edges from the training fit. (2) A vote: each signal's rule (direction fitted on training) casts +1 or -1; the call is the majority, the bucket is the size of the margin; ties make no call. The look-ahead linkedAny signal is left out of both.
- **Baselines on the same events:** always up; the training majority (up if at least half of the training events rose, otherwise down; it said up in 9 of 18 test months); the coin flip, 50%. The training up rate ranged from 49.0% to 50.7% across test months, so here always up, the training majority and the coin flip are all close to 50%.
- **Tests:** Wilson 95% interval; a week-block bootstrap (4000 draws, weeks of the reaction day resampled with replacement) for clustering, since events in the same week share market moves; an exact two-sided binomial test against 50%; against always up, an exact McNemar test (the two differ only on down calls, so it tests whether the down calls are right more than half the time).
- **Multiple testing:** 60 rows are tested against 50% (each signal and model overall plus every bucket, and the options subset). Benjamini-Hochberg q-values over all 60 are shown; the Bonferroni 5% line is p < 0.00083. Treat any single good-looking bucket as a likely fluke unless its q is small.
- **Ship-worthy:** any bucket (or whole model) with at least 60% hits on at least 200 out-of-sample events.

## Results: each signal and the combined models (out of sample, all buckets pooled)

| Signal or model | N | Hit rate | Wilson 95% | Week-block bootstrap 95% | Always up | Training majority | p vs 50% | BH q | Right when calling down | p vs always up |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Pre-earnings drift, 5 sessions | 6700 | 49.4% | 48.2% to 50.6% | 47.9% to 51.0% | 50.6% | 49.6% | 0.3469 | 0.9870 | 48.9% of 3487 | 0.1981 |
| Pre-earnings drift, 20 sessions | 6708 | 49.0% | 47.8% to 50.2% | 47.6% to 50.3% | 50.6% | 49.6% | 0.1044 | 0.8352 | 48.2% of 3116 | 0.0508 |
| Sector ETF, 5 sessions | 6720 | 49.2% | 48.0% to 50.4% | 48.1% to 50.4% | 50.6% | 49.6% | 0.2002 | 0.8352 | 48.8% of 3831 | 0.1372 |
| Linked suppliers and customers (point in time) | 1637 | 51.4% | 49.0% to 53.9% | 49.1% to 53.6% | 48.6% | 48.6% | 0.2556 | 0.8519 | 52.8% of 839 | 0.1122 |
| Linked competitors (point in time) | 2390 | 49.7% | 47.7% to 51.8% | 47.6% to 51.9% | 50.3% | 49.9% | 0.8220 | 0.9870 | 49.4% of 1142 | 0.7005 |
| Linked suppliers and customers (today's graph, look-ahead on links) | 3018 | 49.0% | 47.2% to 50.8% | 47.2% to 50.8% | 50.7% | 47.9% | 0.2828 | 0.8932 | 48.4% of 1575 | 0.2077 |
| Options: call IV minus put IV at the straddle strike | 6711 | 50.2% | 49.0% to 51.4% | 49.0% to 51.4% | 50.6% | 49.6% | 0.7142 | 0.9870 | 49.4% of 2280 | 0.5718 |
| Combined: logistic regression (with intercept) | 6725 | 49.2% | 48.0% to 50.4% | 48.0% to 50.3% | 50.6% | 49.6% | 0.2047 | 0.8352 | 48.7% of 3567 | 0.1234 |
| Combined: logistic regression (no intercept, signals only) | 6725 | 50.1% | 48.9% to 51.3% | 49.2% to 51.0% | 50.6% | 49.6% | 0.9029 | 0.9870 | 49.5% of 3475 | 0.5641 |
| Combined: vote of the signal rules | 4907 | 49.0% | 47.6% to 50.4% | 47.6% to 50.5% | 50.1% | 49.7% | 0.1618 | 0.8352 | 48.8% of 2171 | 0.2644 |

Columns: Hit rate = share of calls whose direction matched the move. Always up and Training majority = the baselines' hit rates on exactly the same events. Right when calling down = the hit rate on down calls, the only calls that differ from always up.

Direction chosen on training data (number of test months with each choice):

| Signal | Months momentum (+) | Months contrarian (-) | Last month: training N, training hit rate of the momentum sign |
| --- | --- | --- | --- |
| Pre-earnings drift, 5 sessions | 12 | 6 | 7812, 49.8% |
| Pre-earnings drift, 20 sessions | 8 | 10 | 7821, 50.0% |
| Sector ETF, 5 sessions | 5 | 13 | 7820, 50.0% |
| Linked suppliers and customers (point in time) | 11 | 0 | 1484, 51.7% |
| Linked competitors (point in time) | 9 | 6 | 2174, 49.3% |
| Linked suppliers and customers (today's graph, look-ahead on links) | 5 | 13 | 3558, 50.3% |
| Options: call IV minus put IV at the straddle strike | 2 | 16 | 7828, 49.3% |

Last logistic fit (2026-11, standardised coefficients): intercept 0.021, drift5 0.019, drift20 -0.023, sector5 -0.029, linked 0.056, competitors -0.046, cpiv -0.016.

## Bucket tables (signal strength quintiles, edges fixed on training data)

### Pre-earnings drift, 5 sessions

| Events | N | Hit rate | Wilson 95% | Week-block bootstrap 95% | Always up | Training majority | p vs 50% | BH q | Right when calling down | p vs always up |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| all | 6700 | 49.4% | 48.2% to 50.6% | 47.9% to 51.0% | 50.6% | 49.6% | 0.3469 | 0.9870 | 48.9% of 3487 | 0.1981 |
| Q1 (weakest) | 1292 | 50.6% | 47.9% to 53.3% | 48.4% to 52.9% | 51.3% | 54.3% | 0.6765 | 0.9870 | 49.3% of 681 | 0.7592 |
| Q2 | 1214 | 47.0% | 44.2% to 49.8% | 43.2% to 50.8% | 52.6% | 48.4% | 0.0415 | 0.8352 | 44.6% of 617 | 0.0078 |
| Q3 | 1246 | 49.0% | 46.2% to 51.7% | 46.4% to 51.9% | 50.8% | 49.0% | 0.4788 | 0.9870 | 48.2% of 649 | 0.3878 |
| Q4 | 1372 | 50.7% | 48.0% to 53.3% | 47.6% to 53.7% | 48.3% | 46.8% | 0.6463 | 0.9870 | 52.3% of 688 | 0.2372 |
| Q5 (strongest) | 1576 | 49.6% | 47.1% to 52.0% | 47.3% to 52.0% | 50.2% | 49.6% | 0.7433 | 0.9870 | 49.4% of 852 | 0.7578 |

### Pre-earnings drift, 20 sessions

| Events | N | Hit rate | Wilson 95% | Week-block bootstrap 95% | Always up | Training majority | p vs 50% | BH q | Right when calling down | p vs always up |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| all | 6708 | 49.0% | 47.8% to 50.2% | 47.6% to 50.3% | 50.6% | 49.6% | 0.1044 | 0.8352 | 48.2% of 3116 | 0.0508 |
| Q1 (weakest) | 1315 | 50.7% | 48.0% to 53.4% | 48.5% to 52.8% | 52.1% | 49.8% | 0.6196 | 0.9870 | 48.6% of 632 | 0.4989 |
| Q2 | 1271 | 49.4% | 46.7% to 52.2% | 46.9% to 52.1% | 49.3% | 48.7% | 0.6946 | 0.9870 | 50.2% of 608 | 0.9677 |
| Q3 | 1271 | 47.7% | 44.9% to 50.4% | 44.3% to 50.8% | 49.3% | 50.1% | 0.1037 | 0.8352 | 48.3% of 603 | 0.4154 |
| Q4 | 1282 | 48.2% | 45.5% to 50.9% | 45.2% to 51.0% | 51.0% | 47.6% | 0.2088 | 0.8352 | 46.9% of 576 | 0.1447 |
| Q5 (strongest) | 1569 | 48.9% | 46.5% to 51.4% | 46.1% to 51.6% | 51.3% | 51.5% | 0.4192 | 0.9870 | 47.3% of 697 | 0.1727 |

### Sector ETF, 5 sessions

| Events | N | Hit rate | Wilson 95% | Week-block bootstrap 95% | Always up | Training majority | p vs 50% | BH q | Right when calling down | p vs always up |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| all | 6720 | 49.2% | 48.0% to 50.4% | 48.1% to 50.4% | 50.6% | 49.6% | 0.2002 | 0.8352 | 48.8% of 3831 | 0.1372 |
| Q1 (weakest) | 1322 | 48.9% | 46.2% to 51.6% | 45.9% to 52.7% | 53.3% | 52.1% | 0.4251 | 0.9870 | 46.5% of 830 | 0.0478 |
| Q2 | 1302 | 49.6% | 46.9% to 52.3% | 46.5% to 52.9% | 51.6% | 48.8% | 0.8030 | 0.9870 | 48.4% of 824 | 0.3838 |
| Q3 | 1126 | 46.5% | 43.6% to 49.5% | 43.7% to 49.5% | 52.0% | 52.0% | 0.0217 | 0.8352 | 44.7% of 577 | 0.0124 |
| Q4 | 1363 | 48.1% | 45.4% to 50.7% | 44.9% to 51.4% | 49.8% | 50.0% | 0.1590 | 0.8352 | 48.4% of 752 | 0.4016 |
| Q5 (strongest) | 1607 | 52.0% | 49.6% to 54.5% | 49.5% to 54.7% | 47.3% | 46.2% | 0.1103 | 0.8352 | 54.5% of 848 | 0.0100 |

### Linked suppliers and customers (point in time)

| Events | N | Hit rate | Wilson 95% | Week-block bootstrap 95% | Always up | Training majority | p vs 50% | BH q | Right when calling down | p vs always up |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| all | 1637 | 51.4% | 49.0% to 53.9% | 49.1% to 53.6% | 48.6% | 48.6% | 0.2556 | 0.8519 | 52.8% of 839 | 0.1122 |
| Q1 (weakest) | 366 | 49.5% | 44.4% to 54.6% | 44.8% to 56.0% | 48.1% | 49.7% | 0.8754 | 0.9870 | 51.3% of 193 | 0.7735 |
| Q2 | 363 | 50.4% | 45.3% to 55.5% | 45.0% to 57.2% | 45.2% | 45.5% | 0.9164 | 0.9870 | 55.5% of 173 | 0.1710 |
| Q3 | 343 | 52.2% | 46.9% to 57.4% | 44.6% to 57.1% | 52.2% | 50.4% | 0.4497 | 0.9870 | 50.0% of 176 | 1.0000 |
| Q4 | 260 | 50.8% | 44.7% to 56.8% | 44.5% to 56.2% | 43.8% | 43.1% | 0.8524 | 0.9870 | 55.8% of 156 | 0.1733 |
| Q5 (strongest) | 305 | 54.8% | 49.1% to 60.2% | 50.3% to 58.8% | 53.1% | 53.4% | 0.1087 | 0.8352 | 51.8% of 141 | 0.7364 |

### Linked competitors (point in time)

| Events | N | Hit rate | Wilson 95% | Week-block bootstrap 95% | Always up | Training majority | p vs 50% | BH q | Right when calling down | p vs always up |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| all | 2390 | 49.7% | 47.7% to 51.8% | 47.6% to 51.9% | 50.3% | 49.9% | 0.8220 | 0.9870 | 49.4% of 1142 | 0.7005 |
| Q1 (weakest) | 519 | 51.4% | 47.2% to 55.7% | 48.0% to 54.8% | 52.4% | 51.8% | 0.5389 | 0.9870 | 49.0% of 241 | 0.7967 |
| Q2 | 553 | 49.5% | 45.4% to 53.7% | 45.2% to 53.8% | 49.9% | 49.5% | 0.8650 | 0.9870 | 49.6% of 278 | 0.9522 |
| Q3 | 471 | 50.7% | 46.2% to 55.2% | 45.9% to 56.6% | 49.5% | 48.8% | 0.7822 | 0.9870 | 51.4% of 212 | 0.7314 |
| Q4 | 440 | 51.1% | 46.5% to 55.8% | 46.4% to 55.6% | 52.3% | 50.2% | 0.6679 | 0.9870 | 48.8% of 217 | 0.7861 |
| Q5 (strongest) | 407 | 45.2% | 40.4% to 50.1% | 40.6% to 49.6% | 47.2% | 48.9% | 0.0595 | 0.8352 | 47.9% of 194 | 0.6154 |

### Linked suppliers and customers (today's graph, look-ahead on links)

| Events | N | Hit rate | Wilson 95% | Week-block bootstrap 95% | Always up | Training majority | p vs 50% | BH q | Right when calling down | p vs always up |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| all | 3018 | 49.0% | 47.2% to 50.8% | 47.2% to 50.8% | 50.7% | 47.9% | 0.2828 | 0.8932 | 48.4% of 1575 | 0.2077 |
| Q1 (weakest) | 623 | 47.2% | 43.3% to 51.1% | 43.2% to 50.9% | 49.3% | 49.3% | 0.1731 | 0.8352 | 47.9% of 311 | 0.4963 |
| Q2 | 541 | 50.3% | 46.1% to 54.5% | 45.6% to 55.0% | 49.0% | 47.3% | 0.9315 | 0.9870 | 51.3% of 261 | 0.7104 |
| Q3 | 616 | 48.4% | 44.5% to 52.3% | 45.5% to 51.2% | 51.3% | 48.1% | 0.4440 | 0.9870 | 47.4% of 340 | 0.3566 |
| Q4 | 585 | 49.6% | 45.5% to 53.6% | 45.0% to 54.7% | 48.7% | 48.0% | 0.8687 | 0.9870 | 50.9% of 285 | 0.8128 |
| Q5 (strongest) | 653 | 49.8% | 45.9% to 53.6% | 45.4% to 53.9% | 54.7% | 47.0% | 0.9376 | 0.9870 | 45.8% of 378 | 0.1107 |

### Options: call IV minus put IV at the straddle strike

| Events | N | Hit rate | Wilson 95% | Week-block bootstrap 95% | Always up | Training majority | p vs 50% | BH q | Right when calling down | p vs always up |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| all | 6711 | 50.2% | 49.0% to 51.4% | 49.0% to 51.4% | 50.6% | 49.6% | 0.7142 | 0.9870 | 49.4% of 2280 | 0.5718 |
| Q1 (weakest) | 1176 | 49.8% | 47.0% to 52.7% | 47.0% to 52.1% | 48.2% | 48.7% | 0.9303 | 0.9870 | 52.2% of 425 | 0.3826 |
| Q2 | 1303 | 49.9% | 47.2% to 52.6% | 47.4% to 52.4% | 52.0% | 49.8% | 0.9558 | 0.9888 | 46.3% of 365 | 0.1735 |
| Q3 | 1298 | 51.6% | 48.9% to 54.3% | 48.9% to 54.1% | 52.3% | 52.4% | 0.2551 | 0.8519 | 48.7% of 355 | 0.6712 |
| Q4 | 1391 | 50.7% | 48.1% to 53.3% | 48.7% to 52.9% | 48.7% | 48.5% | 0.6294 | 0.9870 | 53.1% of 435 | 0.2125 |
| Q5 (strongest) | 1543 | 49.3% | 46.8% to 51.7% | 46.0% to 52.5% | 51.7% | 49.0% | 0.5754 | 0.9870 | 47.3% of 700 | 0.1619 |

### Combined: logistic regression (with intercept)

| Events | N | Hit rate | Wilson 95% | Week-block bootstrap 95% | Always up | Training majority | p vs 50% | BH q | Right when calling down | p vs always up |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| all | 6725 | 49.2% | 48.0% to 50.4% | 48.0% to 50.3% | 50.6% | 49.6% | 0.2047 | 0.8352 | 48.7% of 3567 | 0.1234 |
| Q1 (weakest) | 1110 | 47.8% | 44.9% to 50.8% | 44.4% to 51.2% | 50.5% | 48.9% | 0.1583 | 0.8352 | 47.4% of 553 | 0.2337 |
| Q2 | 1204 | 50.1% | 47.3% to 52.9% | 47.5% to 52.6% | 51.1% | 50.5% | 0.9770 | 0.9936 | 49.0% of 630 | 0.6612 |
| Q3 | 1211 | 49.4% | 46.6% to 52.2% | 46.6% to 52.2% | 52.1% | 49.6% | 0.6875 | 0.9870 | 47.5% of 665 | 0.2146 |
| Q4 | 1323 | 49.8% | 47.1% to 52.5% | 47.3% to 52.4% | 48.8% | 50.3% | 0.9124 | 0.9870 | 51.0% of 730 | 0.6304 |
| Q5 (strongest) | 1877 | 49.0% | 46.7% to 51.2% | 46.3% to 51.3% | 50.7% | 49.0% | 0.3804 | 0.9870 | 48.3% of 989 | 0.3089 |

### Combined: logistic regression (no intercept, signals only)

| Events | N | Hit rate | Wilson 95% | Week-block bootstrap 95% | Always up | Training majority | p vs 50% | BH q | Right when calling down | p vs always up |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| all | 6725 | 50.1% | 48.9% to 51.3% | 49.2% to 51.0% | 50.6% | 49.6% | 0.9029 | 0.9870 | 49.5% of 3475 | 0.5641 |
| Q1 (weakest) | 1106 | 51.8% | 48.9% to 54.7% | 49.1% to 54.4% | 51.4% | 49.6% | 0.2409 | 0.8519 | 50.4% of 573 | 0.8673 |
| Q2 | 1079 | 49.6% | 46.6% to 52.6% | 47.2% to 52.2% | 51.0% | 48.1% | 0.8076 | 0.9870 | 48.7% of 565 | 0.5559 |
| Q3 | 1224 | 50.4% | 47.6% to 53.2% | 48.5% to 52.4% | 50.2% | 51.3% | 0.7970 | 0.9870 | 50.2% of 611 | 0.9355 |
| Q4 | 1376 | 50.4% | 47.8% to 53.1% | 48.4% to 52.4% | 51.4% | 49.2% | 0.7668 | 0.9870 | 49.1% of 723 | 0.6554 |
| Q5 (strongest) | 1940 | 48.9% | 46.7% to 51.1% | 46.2% to 51.4% | 49.7% | 49.7% | 0.3519 | 0.9870 | 49.3% of 1003 | 0.6585 |

### Combined: vote of the signal rules

| Events | N | Hit rate | Wilson 95% | Week-block bootstrap 95% | Always up | Training majority | p vs 50% | BH q | Right when calling down | p vs always up |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| all | 4907 | 49.0% | 47.6% to 50.4% | 47.6% to 50.5% | 50.1% | 49.7% | 0.1618 | 0.8352 | 48.8% of 2171 | 0.2644 |
| margin 1 | 1226 | 49.3% | 46.6% to 52.1% | 47.0% to 51.8% | 50.6% | 48.5% | 0.6684 | 0.9870 | 48.8% of 623 | 0.5749 |
| margin 2 | 2297 | 49.5% | 47.5% to 51.5% | 47.8% to 51.3% | 49.6% | 49.5% | 0.6462 | 0.9870 | 49.9% of 942 | 0.9740 |
| margin 3 or more | 1384 | 47.8% | 45.2% to 50.5% | 45.1% to 50.8% | 50.4% | 51.2% | 0.1127 | 0.8352 | 47.0% of 606 | 0.1550 |

### Options skew subset (stored skew, Nov to Dec 2026)

| Rule | N | Hit rate | Wilson 95% | Week-block bootstrap 95% | Always up | Training majority | p vs 50% | BH q | Right when calling down | p vs always up |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Options subset: CW call-put IV spread > 0 means up (literature direction, not fitted) | 93 | 50.5% | 40.6% to 60.5% | 42.9% to 60.0% | 50.5% | 50.5% | 1.0000 | 1.0000 | 50.0% of 46 | 1.0000 |
| Options subset: XZZ put skew above the day's cross-sectional median means down (literature direction, not fitted) | 91 | 48.4% | 38.4% to 58.5% | 35.2% to 57.6% | 51.6% | 51.6% | 0.8341 | 0.9870 | 46.7% of 45 | 0.7660 |

No walk-forward fit is possible here: there is no earlier stored skew to train on. The rules use the direction found in the literature, fixed before looking at outcomes, and the XZZ threshold is that day's cross-sectional median over every stock in options_daily (known at the snapshot). N is too small for any conclusion.

## Caveats

- Base rate: 50.6% of out-of-sample events rose, so in this sample always up is almost a coin flip. Within a bucket the up share can drift a few points from 50% by chance (see the Always up column), so compare each bucket's hit rate with that column as well as with 50%. In another period the up share could differ.
- The period is short: 18 test months, about six earnings seasons. A signal that works only in some market regimes could be missed, and one that looks good here could fail in the next season.
- Linked-company signal: point-in-time links are sparse before 2026 (most links were first read from 2026 filings), so its out-of-sample N is small and concentrated in a few 2026 seasons. The linkedAny row uses today's graph and is optimistic by construction (it knows which relationships exist); it is a sensitivity check, not a usable signal.
- The call-put IV gap comes from one strike's mid quotes, a flat 4% rate and no dividends. An ex-dividend date before expiry makes the put look rich, so dividend payers lean bearish in this measure. Many straddles expire one to seven days out, so a few cents of mismatch between the recorded spot and the option mids becomes several volatility points (AAPL's 2025-05-01 snapshot: a 0.25 dollar parity gap is about 5 points). It is much noisier than the open-interest-weighted, many-strike spread in the literature.
- Week-block bootstrap intervals are wider than Wilson intervals when events in the same week move together; use the wider one.
- 60 rows were tested. At a 5% level about 3 would look significant by chance alone, which is why the BH q-values are shown. The bucket results with fewer than about 200 events are too small to act on regardless of their hit rate.
- Drifts use unadjusted closes put on one basis with the stored split table; dividends are ignored. Small errors in detected splits could distort a few drift values.

## How to reproduce

From the repo root (needs DATABASE_URL in apps/web/.env.local; reads only):

```bash
pnpm --dir packages/engine exec node --import tsx ../../research/earnings-direction/run.ts
```

Inputs: research/earnings-forecast/predictions_v2.csv (event set and target), Supabase tables prices_daily, prices_splits, historical_events, forecast_matchups, options_daily, and apps/web/data/graph/_pit/*.json. Outputs: report.md and oos_predictions.csv (one row per event: features, each model's out-of-sample call and bucket) in this folder. The bootstrap is seeded, so re-runs on the same data give the same numbers.
