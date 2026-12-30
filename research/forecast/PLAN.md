# Falcon Forecast: the plan of the calculation and its test

Written and committed on 29 December 2026, before anything was computed. Looked at until then: which figures, years and companies there are, never a growth, an error or a price move. A later change is only a dated note at the end that says why, and there is none after the final run.

A forecast is one price for one US stock 12 months from now, made from the company's own figures the way an analyst does it, with a Low and a High. Code only. Our earlier studies found no way to tell the direction (`research/projection`, `research/earnings-direction`, `research/direction-after-events`), so a very good result is first a reason to look for a mistake.

## 1. What the data has

- SEC's reports accepted since 4 January 2021 (`research/financials/README.md`). They tell years from 2018 and quarters from 2020, but nobody could know a figure from this file before 2021. So the first forecasts are of 1 March 2021, not of 2018, and there are three years to fit on, not six.
- The files SEC gives have everybody who filed, also companies that left the market before our prices begin. The business part uses all of them. Their industry code is the one of their last report.
- What was written off in one go (impairment) comes from SEC's file with the figures of all companies: of eleven tags the largest amount a filing gives for a period, never a sum, before tax. This is the only one-time item our figures show.
- Prices: from 1 July 2024, with the 1,100 companies that left since (`research/projection/PLAN.md`, section 2).
- Everything is asked with `known(rows, figure, months, moment)`: only filings that SEC had accepted before the close of the start day.

## 2. The calculation

For a company on a day. E is the end of its newest report. "12 months" is the year that ends at E, or its four quarters.

1. **Sales of the next 12 months** = S0 x exp(growth). S0: sales of the last 12 months, S1: of the 12 before.
   - own = ln(S0 / S1), kept between a half and a doubling.
   - middle = the median of `own` over all companies of that day in the same sector and size; with fewer than 20 of them, of the sector; with fewer than 20, of all. Sectors by SEC's industry code. Sizes by sales: from $10 billion, $1 billion, $100 million, below.
   - jumps = how much its growth jumped around: the standard deviation of ln(quarter / same quarter a year before) over the last 8 quarters, when at least 4 are known. Else |own - own a year before| / root 2, which is the same for two values. Else the median of its group.
   - growth = w x own + (1 - w) x middle, w = a / (1 + jumps / c). **a and c are fitted.**
2. **Margin** = m0 + v x (m3 - m0). m0: profit of the last 12 months over S0. m3: the median of the margins of the last three years (12 months up to E, E less 12 and E less 24 months; two of them will do, then their mean; with one it is m0). **v is fitted.**
   - Profit is net income plus what was written off in the same 12 months, when that is over 10% of the net income without its sign and the margin with it is not over 50%. The row then says "one-time losses left out". Tax is not taken off: our figures do not tell it.
3. **Shares** = N0 x change, change = N0 / N1 kept between 0.95 and 1.05. N0: the last count of the cover or balance sheet, at most 230 days old. When the reports give no single number (several kinds of shares): profit over diluted profit per share of the last report's quarter, or year, when that is at least 10 cents either way. N1: the same a year before, within 60 days. All in the shares of the start day; when a split in between is not known, change is 1.
4. **Price to profit** = exp(0.70 x ln(today) + 0.15 x ln(own middle) + 0.15 x ln(sector middle)).
   - today: close x N0 / profit of the last 12 months. own middle: the median of the same on the first session of each month before the start day, at most 36, with what was known on those days; with fewer than 3 its weight goes to today. sector middle: the median of today's over the companies of the sector that are measured by profit too, at least 10, else over all sectors.
   - **These three weights are fixed here and not fitted**, for there is no price before the test period. Why so much for today: in `research/projection` the last close was the best middle we found, so the other two may only lean on it.
5. **Price** = sales x margin / shares x price to profit. **3 months:** close + (price - close) / 4.
6. **No profit:** when profit, or the margin of 2, is zero or less, or the price is over 60 times the profit (then the profit is too thin to measure by): price = sales / shares x price to sales, with price to sales made as in 4, over the companies of the sector that are measured by sales too. When the price is over 100 times the sales, there is nothing to measure by.
7. **Banks, brokers and insurers** (no sales in our figures): profit x exp(growth) / shares x price to profit. Growth as in 1 with profit in place of sales, both years above zero, else the middle alone; sizes by equity: from $10 billion, $1 billion, $200 million, below. a and c are fitted for them alone. Without profit there is no forecast.
8. **The shown numbers are the forecast.** Sales, margin, shares and price to profit are rounded first, to at least three digits, and the price is what comes out of the rounded ones, in whole dollars for shares from $50 on and in cents below. So the table adds up, and the test measures what the page shows.

**Low and High.** From how wrong forecasts of 12 months were for companies of its size (large from $10 billion of market value, mid from $2 billion, small from $300 million, tiny below): the 20 and 80 percent points of ln(price that came / forecast). Low = forecast x exp(20% point), High = forecast x exp(80% point). All inputs move by one step t, sales, margin and price to profit by 1 + t, shares by 1 - t, until the price fits; then they are rounded as in 8. The errors are those of the final run, all start days together, for there are no others. How well this holds is tested as section 5 says.

**No forecast**, in this order: a fund or a shell company; no trade in the last 5 sessions; a foreign company that reports once a year on 20-F or 40-F (its share in New York can stand for several of its own, and most report in another currency); figures not in dollars; a close below $1; no figures, or E over 200 days before; a signed takeover, told from the price as in `research/projection/PLAN.md`, section 3; no two years of figures (S0 and S1; for lenders both years of profit); number of shares not known, or the price is less than 2 times the profit of a company whose number of shares had to be worked out; no profit and hardly any sales (6); a lender without profit (7).

## 3. Fitting

- Forecasts are made on the first session of each month from 1 March 2021 to December 2023. **Only those count whose outcome SEC had accepted by 31 December 2023**, so the last ones are from about November 2022. Reason: a forecast of December 2023 and one of January 2024 have the same outcome, so with it an outcome of the test would reach the fit.
- Who: everybody with a report of dollars, not foreign, not a fund, not a shell (industry code 6770), who tells a profit per share (that leaves out subsidiaries and partnerships without a share), with two years of figures.
- Outcome: the same 12 months figure at E plus 12 months, as it was first told.
- What is made small: the mean of |error|, with the error in logs for sales and profit of lenders and in points of margin for the margin, each less the median error of its start month, and each at most ln 2 (margin: 0.5). The month's median goes out because how fast all companies grew in 2021 and 2022 says nothing about how much of one's own growth stays.
- a: 0.1 to 1.0 by 0.1. c: 0.05, 0.1, 0.2, 0.4, 0.8 and endless. v: 0 to 1 by 0.05, over companies with a profit. The lowest wins; no other thing is tried.
- With synthetic companies the code has to find an effect that is there and none where there is none, before the final run.

## 4. The final run

Once, on forecasts made in 2024 and 2025, after code, numbers fitted and this plan are committed. The script writes the commit and the hashes of its inputs into `final-run.json` first and refuses when that file is there or ever was. A rehearsal of the same code runs on the fitting period and, for the parts with prices, on synthetic prices.

**A. Business.** First session of each month from January 2024 to December 2025 (24). Outcome: the 12 months at E plus 12 months, known by 28 December 2026. Compared for sales and for profit per share (profit as in section 2 over the last count of shares):
- "same as last year": S0; profit per share of the last 12 months;
- "same growth as last year": S0 x S0 / S1; for profit per share the same when both years have a profit, else as last year.
- Measures: the middle error in percent, the median of |forecast - outcome| / |outcome|; how often the direction of profit per share was right (up or down from the last 12 months) against "always up"; for sales the tenth with the highest forecast growth against the lowest. For profit per share those with a profit now, and all others apart.
- Shares of the outcome are brought to those of the start day with the splits we know. When the number still changed by more than a third down or a half up, a split we do not know is possible (they are known from July 2024 on): not counted for profit per share, but counted apart.

**B. Price.** First session of each month from August 2024 to December 2025 (17). July 2024 is left out, for the rule for takeovers needs 20 sessions. Outcome: the close 63 and 252 sessions later, splits taken into account; the last price of a stock that left the market; across a day that cannot be compared it is not known and counted apart.
- Compared with the last close as the forecast.
- Measures: the middle error, the median of |price that came / forecast - 1|; direction, how often the price went the way the forecast said, against "always up" (no move counts as wrong for both); the median move of the tenth with the highest forecast less that of the tenth with the lowest.
- By size, by kind (profit, sales, lender), and for today's companies alone.

**Counting.** Each start month gives one number for each measure, and the result is their mean. Stocks of a month move together and are never counted as independent. The 90% interval: months drawn with replacement, 2,000 times, seed 20261229, 5th to 95th percentile. Months share outcomes: of 3 months there are 5 or 6 that do not overlap, of 12 months little more than one. So the intervals are too narrow, and 12 months are reported as "not tested enough" whatever comes out.

**Low and High** are tested on start days from August to December 2025, each with the errors of the forecasts whose 12 months were over by then: how many ended below Low and above High.

## 5. What counts as better

- Business: better than a simple rule when the mean of the monthly middle errors is lower and the 90% interval of the difference is wholly below 0. Said for sales and profit per share, against each rule.
- Price: better than the last close when the same holds for the middle error after 3 months. Direction: better when its share is above "always up" with an interval wholly above 0. **If the middle error is not better, the first sentence of the report says so.**
- Nothing is changed afterwards: no new weight, no second final run. The owner sees the forecast in any case; testers do not until he says so.

## 6. Before a result is believed

A leak from the future (a test puts wrong figures and prices after the day and nothing may change), figures told anew (as first told only), splits, who is missing, and the ten largest gains by hand.

## 7. What the test cannot say

- Two years, and for prices a market that mostly rose or fell as it did then.
- Companies that left before July 2024 have no price here. Of those whose end is not sure (59) there is none either. A company that stopped reporting before its outcome has none for the business part: they are counted and named as a number.
- Dividends are missing: the prices that came are a little too low.
- Sector codes are those of the last report.

## Notes

**30 December 2026, before the final run.** The code was tried on the newest day of the pack (28 December 2026, a day without any outcome) to see that real figures go through it. It showed faults in how figures are read, not in the calculation:

- Companies with years of 52 weeks end a period a month earlier or later than the year before. A month end next to the asked one now counts as the same.
- When a year's four quarters are not all told (the fourth is missing where quarters have 12 and 16 weeks), the last 12 months are the last year, plus this year's months, less the same months of the year before.
- Sales below zero, worked out from two reports that count another part of the company, are not known.
- A company with a loss and no line of sales is "no profit and hardly any sales", not "figures missing".

Forecasts went from 2,527 to 2,704 of 5,946 stocks. The fit was run again after it, by the same rules: `fitting.json`.

The rehearsal on the fitting period also showed that profit per share from this calculation was further off there than "same as last year". Nothing was changed for it.

**30 December 2026, 09:38, the final run stopped half way.** The part about the business was finished and saved (`final.json`). In the part with prices the check of Low and High stopped the program: for its first day only 54 errors of the smallest companies were known, and the code asked for 100. No number of the part with prices was printed or saved, and nobody has seen one.

What was changed: a size with fewer than 100 known errors on a day is left out of that check on that day. The calculation, what was fitted and the inputs are the same, and the script refuses when they are not. The part with prices then runs once, with a record of its own (`final-run-prices.json`); the part about the business is not counted again.
