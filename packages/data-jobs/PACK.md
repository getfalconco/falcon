# The Workflows data pack, format 1

Made by `pack` in packages/data-jobs. For the server only and only for somebody who is signed in: Databento's licence does not allow passing the prices on. `built` is the same in all files of one build; do not mix two builds, the company numbers can differ.

**pack.json**
- `days`: the exchange's sessions from 2024-07-01. A day is its place `d` in this list. `opens`, `closes`: UTC epoch seconds of each session, with early closes and daylight saving.
- `companies`: columns; a company is its place `c`. `sector` is a place in `sectors`, by SEC's industry code of today. `first`: the day of its first price (0: listed by then or before). `start`, `length`: its rows in prices.bin. `splits`: [day, new shares per old one].
- `breaks`: days on which the price cannot be compared with the ones before. Most are reverse splits for which no filing with the ratio was found; some are spin-offs, or a new share after a bankruptcy. Treat the company as if it began again that day: no average, move or volume may reach across it, and a trade held over it has no known result (count it apart, never as a gain or a loss). The ratio is not known. The rule can also catch a real crash or jump that brought few dollars.
- `benchmark`: the place of SPY. `boxes`: what the page's boxes can do with this data.

**prices.bin**: Float32, little-endian, four blocks of `cells` values: open, close, volume, typical.
- Company `c` on day `d` is at `start[c] + d - first[c]`, when `0 <= d - first[c] < length[c]`. NaN: it did not trade.
- Open, close and volume are in the shares of the last day (adjusted for splits, not for dividends). As printed: price times, and volume divided by, the ratios of all splits on later days.
- `typical`: the median of close times volume over the 60 sessions up to and including `d`; a day without a trade counts as 0. Known after the close of `d`. NaN before the company's 60th session.

**events.json**: columns by time, complete from `from` through `through`.
- `company`, `type` (place in `types`), `at` (UTC epoch seconds, when SEC accepted the filing), `form` (place in `forms`), `accession`. `kind`: for some earnings, by the event's place, what the old database made of them: "earnings", "early results", "operating numbers" or "other". Missing means not judged.
- From the form and the item numbers only, nobody read the text: contract 1.02, earnings 2.02, debt 2.04, impairment 2.06, delist 3.01, restate 4.02, officer 5.02 (all on form 8-K, corrections on 8-K/A left out), late NT 10-K and NT 10-Q, offering 424B4 and 424B5. One filing with two such items is two events.
- Left out: filings from before a company's first price, and prospectuses in the first ten sessions of a newly listed company.
- The page: https://www.sec.gov/Archives/edgar/data/CIK/ACCESSION-WITHOUT-DASHES/ACCESSION-index.htm

**judged.json**: `rows` of the event catcher for 10 to 23 December 2026, which read the text by rules. Another quality than events.json: never under one name with it.

**splits.json**: every split that was applied and every unclear day, with the filing and its words. For checks, the page does not need it.

**Limits**: prices are found by ticker. For 16 companies whose ticker belonged to another company before (BNY, GOLD, PARA and others) they begin with the day the ticker became theirs. Companies listed today only, so those that went bankrupt or were bought are missing and results look better than they were. Foreign companies that report on form 6-K have almost no events.
