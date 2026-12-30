# Falcon Forecast: what the test found

The Falcon Forecast is no better than the last close: after 3 months it was off by 13.4% in the middle, the last close by 13.2%. The forecast of sales is better than the simple rules. The forecast of profit per share is not better than "same as last year".

30 December 2026. The plan (`PLAN.md`) was committed before any result; its notes say what was changed since and when. All numbers: `final.json`. Each is the mean over whole months, in brackets the 90% interval over months.

## 1. Sales and profit

82,419 forecasts from the 24 months of 2024 and 2025, for everybody who files with SEC and tells a profit per share, listed or not.

| Middle error after 12 months | Falcon | Same as last year | Same growth as last year |
|---|---|---|---|
| Sales (68,481) | **7.5%** (7.4 to 7.6) | 9.6% | 9.0% |
| Profit per share, with a profit now (43,270) | 29.8% (28.2 to 32.4) | 29.7% | 42.5% |
| Profit per share, with a loss now (22,573) | 76.0% (73.6 to 78.2) | 70.3% | 70.3% |
| Banks and insurers, with a profit (8,791) | 22.4% (21.1 to 23.8) | 21.4% | 29.9% |

- **Sales: better** than both rules (2.1 points, 2.0 to 2.3, and 1.5 points, 1.3 to 1.7). The tenth with the highest forecast growth grew 22.9 points more than the tenth with the lowest.
- **Profit per share: no better** than "same as last year" (0.1 points worse, 0.3 better to 0.5 worse), much better than "same growth". The direction was right in 55.7 of 100, "always up" in 55.3. For companies with a loss it is worse than both.
- For banks and insurers the direction was right in 53.7 of 100, "always up" in 66.6.

## 2. The price

46,279 forecasts from 17 start months, August 2024 to December 2025, with 1,104 companies that have left the market since July 2024 in the prices.

| | 3 months | 12 months (not tested enough) |
|---|---|---|
| Middle error, Falcon | 13.4% (12.7 to 14.3) | 27.8% |
| Middle error, the last close | 13.2% (12.4 to 14.1) | 26.7% |
| Falcon less the last close | +0.3 points (0.0 to +0.5) | +1.2 points (0.0 to +2.3) |
| Direction right | 50.9 of 100 (49.1 to 52.9) | 53.3 of 100 |
| "Always up" right | 50.1 of 100 (43.4 to 56.2) | 55.8 of 100 |
| Tenth with the highest forecast less the lowest | -0.9 points (-2.7 to +1.0) | +3.3 points (-0.3 to +7.0) |

- **Not better by any measure of the plan.** In 13 of the 17 months the last close was nearer after 3 months. In no size was the forecast nearer: large 10.0 against 9.9%, mid 12.2 against 12.1%, small 14.1 against 14.0%, tiny 19.5 against 18.7%.
- **12 months are not tested enough:** 17 start months that share almost all of their time are little more than one look. There, too, nothing speaks for the forecast.
- Between large companies the highest tenth did better after 12 months (+7.7 points), for companies measured by profit the lowest did (-4.1). One of many cuts goes each way by chance: neither counts.
- The intervals are too narrow, for neighbouring months share their outcomes.

This fits what we found before (`research/projection`, `research/earnings-direction`, `research/direction-after-events`).

## 3. Low and High

From the errors of 12 months: Low and High are, of the forecast, large -17% and +36%, mid -25% and +39%, small -30% and +49%, tiny -56% and +48%.

Tested on start days from August to December 2025 with the errors known by then (10,747 forecasts): **20 of 100 ended below Low and 20 above High**, as meant. By size it held less well: tiny 35 below and 13 above, small 17 and 26, mid 16 and 20, large 18 and 18. All of it is one stretch of the market.

## 4. The run, and what went wrong in it

The final run was started once, on 30 December. The part about the business was finished and saved. Then the program stopped in the check of Low and High, before any number of the prices was printed or saved. That check was changed (a size with fewer than 100 known errors is left out on that day), the change was committed, and the part with prices ran once, from the same inputs, with the same calculation and the same fitted numbers; the script refuses otherwise. Records: `final-run.json` and `final-run-prices.json`. Strictly the test period was so opened twice. Nobody had seen a result of the prices when the change was made.

Before the final run the code was also tried on the newest day, which has no outcome, and four faults in reading figures were repaired (`PLAN.md`, notes).

## 5. What is missing

- Prices begin in July 2024: the weights of the price to profit could not be fitted (they were set beforehand), and nothing can be said about another market.
- SEC's figures are known from 2021 on, so there were about two years to fit on.
- 7,782 forecasts of the business have no outcome: the company stopped reporting or changed its year. For 6,738 the number of shares changed so much that a split may be behind it; they are not in the profit per share.
- 250 prices are not known for an unclear split. 59 companies that left with an unsure end are not in it.
- One-time gains, and losses other than write-offs, are not in our figures: a sale of a business makes a profit look lasting. Tax on write-offs is not taken off. Dividends are not counted.
- The plan wanted the ten largest gains looked at by hand if the result was good. It was not, so this was not done.

## 6. Today's stocks

28 December 2026: 5,946 stocks, **2,702 with a forecast** (1,381 by profit, 931 by sales, 390 banks and insurers).

| No forecast | |
|---|---|
| a foreign company that reports once a year | 1,075 |
| a fund | 701 |
| costs less than $1 | 389 |
| its reports show no profit and hardly any sales | 302 |
| a shell company | 245 |
| figures are missing | 241 |
| the number of shares is not known | 127 |
| a bank or insurer without a profit | 61 |
| less than two years of figures | 53 |
| not traded in the last 5 days | 21 |
| a signed takeover | 20 |
| its figures are not in dollars | 6 |
| figures are older than 200 days | 3 |

- **Every table adds up** from its shown numbers, all four columns of all 2,702: to the dollar for shares from $50, to ten cents from $5, to the cent below. Prices are written in dollars from $50 and in cents below. Where three digits are not enough, profit per share gets more decimals. A week with a table that does not add up is not locked.
- The middle forecast is 12% above the close. The past does not support so much: in the test the middle forecast was 3% above it.
- **147 are far away: 110 more than 60% above the close, 37 more than 50% below.** In 76 of them a company with a loss is worth so little for its sales that its own past and its sector pull it up. In 25 the profit is new and the years with a loss pull the margin down.
- **30 of the 147, drawn at random, were compared with the figures that SEC gives of their own reports** (its list of a company's figures, not the pages of the filings): sales and profit of the last 12 months, the number of shares and the splits since. All 30 were read rightly; nothing had to be repaired, and no number of the test changed. What is odd about them is the business or the model:
  - companies whose price says that they are close to the end (debt, serial reverse splits): the calculation does not know debt;
  - a profit from the sale of a business, taken for a lasting one (one of 30);
  - a buyer of debts that SEC lists among lenders, so it is measured by profit alone (one of 30);
  - companies that began to earn money after years of losses: the middle of three years is a loss.

These are weaknesses of the model. They were not touched, for there is no second final run.

## 7. Again

```
cd packages/data-jobs
node --max-old-space-size=2500 --import tsx scripts/forecast/all-facts.ts --cache DIR --out DIR     # 1.4 GB from SEC, free
node --max-old-space-size=2500 --import tsx scripts/forecast/figures.ts --cache DIR --all DIR --out FILE
node --max-old-space-size=2500 --import tsx scripts/forecast/run.ts fit --figures FILE
node --max-old-space-size=2500 --import tsx scripts/forecast/today.ts --pack DIR --figures FILE --out FILE
```

## 8. Corrected afterwards, 30 December 2026

After the final run and before the first forecast was locked, two faults were found in what goes into the forecast, not in how it is made. The method, the weights, the fitted numbers and the limits are the same, the study was not run again, and **no number above was changed or counted anew**.

- **99 listed companies stood as funds and are none**, 83 of them banks and insurers, because insurers use the words of a fund's statements too. The table in section 6 counts them under "a fund". Rule and evidence: `research/financials/README.md`, "Funds, mended".
- **The number of shares after a split.** A count that a report gave in the new shares already was taken over the split again; a split of the traded paper alone was not seen; and a number from before a reverse split stood although more shares than that were traded on a usual day. What cannot be settled is now "the number of shares is not known" ("Splits, mended").

What it means for the results above:

- **The fit.** The wrongly filed companies were left out of it. Counted by their reports of dollars with a profit per share up to November 2022: about 96 banks and insurers, next to some 690 that were in, and 16 others. So the two numbers for banks and insurers come from fewer companies, with hardly any large insurer. They were not fitted again. Splits had no part in the fit: none are known before July 2024.
- **The test.** The same kinds are missing in it, about 87 banks and insurers and 17 others. What section 1 says of banks and insurers holds for those that were in it, mostly banks. Forecasts of insurers are untested.
- **Low and High** come from the errors of the price part, which had wrong numbers of shares for some companies, nearly all very small, and no insurers of this kind.
- **Today's stocks** (28 December 2026, the same prices and reports): 2,702 forecasts before, 2,775 after: 1,388 by profit, 929 by sales, 458 banks and insurers. The middles of the groups that these companies joined moved a little, and the forecasts of the others in them with it.
- 12 of the 16 others had no sales in the cache, because a fund's are not kept. SEC's files were read once more: 9 of the 12 have a forecast now, 1 has a number of shares that is not known, 2 have hardly any sales. Only the rows of 60 companies whose reports had been read as a fund's changed.