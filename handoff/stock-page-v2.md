# The new stock page and the Falcon Forecast (29 December 2026)

Two parts: the look of `/company/[ticker]` and a new calculation, the Falcon Forecast. Read `CLAUDE.md`, `docs/tasks/PROGRESS-features.md` and the rules in `docs/tasks/features.md` first. They stay in force. Where this file says something else, this file wins.

The design: `docs/design/company-v2.html` (open it in a browser, everything in it works), `company-v2-simple.png` and `company-v2-technical.png`. Its company and all its numbers are invented. Copy the look and the behaviour, never a number.

## How to work

1. Ask me nothing while you work. Decide yourself and write each decision with its reason in `docs/tasks/PROGRESS-stock-page.md`.
2. Branch `stock-page` from `features`, in a worktree under `C:/Users/zelqd/falcon-worktrees`. When a part is done and all checks pass, merge it into `features` and move `features-look` on, so that I see it on localhost:3000.
3. No push, no deploy, no spending, no language model. Write migrations with their rollback, try them locally, do NOT apply them to the real database.
4. Order: Part A with "No forecast" in the forecast's place, then Part B, then C and D. So I can look at the page early.

## Part A: the page

From top to bottom, as in the design:

1. **Head.** Name with the ticker behind it in grey, as text and not in a box. Industry under it. "Follow" and "Order" on the right ("Order" is today's "Buy or short", the form behind it stays).
2. **Two numbers side by side.** The last close with its day, the change of that day and of 1 year. Next to it the Falcon Forecast with its month and the change in percent, green above the close and red below it. On the right at most two short sentences from `stands-out.ts`.
3. **One chart,** "Simple" and "Technical", with 1M, 6M, 1Y and All.
   - **Simple:** the closes as a line, then the forecast in the same chart: a solid line to the 12 month price with its number at the end, a square at 3 months, dashed lines to Low and High. Days with a filing are squares. A click opens a small card on a thin stem: day, what happened, the move of the next day, the SEC filing. Days on which one of my workflows or I traded are filled squares.
   - **Technical:** daily candles, 50-day and 200-day average, volume, RSI (14 days, Wilder). Each can be switched off, and its lane then closes. The line above shows open, high, low, close and volume of the day under the pointer, else of the last day. On touch: a tap. The averages need their days from before the shown range: never let them begin in the middle of the chart.
   - Prices are adjusted for splits everywhere, also the high and low, the volume and the averages.
   - The kind of chart and the switched off tools are remembered in the browser.
4. **Falcon Forecast.** The table of the design: last 12 months, Low, forecast, High. It must add up when somebody checks it with a calculator from the rounded numbers it shows, to the dollar.
5. **Four questions.** One row each: question, one short line with numbers, a small picture. A click opens the detail. Several can be open.
   - Is it growing? Sales and profit by quarter as bars, link to all figures and their filings (today's table).
   - Is it expensive? Three ratios on a line: now, its own past, the middle of its sector.
   - What do its people do? Bought and sold in 6 months without planned sales, then the table.
   - What comes next? The expected day of the results and the moves after the last 8.
6. **The numbers.** Eight readings, each with: now, its place among all stocks we have, what happened 20 trading days later after readings like this, and the number of cases.
   - "Like this" means the same tenth of all stocks on that day. The result is the middle stock against similar companies after costs, by the code of `after/` and the Workflows page. Never a second way of counting.
   - Stocks move together: group by week. If the 95% interval holds zero, the text is "could be chance", else "ahead of the others" or "behind the others". Eight readings are eight tests: correct for that.
   - Worked out once a day in the pack, not when the page opens.
7. What the page has today and the design has not (the list of events, buybacks, debt and cash, after events like these, "Yours") must not get lost: put it behind "All events and figures" at the end of the page, closed at first.

**Not shown any more:** the old projection with its fan and its two sentences. Its weekly locks and its record go on in the background, untouched.

**Without price access** (`maySeePrices` is false) a tester sees 1, the questions without anything worked out from prices, and 7. No hole, no hint, and nothing of it in the data behind the page. The forecast is worked out from prices too.

## Part B: the Falcon Forecast

One price for 12 months from now, made the way an analyst makes it, with a Low and a High. Code only. An AI model may later forecast the sales and the margin: build the place for it (its own name and version, locked next to this one, never in place of old rows).

### The calculation
Everything point in time: only what SEC had accepted before the day of the forecast.

1. **Sales of the next 12 months:** the last 12 months times a growth rate. The rate is the company's own growth, pulled towards the middle of its sector and size. The more its growth jumped around in the past, the more it is pulled.
2. **Profit margin:** the last 12 months, moved part of the way to its own middle of the last three years. One-time losses and gains that our figures show (impairment) are taken out, and the row says so.
3. **Shares:** the last count, changed as in the last year, at most 5%.
4. **Price to profit:** between today's, its own past middle and the middle of its sector. Fixed weights for all companies.
5. **Price** = sales x margin / shares x price to profit. The 3 month point lies a quarter of the way.
6. **Low and High** come from how wrong such forecasts were in the past for companies of its size: 2 of 10 ended below Low, 2 of 10 above High. Move all four inputs by the same step until the price fits, so that the table adds up.
7. **No profit:** price to sales in place of margin and price to profit, and the table shows those rows. **Banks and insurers:** profit per share times price to profit, without the rows for sales and margin.
8. **"No forecast"** with its reason in a few words: figures missing or older than 200 days, less than two years of figures, a signed takeover, below $1, a shell or fund, figures that are not in dollars. A forecast more than 60% above or 50% below the close is most often a fault in the data: count them, look at 30 of them by hand, and write down what you found.

### The test
Write the rules into `research/forecast/PLAN.md` and commit it BEFORE any result.

- **The business part has years of data.** SEC figures go back to 2018. Fit on forecasts made until the end of 2023, test once on those made in 2024 and 2025. Compare sales and profit per share with two simple rules: "same growth as last year" and "same as last year".
- **The price part has little.** Prices begin in July 2024, so 12 months is about one look and 3 months a few. Test both, count whole months and not single stocks, and call 12 months "not tested enough".
- Measures: the middle error in percent, how often the direction was right against "always up", and whether the tenth of stocks with the highest forecast did better than the tenth with the lowest. Compare with the last close as the forecast.
- Companies that left the market belong in the test. Say what is still missing.
- Our earlier studies found no way to tell the direction (`research/projection`, `research/earnings-direction`, `research/direction-after-events`). So a very good result is a reason to look for a mistake first.
- The result changes nothing afterwards: no new weights, no second final test. If it is no better than the last close, the first sentence of the report says so.

I want to see the forecast on my own page in any case. It is not for testers until I say so: a setting of its own, `FALCON_FORECAST_VIEWS`, `owner` by default, and it needs price access too.

### Locked and measured
- Once a week each forecast is locked with all its inputs, by the way of the projection locks: no update, no delete, chained by hashes. The page always shows the locked one.
- After 3 and 12 months the real price is written next to it. A stock that left the market is settled with its last price.
- One line under the table with the record, numbers only: "3 months: 412 finished, direction right in 51 of 100, middle error 13%". Before the first ones are finished, the numbers of the test: "Tested on the past: direction right in 51 of 100".

## Part C: texts, on every page of the app

1. The ticker is never in a grey box again: Portfolio, Events, search, Workflows and everywhere else. Plain grey text next to the name.
2. No sentence that explains the page, a table or a chart. No subtitles under headings. A label, a number, a unit. What somebody must know goes into the label itself ("sector 39", "could be chance", "Dec 28").
3. Stays: "Test version. Not investment advice.", the terms and privacy pages, texts that ask for a confirmation, errors, and the reason when something is not known (a few words).
4. Give me a list of the sentences you removed, by page, in the progress file. If one of them carries a legal or safety meaning, keep it and tell me.

## Part D: check

- The eight cases of Task 4 (very large, tiny, bank, foreign, new, split, loss, unknown ticker) and one with a takeover, at 1440, 1024 and 390 wide, both charts. Compare the 1440 ones with the design next to each other and mend what differs.
- Tests: no price, forecast or reading worked out from prices reaches a tester; a wrong future figure changes nothing; the table adds up; RSI and averages against ten values worked out by hand; a lock cannot be changed.
- The page answers within a second on a warm server. The candles of all days may load after the rest.
- `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build:web`.

At the end write `docs/tasks/RESULT-stock-page.md` in Turkish, one page: what works, how good the forecast is in three plain sentences, what is missing, and my list (migrations, Railway, settings).
