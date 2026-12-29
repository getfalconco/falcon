# The ready workflows of the first questions

A new account is asked what interests it and how long it would keep a stock. From the two answers Falcon shows one ready
workflow (`apps/web/app/app/first/ready.ts`). This is what each of the eight did in the past.

They were written down before they were counted, and none was changed because of its result. All have the plainest form
there is: one kind of event, one trade, 5% of the portfolio each, 20 stocks at most. "Weeks" is 20 trading days, "months" 60.

| Workflow | Times it happened | Trades | Trades in the last year | Lost money | Worst trade | Average trade | Less similar companies | Against similar companies | Whole portfolio | Its largest fall |
|---|---|---|---|---|---|---|---|---|---|---|
| Buy after results, weeks | 35,511 | 551 | 254 | 308 (56%) | -43.9% | +0.4% | -0.4% | no clear difference | +7.1% | 34.0% |
| Buy after results, months | 35,511 | 180 | 97 | 98 (54%) | -82.2% | +3.1% | +2.3% | no clear difference | +25.8% | 34.7% |
| Buy when an officer buys, weeks | 2,646 | 472 | 224 | 253 (54%) | -62.2% | -0.8% | -0.9% | no clear difference | -19.8% | 35.8% |
| Buy when an officer buys, months | 2,646 | 164 | 85 | 93 (57%) | -71.2% | +0.2% | -1.3% | no clear difference | -12.6% | 32.5% |
| Buy after a buyback, weeks | 1,397 | 446 | 201 | 239 (54%) | -36.1% | +0.2% | -0.2% | no clear difference | +2.5% | 20.3% |
| Buy after a buyback, months | 1,397 | 160 | 80 | 78 (49%) | -49.2% | +1.0% | -2.3% | no clear difference | +2.5% | 21.6% |
| Short after bad news, weeks | 1,479 | 223 | 106 | 112 (50%) | -59.9% | +0.2% | +0.9% | no clear difference | -0.2% | 18.4% |
| Short after bad news, months | 1,479 | 127 | 67 | 83 (65%) | -121.8% | -2.5% | -0.7% | no clear difference | -14.9% | 30.6% |

Counted on 29 December 2026 on the data from July 1, 2024 to December 28, 2026, after costs. The Workflows page counts the
same (`first/look.ts` uses its counting), and the numbers on the page are counted anew with every new day.

## What this says

- None of the eight was clearly better or worse than buying (or shorting) similar companies on the same days. So the page
  says "no clear difference", offers them as a way to see how Falcon works, and promises nothing.
- About half of all trades lost money, with every one of them. The worst trade is always shown.
- Many more events happen than there is money for: of 35,511 results the workflow could buy after 551. Which ones is
  chance, so its result can be quite different with a few other trades.
- "Officer buys" is a purchase of at least $100,000 by an officer that was not planned long before. "Bad news" is a late
  report, wrong past figures, an impairment or a debt that is due early.
- A short can lose more than was put in. The 15% limit is looked at on closing prices, and the trade ends at the next
  open: a price that jumps goes far past it, and the worst short lost 121.8%.

## What was looked at and not taken

- Only stocks with at least $25 million traded a day: nothing clear with buying either, and one more thing to explain.
- A notice from the stock exchange as bad news too: 3,379 instead of 1,479 events, most of them small companies. Over
  60 days the shorts were clearly behind similar companies, and the worst one lost 246%.
- Bad news with a note instead of a trade: the portfolio would stay empty, and a new user would learn nothing from it.

Most companies that failed since are missing from the prices, so everything that buys looks better here than it was.
