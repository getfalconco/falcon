# "The numbers" of a company page

Eight readings of a stock, where each stands among all stocks of that day, and what the middle stock with such a reading
did in the 20 trading days after it. Counted once a day for all stocks by the `daily` job. The code is in
`apps/web/app/app/numbers`; this is what was measured with it on prices from July 2024 to December 28, 2026. With one more day
no middle below moved by more than 0.1, and what is clear stayed the same.
Totals only, no price of a company. The page of a stock shows them once one of its eight is clear, and then all eight: the clear one is
corrected for eight looks, so the seven that found nothing belong beside it. Today that is no stock.

## Readings

All from closes adjusted for splits, up to and with the close of the day.

| Reading | How |
|---|---|
| Against its 200-day average, 50-day average | close / plain average of the last 200 (50) closes - 1 |
| 12-month trend, last month left out | close 21 trading days ago / close 252 trading days ago - 1 |
| RSI, 14 days | Wilder's own: the average of the first 14 changes, from then on 13 parts of it and one of the new change |
| Yearly volatility | deviation of the last 252 daily log changes, times the root of 252 |
| Volume, 5 days against 60 | average shares of the last 5 days / of the last 60, these 5 among them |
| Deepest fall in a year | lowest close / highest close before it - 1, within the last 253 closes |
| Officers selling, 60 days | how many different officers have reported a sale in 60 trading days, by the moment it was public, without sales under a 10b5-1 plan |

Not known, and never a zero: too few closes, more than one day in twenty without a trade, a split nobody confirmed within
the time (the stock begins anew), and officers of a company whose people have not reported for 60 trading days yet. That
is so for many foreign companies, and for a company that got a new number at SEC with a new holding company.

## A case

One stock in one week, chosen after the last close of that week, bought at the next open and sold at the open 20 trading
days later by the rules of the Workflows page: only what that page would trade, in whole shares of the day, with its costs.
Its result is that trade less the middle similar company (same sector, same size) over the same days, which pays no costs.
A case of a day uses nothing that was known later. Weekly, because a case of every day would be the same 20 days almost
20 times over, without telling more.

"Like this" is the same tenth of all stocks that day. Most stocks have no officer who sold, and equal values are no
tenth: there it is none, 1, 2, or 3 and more, and the page says "same as 66 of 100" when more than half have the same value.

## When it is not chance

`clearOf` in `workflows/evidence.ts`. The middle case, and a 95% range around it corrected for the eight readings a page
shows (0.625% each). The range comes from 2,000 draws of whole weeks, 8 in a row, twice as many as a case is held, with
the overlap that their ends cut off put back, and Student's t for the number of stretches. "Behind" must hold also before
costs: what only the costs take is not the reading's doing.

The plain draws that the Workflows page uses for a user's own few trades are not enough for hundreds of thousands of
cases that come back week after week. Of invented series without an effect they called 4.1 to 5.7% clear where 0.625% was
meant; this way calls 0.7 to 0.8%.

| Without any effect | Called clear | Meant |
|---|---|---|
| Real cases, groups by lot | 1 of 400 | 0.625% |
| Real cases, groups by lot that keep 95% from week to week | 2 of 400 | 0.625% |
| Real cases, grouped by one old week's move | 2 of 400 | 0.625% |
| 100 invented markets, all readings | 13 of 7,000 (0.19%) | 0.625% |

Of the pages of those 100 invented markets 1.6% had one mistake among the eight readings or more; 5% is the most it should be.

## What was found

**Nothing is clear: 0 of 74 groups.** The middle after costs in percent, from the lowest tenth to the highest:

| Reading | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 |
|---|---|---|---|---|---|---|---|---|---|---|
| 200-day average | -3.2 | -1.8 | -1.3 | -1.1 | -0.7 | -0.7 | -0.7 | -0.6 | -0.6 | -0.9 |
| 50-day average | -2.6 | -1.5 | -1.0 | -0.8 | -0.7 | -0.8 | -0.8 | -0.7 | -0.6 | -1.1 |
| 12-month trend | -4.2 | -1.5 | -1.1 | -0.9 | -0.8 | -0.7 | -0.6 | -0.6 | -0.4 | -1.6 |
| RSI | -1.2 | -1.1 | -1.0 | -1.0 | -1.0 | -0.9 | -0.9 | -0.9 | -0.8 | -0.5 |
| Volatility | -0.7 | -0.6 | -0.4 | -0.4 | -0.7 | -0.6 | -0.8 | -2.3 | -4.0 | -7.5 |
| Volume | -2.7 | -1.3 | -0.9 | -0.8 | -0.8 | -0.8 | -0.7 | -0.8 | -1.0 | -1.1 |
| Deepest fall (1 is the deepest) | -6.6 | -2.9 | -1.6 | -1.3 | -1.0 | -0.6 | -0.6 | -0.6 | -0.5 | -0.6 |

Officers who sold: none -1.0, one -0.8, two -0.7, three or more -0.8. Between 6,000 and 200,000 cases a group.

Nearly all are below zero because the trade pays costs, 0.8 to 1.4% on average, and the similar companies do not.

The one at the edge is the wildest tenth, -7.5%. On the last day of the week and on Fridays it is not clear; counted on
Mondays, Tuesdays, Wednesdays or Thursdays it is called "behind", and nothing else is on any day. That very wild stocks do worse than others is known from much
longer histories, so it is believable. The page still says "could be chance": the day and the way of testing
were fixed before the first real result, and to change them now would be choosing the result. More weeks will decide it.

## What it does not say

- Two and a half years, and only 73 weeks for what needs a year of closes: one kind of market.
- Companies that have left the market are missing in the prices. So the results of weak and wild stocks look better than they were.
- Dividends are not counted, on neither side.
- The middle stock, not the average: a few very large gains among wild stocks do not show in it.

## Again

    cd packages/data-jobs
    node --max-old-space-size=2500 --import tsx src/main.ts numbers --out <folder of the pack>
    node --max-old-space-size=2500 --import tsx ../../research/numbers/check.mts <folder of the pack>

The first takes about 25 seconds and 650 MB, the second about 5 minutes. The pack needs `person` and `since` in its
`insider.json` (packages/data-jobs/PACK.md); without them the officers are not known.
