# After events like this one

What the event panel and the company page say about past events of the same kind (`apps/web/app/app/after`), checked on
the data of December 28, 2026: 626 trading days since July 1, 2024. Only counts and percentages are here, no prices and
no companies.

## What is counted

One workflow with one event, one size and one purchase ("Buy", 5% each, 5, 20 or 60 trading days, no loss limit), by the
counting of the Workflows page (`workflows/evidence.ts`). So a portfolio has room for 20 stocks and not every event is a
case. "A similar size" is the size of the Workflows page: under $25 million of shares traded a day, or more. With fewer
than 30 cases for 5, 20 or 60 days all sizes are counted for all three.

Each case is its result after costs, less the middle one of its similar companies: same sector and size, same days. The
page's own "against similar companies" takes their average. For a middle case that would be wrong: a few companies rise by
a multiple, so most are behind the average of their group. Companies drawn at random were 0.1 to 3.2 points behind the
average, and about 0 against the middle one.

"Ahead" needs the middle case to be above zero after costs in 99% of 2,000 draws, "behind" to be below zero also with its
costs added back. Whole weeks are drawn, as many in a row as a case is held, and never single cases. With cases from fewer
than 10 weeks nothing is clear. The seed is fixed.

## Is "no clear difference" honest?

At the moments of real events companies of the same sector and size were drawn at random, 50 or 100 times for each of 9
kinds and both sizes. Nothing had happened to them, so every "ahead" or "behind" is a mistake.

| Trading days | Draws | Called clear by mistake |
|---|---|---|
| 5 | 1,500 | 10 (0.7%) |
| 20 | 1,500 | 14 (0.9%) |
| 60 | 1,500 | 42 (2.8%) |

1% was the aim. For 60 days it is more, because 626 days hold only about ten periods of 60 days. A clear difference after
60 days is the weakest of the three.

## All twelve kinds against the Workflows page

Each workflow was built by hand and sent to the page's own route, `POST /workflows/run`. Next to it stands what
`GET /events/after` said. The middle case and the range were also worked out by hand from the prices, with a search of its
own for the similar companies. A cell with two numbers has "after events like this" first (for the average: worked out by
hand) and the check second. More trades than cases: those trades had no similar company to compare with.

| Kind | Size | Days | Events / page | Cases / trades on the page | Average against similar, by hand / page | Middle case / by hand | Half of them between | Verdict | |
|---|---|---|---|---|---|---|---|---|---|
| Results | small | 5 | 18637 / 18637 | 1837 / 1918 | -1.1% / -1.1% | -1.6% / -1.6% | -6.8% to 3.6% | no clear difference | same |
| Results | small | 20 | 18637 / 18637 | 510 / 532 | -1.4% / -1.4% | -1.2% / -1.2% | -9.0% to 5.3% | no clear difference | same |
| Results | small | 60 | 18637 / 18637 | 171 / 177 | -4.5% / -4.5% | -2.9% / -2.9% | -17.7% to 10.3% | no clear difference | same |
| Results | mid | 5 | 13209 / 13209 | 2008 / 2027 | -0.8% / -0.8% | -0.8% / -0.8% | -4.3% to 3.2% | no clear difference | same |
| Results | mid | 20 | 13209 / 13209 | 536 / 542 | -1.3% / -1.3% | -0.8% / -0.8% | -6.8% to 4.1% | no clear difference | same |
| Results | mid | 60 | 13209 / 13209 | 176 / 179 | 0.4% / 0.4% | 1.0% / 1.0% | -12.4% to 13.3% | no clear difference | same |
| Buyback | small | 5 | 658 / 658 | 465 / 474 | -0.4% / -0.4% | -0.7% / -0.7% | -4.2% to 3.2% | no clear difference | same |
| Buyback | small | 20 | 658 / 658 | 331 / 334 | 0.3% / 0.3% | -0.1% / -0.1% | -4.5% to 4.4% | no clear difference | same |
| Buyback | small | 60 | 658 / 658 | 157 / 157 | 0.4% / 0.4% | 0.2% / 0.2% | -6.3% to 10.2% | no clear difference | same |
| Buyback | mid | 5 | 618 / 618 | 600 / 602 | 0.3% / 0.3% | -0.1% / -0.1% | -3.2% to 3.7% | no clear difference | same |
| Buyback | mid | 20 | 618 / 618 | 363 / 363 | -0.2% / -0.1% | -0.1% / -0.1% | -5.3% to 4.9% | no clear difference | same |
| Buyback | mid | 60 | 618 / 618 | 160 / 160 | -0.9% / -0.9% | -2.1% / -2.1% | -8.1% to 8.5% | no clear difference | same |
| Directors or officers | small | 5 | 10090 / 10090 | 2156 / 2182 | -2.1% / -2.1% | -1.7% / -1.7% | -4.9% to 1.8% | no clear difference | same |
| Directors or officers | small | 20 | 10090 / 10090 | 538 / 543 | -1.5% / -1.5% | -1.5% / -1.5% | -8.0% to 5.9% | no clear difference | same |
| Directors or officers | small | 60 | 10090 / 10090 | 178 / 179 | -1.1% / -1.1% | 0.2% / 0.2% | -13.9% to 13.1% | no clear difference | same |
| Directors or officers | mid | 5 | 7245 / 7245 | 2221 / 2223 | -0.8% / -0.8% | -0.8% / -0.8% | -3.5% to 2.1% | behind | same |
| Directors or officers | mid | 20 | 7245 / 7245 | 560 / 560 | -1.4% / -1.4% | -1.2% / -1.2% | -6.0% to 4.9% | no clear difference | same |
| Directors or officers | mid | 60 | 7245 / 7245 | 180 / 180 | -1.7% / -1.7% | -2.3% / -2.3% | -10.6% to 9.7% | no clear difference | same |
| Prospectus | small | 5 | 3531 / 3531 | 977 / 983 | -2.3% / -2.3% | -2.3% / -2.3% | -8.1% to 2.6% | behind | same |
| Prospectus | small | 20 | 3531 / 3531 | 492 / 496 | -3.6% / -3.6% | -3.4% / -3.4% | -14.3% to 6.0% | behind | same |
| Prospectus | small | 60 | 3531 / 3531 | 175 / 175 | -3.6% / -3.6% | -3.6% / -3.6% | -22.3% to 11.7% | no clear difference | same |
| Prospectus | mid | 5 | 2519 / 2519 | 1295 / 1295 | -0.7% / -0.7% | -0.6% / -0.6% | -3.1% to 1.7% | no clear difference | same |
| Prospectus | mid | 20 | 2519 / 2519 | 524 / 524 | -0.3% / -0.3% | -0.5% / -0.5% | -6.0% to 3.8% | no clear difference | same |
| Prospectus | mid | 60 | 2519 / 2519 | 174 / 174 | 0.0% / 0.0% | 0.1% / 0.1% | -9.6% to 11.9% | no clear difference | same |
| End of an agreement | small | 5 | 850 / 850 | 379 / 389 | -2.6% / -2.6% | -2.6% / -2.6% | -7.8% to 1.9% | behind | same |
| End of an agreement | small | 20 | 850 / 850 | 352 / 362 | -1.7% / -1.7% | -2.3% / -2.3% | -12.5% to 7.4% | no clear difference | same |
| End of an agreement | small | 60 | 850 / 850 | 159 / 164 | -7.5% / -7.5% | -3.5% / -3.5% | -22.2% to 9.9% | no clear difference | same |
| End of an agreement | mid | 5 | 470 / 470 | 455 / 461 | -1.3% / -1.3% | -1.0% / -1.0% | -3.7% to 1.6% | no clear difference | same |
| End of an agreement | mid | 20 | 470 / 470 | 405 / 411 | -0.7% / -0.7% | -0.8% / -0.8% | -6.4% to 5.2% | no clear difference | same |
| End of an agreement | mid | 60 | 470 / 470 | 161 / 166 | -2.7% / -2.7% | -2.1% / -2.1% | -11.6% to 9.6% | no clear difference | same |
| Listing notice or change | small | 5 | 1615 / 1615 | 132 / 133 | -4.5% / -4.5% | -4.1% / -4.1% | -8.5% to 0.1% | behind | same |
| Listing notice or change | small | 20 | 1615 / 1615 | 122 / 123 | -6.1% / -6.1% | -4.7% / -4.7% | -19.5% to 3.7% | behind | same |
| Listing notice or change | small | 60 | 1615 / 1615 | 96 / 97 | -6.9% / -6.9% | -9.3% / -9.3% | -32.3% to 6.4% | behind | same |
| Listing notice or change | mid | 5 | 58 / 58 | 52 / 52 | -2.3% / -2.3% | -1.1% / -1.1% | -6.5% to 1.6% | no clear difference | same |
| Listing notice or change | mid | 20 | 58 / 58 | 50 / 50 | -6.0% / -5.9% | -3.6% / -3.6% | -14.5% to 2.2% | no clear difference | same |
| Listing notice or change | mid | 60 | 58 / 58 | 44 / 44 | -6.1% / -6.1% | -4.7% / -4.7% | -19.4% to 2.4% | no clear difference | same |
| Write-down | all | 5 | 117 / 117 | 85 / 85 | -0.8% / -0.8% | -1.3% / -1.3% | -3.9% to 1.2% | no clear difference | same |
| Write-down | all | 20 | 117 / 117 | 80 / 80 | -0.6% / -0.6% | -0.9% / -0.9% | -5.9% to 4.1% | no clear difference | same |
| Write-down | all | 60 | 117 / 117 | 72 / 72 | -1.2% / -1.2% | -2.8% / -2.8% | -11.1% to 9.8% | no clear difference | same |
| Write-down | mid | 5 | 57 / 57 | 55 / 55 | -0.3% / -0.3% | -0.9% / -0.9% | -3.3% to 2.2% | no clear difference | same |
| Write-down | mid | 20 | 57 / 57 | 53 / 53 | -0.3% / -0.3% | -0.6% / -0.6% | -5.8% to 4.7% | no clear difference | same |
| Write-down | mid | 60 | 57 / 57 | 50 / 50 | 2.8% / 2.8% | -1.3% / -1.3% | -8.1% to 11.2% | no clear difference | same |
| Debt due early or larger | all | 5 | 111 / 111 | 41 / 41 | -3.0% / -3.0% | -1.4% / -1.4% | -4.9% to 1.9% | no clear difference | same |
| Debt due early or larger | all | 20 | 111 / 111 | 38 / 38 | -3.2% / -3.2% | -0.7% / -0.7% | -6.8% to 3.1% | no clear difference | same |
| Debt due early or larger | all | 60 | 111 / 111 | 36 / 36 | 4.9% / 4.9% | 2.8% / 2.8% | -8.2% to 20.2% | no clear difference | same |
| Past figures withdrawn | small | 5 | 139 / 139 | 55 / 55 | -4.4% / -4.4% | -3.7% / -3.7% | -7.9% to 0.5% | no clear difference | same |
| Past figures withdrawn | small | 20 | 139 / 139 | 55 / 55 | -6.6% / -6.6% | -5.1% / -5.1% | -19.1% to 4.7% | no clear difference | same |
| Past figures withdrawn | small | 60 | 139 / 139 | 49 / 49 | -4.8% / -4.8% | -2.5% / -2.5% | -30.8% to 8.6% | no clear difference | same |
| Past figures withdrawn | all | 5 | 174 / 174 | 68 / 68 | -3.4% / -3.4% | -3.5% / -3.5% | -7.2% to 1.7% | no clear difference | same |
| Past figures withdrawn | all | 20 | 174 / 174 | 68 / 68 | -5.5% / -5.5% | -4.6% / -4.6% | -13.0% to 5.0% | no clear difference | same |
| Past figures withdrawn | all | 60 | 174 / 174 | 61 / 61 | -2.4% / -2.4% | -1.3% / -1.3% | -27.3% to 15.9% | no clear difference | same |
| Late report | small | 5 | 875 / 875 | 209 / 210 | -3.8% / -3.8% | -3.8% / -3.8% | -9.3% to 1.6% | behind | same |
| Late report | small | 20 | 875 / 875 | 190 / 191 | -9.4% / -9.4% | -8.4% / -8.4% | -20.1% to 3.1% | behind | same |
| Late report | small | 60 | 875 / 875 | 119 / 119 | -11.8% / -11.8% | -10.0% / -10.0% | -30.2% to 8.3% | behind | same |
| Late report | mid | 5 | 49 / 49 | 48 / 48 | -1.8% / -1.8% | -1.5% / -1.5% | -9.2% to 3.3% | no clear difference | same |
| Late report | mid | 20 | 49 / 49 | 47 / 47 | -6.2% / -6.2% | -6.0% / -6.0% | -19.6% to 5.8% | no clear difference | same |
| Late report | mid | 60 | 49 / 49 | 42 / 42 | -10.6% / -10.6% | -10.9% / -10.9% | -32.2% to 4.2% | no clear difference | same |
| Insiders bought | small | 5 | 13016 / 13016 | 1790 / 1904 | -1.2% / -1.2% | -1.6% / -1.6% | -4.4% to 1.6% | no clear difference | same |
| Insiders bought | small | 20 | 13016 / 13016 | 501 / 528 | 0.3% / 0.3% | -1.2% / -1.2% | -6.3% to 5.0% | no clear difference | same |
| Insiders bought | small | 60 | 13016 / 13016 | 161 / 177 | 2.2% / 2.2% | -1.8% / -1.8% | -10.1% to 7.9% | no clear difference | same |
| Insiders bought | mid | 5 | 4460 / 4460 | 1663 / 1681 | -0.1% / -0.1% | -0.4% / -0.4% | -3.0% to 2.6% | no clear difference | same |
| Insiders bought | mid | 20 | 4460 / 4460 | 534 / 537 | -0.4% / -0.4% | 0.0% / -0.0% | -5.6% to 4.8% | no clear difference | same |
| Insiders bought | mid | 60 | 4460 / 4460 | 179 / 180 | 2.6% / 2.6% | 2.1% / 2.1% | -12.0% to 13.7% | no clear difference | same |
| Insiders sold | small | 5 | 25654 / 25654 | 2190 / 2196 | -1.1% / -1.1% | -1.2% / -1.2% | -4.5% to 2.0% | no clear difference | same |
| Insiders sold | small | 20 | 25654 / 25654 | 545 / 547 | 0.2% / 0.2% | -0.8% / -0.8% | -7.1% to 6.7% | no clear difference | same |
| Insiders sold | small | 60 | 25654 / 25654 | 176 / 177 | -0.7% / -0.7% | -1.6% / -1.6% | -14.4% to 13.3% | no clear difference | same |
| Insiders sold | mid | 5 | 48634 / 48634 | 2239 / 2240 | -0.5% / -0.5% | -0.5% / -0.5% | -3.2% to 2.3% | no clear difference | same |
| Insiders sold | mid | 20 | 48634 / 48634 | 560 / 560 | -0.4% / -0.4% | -1.3% / -1.3% | -6.8% to 6.0% | no clear difference | same |
| Insiders sold | mid | 60 | 48634 / 48634 | 180 / 180 | 0.8% / 0.8% | -2.1% / -2.1% | -14.0% to 12.6% | no clear difference | same |

All 69 are the same: equal counts, and shares within 0.05 points, for both sides round them.

## Left out, and why

- Early results, operating numbers and other filings with item 2.02: most older ones cannot be told apart from results.
- Corrections (8-K/A) and foreign companies (6-K): the long history has neither.
- Types that Falcon found by words and not by the form or item number: the long history only knows those.
- All other types: Falcon reads them only since December 2026.

## To know when reading it

- Most companies that failed since July 2024 are missing in the data, so results look better than they were.
- About 70 results are looked at here. A few would be clear by chance alone.
- Often several filings of one company belong to one story. They are separate cases when there was room for both.
