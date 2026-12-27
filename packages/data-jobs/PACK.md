# The Workflows data pack, format 1

Made by `pack` in packages/data-jobs. For the server only and only for somebody who is signed in: Databento's licence does not allow passing the prices on. `built` is the same in all files of one build; do not mix two builds, the company numbers can differ. A company is known by its SEC number (`cik`): its ticker, name and sector can change.

The `daily` job builds it after every trading day from what is new and from what it kept of the days before; the result is the same as from nothing. `days` only grows at the end. For past days these can still change: all prices of a company by one factor when a split is found; `splits` and `breaks` of about the last eight days, until a filing explains the jump or none can any more; a missing price that is filled later; debt and cash and insider rows of the last months, when SEC's own files replace the filings that were read one by one.

**pack.json**
- `days`: the exchange's sessions from 2024-07-01. A day is its place `d` in this list. `opens`, `closes`: UTC epoch seconds of each session, with early closes and daylight saving.
- `companies`: columns; a company is its place `c`. `sector` is a place in `sectors`, by SEC's industry code of today. `first`: the day of its first price (0: listed by then or before). `start`, `length`: its rows in prices.bin. `splits`: [day, new shares per old one].
- `breaks`: days on which the price cannot be compared with the ones before. Most are reverse splits for which no filing with the ratio was found; some are spin-offs, or a new share after a bankruptcy. Treat the company as if it began again that day: no average, move or volume may reach across it, and a trade held over it has no known result (count it apart, never as a gain or a loss). The ratio is not known. The rule can also catch a real crash or jump that brought few dollars.
- `next`: the session to come (`day`) and when its prices are expected (`by`, epoch seconds, the night after it). `through`: per file the last day that is whole, null when it is not in this build. A file can end before the last session: SEC did not deliver, and the days after are unknown, not quiet.
- `companies.ended`: null, or a company that left the market, only where it is certain: `day` (its last session with a price), `why` ("cash", "stock", "bankrupt", "delisted", "other"), `value` (what a share got in the end in dollars of that day, null when not known), `url`. Its ticker may belong to another company today.
- `benchmark`: the place of SPY. `boxes`: what the page's boxes can do with this data.

**prices.bin**: Float32, little-endian, four blocks of `cells` values: open, close, volume, typical.
- Company `c` on day `d` is at `start[c] + d - first[c]`, when `0 <= d - first[c] < length[c]`. NaN: it did not trade.
- Open, close and volume are in the shares of the last day (adjusted for splits, not for dividends). As printed: price times, and volume divided by, the ratios of all splits on later days.
- `typical`: the median of close times volume over the 60 sessions up to and including `d`; a day without a trade counts as 0. Known after the close of `d`. NaN before the company's 60th session.

**events.json**: columns by time, complete from `from` through 17:30 New York on the last day that SEC took filings, up to `through`. What came later that evening has the next filing day's date at SEC and is in the next build; so in buyback.json and upcoming.json.
- `company`, `type` (place in `types`), `at` (UTC epoch seconds, when SEC accepted the filing), `form` (place in `forms`), `accession`. `kind`: for some earnings, by the event's place, what the old database made of them: "earnings", "early results", "operating numbers" or "other". Missing means not judged.
- From the form and the item numbers only, nobody read the text: contract 1.02, earnings 2.02, debt 2.04, impairment 2.06, delist 3.01, restate 4.02, officer 5.02 (all on form 8-K, corrections on 8-K/A left out), late NT 10-K and NT 10-Q, offering 424B4 and 424B5. One filing with two such items is two events.
- Left out: filings from before a company's first price, and prospectuses in the first ten sessions of a newly listed company.
- The page: https://www.sec.gov/Archives/edgar/data/CIK/ACCESSION-WITHOUT-DASHES/ACCESSION-index.htm

**insider.json**: columns by time, complete from `from` through `through`; a later day is unknown, not quiet.
- `company`, `side` (0 bought, 1 sold), `value` (dollars, the sum of the filing's trades on that side), `role` (place in `roles`, the first that fits), `planned` (1: the filing is marked as a 10b5-1 plan), `accession`. One row per filing and side.
- `at` is 22:00 New York on the filing day, the latest SEC takes these forms: the files have no time.
- From SEC's quarterly files of Form 4, codes P and S; the filings of the running quarter are read one by one, by the same rules. In 104 filings of September read both ways, every row was the same but for cents that SEC's files round. P can also be a private purchase. A trade that several holders report counts once. Left out: corrections (4/A), Form 5, trades reported over 30 days late, other papers than the share, trades without a price or with one far from the market, and sums far above what is traded.
- People at foreign companies did not have to report before 18 March 2026, and some still do not.

**buyback.json**: new and larger share buyback programs by time, complete from `from` through `through` as far as SEC's text search finds them.
- `company`, `at` (when SEC accepted the filing), `kind` (0 new, 1 increased), `amount` (dollars; for an increase what was added; null when the filing gives no dollars or only a number of shares or a percentage), `form` (place in `forms`), `accession`.
- Read by rules, nobody checked each one. Of 50 random finds from August 2025 on, 44 were right; of 30 random rejected filings, 28. The rule was made on earlier filings, and four kinds of the errors found were taken out afterwards. `kind` and `amount` are less certain than the event.
- Left out: the same program told again, and programs known to be under 3% of the company's value on the day before (shares outstanding that were public by then, times the close). For about one in five rows with dollars the company's value was not known: they stay.
- Only form 8-K. Many programs are first told together with quarterly results.

**upcoming.json**: columns by time, one row for every earnings release (8-K, item 2.02) from January 2024 on. Rows before `from` only tell what was expected at the start.
- `company`, `at` (when SEC accepted the release), `day`: the day the next one can be expected, a place in `sessions`, or -1. The newest row of a company counts, also when it says -1. `sessions` are pack.json's `days` and the sessions after them.
- Nobody announced these days: the release that followed the one a year before, 52 weeks on, moved by a third of this release's own shift. No day without a release a year before, or when the expected day before was over 5 sessions off. Nothing later than `at` is used.
- Measured from July 2024 to December 2026 on 26,022 releases, by a rule chosen on the year before: 33% on the day, 52% within 1 session, 76% within 3, 87% within 5. After 22% of the releases no day is given.

**balance.json**: debt and cash from the balance sheet of each yearly or quarterly report, columns by time. Rows before `from` hold the last report before it.
- `company`, `at` (22:00 New York on the filing day, so a figure counts from the next session), `end` (the day of the balance sheet; often rounded by SEC to the nearest month's end), `until` (the last day to use it: 200 days after `end`, 490 for companies that report on forms 20-F, 40-F and 6-K), `debt` and `cash` (whole units of `currency`, a place in `currencies`; null when unknown), `form` (place in `forms`), `accession`. The newest row of a company counts, also when it says null. Of rows with the same `at` the last one counts: it has the newest quarter, or the correction of it.
- Debt is what the company has borrowed, short and long term: loans, notes, bonds, commercial paper, drawn credit lines. Operating leases do not count; finance leases only where the company puts them into a debt line. Cash is cash and cash equivalents, without restricted cash and short-term investments.
- As first filed: each row has the figures of its own filing. A later correction counts from its own day, and one of an older quarter is left out. A report that could not be read has a row with null.
- Null, never zero, when the sheet leaves it open: a line that mixes borrowings with something else, financing obligations, sold royalties, a borrowing without its amount, a company in bankruptcy whose loans are inside "liabilities subject to compromise", or notes that tell of clearly more debt than the sheet. Zero only when all lines of the sheet are something else and the notes know of no debt. Banks, lenders, brokers and insurers (industry codes 6000 to 6411) are null.
- From SEC's financial statement files; the reports of the running month are read one by one. A 6-K of the running month comes with SEC's next file. A few small foreign companies tagged a whole sheet 1,000 times too large: debt against cash stays right, the amounts do not. Loans inside "liabilities held for sale" are not counted. Checked on 50 company-days drawn before anything was looked at: debt and cash equal to the original report in all 50.

**judged.json**: `rows` of the event catcher for 10 to 23 December 2026, which read the text by rules. Another quality than events.json: never under one name with it.

**splits.json**: every split that was applied and every unclear day, with the filing and its words. For checks, the page does not need it.

**Limits**: prices are found by ticker. For 16 companies whose ticker belonged to another company before (BNY, GOLD, PARA and others) they begin with the day the ticker became theirs. Companies listed today only, so those that went bankrupt or were bought are missing and results look better than they were. Foreign companies that report on form 6-K have almost no events.
