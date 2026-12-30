# Company financials from SEC filings

Twelve figures a company (and, since 29 December 2026 and not part of the checks below, `impairment` for the forecast), by quarter and by year: revenue, gross profit, operating income, net income, earnings per
share (diluted), cash from operations, capital spending, free cash flow, cash, debt, equity, shares outstanding. Each
as it was first filed, with the filing's time and address. Free data; no price is in it.

- `packages/data-jobs/src/financials.ts` reads SEC's files, picks the lines and writes `financials.bin` (laid out in `PACK.md`).
- `apps/web/lib/falcon/financials.ts` is the only reader for the site.
- Here: `draw.ts` drew the companies for the check, `check.mts` compares, `verdicts-*.json` holds what was decided by eye.
  `debt.mts` draws and reads for the check of debt alone.

## Where it comes from

SEC's quarterly financial statement files from 2021 on, the monthly ones for the quarter that has none yet, and for
the reports of the running month SEC's list of one company's figures. A report also tells older periods, so there are
years from 2018 and quarters from 2020. Of 981 companies looked at, 802 have five years or more of net income; the others have fewer. For those told before 2021 the first row is the first one in these files, not
the first one ever filed.

Shares are from the cover, of the day named there, else from the balance sheet, of its day, when that is within 10% of the last cover.

## Rules

- **As first filed.** A later filing that tells a period differently makes a new row. Rounding is no difference.
- **What was known on a day** is asked with `known(rows, figure, months, moment)`: only filings SEC accepted before that moment.
- **Quarters that were not filed alone.** The fourth quarter is the year less nine months; cash flows are filed for the
  year so far, so their second and third quarter are worked out too. Only when both sides come from one company, one
  currency and tags of one meaning, and no older period was told anew in between. Marked `worked`, known from the later
  filing on. Never for earnings per share, and never for shares.
- **Free cash flow** is cash from operations less capital spending, only when both are known.
- **Periods** end on the nearest month's end, as in SEC's files: a year of 52 or 53 weeks and one that ends on
  31 December look the same. After a change of the fiscal year the odd months in between have no yearly row.
- **Banks, brokers and insurers** (industry codes 6000 to 6411) have no revenue, gross profit, operating income, cash or
  debt; **funds** no revenue, gross profit or operating income. Left unknown, nothing similar is taken.
- **What a fund is** (`isFund`, the one place; pages take `kind` from the file): industry code 6726; the words of a fund in its
  statements (net investment income and the like) when its code is 6221, commodity trusts, or it has none, lending funds; with
  any other code only when its balance sheet is one of net assets too. See "Funds, mended".
- **Foreign companies** on forms 20-F and 40-F have yearly rows only, in the currency of their report. A second currency
  for the reader's convenience is left out. Their price in the US can be of a paper that stands for several shares.
- **Several classes of shares:** unknown, for the cover can mean one of them only.
- **A filing a thousand times too large** against two others of the same company is left out.
- **Splits.** Figures stay as filed. `inSharesOf(row, day, company)` brings earnings per share and share counts to the
  shares of another day with the splits of the pack; null when a split in between is not known. See "Splits, mended".

## Which line is taken

In this order; the first one on the statement counts. "Alone": only when no other line of its kind is there, for then it
is one part of several.

| Figure | Tags, in order | Why |
| --- | --- | --- |
| Revenue | a line whose words are "total revenues" or "total sales"; `Revenues`, `Revenue`; alone: `RevenueFromContractWithCustomerExcludingAssessedTax`, the same including tax, `RevenueFromContractsWithCustomers`, `SalesRevenueNet`, `RegulatedAndUnregulatedOperatingRevenue`, `RealEstateRevenueNet`, `HealthCareOrganizationRevenue`, `RevenueNotFromContractWithCustomer`, `OperatingLeaseLeaseIncome`, `RevenueMineralSales`, `OilAndGasRevenue` | Many companies show customers, rents and hedges apart: only the total is the revenue. Not a total that also holds other income |
| Gross profit | `GrossProfit` | Never worked out: companies differ in what they put into the cost of sales |
| Operating income | `OperatingIncomeLoss`, `ProfitLossFromOperatingActivities`; else an own line called operating income | Where a company shows none, there is none |
| Net income | `NetIncomeLoss`, `ProfitLossAttributableToOwnersOfParent`; else `ProfitLoss`, less the part of others in its subsidiaries when there is one; else `NetIncomeLossAvailableToCommonStockholdersBasic` without preferred dividends | What belongs to the company's own shareholders, before preferred dividends |
| Earnings per share | `EarningsPerShareDiluted`, `EarningsPerShareBasicAndDiluted`, the two of the international rules; `EarningsPerShareBasic` when its words say "diluted"; of continuing operations only where there are no others | Not when the words are "net investment income": some funds put that under this tag |
| Cash from operations | `NetCashProvidedByUsedInOperatingActivities`, `CashFlowsFromUsedInOperatingActivities`; of continuing operations only where there are no others | |
| Capital spending | `PaymentsToAcquirePropertyPlantAndEquipment`, `PaymentsToAcquireProductiveAssets`, the one of the international rules; alone: seven others and own lines for property or equipment | Property, equipment and similar long-lived things, as the company's own line has it: at some it holds software or other assets too. Unknown when a second line of that kind has over 2% of the first. Not a line for software alone, companies or oil fields bought, or things to be leased out |
| Cash, debt | the whole balance sheet, by `amounts` in `balance.ts` | One way of counting on the whole site. PACK.md has its rules |
| Equity | `StockholdersEquity`, `EquityAttributableToOwnersOfParent`, `PartnersCapital`, `MembersEquity`, `AssetsNet`; else the total, less the part of others when there is one | Of the company's own shareholders, like net income |
| Shares | the cover (`EntityCommonStockSharesOutstanding`), `CommonStockSharesOutstanding` | |

The full lists are `TAGS` in `financials.ts`.

## The check

Sixty companies with a fixed seed: 20 large, 20 small, 10 banks and insurers, 10 foreign. Four such draws were committed
before any figure of theirs was looked at (`draw-1.json` to `draw-4.json`). For each company every figure of the last yearly and the last
quarterly report: 110 reports a draw, for foreign companies have yearly ones only. `check.mts` is a second reader that takes none
of the first one's rules: it reads the pages of the filing on sec.gov and finds a line by its words, never by its tag. Everything
on which the two did not agree was looked at by eye in the filing, and what was decided is in `verdicts-1.json` to
`verdicts-4.json` with the reason. Where the two agreed nobody looked.

"Unknown" is a figure the filing has and the file does not. "Not there" is one the filing does not have, or one left out by
rule (banks, insurers, funds).

The tables below are from the file of 28 December 2026, before the rules for debt were mended (see "Debt, mended"). The test of
the projection ran on that file too, not on the one after it.

### The unbiased table: the first run of draw 4

Draws 1 to 3 were used to mend the rules. Draw 4 has none of their companies, was committed after the last rule was mended, and
no rule, no line of `check.mts` and no figure was changed after it. This is the table to go by.

| Figure | Right | Wrong | Unknown | Not there | Right of those shown |
| --- | --- | --- | --- | --- | --- |
| Revenue | 82 | 0 | 1 | 27 | 100.0% |
| Gross profit | 50 | 0 | 0 | 60 | 100.0% |
| Operating income | 80 | 0 | 4 | 26 | 100.0% |
| Net income | 107 | 0 | 3 | 0 | 100.0% |
| Earnings per share | 104 | 0 | 1 | 5 | 100.0% |
| Cash from operations | 105 | 0 | 3 | 2 | 100.0% |
| Capital spending | 91 | 0 | 6 | 13 | 100.0% |
| Free cash flow | 89 | 0 | 6 | 15 | 100.0% |
| Cash | 84 | 0 | 0 | 26 | 100.0% |
| Debt | 80 | 1 | 8 | 21 | 98.8% |
| Equity | 110 | 0 | 0 | 0 | 100.0% |
| Shares | 89 | 0 | 2 | 19 | 100.0% |

In all 1,071 right, 1 wrong and 34 unknown. No figure is below 97%, so none is held back; `HIDDEN` in `financials.ts` is
where one would be named.

- **Wrong:** debt of ANL's year. The sheet has 24,582 thousand of "Interest-bearing bank borrowings", the file says 0. Right since the mending.
- **Capital spending is the company's own line, and that is its meaning here.** At 7 of the 91 the words also name
  software or other assets: CRWV, HSY and TTGT (both reports each) and VIV. The numbers are those of the filing, so they
  count as right, as in the draws before. Who wants property and equipment alone has 84 of 91, 92.3%, and 82 of 89, 92.1%, for free cash flow.
- LIQT's cash is the only cash line of its sheet, and its words say that restricted cash is in it.
- A draw is small. With none wrong of 50 to 110, up to about 6% to 3% can still be wrong in all the companies.

### Draws 1 to 3, after the rules were mended on them

Right / wrong / unknown / not there:

| Figure | Draw 1 | Draw 2 | Draw 3 | Right of those shown |
| --- | --- | --- | --- | --- |
| Revenue | 75 / 0 / 1 / 34 | 77 / 0 / 4 / 29 | 76 / 0 / 1 / 33 | 228 of 228, 100.0% |
| Gross profit | 31 / 0 / 0 / 79 | 49 / 0 / 0 / 61 | 42 / 0 / 0 / 68 | 122 of 122, 100.0% |
| Operating income | 78 / 0 / 1 / 31 | 76 / 0 / 0 / 34 | 78 / 0 / 3 / 29 | 232 of 232, 100.0% |
| Net income | 109 / 0 / 1 / 0 | 108 / 1 / 1 / 0 | 107 / 0 / 1 / 2 | 324 of 325, 99.7% |
| Earnings per share | 97 / 0 / 6 / 7 | 104 / 0 / 2 / 4 | 100 / 0 / 4 / 6 | 301 of 301, 100.0% |
| Cash from operations | 107 / 0 / 2 / 1 | 108 / 0 / 2 / 0 | 107 / 0 / 1 / 2 | 322 of 322, 100.0% |
| Capital spending | 87 / 0 / 4 / 19 | 90 / 0 / 6 / 14 | 87 / 0 / 5 / 18 | 264 of 264, 100.0% |
| Free cash flow | 85 / 0 / 5 / 20 | 90 / 0 / 6 / 14 | 87 / 0 / 5 / 18 | 262 of 262, 100.0% |
| Cash | 86 / 0 / 1 / 23 | 83 / 0 / 1 / 26 | 86 / 0 / 2 / 22 | 255 of 255, 100.0% |
| Debt | 80 / 1 / 8 / 21 | 81 / 0 / 8 / 21 | 80 / 1 / 7 / 22 | 241 of 243, 99.2% |
| Equity | 109 / 0 / 1 / 0 | 110 / 0 / 0 / 0 | 107 / 0 / 1 / 2 | 326 of 326, 100.0% |
| Shares | 93 / 0 / 1 / 16 | 98 / 0 / 3 / 9 | 86 / 0 / 4 / 20 | 277 of 277, 100.0% |

This table flatters the rules that were mended on the draw itself. What was found:

- Draw 1, first run: cash from operations of ECOR's quarter, and with it free cash flow (SEC's monthly files repeat a figure
  rounded, and the last one was taken; now the first). Earnings per share of the fund MSIF (net investment income per share
  under the same tag; now unknown). Draws 2 and 3 had no such miss.
- Draw 2, first run: equity of CVE, 31,606 instead of 31,622 million (the part of others taken off a total that did not hold
  it). Draw 3 had no such miss.
- Draw 3, first run: shares of PCG's quarter. The number was on the balance sheet, but it counts without the shares a trust holds and
  the covers before it count with them: 18% less from one report to the next. Without a cover the balance sheet now only
  counts when it is within 10% of the last cover. Draw 4 had no such miss. It costs some right ones: VMRK, whose shares
  doubled, is unknown until its cover is there.
- Debt of SBS and of ATXG was wrong in this file and is right since the mending. Still wrong: net income of SDOT's quarter, 3,003 instead of 3,002
  thousand, for the filing's own statements differ.

### Debt, mended

The rules are in `balance.ts`, and the workflow pack uses them as well. What changed:

- "Interest-bearing loans and borrowings" are borrowings, no longer interest. "Interest-bearing liabilities" too when tagged as
  borrowings, else unknown, for at some they hold leases.
- "PPP" is a loan of the Paycheck Protection Program only when the words say loan or name the program. A public-private
  partnership is none; "PPP" alone is unknown.
- What is owed to related parties: SEC's files tell the sum and some of the parties by name beside it. When the names make the
  sum, the sum counts. When not, the amount that makes the sheet's own total counts, and without one the line is unknown.
- Debts that were left out: money lent against receivables, "Related party note", "Recourse", an own tag of debt under words
  like "Long-term obligations". A total above its parts now counts once.
- Unknown instead of zero or too little: borrowings in one sum with derivatives, "Financial obligations", "Liabilities for sales of
  future royalties", "Other financial liabilities" of over 5% of the assets where nothing else is borrowed, and a debt line without an
  amount when the rest of the sheet does not make its total.

Before and after, over all 35,593 reports of the last two years (cash did not change in any):

| Debt | Reports |
| --- | --- |
| The same | 35,201 |
| Unknown, now a number | 95 |
| Zero, now a number | 47 |
| Zero, now unknown | 100 |
| Another number | 116 (87 higher, 29 lower) |
| A number, now unknown | 34 |

The 392 are of 133 companies. The lines behind the change were looked at for every company, and 16 of the 41 where only the
parties changed the number were drawn and read on SEC's pages: all 16 right. No number that was right is known to have become wrong. Some
became unknown because of a line that says too little: a zero of TWG that may have been right, and LGVN's (778 thousand of
sold income). In the newest sheet of 4,582 companies that are no lenders zero went from 1,228 to 1,189, unknown from 439 to 458.

The look also showed that `check.mts` had let three of the drawn companies through: its words do not know "Accounts receivable
financing" (VST), nor Charter's "Equipment installment plan financing facility", and it does not read the
part of the page where PCAR has the debt of its lending business. VST and CHTR now have these lines in, PCAR is unknown and no longer zero.
So the debt of draws 1 to 3 was right in 236 of 243, 97.1%, not in 241 as the table says. In draw 4 LGVN's zero had counted as
right too.

**An unseen check of debt alone.** Forty more companies by eight kinds of words on the newest sheet, five of each (four with
"interest-bearing", for no more were left, and six with sold income), none from the earlier draws and none of the 133. Drawn and committed before a figure was looked at
(`draw-debt.json`), and every sheet read by eye, not only where two readers differ (`verdicts-debt.json`): **30 right, 0 wrong, 10
unknown.** The unknown ones: sold income (EDIT, BCRX, PTCT), financing under a word that does not say what it is (VFS, VSTM, LFWD,
ARTW, CPAY), a part of long-term debt inside other liabilities (TSM), deposits (CASS). With none wrong of 30, up to about 10% can still be
wrong. The rules that were mended do not touch these forty, so this measures the debt as a whole and not the mending. Two of them (POM, LEGN)
are half-year reports, which only the workflow pack has.

```bash
node --import tsx research/financials/debt.mts read <financials.bin> research/financials/draw-debt.json <pages>
```

### Funds, mended (30 December 2026)

Until then the words alone made a fund, and insurers use them as well. 99 of 5,528 companies stood as funds and are none: 83
banks, brokers and insurers and 16 others. Of the 239 listed companies with these words, the industry code and the balance sheet
part them without a rest: all 86 with code 6221 and 48 of 49 without a code end their balance sheet with net assets, and so
do 4 trusts with the code of finance services and one lending fund with a real estate code. None of the other 99 does. Net
assets alone say nothing: many British and Australian companies call their equity so.

**Not whole until SEC's files are read once more** (done on one computer on 30 December 2026; the cache of the live job still needs it)**.** What is kept of a filing with these words has no sales, gross profit or operating
income, for a fund has none. For lenders that is right. For 34 listed companies that are neither (235 of their filings) these stay
unknown until `figures/20*.ndjson` and `figures/singles.ndjson` are moved away and `financials` runs again, and then
`financials-seed`.

### Splits, mended (30 December 2026)

- **A count from before a split in a report from after it** was always multiplied. Companies do both: some give the old count, some
  the one in new shares. Now the count before it tells: of "unchanged" and "changed by the split" the one that is clearly
  nearer (at most half as far, and within a change of one and a half times). Else null. Since July 2024 there were four such reports of
  companies that file 10-Q and 10-K in new shares, a fifth is the last one of its company, and two in old ones.
- **A split of the traded paper alone.** When a paper stands for more ordinary shares than before, the price jumps and the
  reports count on as they did. Told by: as many shares after it as before (within 5%), and no earnings of an earlier period
  told anew in other shares. After a reverse one nobody knows here how many papers there are: null. After one the other way
  (a part of the company handed out) the count stands, but it is not compared with one from before.
- **Earnings per share** are in the shares of the filing's day. Of 938 reports that tell a period anew around a split and can be
  compared, 930 are as the days say, none was ahead of its split, and 8 had not gone along.
- **A number brought over a split must be more than what is traded on a usual day** (`canBeAll`). After a reverse split some
  companies issue many times what they had, and no report says so for weeks. Asked by the forecast and the page.

### Counts out of date (30 December 2026)

A company tells its number of shares with a report, and issues more the week after. Asked for every company at each month's
end from September 2024 on, for shares of $1 and more: was the next count, told up to four months later, more than a quarter off
the one that was known? In 4.6% of 74,319 cases it was. `mayBeOld` finds those where it is likely, with what was known on the day:

| What was known | Cases | A quarter off or more |
| --- | --- | --- |
| A reverse split since the count | 623 | 57% |
| More than a fifth of all shares traded on a usual day | 222 | 83% |
| Over a quarter more shares than in the count before, and over 2% of them traded on a usual day | 1,218 | 51% |
| Over a fifth fewer than in the count before | 208 | 47% |
| The usual trade not known, for lack of days with prices | 901 | 26% |
| Over 150 days old, and no average of a later quarter within 10% | 197 | 26% |

A case can stand in two rows. Together they are 3.8% of the cases, of which 42% were off; of the rest 3.1% were, and 0.7% by half or double. In 2026 alone 39% and 3.1%.
The limits were chosen with all of these cases in view, so there is no unseen check of them.

Without a count (several classes) the number is worked out from net income and earnings per share: an average, and with diluted
earnings. There the next one was a quarter off in 11% of 7,103 cases, in 49% of those the rules name (a change of over a
quarter counts at any trade) and in 6% of the rest.

Tried and left out: the count against the balance sheet of the same report. Of 2,109 companies it was a quarter off at 32, nearly all of
them companies whose count had also grown since the one before, or that hold their own shares. The age alone says little up to
five months. What stays open: shares sold after the last count by a company that had
not done so before, and a company on forms 10-Q whose traded paper stands for several ordinary shares. Only the words of the cover say that, and
the file has none. The covers of all 3,850 companies with a number or a forecast were read once: 12 name such papers, at four each is one share,
at five three or more, at three it is not said; none of the last eight had a forecast.

### Over all companies

Two more checks: nine or six months less the shorter period is the quarter as it was filed for
revenue in 98.8% of 35,663 cases, gross profit 98.2%, operating income 97.7%, net income 98.4%. Most of the rest are periods a company told
anew. And of the years with nine months before them, 95.3% (free cash flow) to 99.0% (cash from operations) have a fourth quarter.

The same again, with `<pages>` a folder for the pages it reads:

```bash
node --import tsx research/financials/check.mts <financials.bin> research/financials/draw-4.json <pages> research/financials/verdicts-4.json
```

## Size

1,606,504 figures of 5,504 companies on 28 December 2026: one file of 10.7 MB. One company is read in about 1 ms, the first in 12 ms.
The same rows as a table, tried with 30,981 of them, take 181 bytes each with the key: about 290 MB. So it is a file next to the
workflow pack, in the same private store, made by the `daily` job. The job keeps 143 MB of its own beside it for the figures.

The first read takes SEC's 25 files, about 2.3 GB one after the other, and once its list of all companies (1.4 GB): about 15 minutes. It is done by
hand with `financials`, then `financials-seed` puts it where the job finds it; until then the job makes no such file and the
site has no financials. A whole daily build with it took 9 min 45 s with the job's memory limit of 2 GB.

The site looks beside the newest pack, then in `apps/web/.data/workflows`. No file, a broken one or one older than 45 days
is "none", never an error.

## Limits

- Companies listed today or that left the market since the pack began, not all that ever filed.
- Of the reports of the running month only lines the last report also had are taken: SEC's list does not say which
  figures stand on a statement and which in the notes. Against SEC's own file for 3,968 reports of a quarter, 2 to 13
  of each figure were different, and some were unknown until the file came. Their time is 22:00 New York on the filing day.
- A figure that is not there is unknown, not zero. A dash in a statement is also taken as unknown.
- Before the pack's first day (July 2024) splits are not known. `inSharesOf` then only answers when the number of shares
  shows that there was none.
- Debt that is not counted, by rule: loans inside "liabilities held for sale", factoring, suppliers paid by a third party (inventory
  financing, as at CDW, NSIT and PARR), overdrafts of the own cash book, what is "due to" a related party without the word
  loan. A line in words no rule knows can still be missed, and then the debt is too small or zero.
- Debt is unknown for a company that sold future income, also when the rest of its debt is clear.
