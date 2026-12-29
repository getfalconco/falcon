# Falcon projection: the development period

Start days from 6 January to 29 September 2025, by the rules of [PLAN.md](PLAN.md). The final period has not been opened. These are results on the period on which the free things were chosen, so they say little about how good version 1 is. All numbers: `development.json`.

## What was decided

| | taken | why |
|---|---|---|
| Own width | mean size of the moves, half of the weight on recent ones that halve every 21 sessions, half on the whole year | lowest loss of the 54 cases (0.08313; the best with mean squares 0.08398) |
| Pull | as much weight for the group as for 30 moves | the same |
| Shape of the tails | one for all | one per size: 0.08315, not lower |
| Middle | **the last close** | the formula's loss was lower by 0.0004, but the 90% interval of the difference runs from -0.0015 to +0.0007: just as good, not better |

H = 21 and N = 30 are at the edge of what was tried. The six best cases differ by 0.0001, so nothing more was tried.

With the last close as the middle, "the chance that it is above today's close" is 50% for every stock. That is what the test allows to say.

## Results

177,284 stocks and start days, 2,002 of them settled early with the last price. 307 more have no known outcome (unclear split). The shape for each month comes from the other eight.

| | rows | Version 1: 50% range, 80% range, loss | (a) last close, average width | (b) last close, own width |
|---|---|---|---|---|
| All | 177,284 | 50.0%, 79.7%, **0.08351** | 49.8%, 79.5%, 0.08901 | 50.0%, 79.7%, 0.08456 |
| Large | 33,389 | 49.3%, 80.6%, 0.04749 | 65.4%, 92.3%, 0.05289 | 48.2%, 80.0%, 0.04765 |
| Mid | 37,837 | 48.4%, 79.3%, 0.05993 | 55.8%, 87.1%, 0.06353 | 47.5%, 78.7%, 0.06027 |
| Small | 48,787 | 49.4%, 79.3%, 0.07830 | 48.5%, 79.6%, 0.08245 | 49.1%, 79.2%, 0.07879 |
| Tiny | 57,271 | 52.0%, 79.7%, 0.12453 | 37.9%, 67.0%, 0.13248 | 53.4%, 80.5%, 0.12704 |
| Today's companies only | 161,339 | 50.0%, 80.0%, 0.08132 | 50.0%, 80.0%, 0.08662 | 50.0%, 79.9%, 0.08233 |

- Against (a) the loss is lower by 0.0055 (90% interval 0.0049 to 0.0060), against (b) by 0.0010 (0.0010 to 0.0011). The second is small: about 1%.
- That the share over all rows is near 50% and 80% is made so by the shape. By month it is not: of January's start days, before the fall of April 2025, only 31.6% and 60.5% ended inside. One such month in the final period can move the result a lot. The 90% intervals are 46.0% to 53.5% and 75.7% to 82.9%.
- By sector the 50% range held between 44.2% (Materials) and 60.5% (Utilities).

## No projection

Of the stocks and days with a price: below $1 15,628, too few sessions 6,155, fund or no industry known 5,113, shell company 3,007, unclear split 1,136, signed takeover 1,057, not traded 401. The takeover rule reads only the price: of the 126 companies it found, 110 have left the market since (of all projected ones 602 of 5,126).

## Version 2

Fitted with version 1 as it is above. `development-v2.json` has all numbers.

| Feature | known for | weight |
|---|---|---|
| Trend of the last year without the last month | 100% | 0.168 |
| Net cash | 50% | 0.091 |
| Sales growth | 51% | 0.079 |
| Valuation | 62% | 0.058 |
| Change of margins | 45% | -0.019 |
| Insider buying | 86% | 0.018 |
| Reaction to the last results | 66% | 0.012 |

- A weight is how many widths the middle moves from the lowest to the highest stock of a day. Penalty 0.03, the best of seven: the losses lie between 0.08336 and 0.08347.
- **Loss 0.08336 against 0.08351 of version 1:** lower by 0.00015, 90% interval from -0.00031 to +0.00002. It holds 50.0% and 79.8%. It was better in six months and worse in three (April to June).
- **Why figures are unknown** (27 May 2025, 4,513 stocks): 768 foreign companies are left out, 412 are not in the file of figures, for 613 the number of shares is not known, and banks and insurers (448) have no sales or debt by rule. 403 of the 412 left the market later, so version 2 knows less about those that left than about those that stayed.

## More years of prices (dry run of 29 December 2026, nothing bought)

Daily bars of all symbols, so companies that failed are in them. Databento's free price check, in dollars:

| Year | EQUS.SUMMARY (what we use) | Nasdaq XNAS.ITCH | NYSE XNYS.PILLAR | NYSE American XASE.PILLAR |
|---|---|---|---|---|
| 2018 from May | none | 1.92 | 1.10 | 0.84 |
| 2019 | none | 2.96 | 1.65 | 1.54 |
| 2020 | none | 3.17 | 2.60 | 1.78 |
| 2021 | none | 3.76 | 2.99 | 2.03 |
| 2022 | none | 3.93 | 2.97 | 2.29 |
| 2023 | none | 3.72 | 2.79 | 2.15 |
| 2024 to June | none | 1.83 | 1.39 | 1.07 |
| **May 2018 to June 2024** | | **21.29** | **15.49** | **11.70** |

What we use begins in July 2024 and there is nothing earlier in it. Before that only the single exchanges are there, from May 2018. All three cost $48.48. Their bars hold the trades of that one exchange, so the last price is not always the official close and the volume is not the whole one; before use they would have to be compared with what we have for the same days. EQUS.MINI, a part of all exchanges, starts in March 2023 ($2.69 for 2023, $3.53 for all of 2024). Splits before July 2024 would have to be found and checked anew.
