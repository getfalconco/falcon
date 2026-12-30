# Do chokepoint transit counts tell you anything about stocks before prices do?

Pre-registration. Written 2026-12-20, before any price data was downloaded or any test was run.
Transit data downloaded (IMF PortWatch daily chokepoints, 2019-01-01 to 2026-12-13, 28 chokepoints) but not yet looked at beyond row counts.

## Question

When ship traffic through a chokepoint drops, do the stocks most exposed to that route move afterwards, after the drop is public? Or has the market already priced it by the time PortWatch publishes?

## Data

- Transits: IMF PortWatch daily transit calls per chokepoint, by vessel type (n_tanker, n_container, n_dry_bulk, n_total).
- Prices: daily adjusted closes (dividends and splits) from Yahoo Finance, 2019-01-01 to latest. Benchmark: SPY.
- Abnormal return = stock return minus SPY return (market-adjusted; no estimated beta, to avoid fitting choices).

## Hypotheses (route -> vessel type -> exposed basket)

| # | Chokepoints | Vessel count | Basket (equal weight, members that traded on each date) |
|---|---|---|---|
| H1 | Strait of Hormuz | n_tanker | Tankers: FRO, DHT, INSW, TNK, STNG, NAT, TRMD, ASC |
| H2 | Bab el-Mandeb + Suez Canal | n_container | Container lines and lessors: ZIM, MATX, DAC, GSL, CMRE |
| H3 | Panama Canal | n_dry_bulk + n_total | Dry bulk: GOGL, SBLK, GNK, EGLE, SB |
| H4 | Strait of Hormuz | n_tanker | Oil: USO, XLE |
| H5 | Bab el-Mandeb + Suez Canal | n_total | Import-heavy retail: XRT |

Direction is not assumed (two-sided tests): a disruption can raise shipping rates (good for owners) or cut volumes (bad).

## Signal

- s(t) = log(7-day average transits ending t) - log(same 7 calendar days, average of the 3 prior years). Seasonal gap, the same definition Falcon's chokepoint tool uses.
- Weekly sampling, Fridays, non-overlapping.
- Event version: a "disruption week" is one where s(t) falls below -0.25 for the first time in 8 weeks.

## Publication lag (the look-ahead guard)

PortWatch's newest day trails today by several days. A signal for day t is treated as known only at t + 7 calendar days (next trading close on or after that). Everything is measured from that date.

## Tests

1. Contemporaneous (context, not tradable): weekly basket abnormal return in the same week as the transit change.
2. Predictive (the main test): does the change in s known at the lagged date predict basket abnormal returns over the next 5 and 20 trading days? OLS on weekly data, Newey-West standard errors (lag 4).
3. Event study: cumulative abnormal return 0 to +20 trading days after each disruption week's publication date, versus all other weeks.

## Decision rules

- 5 hypotheses x 2 horizons = 10 predictive tests. Holm correction at 5% family-wise.
- A hypothesis is "supported" only if its predictive test survives Holm AND the sign is the same in 2019-2022 and 2023-2026.
- Every result is reported, including nulls. Nothing in this file changes after prices are downloaded; any later change is added as a dated amendment with its reason.

## Known limits

- Few large disruptions (Suez blockage Mar 2021, Panama drought 2023, Red Sea from Dec 2023, Hormuz episodes). Event counts will be small.
- Baskets are small; survivorship: tickers that delisted before today may be missing.
- No options data before mid-2024, so "did options price it" is out of scope here.

## Amendment 1 (2026-12-20, after download, before any test)
- GOGL and EGLE removed from H3: Yahoo returns their series only from 2026-06-26 and 2025-04-16. Golden Ocean and Eagle Bulk were merged away and the tickers now belong to other listings, so these are not the dry bulk companies intended. H3 basket: SBLK, GNK, SB.
- ZIM starts 2021-01-28 (IPO); it joins H2 from then, as the "traded on each date" rule says.

## Amendment 2 (2026-12-20, before any test): two definitions the text left open
- Seasonal baseline: "the 3 prior years" would start the signal only in 2022 and drop the 2021 Suez blockage. Use the average of up to 3 prior years, at least 1 required (signal starts 2020-01).
- H3 vessel count: use n_dry_bulk alone (the table's "n_dry_bulk + n_total" was ambiguous).
- Predictor in test 2 is the weekly change in s, ds(t) = s(t) - s(t-7 days).
