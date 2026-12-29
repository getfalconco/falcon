# Falcon projection: the final test

Version 1 passed: from start days of January to September 2026 its 50% range held 48.2% and its 80% range 78.6% of the outcomes after 3 months, and it kept all four rules of [PLAN.md](PLAN.md). Version 2 helped by the plan's rule and takes the place of version 1, but its loss is only 0.5% lower and the whole gain comes from the smallest companies. Not known: whether 12 months work, whether it holds in other years, and the direction, for "50% chance to be above today's close" was too high in this period (44% were).

The run was made once, on 29 December 2026, for both versions together, on commit fb2e04c (`final-run.json`, with the hashes of the inputs). All numbers are in `final.json`. The plan was not changed after it, and nothing was fitted on it.

## The rules

| Rule | Version 1 | Version 2 |
|---|---|---|
| 1. 50% range between 45% and 55%, 80% range between 75% and 85% | 48.2%, 78.6%: kept | 48.1%, 78.7%: kept |
| 2. Each size group between 40% and 60%, and between 70% and 90% | 47.8% to 49.1%, 75.5% to 81.6%: kept | 47.5% to 48.6%, 75.9% to 81.5%: kept |
| 3. Loss below (a), 0.1013 | 0.0951: kept | 0.0947: kept |
| 4. Loss not above (b), 0.0956 | 0.0951: kept | 0.0947: kept |
| | **passed** | **replaces version 1** |

| Difference of the loss | | 90% interval |
|---|---|---|
| Version 1 less (a) | -0.0062 | -0.0073 to -0.0051 |
| Version 1 less (b) | -0.0005 | -0.0008 to -0.0001 |
| Version 2 less version 1 | -0.0005 | -0.0006 to -0.0004 |

90% intervals of version 1 itself: 45.5% to 50.4% in the 50% range, 76.3% to 80.6% in the 80% range, loss 0.0878 to 0.1039. Of version 2: 45.3% to 50.3%, 76.2% to 80.6%, 0.0874 to 0.1032. The intervals come from nine months that share outcomes, so they are too narrow.

(a): last close, average width of all stocks. (b): last close, the stock's own width of its last year.

## 3 months

In each cell: share inside the 50% range, share inside the 80% range, mean pinball loss.

| | rows | Version 1 | Version 2 | (a) | (b) |
|---|---|---|---|---|---|
| **All** | 175,795 | 48.2%, 78.6%, 0.0951 | 48.1%, 78.7%, 0.0947 | 48.6%, 79.3%, 0.1013 | 47.6%, 78.4%, 0.0956 |
| Today's companies only | 171,108 | 48.2%, 78.9%, 0.0938 | 48.1%, 78.9%, 0.0934 | 48.7%, 79.6%, 0.0998 | 47.5%, 78.6%, 0.0943 |
| Only those that left | 4,687 | 47.6%, 69.8%, 0.1436 | 47.5%, 69.9%, 0.1417 | 46.3%, 69.4%, 0.1569 | 48.8%, 71.1%, 0.1431 |
| *By size* | | | | | |
| Large | 36,094 | 49.1%, 81.6%, 0.0536 | 48.6%, 81.5%, 0.0538 | 62.5%, 91.2%, 0.0586 | 45.9%, 79.0%, 0.0537 |
| Mid | 40,102 | 48.0%, 80.4%, 0.0634 | 47.7%, 80.2%, 0.0637 | 54.9%, 87.7%, 0.0670 | 46.5%, 79.0%, 0.0637 |
| Small | 46,948 | 47.8%, 78.4%, 0.0818 | 47.5%, 78.3%, 0.0820 | 47.3%, 80.5%, 0.0853 | 47.2%, 78.4%, 0.0824 |
| Tiny | 52,651 | 48.0%, 75.5%, 0.1597 | 48.5%, 75.9%, 0.1575 | 35.6%, 63.7%, 0.1711 | 49.8%, 77.5%, 0.1606 |
| *By sector* | | | | | |
| Communication Services | 5,500 | 47.3%, 76.8%, 0.1003 | 47.5%, 76.9%, 0.0995 | 46.4%, 77.3%, 0.1068 | 47.0%, 76.9%, 0.1004 |
| Consumer Discretionary | 19,163 | 49.9%, 80.4%, 0.0957 | 50.1%, 80.6%, 0.0946 | 49.1%, 81.8%, 0.1017 | 49.6%, 80.2%, 0.0967 |
| Consumer Staples | 6,268 | 48.9%, 79.3%, 0.0959 | 49.5%, 79.3%, 0.0949 | 56.3%, 84.7%, 0.1027 | 47.3%, 79.0%, 0.0956 |
| Energy | 5,242 | 50.2%, 81.1%, 0.0714 | 49.8%, 81.1%, 0.0718 | 49.7%, 84.5%, 0.0745 | 47.5%, 79.2%, 0.0714 |
| Financials | 27,774 | 49.5%, 81.3%, 0.0641 | 49.7%, 81.6%, 0.0637 | 62.9%, 88.9%, 0.0710 | 49.0%, 81.2%, 0.0647 |
| Health Care | 31,800 | 47.3%, 76.1%, 0.1212 | 47.1%, 76.2%, 0.1205 | 37.5%, 70.1%, 0.1268 | 49.3%, 77.9%, 0.1228 |
| Industrials | 28,770 | 47.7%, 78.0%, 0.1035 | 47.6%, 78.0%, 0.1028 | 47.5%, 78.4%, 0.1109 | 46.8%, 77.7%, 0.1034 |
| Information Technology | 26,076 | 44.0%, 74.5%, 0.1171 | 43.5%, 74.3%, 0.1170 | 36.2%, 70.0%, 0.1232 | 42.7%, 73.7%, 0.1173 |
| Materials | 11,683 | 51.3%, 83.5%, 0.0841 | 50.4%, 83.2%, 0.0846 | 45.8%, 81.0%, 0.0874 | 48.2%, 81.0%, 0.0840 |
| Real Estate | 8,675 | 48.2%, 78.5%, 0.0577 | 48.5%, 78.8%, 0.0570 | 68.0%, 91.8%, 0.0639 | 46.4%, 77.0%, 0.0578 |
| Utilities | 4,844 | 55.8%, 86.4%, 0.0446 | 55.2%, 86.2%, 0.0447 | 76.6%, 94.0%, 0.0535 | 52.2%, 83.8%, 0.0445 |
| *By month* | | | | | |
| 2026-01 | 18,180 | 46.5%, 76.7%, 0.0897 | 46.8%, 76.9%, 0.0890 | 48.9%, 79.7%, 0.0952 | 48.5%, 79.0%, 0.0904 |
| 2026-02 | 17,944 | 51.0%, 80.2%, 0.0871 | 51.0%, 80.3%, 0.0867 | 51.2%, 81.4%, 0.0918 | 51.6%, 81.1%, 0.0880 |
| 2026-03 | 22,419 | 48.2%, 78.1%, 0.0910 | 48.2%, 78.4%, 0.0905 | 47.8%, 79.5%, 0.0956 | 48.3%, 78.2%, 0.0919 |
| 2026-04 | 18,042 | 49.4%, 80.4%, 0.0862 | 49.3%, 80.5%, 0.0859 | 49.0%, 81.1%, 0.0913 | 48.5%, 79.6%, 0.0871 |
| 2026-05 | 18,047 | 50.6%, 80.7%, 0.0837 | 50.7%, 80.8%, 0.0836 | 49.1%, 81.5%, 0.0886 | 49.2%, 79.7%, 0.0846 |
| 2026-06 | 22,572 | 52.8%, 83.1%, 0.0855 | 52.8%, 83.0%, 0.0852 | 51.8%, 81.9%, 0.0911 | 50.8%, 81.3%, 0.0863 |
| 2026-07 | 17,989 | 51.9%, 82.1%, 0.0916 | 51.6%, 82.0%, 0.0911 | 50.4%, 81.3%, 0.0973 | 50.0%, 80.8%, 0.0919 |
| 2026-08 | 22,534 | 45.2%, 76.5%, 0.1127 | 44.7%, 76.5%, 0.1121 | 46.9%, 75.1%, 0.1224 | 43.7%, 75.5%, 0.1126 |
| 2026-09 | 18,068 | 37.7%, 69.7%, 0.1278 | 37.2%, 69.1%, 0.1269 | 42.7%, 72.6%, 0.1375 | 37.6%, 70.5%, 0.1270 |

175,795 stocks and start days, 1,583 of them settled early with the last price. 256 more have no known outcome (unclear split) and are not counted. No projection: below $1 15,464, shell company 4,920, too few sessions 4,868, fund or no industry known 3,983, signed takeover 1,514, unclear split 916, not traded 580.

## What to keep in mind

- **Most of the work is done by the stock's own width.** Against (a), one width for all, the gain is 6%. Against (b), which anybody can work out from one year of closes, it is 0.5%, and in August and September version 1 was worse than (b).
- **The end of the period was bad.** Of September's start days only 37.7% and 69.7% ended inside, of January 2025's in the development period 31.6% and 60.5%. When the whole market moves, most ranges are wrong together.
- **The middle was too high.** It is the last close (in version 2 moved a little), and 44.4% ended above it: 48% to 49% of the large, mid and small companies, but only 34.8% of the tiny ones, and 29% to 35% of the start days from July to September. A page must not present 50% as a finding about a stock.
- **Version 2:** its loss was lower than version 1's in every month, but in the groups large, mid and small it was a little higher (by 0.0002 to 0.0003) and in tiny lower by 0.0022. In the development period the difference was not certain (-0.0003 to +0.00002). The plan's rule looks at all rows, so it replaces version 1; the plan has no rule for groups and none was added.
- **What version 2 knows:** trend 100%, insider buying 86%, last results 71%, valuation 66%, sales growth 54%, net cash 53%, change of margins 47% of the stock-days. Unknown counts as the middle rank. Foreign companies and those that do not report in dollars have no figures.
- **Settled in the code and not in the plan,** before version 2 was fitted: figures are those of the last report known at the close; a quarter that ended more than 200 days ago is too old; when a quarter is missing, a full year that ends on the same day is taken; what the last report does not have is unknown.
- After the run the code that reads version 2's inputs was moved from the script to `src/projection-v2.ts`, so that the weekly job can use it. The development fit made with the moved code gives the same files to the last digit. The final run was not repeated.

## The known bias, in numbers

- **Companies that left the market** are in the test. Without them version 1 holds 48.2% and 78.9% with a loss of 0.0938, with them 48.2% and 78.6% with 0.0951. For the 4,687 rows of those that left, the 80% range held only 69.8%. 59 companies whose end is not sure are missing, and so is everybody of whom there is no price.
- In the development period more had left (15,945 rows): 0.0813 without them, 0.0835 with them. The final period has fewer because it is newer: some of its companies will still leave.
- **Dividends are not counted.** Outcomes are a little too low, about half a percent in 3 months for a usual payer. That is an estimate and was not measured. It is too small to explain the 44.4%.
- Industry codes are today's, not those of the start day.

## 12 months: not tested yet

Start days from January to September 2025, 252 sessions later. That is about one independent look, so it neither passed nor failed. Version 1 held 45.5% and 75.4%, version 2 45.8% and 75.5%; its ranges were a little too narrow.

| | rows | Version 1 | Version 2 | (a) | (b) |
|---|---|---|---|---|---|
| **All** | 176,224 | 45.5%, 75.4%, 0.1916 | 45.8%, 75.5%, 0.1906 | 46.3%, 77.0%, 0.2039 | 45.5%, 75.8%, 0.1919 |
| Today's companies only | 160,603 | 45.4%, 75.5%, 0.1874 | 45.6%, 75.6%, 0.1866 | 46.2%, 77.5%, 0.1988 | 45.3%, 75.8%, 0.1878 |
| Only those that left | 15,621 | 46.8%, 74.6%, 0.2341 | 46.9%, 74.9%, 0.2318 | 46.5%, 72.3%, 0.2570 | 47.2%, 75.5%, 0.2342 |
| *By size* | | | | | |
| Large | 33,347 | 43.9%, 73.8%, 0.1103 | 44.2%, 74.0%, 0.1102 | 58.8%, 90.5%, 0.1167 | 42.9%, 73.4%, 0.1103 |
| Mid | 37,837 | 46.6%, 77.4%, 0.1277 | 46.6%, 77.3%, 0.1276 | 54.5%, 85.4%, 0.1338 | 45.9%, 77.0%, 0.1285 |
| Small | 48,612 | 46.0%, 76.9%, 0.1621 | 46.2%, 76.9%, 0.1624 | 45.7%, 78.4%, 0.1692 | 45.7%, 77.3%, 0.1627 |
| Tiny | 56,428 | 45.4%, 73.7%, 0.3078 | 45.7%, 73.9%, 0.3047 | 33.8%, 62.3%, 0.3323 | 46.6%, 75.1%, 0.3079 |

## More years of prices

A free price check of 29 December 2026; nothing was bought. The data we use begins in July 2024. Before that there are only the bars of single exchanges, from May 2018 to June 2024: Nasdaq $21.29, NYSE $15.49, NYSE American $11.70, **together $48.48**. By year, and what would have to be checked first: [DEVELOPMENT.md](DEVELOPMENT.md). It would give about six more years, with 2020 and 2022 in them, and a real test of 12 months.
