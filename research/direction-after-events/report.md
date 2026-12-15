# Direction after events: post-earnings drift and ripples to linked companies

Generated 2026-12-15 by research/direction-after-events/run.ts. Every number below comes from that script, from stored data only: no language model produced any number, no paid data was pulled, nothing was downloaded, and the database was read with SELECT only inside a read-only transaction.

## Summary

- **Ship-worthy (a bucket whose out-of-sample rule is right at least 60% of the time on 200+ events, passing BH at 5% against 50% and against the base rate): NO.** No bucket of either test qualifies.
- **Test A, best bucket with 200+ events:** Test A, 10 sessions, 10%+ abnormal, up reactions: rule right 55.6% on 1450 (Wilson 53.0% to 58.1%, block bootstrap 51.4% to 59.7%); base rate of the called direction 52.5%, always up 44.4%; BH q 0.2428 vs 50%, 0.2819 vs base.
- **Test B, best bucket with 200+ events:** Test B, 10 sessions, Suppliers, trigger on its earnings day: rule right 54.2% on 1408 (Wilson 51.6% to 56.8%, block bootstrap 51.4% to 57.0%); base rate of the called direction 50.0%, always up 49.8%; BH q 0.2428 vs 50%, 0.2428 vs base.
- **Test A, strongest mean drift (lowest q, 200+ events):** Test A, 20 sessions, Q5 (largest), down reactions: mean abnormal drift in the reaction direction -1.19% (block bootstrap -2.14% to +0.02%), BH q 0.2683.
- **Test B, strongest mean move (lowest q, 200+ observations):** Test B, 5 sessions, Suppliers, trigger on its earnings day: mean abnormal return in the trigger direction -0.55% (block bootstrap -0.86% to -0.27%), BH q 0.0912.
- **Multiple testing:** 432 tests (144 rows with 30+ observations, three tests each). None passes BH at 5%.

## Data coverage and counts

- Prices: prices_daily closes from 2024-07-01 to 2026-12-14 (617 sessions), put on one share basis with prices_splits; a bar with zero volume counts as missing. Sector ETFs: the eleven SPDR sector ETFs (XLK, XLF, XLV, XLY, XLP, XLE, XLI, XLB, XLU, XLRE, XLC), with SPY for the few historical_events rows that fell back to it.
- Abnormal return = stock return minus its sector ETF's return over the same closes (simple difference, as in historical_events).
- **Test A events:** earnings rows of historical_events with a reaction day from 2024-07-01 (the first stored price) on, one per ticker and reaction day, first filed. 13087 reactions kept from 1387 tickers; dropped: missing price on the reaction day or the day before 102; flagged (CIK mismatch, price source disagreement, amended, before first price) 52; abnormal reaction over 100% (data error guard) 1. Reaction day = d0 of historical_events (the first session whose close follows the 8-K acceptance), so before-open and after-close releases are both handled. Out of sample: 2024-10 to 2026-11 (26 months, 11827 reactions; 11826 with a 5-session outcome, 11821 with a 10-session outcome, 11812 with a 20-session outcome). Reactions after 2026-11-13 have no 20-session outcome yet.
- **Test B links:** the point-in-time graph (apps/web/data/graph/_pit): 5306 edges, 4188 of them supplier, customer or competitor (partners left out) over 1525 tickers. By category and tier: competitor important 267, competitor marginal 2260, customer critical 175, customer important 288, customer marginal 351, supplier critical 51, supplier important 447, supplier marginal 349. An edge from F to T with category C means T is F's C, so seen from T, F is the inverse role (a supplier's customer). A link counts for a trigger on day t only if it was first seen in a filing strictly before t and had not ended by t, so there is no look-ahead in the links. Most links were first seen in filings from February 2026 on, so most usable pairs fall in 2026.
- Sector ETF per graph ticker: historical_events 1308, SEC SIC code 217, graph sector label 0, none 0 (left out).
- **Test B triggers:** 67879 stock-days with an abnormal move of 5% or more (of 910541 graph stock-days with an abnormal return; prior close at least $1; 25 moves over 100% dropped as likely data errors). 6148 of them were on the stock's own earnings day (an earnings or preliminary-results reaction day in historical_events; the "trigger on its earnings day" cells use this). 28876 triggers had at least one active link.
- **Test B pairs:** 99026 trigger and linked-stock pairs kept (one per role; the highest tier when several links give the same role). Dropped: linked stock had its own 5%+ abnormal move on the trigger day 24285; linked stock had its own earnings on the trigger day 2732; linked stock has no price on the trigger day or the day before 567; linked stock closed under $1 on the trigger day 540. The own-earnings exclusion uses historical_events (earnings and preliminary results), which covers 1232 of the 1431 linked tickers; for the others only the 5%+ own-move rule applies. Out of sample: 2025-03 to 2026-12 (22 months, 97187 pairs).

Pairs and deduplicated observations per Test B cell (whole period):

| Cell | Triggers | Pairs | Observations after dedupe | Linked stock and day with triggers of both signs | Out-of-sample observations (1 / 5 / 10 sessions) |
| --- | --- | --- | --- | --- | --- |
| All links | 26100 | 99026 | 56646 | 6026 | 55068 / 54054 / 52633 |
| Suppliers, all tiers | 10350 | 19998 | 12022 | 1046 | 11513 / 11276 / 10980 |
| Suppliers, critical tier | 1203 | 1637 | 1441 | 22 | 1329 / 1296 / 1232 |
| Suppliers, important tier | 7136 | 10247 | 6368 | 469 | 6193 / 6081 / 5928 |
| Suppliers, marginal tier | 4398 | 8114 | 5828 | 444 | 5513 / 5383 / 5232 |
| Customers, all tiers | 7771 | 17100 | 13505 | 760 | 13186 / 12992 / 12642 |
| Customers, critical tier | 1856 | 2671 | 2294 | 80 | 2181 / 2143 / 2086 |
| Customers, important tier | 4293 | 6619 | 5870 | 166 | 5750 / 5668 / 5534 |
| Customers, marginal tier | 3332 | 7810 | 6823 | 245 | 6659 / 6568 / 6363 |
| Competitors, all tiers | 20470 | 61928 | 41104 | 3166 | 40109 / 39363 / 38321 |
| Competitors, important tier | 3640 | 5297 | 4767 | 98 | 4619 / 4548 / 4397 |
| Competitors, marginal tier | 19389 | 56631 | 38415 | 2815 | 37507 / 36799 / 35828 |
| Suppliers, trigger 5% to 10% | 8774 | 17046 | 10604 | 872 | 10213 / 9994 / 9730 |
| Suppliers, trigger 10%+ | 1576 | 2952 | 2409 | 108 | 2269 / 2237 / 2173 |
| Customers, trigger 5% to 10% | 6587 | 14719 | 11976 | 601 | 11717 / 11538 / 11205 |
| Customers, trigger 10%+ | 1184 | 2381 | 2249 | 22 | 2135 / 2109 / 2074 |
| Competitors, trigger 5% to 10% | 17274 | 52865 | 36682 | 2448 | 35868 / 35173 / 34201 |
| Competitors, trigger 10%+ | 3196 | 9063 | 7820 | 230 | 7588 / 7494 / 7343 |
| Suppliers, trigger on its earnings day | 818 | 1779 | 1512 | 83 | 1408 / 1407 / 1408 |
| Suppliers, trigger on another day | 9532 | 18219 | 10937 | 913 | 10494 / 10258 / 9961 |
| Customers, trigger on its earnings day | 633 | 1658 | 1576 | 41 | 1473 / 1473 / 1473 |
| Customers, trigger on another day | 7138 | 15442 | 12320 | 632 | 12074 / 11880 / 11530 |
| Competitors, trigger on its earnings day | 1797 | 5586 | 4996 | 235 | 4739 / 4739 / 4739 |
| Competitors, trigger on another day | 18673 | 56342 | 37804 | 2546 | 37018 / 36272 / 35230 |

Out-of-sample pairs by month (all links):

| Month | Pairs | Observations after dedupe |
| --- | --- | --- |
| 2025-03 | 285 | 225 |
| 2025-04 | 287 | 191 |
| 2025-05 | 169 | 140 |
| 2025-06 | 189 | 170 |
| 2025-07 | 176 | 151 |
| 2025-08 | 275 | 233 |
| 2025-09 | 241 | 197 |
| 2025-10 | 353 | 288 |
| 2025-11 | 282 | 225 |
| 2025-12 | 273 | 237 |
| 2026-01 | 799 | 587 |
| 2026-02 | 2573 | 1802 |
| 2026-03 | 6689 | 4447 |
| 2026-04 | 7706 | 4652 |
| 2026-05 | 10274 | 5589 |
| 2026-06 | 12210 | 6399 |
| 2026-07 | 12320 | 6391 |
| 2026-08 | 8498 | 5031 |
| 2026-09 | 6767 | 4145 |
| 2026-10 | 9302 | 5335 |
| 2026-11 | 12724 | 6211 |
| 2026-12 | 4795 | 2642 |

## Method

- **Walk-forward, out of sample:** for each test month M, everything is decided on data known before the first day of M and then applied to M. Training uses only observations whose forward window had closed before M began (a 20-session drift from late in the previous month is not yet known, so it is not used). Test A tests a month once at least 1000 earlier reactions have a known 20-session outcome; Test B once at least 1000 earlier link observations have a known 10-session outcome. A cell gets a call in a month only with at least 100 training observations in that cell. No shuffling across time.
- **What is fitted on training data:** (1) Test A's quintile edges of the absolute abnormal reaction, re-fitted each month on all earlier reactions; the 5%+ and 10%+ cuts are fixed. (2) The direction of the rule in each cell: "continues" (A) or "same way as the trigger" (B) when that was right at least half the time in training, else the opposite. The raw same-way share is shown next to it.
- **Test A:** reaction = the abnormal return on the reaction day (close before to close of d0). Drift = abnormal return from the reaction-day close to the close 5, 10, 20 sessions later. "Continues" = drift has the reaction's sign. Split into up reactions, down reactions and both.
- **Test B:** trigger = a graph stock with an abnormal daily move of 5% or more, for any reason. Linked stocks = its suppliers, customers and competitors active on that day. Linked return = abnormal return of the linked stock from the trigger-day close to 1, 5, 10 sessions later, so the trigger day itself never overlaps. Pairs are dropped when the linked stock had its own earnings that day or its own 5%+ abnormal move. Role and tier are the linked stock's role relative to the trigger and the link's tier from the filing. Extra cells split by trigger size (5% to 10%, 10%+, fixed cut) and by whether the trigger fell on its own earnings day.
- **Clustering and dedupe:** many triggers share a day and many share linked names. Inside each cell, pairs are collapsed to one observation per linked stock and day; its trigger sign is the sign of the summed trigger moves (the net push), and a day whose triggers net to zero is dropped. Overlap that remains (the same linked stock on nearby days, overlapping forward windows, one trigger moving many linked names) is handled by the block bootstrap.
- **Block bootstrap:** 4000 draws resampling blocks of consecutive calendar weeks (of the reaction day or trigger day) with replacement; block length = the horizon rounded up to whole weeks (1 week for 1 and 5 sessions, 2 for 10, 4 for 20), so overlapping forward windows stay inside one block. Each draw resamples the row and the whole out-of-sample population of that test and horizon together. Intervals are the 2.5% and 97.5% points; p values come from the bootstrap standard error (normal approximation), so they account for clustering. The exact binomial p against 50% (which ignores clustering) is computed for reference in the console log only.
- **Base rates on the same events:** "Always up" = share of the row's events whose forward abnormal return was positive. Because a rule that calls up for up reactions is always up on those events, the main base rate is the **base rate of the called direction**: for each call, the share of all out-of-sample events of that test and horizon that moved in the called direction, averaged over the row. It answers: does knowing the event beat calling the same directions blindly?
- **Tests per row (rows with 30+ observations):** rule hit rate vs 50%; rule hit rate minus the base rate of the called direction vs 0; mean forward abnormal return in the event direction (continuation for A, same way for B; clipped at plus or minus 50% against bad ticks) vs 0. All two-sided. **Benjamini-Hochberg** over all 432 tests of both studies together; q values shown.
- **Ship-worthy:** a row with at least 200 out-of-sample observations, rule right at least 60% of the time, q below 0.05 against 50% and against the base rate.

## Test A: post-earnings drift (abnormal vs sector ETF, from the reaction-day close)

### 5 sessions after the reaction day (out-of-sample up share of all reactions: 48.0%)

| Reaction size | Reactions | N | Continues (raw) | Rule (fitted on training) | Rule right | Wilson 95% | Block bootstrap 95% | Always up (same events) | Base rate of called direction | q vs 50% | q vs base | Mean drift in event direction | Bootstrap 95% | q mean |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| All reactions | up and down | 11826 | 49.8% | continue 24 / reverse 2 months | 49.0% | 48.1% to 49.9% | 47.7% to 50.3% | 48.0% | 50.0% | 0.5052 | 0.5052 | -0.10% | -0.27% to +0.07% | 0.6485 |
| All reactions | up | 5863 | 47.8% | reverse | 52.2% | 50.9% to 53.4% | 49.5% to 54.9% | 47.8% | 52.0% | 0.4683 | 0.9680 | -0.25% | -0.67% to +0.15% | 0.6493 |
| All reactions | down | 5963 | 51.8% | continue | 51.8% | 50.6% to 53.1% | 49.1% to 54.4% | 48.2% | 52.0% | 0.5894 | 0.9680 | +0.04% | -0.41% to +0.49% | 0.9751 |
| Q1 (smallest) | up and down | 2274 | 49.8% | continue 17 / reverse 9 months | 48.0% | 46.0% to 50.1% | 46.2% to 50.0% | 49.2% | 50.0% | 0.3111 | 0.3187 | +0.02% | -0.23% to +0.27% | 0.9751 |
| Q1 (smallest) | up | 1123 | 49.0% | continue 4 / reverse 22 months | 49.7% | 46.8% to 52.6% | 46.7% to 52.8% | 49.0% | 51.5% | 0.9680 | 0.6206 | +0.16% | -0.29% to +0.63% | 0.8325 |
| Q1 (smallest) | down | 1151 | 50.6% | continue | 50.6% | 47.7% to 53.4% | 47.2% to 54.1% | 49.4% | 52.0% | 0.9474 | 0.6859 | -0.12% | -0.56% to +0.33% | 0.8675 |
| Q2 | up and down | 2373 | 49.1% | continue 7 / reverse 19 months | 50.4% | 48.4% to 52.5% | 48.6% to 52.3% | 49.2% | 50.0% | 0.8729 | 0.8675 | -0.13% | -0.35% to +0.10% | 0.6759 |
| Q2 | up | 1146 | 48.3% | reverse | 51.7% | 48.9% to 54.6% | 47.9% to 55.8% | 48.3% | 52.0% | 0.7365 | 0.9751 | -0.25% | -0.79% to +0.30% | 0.7290 |
| Q2 | down | 1227 | 50.0% | continue 22 / reverse 4 months | 48.3% | 45.5% to 51.1% | 44.8% to 51.7% | 50.0% | 51.3% | 0.7234 | 0.3203 | -0.01% | -0.43% to +0.42% | 0.9785 |
| Q3 | up and down | 2255 | 51.4% | continue 24 / reverse 2 months | 51.0% | 48.9% to 53.0% | 48.9% to 53.1% | 47.9% | 50.0% | 0.7365 | 0.7251 | +0.03% | -0.23% to +0.31% | 0.9680 |
| Q3 | up | 1117 | 49.3% | continue 8 / reverse 18 months | 49.1% | 46.1% to 52.0% | 45.8% to 52.3% | 49.3% | 50.6% | 0.8539 | 0.7042 | -0.15% | -0.65% to +0.35% | 0.8512 |
| Q3 | down | 1138 | 53.4% | continue | 53.4% | 50.5% to 56.3% | 49.2% to 57.5% | 46.6% | 52.0% | 0.4674 | 0.7234 | +0.21% | -0.41% to +0.85% | 0.8325 |
| Q4 | up and down | 2395 | 49.8% | continue 24 / reverse 2 months | 49.0% | 47.0% to 51.0% | 46.4% to 51.5% | 47.0% | 50.1% | 0.7698 | 0.7525 | -0.09% | -0.49% to +0.30% | 0.8800 |
| Q4 | up | 1155 | 46.7% | continue 8 / reverse 18 months | 53.0% | 50.1% to 55.9% | 48.3% to 57.6% | 46.7% | 51.1% | 0.6200 | 0.7584 | -0.40% | -1.06% to +0.25% | 0.6450 |
| Q4 | down | 1240 | 52.7% | continue 24 / reverse 2 months | 51.7% | 48.9% to 54.5% | 47.6% to 55.8% | 47.3% | 51.6% | 0.7658 | 0.9840 | +0.20% | -0.48% to +0.87% | 0.8539 |
| Q5 (largest) | up and down | 2529 | 49.2% | continue 22 / reverse 4 months | 49.3% | 47.3% to 51.2% | 46.5% to 51.8% | 46.9% | 50.0% | 0.8675 | 0.8675 | -0.31% | -0.78% to +0.11% | 0.5684 |
| Q5 (largest) | up | 1322 | 46.3% | reverse | 53.7% | 51.0% to 56.4% | 50.3% to 57.7% | 46.3% | 52.0% | 0.3414 | 0.6906 | -0.53% | -1.27% to +0.10% | 0.5052 |
| Q5 (largest) | down | 1207 | 52.4% | continue | 52.4% | 49.6% to 55.2% | 48.7% to 56.5% | 47.6% | 52.0% | 0.6395 | 0.9680 | -0.08% | -0.84% to +0.71% | 0.9680 |
| 5%+ abnormal | up and down | 5714 | 49.9% | continue 24 / reverse 2 months | 49.1% | 47.8% to 50.4% | 47.1% to 51.1% | 47.1% | 50.0% | 0.7234 | 0.7234 | -0.16% | -0.45% to +0.12% | 0.6759 |
| 5%+ abnormal | up | 2859 | 47.0% | continue 1 / reverse 25 months | 52.5% | 50.7% to 54.3% | 49.5% to 55.6% | 47.0% | 52.0% | 0.4674 | 0.8539 | -0.40% | -0.93% to +0.10% | 0.4961 |
| 5%+ abnormal | down | 2855 | 52.7% | continue | 52.7% | 50.9% to 54.6% | 49.5% to 56.1% | 47.3% | 52.0% | 0.4674 | 0.8512 | +0.09% | -0.49% to +0.68% | 0.9639 |
| 10%+ abnormal | up and down | 2789 | 48.8% | continue 21 / reverse 5 months | 48.9% | 47.0% to 50.7% | 46.2% to 51.3% | 46.9% | 50.0% | 0.7365 | 0.7365 | -0.36% | -0.78% to +0.03% | 0.4464 |
| 10%+ abnormal | up | 1450 | 45.9% | reverse | 54.1% | 51.5% to 56.6% | 50.9% to 57.7% | 45.9% | 52.0% | 0.2428 | 0.5052 | -0.59% | -1.31% to +0.01% | 0.4304 |
| 10%+ abnormal | down | 1339 | 52.0% | continue | 52.0% | 49.3% to 54.6% | 48.1% to 56.2% | 48.0% | 52.0% | 0.7234 | 0.9988 | -0.10% | -0.87% to +0.69% | 0.9680 |

### 10 sessions after the reaction day (out-of-sample up share of all reactions: 47.5%)

| Reaction size | Reactions | N | Continues (raw) | Rule (fitted on training) | Rule right | Wilson 95% | Block bootstrap 95% | Always up (same events) | Base rate of called direction | q vs 50% | q vs base | Mean drift in event direction | Bootstrap 95% | q mean |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| All reactions | up and down | 11821 | 49.5% | continue 7 / reverse 19 months | 50.0% | 49.1% to 50.9% | 48.8% to 51.1% | 47.5% | 50.0% | 0.9988 | 0.9988 | -0.10% | -0.32% to +0.11% | 0.7234 |
| All reactions | up | 5860 | 46.9% | reverse | 53.1% | 51.8% to 54.3% | 50.2% to 56.0% | 46.9% | 52.5% | 0.3051 | 0.7234 | -0.35% | -0.90% to +0.21% | 0.6234 |
| All reactions | down | 5961 | 51.9% | continue | 51.9% | 50.7% to 53.2% | 49.0% to 54.7% | 48.1% | 52.5% | 0.5894 | 0.7234 | +0.14% | -0.43% to +0.72% | 0.8675 |
| Q1 (smallest) | up and down | 2270 | 50.3% | continue 8 / reverse 18 months | 48.9% | 46.8% to 50.9% | 46.7% to 50.8% | 47.5% | 50.0% | 0.6759 | 0.6759 | +0.12% | -0.20% to +0.44% | 0.7984 |
| Q1 (smallest) | up | 1120 | 47.8% | reverse | 52.2% | 49.3% to 55.1% | 49.2% to 55.1% | 47.8% | 52.5% | 0.5016 | 0.9751 | -0.09% | -0.61% to +0.39% | 0.9377 |
| Q1 (smallest) | down | 1150 | 52.7% | continue | 52.7% | 49.8% to 55.6% | 49.7% to 56.3% | 47.3% | 52.5% | 0.4683 | 0.9751 | +0.32% | -0.33% to +1.03% | 0.7255 |
| Q2 | up and down | 2373 | 49.5% | reverse | 50.5% | 48.5% to 52.5% | 48.3% to 52.9% | 48.7% | 49.9% | 0.8812 | 0.8675 | -0.13% | -0.47% to +0.17% | 0.7658 |
| Q2 | up | 1146 | 48.1% | reverse | 51.9% | 49.0% to 54.8% | 48.1% to 56.3% | 48.1% | 52.5% | 0.7255 | 0.9143 | -0.33% | -1.01% to +0.30% | 0.7145 |
| Q2 | down | 1227 | 50.8% | continue | 50.8% | 48.0% to 53.6% | 47.6% to 54.2% | 49.2% | 52.5% | 0.8812 | 0.6200 | +0.05% | -0.36% to +0.47% | 0.9680 |
| Q3 | up and down | 2254 | 50.9% | continue 21 / reverse 5 months | 50.5% | 48.5% to 52.6% | 48.3% to 52.6% | 47.7% | 50.0% | 0.8675 | 0.8675 | -0.06% | -0.43% to +0.31% | 0.9537 |
| Q3 | up | 1117 | 48.6% | reverse | 51.4% | 48.5% to 54.3% | 46.9% to 56.3% | 48.6% | 52.5% | 0.8512 | 0.8393 | -0.24% | -1.00% to +0.49% | 0.8402 |
| Q3 | down | 1137 | 53.2% | continue | 53.2% | 50.3% to 56.1% | 48.8% to 57.7% | 46.8% | 52.5% | 0.5482 | 0.8675 | +0.12% | -0.65% to +0.90% | 0.9639 |
| Q4 | up and down | 2395 | 49.1% | continue 13 / reverse 13 months | 48.3% | 46.3% to 50.3% | 45.8% to 50.5% | 46.8% | 50.0% | 0.5628 | 0.5891 | -0.20% | -0.55% to +0.17% | 0.6906 |
| Q4 | up | 1155 | 45.7% | reverse | 54.3% | 51.4% to 57.1% | 50.6% to 57.9% | 45.7% | 52.5% | 0.2428 | 0.4683 | -0.66% | -1.42% to +0.08% | 0.4412 |
| Q4 | down | 1240 | 52.2% | continue 24 / reverse 2 months | 50.1% | 47.3% to 52.9% | 45.6% to 54.9% | 47.8% | 51.8% | 0.9911 | 0.7234 | +0.23% | -0.70% to +1.15% | 0.8675 |
| Q5 (largest) | up and down | 2529 | 47.8% | continue 7 / reverse 19 months | 49.9% | 48.0% to 51.9% | 47.2% to 52.7% | 46.9% | 50.2% | 0.9874 | 0.9751 | -0.21% | -0.77% to +0.30% | 0.7738 |
| Q5 (largest) | up | 1322 | 44.9% | reverse | 55.1% | 52.4% to 57.7% | 50.8% to 59.5% | 44.9% | 52.5% | 0.2428 | 0.4464 | -0.39% | -1.53% to +0.59% | 0.7984 |
| Q5 (largest) | down | 1207 | 51.0% | continue | 51.0% | 48.1% to 53.8% | 46.7% to 55.4% | 49.0% | 52.5% | 0.8828 | 0.7584 | -0.01% | -1.06% to +1.15% | 0.9977 |
| 5%+ abnormal | up and down | 5714 | 48.6% | continue 15 / reverse 11 months | 49.9% | 48.6% to 51.2% | 47.8% to 51.8% | 46.8% | 50.0% | 0.9751 | 0.9751 | -0.19% | -0.57% to +0.15% | 0.6906 |
| 5%+ abnormal | up | 2859 | 45.4% | reverse | 54.6% | 52.8% to 56.4% | 51.2% to 57.9% | 45.4% | 52.5% | 0.2428 | 0.2606 | -0.50% | -1.27% to +0.25% | 0.6035 |
| 5%+ abnormal | down | 2855 | 51.8% | continue | 51.8% | 50.0% to 53.6% | 47.8% to 55.7% | 48.2% | 52.5% | 0.7290 | 0.8675 | +0.12% | -0.71% to +1.01% | 0.9680 |
| 10%+ abnormal | up and down | 2789 | 47.2% | continue 4 / reverse 22 months | 52.2% | 50.3% to 54.1% | 49.6% to 54.9% | 47.0% | 50.2% | 0.4584 | 0.4820 | -0.32% | -0.82% to +0.14% | 0.5933 |
| 10%+ abnormal | up | 1450 | 44.4% | reverse | 55.6% | 53.0% to 58.1% | 51.4% to 59.7% | 44.4% | 52.5% | 0.2428 | 0.2819 | -0.52% | -1.60% to +0.44% | 0.7041 |
| 10%+ abnormal | down | 1339 | 50.2% | continue | 50.2% | 47.5% to 52.9% | 46.1% to 54.4% | 49.8% | 52.5% | 0.9763 | 0.5894 | -0.09% | -1.06% to +0.98% | 0.9751 |

### 20 sessions after the reaction day (out-of-sample up share of all reactions: 49.2%)

| Reaction size | Reactions | N | Continues (raw) | Rule (fitted on training) | Rule right | Wilson 95% | Block bootstrap 95% | Always up (same events) | Base rate of called direction | q vs 50% | q vs base | Mean drift in event direction | Bootstrap 95% | q mean |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| All reactions | up and down | 11812 | 49.9% | continue 3 / reverse 23 months | 49.4% | 48.5% to 50.3% | 48.5% to 50.4% | 49.2% | 50.0% | 0.6271 | 0.6395 | -0.08% | -0.35% to +0.17% | 0.8512 |
| All reactions | up | 5855 | 49.1% | reverse | 50.9% | 49.6% to 52.2% | 47.7% to 54.7% | 49.1% | 50.8% | 0.8675 | 0.9751 | +0.32% | -0.72% to +1.18% | 0.8325 |
| All reactions | down | 5957 | 50.8% | continue | 50.8% | 49.5% to 52.0% | 47.5% to 54.4% | 49.2% | 50.8% | 0.8828 | 0.9751 | -0.47% | -1.28% to +0.45% | 0.6906 |
| Q1 (smallest) | up and down | 2269 | 49.8% | continue 5 / reverse 21 months | 50.3% | 48.3% to 52.4% | 48.4% to 52.4% | 49.0% | 50.0% | 0.9474 | 0.9377 | +0.01% | -0.47% to +0.47% | 0.9785 |
| Q1 (smallest) | up | 1119 | 48.7% | reverse | 51.3% | 48.4% to 54.2% | 48.1% to 54.7% | 48.7% | 50.8% | 0.7778 | 0.8833 | +0.51% | -0.31% to +1.20% | 0.5894 |
| Q1 (smallest) | down | 1150 | 50.8% | continue 21 / reverse 5 months | 47.7% | 44.9% to 50.6% | 44.3% to 51.1% | 49.2% | 50.6% | 0.5933 | 0.4683 | -0.47% | -1.60% to +0.64% | 0.7584 |
| Q2 | up and down | 2372 | 50.1% | reverse | 49.9% | 47.9% to 51.9% | 47.6% to 52.0% | 51.1% | 50.0% | 0.9751 | 0.9763 | -0.11% | -0.48% to +0.25% | 0.8512 |
| Q2 | up | 1146 | 51.2% | reverse | 48.8% | 45.9% to 51.7% | 45.6% to 52.5% | 51.2% | 50.8% | 0.8172 | 0.4020 | +0.33% | -0.71% to +1.26% | 0.8325 |
| Q2 | down | 1226 | 49.1% | continue 14 / reverse 12 months | 46.7% | 43.9% to 49.5% | 42.6% to 51.4% | 50.9% | 50.1% | 0.5166 | 0.5052 | -0.52% | -1.35% to +0.43% | 0.6611 |
| Q3 | up and down | 2252 | 51.6% | continue 23 / reverse 3 months | 50.7% | 48.6% to 52.8% | 47.8% to 53.6% | 48.1% | 50.0% | 0.8675 | 0.8675 | -0.05% | -0.62% to +0.56% | 0.9751 |
| Q3 | up | 1116 | 49.7% | reverse | 50.3% | 47.3% to 53.2% | 45.5% to 55.3% | 49.7% | 50.8% | 0.9751 | 0.9680 | +0.44% | -0.73% to +1.43% | 0.7738 |
| Q3 | down | 1136 | 53.4% | continue | 53.4% | 50.5% to 56.3% | 48.5% to 59.2% | 46.6% | 50.8% | 0.6200 | 0.4464 | -0.52% | -1.66% to +0.87% | 0.7675 |
| Q4 | up and down | 2392 | 49.7% | reverse | 50.3% | 48.3% to 52.3% | 48.3% to 52.2% | 46.2% | 50.0% | 0.9377 | 0.9184 | +0.03% | -0.45% to +0.45% | 0.9751 |
| Q4 | up | 1153 | 45.7% | reverse | 54.3% | 51.4% to 57.1% | 50.1% to 58.8% | 45.7% | 50.8% | 0.3225 | 0.2428 | -0.32% | -1.18% to +0.56% | 0.8045 |
| Q4 | down | 1239 | 53.3% | continue 20 / reverse 6 months | 49.7% | 46.9% to 52.5% | 45.5% to 53.7% | 46.7% | 50.4% | 0.9751 | 0.9143 | +0.35% | -0.65% to +1.28% | 0.8160 |
| Q5 (largest) | up and down | 2527 | 48.8% | continue 1 / reverse 25 months | 49.9% | 47.9% to 51.8% | 47.3% to 52.9% | 51.4% | 50.0% | 0.9763 | 0.9751 | -0.25% | -1.05% to +0.38% | 0.8172 |
| Q5 (largest) | up | 1321 | 50.1% | continue 2 / reverse 24 months | 49.5% | 46.8% to 52.2% | 44.2% to 56.5% | 50.1% | 50.8% | 0.9751 | 0.8512 | +0.61% | -1.43% to +2.15% | 0.8325 |
| Q5 (largest) | down | 1206 | 47.3% | continue 14 / reverse 12 months | 50.4% | 47.6% to 53.2% | 46.7% to 54.5% | 52.7% | 50.1% | 0.9680 | 0.9751 | -1.19% | -2.14% to +0.02% | 0.2683 |
| 5%+ abnormal | up and down | 5709 | 49.6% | continue 3 / reverse 23 months | 49.5% | 48.2% to 50.8% | 48.0% to 51.0% | 48.6% | 50.0% | 0.8381 | 0.8328 | -0.06% | -0.56% to +0.38% | 0.9680 |
| 5%+ abnormal | up | 2856 | 48.2% | reverse | 51.8% | 50.0% to 53.6% | 48.0% to 56.5% | 48.2% | 50.8% | 0.7584 | 0.7041 | +0.23% | -1.08% to +1.35% | 0.9183 |
| 5%+ abnormal | down | 2853 | 51.1% | continue | 51.1% | 49.2% to 52.9% | 47.9% to 54.6% | 48.9% | 50.8% | 0.8402 | 0.9680 | -0.35% | -1.18% to +0.62% | 0.7778 |
| 10%+ abnormal | up and down | 2787 | 48.7% | reverse | 51.3% | 49.5% to 53.2% | 49.3% to 53.9% | 50.9% | 50.0% | 0.6611 | 0.6611 | -0.33% | -0.98% to +0.23% | 0.6880 |
| 10%+ abnormal | up | 1449 | 49.6% | reverse | 50.4% | 47.9% to 53.0% | 45.5% to 57.0% | 49.6% | 50.8% | 0.9751 | 0.9680 | +0.42% | -1.43% to +1.87% | 0.8675 |
| 10%+ abnormal | down | 1291 | 47.6% | continue 12 / reverse 13 months | 49.5% | 46.8% to 52.2% | 45.5% to 53.8% | 52.4% | 50.0% | 0.9680 | 0.9680 | -1.14% | -2.15% to +0.10% | 0.3225 |

Quintile edges of the absolute abnormal reaction in the last test month (2026-11, fitted on all earlier reactions): 1.64%, 3.58%, 6.15%, 11.01%. First test month (2024-10): 1.61%, 3.34%, 5.69%, 9.84%.

Columns: "Continues (raw)" = share of reactions whose drift kept the reaction's sign. "Rule" = the direction chosen on training data each month (continue or reverse). "Rule right" = out-of-sample hit rate of that rule. "Mean drift in event direction" = mean abnormal drift times the reaction's sign (positive = continuation).

## Test B: ripple to linked companies after a 5%+ abnormal move (from the trigger-day close)

### 1 session after the trigger day (out-of-sample up share of all linked observations: 49.3%)

| Cell | N | Same way (raw) | Rule (fitted on training) | Rule right | Wilson 95% | Block bootstrap 95% | Always up (same events) | Base rate of called direction | q vs 50% | q vs base | Mean drift in event direction | Bootstrap 95% | q mean |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| All links | 55068 | 50.0% | same way 6 / opposite 16 months | 49.4% | 49.0% to 49.8% | 48.5% to 50.3% | 49.3% | 50.0% | 0.5933 | 0.6058 | +0.01% | -0.06% to +0.08% | 0.9639 |
| Suppliers, all tiers | 11513 | 49.5% | same way 20 / opposite 2 months | 48.9% | 48.0% to 49.9% | 47.7% to 50.1% | 49.3% | 50.0% | 0.4452 | 0.4496 | -0.03% | -0.11% to +0.04% | 0.7365 |
| Suppliers, critical tier | 1329 | 52.4% | same way | 52.4% | 49.7% to 55.0% | 49.4% to 55.1% | 47.7% | 50.0% | 0.4674 | 0.4496 | +0.13% | -0.07% to +0.32% | 0.6037 |
| Suppliers, important tier | 6193 | 49.2% | same way 18 / opposite 4 months | 50.4% | 49.2% to 51.7% | 49.2% to 51.6% | 48.7% | 50.0% | 0.8239 | 0.7738 | -0.04% | -0.10% to +0.02% | 0.6200 |
| Suppliers, marginal tier | 5513 | 50.0% | same way 21 / opposite 1 months | 49.0% | 47.7% to 50.3% | 47.3% to 50.6% | 49.5% | 50.0% | 0.6566 | 0.6759 | -0.02% | -0.13% to +0.09% | 0.9259 |
| Customers, all tiers | 13186 | 49.8% | same way 5 / opposite 17 months | 49.7% | 48.9% to 50.6% | 48.5% to 51.0% | 50.0% | 50.0% | 0.8828 | 0.8864 | -0.01% | -0.10% to +0.08% | 0.9751 |
| Customers, critical tier | 2181 | 48.0% | same way 10 / opposite 8 months | 51.3% | 49.2% to 53.4% | 48.5% to 53.9% | 51.0% | 50.0% | 0.7255 | 0.7234 | -0.07% | -0.21% to +0.06% | 0.6906 |
| Customers, important tier | 5750 | 49.9% | same way 5 / opposite 15 months | 49.7% | 48.4% to 51.0% | 48.3% to 51.1% | 49.6% | 50.0% | 0.8729 | 0.8729 | +0.03% | -0.10% to +0.15% | 0.8675 |
| Customers, marginal tier | 6659 | 50.2% | same way 8 / opposite 14 months | 49.8% | 48.6% to 51.0% | 47.9% to 51.6% | 50.4% | 50.0% | 0.9680 | 0.9680 | -0.02% | -0.15% to +0.10% | 0.9148 |
| Competitors, all tiers | 40109 | 50.1% | same way 8 / opposite 14 months | 49.1% | 48.7% to 49.6% | 48.0% to 50.2% | 49.2% | 50.0% | 0.4683 | 0.4961 | +0.02% | -0.06% to +0.10% | 0.8675 |
| Competitors, important tier | 4619 | 49.1% | same way 2 / opposite 19 months | 50.5% | 49.0% to 51.9% | 48.5% to 52.3% | 48.9% | 50.0% | 0.8675 | 0.8816 | +0.01% | -0.10% to +0.12% | 0.9680 |
| Competitors, marginal tier | 37507 | 50.2% | same way 8 / opposite 14 months | 49.2% | 48.7% to 49.7% | 48.1% to 50.3% | 49.3% | 50.0% | 0.5420 | 0.5528 | +0.02% | -0.06% to +0.10% | 0.8636 |
| Suppliers, trigger 5% to 10% | 10213 | 49.7% | same way 21 / opposite 1 months | 49.8% | 48.9% to 50.8% | 48.6% to 51.1% | 49.3% | 50.0% | 0.9680 | 0.9728 | -0.04% | -0.11% to +0.04% | 0.7234 |
| Suppliers, trigger 10%+ | 2269 | 50.0% | same way 6 / opposite 16 months | 47.6% | 45.5% to 49.6% | 44.9% to 50.4% | 47.7% | 49.9% | 0.4412 | 0.4517 | +0.05% | -0.15% to +0.23% | 0.8675 |
| Customers, trigger 5% to 10% | 11717 | 49.8% | same way 7 / opposite 15 months | 49.5% | 48.6% to 50.4% | 48.1% to 50.8% | 50.3% | 50.0% | 0.7682 | 0.7675 | -0.01% | -0.11% to +0.08% | 0.9680 |
| Customers, trigger 10%+ | 2135 | 50.5% | same way 5 / opposite 10 months | 48.8% | 46.6% to 50.9% | 46.3% to 51.3% | 49.1% | 50.1% | 0.7234 | 0.6911 | +0.08% | -0.09% to +0.25% | 0.7290 |
| Competitors, trigger 5% to 10% | 35868 | 50.2% | same way 9 / opposite 13 months | 49.1% | 48.6% to 49.6% | 48.1% to 50.2% | 49.3% | 50.0% | 0.4683 | 0.4683 | +0.02% | -0.06% to +0.10% | 0.8675 |
| Competitors, trigger 10%+ | 7588 | 49.9% | opposite | 50.1% | 48.9% to 51.2% | 48.2% to 52.0% | 48.8% | 50.2% | 0.9763 | 0.9751 | +0.07% | -0.08% to +0.22% | 0.7365 |
| Suppliers, trigger on its earnings day | 1408 | 47.9% | opposite | 52.1% | 49.5% to 54.7% | 49.9% to 54.3% | 48.6% | 49.9% | 0.3531 | 0.3225 | -0.07% | -0.21% to +0.05% | 0.6906 |
| Suppliers, trigger on another day | 10494 | 49.7% | same way 21 / opposite 1 months | 50.0% | 49.0% to 51.0% | 48.6% to 51.5% | 49.3% | 49.9% | 1.0000 | 0.9763 | -0.03% | -0.11% to +0.05% | 0.7584 |
| Customers, trigger on its earnings day | 1473 | 50.0% | opposite | 50.0% | 47.4% to 52.5% | 46.5% to 54.1% | 49.1% | 50.0% | 0.9977 | 0.9977 | +0.03% | -0.28% to +0.25% | 0.9728 |
| Customers, trigger on another day | 12074 | 49.9% | same way 7 / opposite 15 months | 49.9% | 49.1% to 50.8% | 48.6% to 51.3% | 50.1% | 50.0% | 0.9763 | 0.9763 | -0.00% | -0.10% to +0.09% | 0.9988 |
| Competitors, trigger on its earnings day | 4739 | 49.7% | opposite | 50.3% | 48.9% to 51.7% | 47.9% to 52.5% | 49.8% | 50.0% | 0.9680 | 0.9680 | -0.02% | -0.24% to +0.21% | 0.9680 |
| Competitors, trigger on another day | 37018 | 50.2% | same way 9 / opposite 13 months | 49.1% | 48.6% to 49.7% | 47.9% to 50.3% | 49.1% | 50.0% | 0.5235 | 0.5436 | +0.03% | -0.06% to +0.11% | 0.8325 |

### 5 sessions after the trigger day (out-of-sample up share of all linked observations: 49.9%)

| Cell | N | Same way (raw) | Rule (fitted on training) | Rule right | Wilson 95% | Block bootstrap 95% | Always up (same events) | Base rate of called direction | q vs 50% | q vs base | Mean drift in event direction | Bootstrap 95% | q mean |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| All links | 54054 | 48.8% | same way 8 / opposite 14 months | 51.0% | 50.6% to 51.4% | 50.2% to 51.8% | 49.9% | 50.0% | 0.2428 | 0.2428 | -0.20% | -0.35% to -0.05% | 0.2428 |
| Suppliers, all tiers | 11276 | 48.9% | same way 16 / opposite 6 months | 50.6% | 49.7% to 51.5% | 49.4% to 51.7% | 49.1% | 50.0% | 0.6937 | 0.6911 | -0.19% | -0.36% to -0.03% | 0.2428 |
| Suppliers, critical tier | 1296 | 50.1% | same way 8 / opposite 3 months | 49.2% | 46.4% to 51.9% | 46.1% to 52.1% | 47.8% | 50.0% | 0.8641 | 0.8665 | -0.02% | -0.33% to +0.30% | 0.9763 |
| Suppliers, important tier | 6081 | 48.5% | same way 16 / opposite 6 months | 50.4% | 49.2% to 51.7% | 49.1% to 51.8% | 48.4% | 50.0% | 0.8393 | 0.8369 | -0.15% | -0.33% to +0.03% | 0.4683 |
| Suppliers, marginal tier | 5383 | 49.6% | same way 16 / opposite 6 months | 49.9% | 48.6% to 51.3% | 48.1% to 51.7% | 50.0% | 50.0% | 0.9763 | 0.9763 | -0.16% | -0.39% to +0.07% | 0.5831 |
| Customers, all tiers | 12992 | 49.2% | same way 7 / opposite 15 months | 49.3% | 48.5% to 50.2% | 48.0% to 50.6% | 50.0% | 50.0% | 0.7042 | 0.7041 | -0.19% | -0.41% to +0.03% | 0.4412 |
| Customers, critical tier | 2143 | 50.9% | same way 11 / opposite 7 months | 48.8% | 46.7% to 50.9% | 46.1% to 51.5% | 49.7% | 50.0% | 0.7365 | 0.7365 | +0.02% | -0.26% to +0.30% | 0.9751 |
| Customers, important tier | 5668 | 49.7% | same way 13 / opposite 7 months | 49.8% | 48.5% to 51.1% | 48.2% to 51.5% | 48.8% | 50.0% | 0.9680 | 0.9680 | -0.17% | -0.45% to +0.11% | 0.6493 |
| Customers, marginal tier | 6568 | 47.9% | opposite | 52.1% | 50.9% to 53.3% | 50.2% to 54.2% | 51.2% | 50.0% | 0.3051 | 0.3111 | -0.28% | -0.56% to -0.00% | 0.3225 |
| Competitors, all tiers | 39363 | 48.6% | same way 1 / opposite 21 months | 51.2% | 50.7% to 51.7% | 50.2% to 52.1% | 50.1% | 50.0% | 0.2428 | 0.2428 | -0.23% | -0.41% to -0.04% | 0.2428 |
| Competitors, important tier | 4548 | 47.4% | same way 13 / opposite 8 months | 52.4% | 51.0% to 53.9% | 50.5% to 54.3% | 49.2% | 50.0% | 0.2428 | 0.2428 | -0.29% | -0.51% to -0.06% | 0.2428 |
| Competitors, marginal tier | 36799 | 48.8% | opposite | 51.2% | 50.7% to 51.8% | 50.3% to 52.2% | 50.2% | 50.0% | 0.2428 | 0.2428 | -0.22% | -0.40% to -0.03% | 0.2428 |
| Suppliers, trigger 5% to 10% | 9994 | 49.2% | same way 18 / opposite 4 months | 50.1% | 49.2% to 51.1% | 48.8% to 51.4% | 48.9% | 50.0% | 0.9680 | 0.9680 | -0.18% | -0.35% to -0.01% | 0.2937 |
| Suppliers, trigger 10%+ | 2237 | 49.0% | same way 2 / opposite 20 months | 48.7% | 46.6% to 50.8% | 46.7% to 50.6% | 49.2% | 50.0% | 0.5933 | 0.5933 | -0.15% | -0.46% to +0.19% | 0.7365 |
| Customers, trigger 5% to 10% | 11538 | 49.1% | same way 6 / opposite 16 months | 49.3% | 48.3% to 50.2% | 47.8% to 50.5% | 50.3% | 50.0% | 0.6759 | 0.6759 | -0.25% | -0.46% to -0.03% | 0.2483 |
| Customers, trigger 10%+ | 2109 | 50.1% | same way 1 / opposite 14 months | 49.9% | 47.7% to 52.0% | 46.9% to 53.2% | 49.1% | 50.0% | 0.9763 | 0.9763 | +0.12% | -0.42% to +0.68% | 0.8812 |
| Competitors, trigger 5% to 10% | 35173 | 48.7% | same way 10 / opposite 12 months | 51.1% | 50.6% to 51.6% | 50.1% to 52.1% | 50.1% | 50.0% | 0.2603 | 0.2619 | -0.21% | -0.39% to -0.02% | 0.2486 |
| Competitors, trigger 10%+ | 7494 | 48.3% | opposite | 51.7% | 50.6% to 52.9% | 50.4% to 53.0% | 49.4% | 50.0% | 0.2428 | 0.2428 | -0.28% | -0.54% to -0.02% | 0.2829 |
| Suppliers, trigger on its earnings day | 1407 | 46.6% | same way 10 / opposite 9 months | 52.2% | 49.6% to 54.8% | 49.8% to 54.5% | 50.3% | 50.0% | 0.3710 | 0.3706 | -0.55% | -0.86% to -0.27% | 0.0912 |
| Suppliers, trigger on another day | 10258 | 49.1% | same way 15 / opposite 7 months | 50.7% | 49.7% to 51.7% | 49.5% to 51.8% | 48.8% | 50.0% | 0.6493 | 0.6450 | -0.16% | -0.32% to +0.01% | 0.3710 |
| Customers, trigger on its earnings day | 1473 | 48.7% | same way 12 / opposite 7 months | 48.9% | 46.4% to 51.5% | 45.6% to 53.8% | 49.0% | 50.0% | 0.8675 | 0.8675 | -0.32% | -1.35% to +0.61% | 0.8325 |
| Customers, trigger on another day | 11880 | 49.3% | same way 2 / opposite 20 months | 49.2% | 48.3% to 50.1% | 47.9% to 50.4% | 50.1% | 50.0% | 0.6234 | 0.6206 | -0.18% | -0.38% to +0.03% | 0.4464 |
| Competitors, trigger on its earnings day | 4739 | 48.6% | opposite | 51.4% | 50.0% to 52.9% | 49.6% to 53.5% | 49.1% | 50.0% | 0.5115 | 0.5115 | -0.30% | -0.75% to +0.08% | 0.5436 |
| Competitors, trigger on another day | 36272 | 48.6% | same way 7 / opposite 15 months | 51.2% | 50.7% to 51.7% | 50.2% to 52.2% | 50.1% | 50.0% | 0.2428 | 0.2428 | -0.23% | -0.41% to -0.03% | 0.2428 |

### 10 sessions after the trigger day (out-of-sample up share of all linked observations: 49.8%)

| Cell | N | Same way (raw) | Rule (fitted on training) | Rule right | Wilson 95% | Block bootstrap 95% | Always up (same events) | Base rate of called direction | q vs 50% | q vs base | Mean drift in event direction | Bootstrap 95% | q mean |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| All links | 52633 | 49.2% | opposite | 50.8% | 50.4% to 51.2% | 50.1% to 51.4% | 49.8% | 50.0% | 0.2428 | 0.2432 | -0.20% | -0.37% to +0.01% | 0.3051 |
| Suppliers, all tiers | 10980 | 49.3% | same way 4 / opposite 18 months | 50.1% | 49.2% to 51.1% | 48.8% to 51.3% | 49.6% | 50.0% | 0.9680 | 0.9680 | -0.16% | -0.35% to +0.08% | 0.5436 |
| Suppliers, critical tier | 1232 | 49.7% | same way 2 / opposite 8 months | 49.3% | 46.5% to 52.1% | 46.8% to 51.7% | 48.5% | 50.0% | 0.8512 | 0.8512 | +0.09% | -0.29% to +0.49% | 0.8812 |
| Suppliers, important tier | 5928 | 49.4% | same way 2 / opposite 20 months | 50.5% | 49.2% to 51.7% | 49.1% to 51.8% | 48.7% | 50.0% | 0.8325 | 0.8325 | -0.12% | -0.40% to +0.16% | 0.7658 |
| Suppliers, marginal tier | 5232 | 49.6% | same way 20 / opposite 2 months | 48.5% | 47.1% to 49.8% | 46.9% to 50.2% | 50.8% | 50.0% | 0.4269 | 0.4412 | -0.13% | -0.38% to +0.17% | 0.7290 |
| Customers, all tiers | 12642 | 49.4% | opposite | 50.6% | 49.8% to 51.5% | 49.5% to 51.9% | 49.2% | 50.0% | 0.6911 | 0.6922 | -0.21% | -0.46% to +0.05% | 0.4674 |
| Customers, critical tier | 2086 | 50.7% | same way 15 / opposite 3 months | 49.2% | 47.1% to 51.4% | 46.9% to 51.7% | 50.3% | 50.0% | 0.8402 | 0.8403 | +0.31% | -0.06% to +0.67% | 0.4467 |
| Customers, important tier | 5534 | 50.1% | opposite | 49.9% | 48.6% to 51.2% | 48.1% to 52.0% | 47.6% | 50.0% | 0.9751 | 0.9751 | -0.12% | -0.48% to +0.22% | 0.8239 |
| Customers, marginal tier | 6363 | 48.2% | opposite | 51.8% | 50.6% to 53.1% | 50.3% to 53.4% | 50.0% | 50.0% | 0.2428 | 0.2428 | -0.42% | -0.78% to -0.04% | 0.2619 |
| Competitors, all tiers | 38321 | 49.1% | opposite | 50.9% | 50.4% to 51.4% | 50.2% to 51.6% | 50.0% | 50.0% | 0.2428 | 0.2428 | -0.20% | -0.40% to +0.03% | 0.3858 |
| Competitors, important tier | 4397 | 49.4% | opposite | 50.6% | 49.2% to 52.1% | 49.0% to 52.3% | 49.1% | 50.0% | 0.7738 | 0.7915 | -0.43% | -0.74% to -0.08% | 0.2428 |
| Competitors, marginal tier | 35828 | 49.1% | opposite | 50.9% | 50.4% to 51.4% | 50.2% to 51.6% | 50.1% | 50.0% | 0.2428 | 0.2428 | -0.18% | -0.39% to +0.05% | 0.4683 |
| Suppliers, trigger 5% to 10% | 9730 | 49.9% | same way | 49.9% | 49.0% to 50.9% | 48.7% to 51.4% | 49.7% | 50.0% | 0.9763 | 0.9785 | -0.08% | -0.30% to +0.19% | 0.8512 |
| Suppliers, trigger 10%+ | 2173 | 47.2% | opposite | 52.8% | 50.7% to 54.9% | 50.2% to 55.1% | 49.0% | 50.1% | 0.2476 | 0.2819 | -0.35% | -0.85% to +0.14% | 0.5684 |
| Customers, trigger 5% to 10% | 11205 | 48.9% | same way 1 / opposite 21 months | 50.6% | 49.7% to 51.6% | 49.4% to 51.9% | 49.4% | 50.0% | 0.7210 | 0.7234 | -0.34% | -0.60% to -0.06% | 0.2428 |
| Customers, trigger 10%+ | 2074 | 50.9% | same way 4 / opposite 11 months | 49.8% | 47.7% to 52.0% | 46.5% to 53.5% | 48.2% | 50.0% | 0.9751 | 0.9751 | +0.63% | -0.09% to +1.33% | 0.4464 |
| Competitors, trigger 5% to 10% | 34201 | 49.1% | opposite | 50.9% | 50.4% to 51.5% | 50.2% to 51.6% | 50.0% | 50.0% | 0.2428 | 0.2428 | -0.20% | -0.40% to +0.03% | 0.3847 |
| Competitors, trigger 10%+ | 7343 | 48.3% | opposite | 51.7% | 50.6% to 52.9% | 50.0% to 53.2% | 50.0% | 50.1% | 0.2963 | 0.3438 | -0.25% | -0.62% to +0.16% | 0.6206 |
| Suppliers, trigger on its earnings day | 1408 | 45.8% | opposite | 54.2% | 51.6% to 56.8% | 51.4% to 57.0% | 49.8% | 50.0% | 0.2428 | 0.2428 | -0.61% | -1.15% to -0.23% | 0.2428 |
| Suppliers, trigger on another day | 9961 | 49.8% | same way 16 / opposite 6 months | 49.8% | 48.8% to 50.8% | 48.6% to 51.0% | 49.5% | 50.0% | 0.9462 | 0.9583 | -0.11% | -0.32% to +0.14% | 0.7243 |
| Customers, trigger on its earnings day | 1473 | 50.1% | same way 4 / opposite 15 months | 48.6% | 46.1% to 51.2% | 45.2% to 52.5% | 48.9% | 50.0% | 0.7958 | 0.7915 | -0.13% | -1.58% to +1.06% | 0.9728 |
| Customers, trigger on another day | 11530 | 49.3% | opposite | 50.7% | 49.8% to 51.6% | 49.4% to 52.0% | 49.3% | 50.0% | 0.6906 | 0.6906 | -0.19% | -0.46% to +0.08% | 0.5436 |
| Competitors, trigger on its earnings day | 4739 | 48.5% | opposite | 51.5% | 50.1% to 52.9% | 49.5% to 54.0% | 48.8% | 50.0% | 0.5894 | 0.5894 | -0.23% | -0.83% to +0.25% | 0.7584 |
| Competitors, trigger on another day | 35230 | 49.1% | opposite | 50.9% | 50.4% to 51.4% | 50.1% to 51.6% | 50.1% | 50.0% | 0.2428 | 0.2428 | -0.21% | -0.41% to +0.02% | 0.3490 |

Columns: "Same way (raw)" = share of linked observations whose abnormal return had the trigger's sign. "Rule" = same way or opposite, chosen on training data each month. "Mean drift in event direction" = mean abnormal return of the linked stock times the trigger's sign (positive = moved with the trigger).

## BH results

No test of the 432 passes BH at 5%.

Ten lowest q values per test (any row size):

| Row | Test | N | Estimate | p | q |
| --- | --- | --- | --- | --- | --- |
| Test B, 5 sessions, Suppliers, trigger on its earnings day | mean drift in event direction vs 0 | 1407 | -0.55% | 0.0002 | 0.0912 |
| Test B, 10 sessions, Suppliers, trigger on its earnings day | rule right minus base rate | 1408 | +4.2% | 0.0028 | 0.2428 |
| Test B, 10 sessions, Suppliers, trigger on its earnings day | rule right vs 50% | 1408 | 54.2% | 0.0032 | 0.2428 |
| Test B, 10 sessions, Competitors, trigger 5% to 10% | rule right vs 50% | 34201 | 50.9% | 0.0070 | 0.2428 |
| Test A, 10 sessions, 5%+ abnormal, up reactions | rule right vs 50% | 2859 | 54.6% | 0.0071 | 0.2428 |
| Test B, 10 sessions, Competitors, all tiers | rule right vs 50% | 38321 | 50.9% | 0.0085 | 0.2428 |
| Test A, 10 sessions, 10%+ abnormal, up reactions | rule right vs 50% | 1450 | 55.6% | 0.0088 | 0.2428 |
| Test B, 5 sessions, Competitors, trigger 10%+ | rule right minus base rate | 7494 | +1.7% | 0.0092 | 0.2428 |
| Test B, 10 sessions, Competitors, trigger 5% to 10% | rule right minus base rate | 34201 | +0.9% | 0.0094 | 0.2428 |
| Test B, 5 sessions, Competitors, important tier | mean drift in event direction vs 0 | 4548 | -0.29% | 0.0095 | 0.2428 |

## Verdict

Ship-worthy: NO. No bucket in either test is right 60% of the time on 200 or more out-of-sample events while passing BH against both 50% and the base rate.

Test A (post-earnings drift): across all out-of-sample reactions the drift kept the reaction's direction 49.8% of the time after 5 sessions and 49.9% after 20, with a mean drift in the reaction direction of -0.10% and -0.08%. The best bucket with 200+ events is Test A, 10 sessions, 10%+ abnormal, up reactions at 55.6% (base rate of the called direction 52.5%, q 0.2428 vs 50%).

Test B (ripple to linked companies): over all links, the linked stock moved the trigger's way 50.0% of the time the next session and 49.2% over 10 sessions, mean +0.01% and -0.20% in the trigger direction. The best cell with 200+ observations is Test B, 10 sessions, Suppliers, trigger on its earnings day at 54.2% (base rate of the called direction 50.0%, q 0.2428 vs 50%).

Tests passing BH at 5% (of 432): 0 in Test A, 0 in Test B. Nothing here is distinguishable from chance after correction.

## Caveats

- Period: prices start 2024-07-01, so Test A covers about two and a half years of earnings seasons and its out-of-sample part about 26 months. Test B depends on point-in-time links, which are sparse before February 2026, so its out-of-sample part is 22 months, mostly 2026, with few independent market weeks. A pattern that holds only in some regimes could be missed or could look stronger than it is.
- Abnormal returns use one sector ETF per stock (no beta adjustment). A high-beta stock in a rising sector will show positive abnormal drift for reasons unrelated to the event; the always-up and base-rate columns show how far the sample leaned.
- Test A uses historical_events reaction days, which follow the 8-K acceptance time. When the 8-K came a day after the press release the reaction day is a day late, so part of the true reaction sits before the measured drift.
- Test B's own-earnings exclusion only knows earnings for tickers in historical_events; linked stocks outside it are protected only by the 5%+ own-move rule. Linked earnings inside the forward window are not excluded (flagged in oos_test_b.csv as linked_earnings_within_h).
- Trigger moves include data errors that pass the 100% guard (for example an unrecorded split of a small ratio). Hit rates are robust to a few such rows; means are clipped at plus or minus 50%.
- The link graph was read from filings by a pipeline built in 2026, and links that a filer dropped earlier than our history pass are missing, so the graph is a partial view even with point-in-time dates.
- 432 tests were run. At a 5% level about 22 would look significant by chance before correction, which is why only the BH q values count.

## How to reproduce

From the repo root (needs DATABASE_URL in apps/web/.env.local; reads only):

```bash
pnpm --dir packages/engine exec node --import tsx ../../research/direction-after-events/run.ts
```

Inputs: Supabase tables prices_daily, prices_splits, historical_events; apps/web/data/graph/_pit/*.json, apps/web/data/graph/_all.json, packages/engine/data/company-sic.json, packages/engine/data/company-industry.json, apps/web/scripts/sic-sectors.mjs. Outputs in this folder: report.md; oos_test_a.csv (one row per out-of-sample earnings reaction: reaction, quintile, drift per horizon, the all-reactions rule's call); oos_test_b.csv (one row per out-of-sample trigger and linked-stock pair before dedupe: trigger move, role, tier, linked abnormal return per horizon, whether the linked stock reported inside the window, the role cell's call). The bootstrap is seeded, so re-runs on the same data give the same numbers.
