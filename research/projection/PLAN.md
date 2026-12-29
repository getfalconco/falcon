# Falcon projection: the plan of the test

Written and committed on 29 December 2026, before anything was computed, also for the development period. Looked at until then: which files, columns, companies and days there are. A later change is only a dated note at the end that says why, and there is none after the final period was opened.

A projection says for one US stock and one day: the 10, 25, 50, 75 and 90 percent points of its price after 63 sessions (3 months) and 252 sessions (12 months), the chance that it is above that day's close, the model's name and version, the day of the data and a hash of the inputs. The 50 percent point is the middle.

## 1. Periods

- A start day is the **first session of a week** (Monday, or Tuesday after a holiday; weeks that began in the year before are left out). The projection is made after its close and uses nothing later. This is the day on which projections will be locked later, once a week.
- **Development:** start days from 6 January to 29 September 2025 (39 weeks). The last outcome is on 29 December 2025.
- **Final test:** start days from 5 January to 28 September 2026 (39 weeks). The last outcome is on 28 December 2026. It is opened **once**, for version 1 and version 2 together, after both are frozen and committed.
- The code for the development period cuts all data after 31 December 2025 off before it computes anything, and refuses start days from January 2026 on. The final run needs a flag, first writes a file with the commit it runs on, and refuses when that file exists or was ever committed.
- The start day's calendar month is its month everywhere below.

## 2. Data

- Closes of the Workflows pack (Databento EQUS.SUMMARY, from 1 July 2024), without dividends. SPY is the market.
- Companies: those of the pack, and the companies that left the market since July 2024, from the data bought and checked on 27 December 2026. So companies that failed or were bought are **in** the test. 59 whose end is not sure are not, and neither is anybody of whom we have no price. Numbers are also given for today's companies alone.
- Splits come from filings. A price is always in the shares of its start day.
- **Size** as it was known on the start day: shares outstanding (SEC, counted at least 30 days before for the cover page, 100 for the balance sheet, at most 400 days old) times the close. The four groups: large from $10 billion, mid from $2 billion, small from $300 million, tiny below. Without a known number of shares, by the median dollars traded a day over 60 sessions (`typical`): large from $100 million, mid from $20 million, small from $2 million, tiny below.
- **Sector**: by SEC's industry code of today. It is not point in time; it changes rarely.
- **History:** the closes since the last day on which prices cannot be compared (`breaks`), at most 252 daily moves back. On 6 January 2025 there are only 131 sessions. "Its whole last year" is then what there is, and because the pull towards the group depends on the number of days, such a stock is pulled more. Nothing is made up for the missing days.

## 3. No projection, with the reason

In this order: a fund (no industry known at SEC, or its name says so) or a shell company (industry code 6770, or a name like "Acquisition Corp" or "SPAC"); no trade in the last 5 sessions; a close below $1 as printed that day; fewer than 120 sessions with a close, and when a day in `breaks` within the last 252 sessions is why, "unclear split" is the reason; a signed takeover.

**Signed takeover:** our events have read merger agreements only since 10 December 2026, so for the test the price tells. (1) A day up by 10% or more within the last 252 sessions, at least 10 sessions ago, and since then no daily move over 1.5% and a middle daily move of at most 0.4%. Or (2) the last 20 daily moves have a standard deviation below 0.3%: that is a signed deal in cash or a shell. Both are known on the start day.

## 4. The outcome

- The log of the close 63 sessions after the start day over the close of the start day, with splits taken into account. No trade on that very day: the last close before it.
- **Left the market or stopped trading before:** its last price, and the row is marked. Never dropped.
- **A day in `breaks` after the start day, up to the outcome:** the outcome is not known. Not counted in any measure, but counted apart.

## 5. Version 1

For a stock on a start day, with its daily log moves r:

1. **Own width** (one day): from the moves with weights. A move that is k sessions old has the weight `w * recent(k) + (1 - w) / n`; `recent` halves every H sessions and sums to 1. Measured as the root of the weighted mean square, or as the weighted mean size times 1.2533. Never below 0.2%.
2. **Pull:** log width = a * log(own) + (1 - a) * log(usual), a = n / (n + N), n the number of moves. "Usual" is the median own width of all stocks with a projection on that day in the same size and sector group; with fewer than 20 of them, of the size group.
3. **Width of h sessions:** s = width * root(h).
4. **Middle:** m = log(1 + (r + beta * 4.33%) * h / 252) - s * s / 2. The last part is what a wide range takes from the middle.
   - r: the US Treasury's par yield for 3 months, or for 1 year at 252 sessions, of the last day before the start day. Source: home.treasury.gov, daily par yield curve rates.
   - Premium: **4.33% a year, for every day.** Aswath Damodaran's implied equity risk premium of the S&P 500 on 1 January 2025, from its close of 31 December 2024 (pages.stern.nyu.edu/~adamodar/New_Home_Page/datafile/histimpl.html, the row of 2024). Never fitted, never changed.
   - Beta: the slope of the stock's daily moves on SPY's of the same sessions, b, pulled towards 1: beta = 1 + (b - 1) * n / (n + 126), kept between 0 and 2.5. With fewer than 60 common days it is 1.
5. **Points:** exp(m + s * z). The z of the 10, 25, 75 and 90 percent points come from the standardised moves of the development period, (outcome - m) / s, less their own median, so that how the market did in 2025 does not get into the middle. z of the middle is 0. The chance comes from the same distribution.
6. **12 months** use the same z and the same formula with h = 252. They cannot be fitted: we have no year of outcomes.

**Free things, decided on the development period only,** by the mean pinball loss at 63 sessions, with the z taken from the other eight months each time:

| | tried |
|---|---|
| Measure of the own width | mean square, mean size |
| H | 21, 42, 63 sessions |
| w | 0.3, 0.5, 0.7 |
| N | 30, 60, 120 |
| z | one for all, or one per size group |
| Middle | the formula, or the last close (m = 0) |

The first four together (54 cases), then z, then the middle. The more complicated of two is taken only if its loss is lower. The middle is the last close unless the formula's loss is lower and the 90% interval of the difference (section 7) is wholly below 0: that is what "just as good" means here.

## 6. Compared with

- **(a)** middle = last close; width = the average of all stocks' own width that day.
- **(b)** middle = last close; width = the stock's own width: the plain root of the mean square of its moves of the last year, at most 252.
- Both get their own z from the development period in the same way as version 1. So they are as good as they can be, and a win is a win of the width and the middle, not of the tails.

## 7. Measures

- **Coverage:** how often the outcome lies inside the 25 to 75 points (50% range) and the 10 to 90 points (80% range), edges included.
- **Pinball loss** of point q at level t for outcome y: t * (y - q) when y >= q, (1 - t) * (q - y) otherwise. y and q are logs of the price over the start day's close, so a cheap share that rose tenfold does not decide the result. The loss of a row is the mean over the five levels; of a group the mean over its rows, each stock and start day once. The same in plain price ratios is given as information.
- For all rows, by size, by sector and by month.
- **Uncertainty:** the calendar months of the start days are drawn again, nine with replacement, all rows of a month together, 2,000 times, seed 20261229. The interval is from the 5th to the 95th percentile. Neighbouring months share part of their outcomes, so also this interval is too narrow. Rows are never treated as independent.

## 8. Version 1 has passed when, in the final test at 63 sessions and over all rows

1. the 50% range holds between 45% and 55% and the 80% range between 75% and 85%,
2. in each of the four size groups the 50% range holds between 40% and 60% and the 80% range between 70% and 90%,
3. its mean pinball loss is below that of (a), and
4. it is not above that of (b).

3 and 4 are decided by the numbers themselves without any margin; the intervals are given next to them. When one of the four fails, version 1 has failed. The rules are not loosened and the projection stays off the page.

## 9. Version 2

Version 1 with a middle that is moved by m2 = m + s * x'b, by at most half of s. One ridge regression over all stocks. The target is the standardised outcome of version 1 less its mean over the stocks of the same start day: version 2 says which stocks do better than others, not where the market goes. Each feature is a rank among the stocks of the start day, from -0.5 to 0.5, equal values share the middle rank, unknown is 0.

1. Trend: the log move from 252 to 21 sessions ago; with less history from as far back as there is, but not less than 60 sessions before the last 21.
2. Valuation: net income of the last four quarters over market value.
3. Sales growth: sales of the last four quarters over the four before.
4. Change of margins: operating income over sales, last four quarters less the four before.
5. Net cash: cash less debt, over market value.
6. Insider buying: dollars bought on the open market in the last 126 sessions over market value.
7. Reaction to the last results: the log move from the close before the release to the close of the session after its first session, less SPY's, over the width; only a release of the last 100 sessions.

- A figure counts from the moment SEC accepted its filing. 2 to 5 come from Task 1.
- Penalty: least mean square error + L * b'b, L out of 0.001, 0.003, 0.01, 0.03, 0.1, 0.3 and 1. Chosen on the development period by the pinball loss; for each month the regression is fitted on the months at least four away, so that no outcomes overlap. With the L found it is fitted on all nine months and frozen.
- z, width and rules for "no projection" are those of version 1.
- **Version 2 replaces version 1 only if,** in the final test, its loss is lower than version 1's and the 90% interval of the difference is wholly below 0, and it keeps to rules 1 to 4 itself. Otherwise it did not help, and that is written down.

## 10. 12 months

Start days from January 2025 with 252 sessions after them are about one independent look. The outcomes of 2025's start days run through 2026, so they are computed in the final run only and not before. Reported as "not tested yet", never as passed or failed.

## 11. What the test cannot say

- One development year and one final year. Both can be unusual, and nine months that share outcomes are about three or four looks.
- Today's list is not everybody: see section 2. Dividends are missing: outcomes are a little too low, about half a percent in 3 months for a usual payer.
- The industry codes are today's. A shell company that has bought a business since counts as that business before it did.

## Notes added later

**29 December 2026, before anything was computed.** Details that the text above leaves open, settled while writing the code:

- A session without a trade is a daily move of 0, and the last close stays. The outcome is read in the same way.
- A company whose dollars traded are not known on the start day (it took over a ticker less than 60 sessions before) has the last known ones; with none at all it is in the group tiny.
- "Today's companies alone" leaves out everybody who has left the market by 28 December 2026.
- Splits, breaks and prices of the companies that left are as they were checked against their filings on 27 December 2026.
