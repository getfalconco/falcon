# Daily summary fix, 2026-12-17

The brief was replayed at 9:53 AM ET (2026-12-17T14:53Z), the time of the
summary the user saw. The command was:

```
pnpm --filter @falcon/engine run today-brief -- --at 2026-12-17T14:53:00Z --replay --no-store
```

It made one Haiku 5.5 call: 2,499 input and 164 output tokens, $0.00033.
Every section passed the validator, so the source is "model". Nothing was
stored: `--no-store` writes no row to `today_briefs`, which is still empty.
A dry run before it made no model call.

## Old and new, side by side

| | Old (served at 9:53) | New (same instant, same data) |
|---|---|---|
| Market | The S&P 500 rose 1.9% as of 9:50 AM ET, and the Nasdaq-100 rose 2.7%. | The S&P 500 rose 1.9% as of 9:50 AM ET, and the Nasdaq-100 rose 2.7%. The main driver named in market wrap headlines is Micron Technology (MU): "Apple and Micron agree $8.5bn deal for US-made memory chips". |
| LEN | Lennar (LEN) reported quarterly EPS of $0.79, below the $1.43 consensus. The stock underperformed its sector by 6.5%. Also affected: IBP (peer) and GEO (peer). | Lennar (LEN) reported Q4 adjusted EPS of $0.79, below the $1.43 consensus. LEN −5.3% (sector +1.2%). Also affected: MRP (supplier) −4.6% (sector +0.3%) and PHM (peer) −1.7% (sector +2.0%). |
| ACN | Accenture (ACN) reported quarterly EPS of $4.06, above the $3.93 consensus. The stock underperformed its sector by 5.0%. Also affected: V (peer) and MA (peer). | Accenture (ACN) reported Q1 EPS of $4.06, above the $3.93 consensus. ACN −3.7% (sector +1.3%). The stock fell despite the beat: Q2 revenue outlook of $17.850 billion to $18.500 billion, below the $18.661 billion estimate. Also affected: SAIC (competitor) −1.9% (sector +3.6%) and GLOB (competitor) −1.8% (sector +3.6%). |
| GIS | General Mills (GIS) reported Q2 adjusted diluted EPS of $1.06, and results were mixed against expectations. The stock outperformed its sector by 0.8%. Also affected: POST (peer) and INGR (peer). | General Mills (GIS) reported Q2 adjusted EPS of $1.06, above the $0.94 estimate, and Q2 revenue of $4.7 billion, compared with the $4.71 billion estimate. GIS +0.5% (sector −0.3%). Also affected: FRPT (peer) +1.5% (sector −0.3%) and GPK (supplier) −1.1% (sector +0.3%). |
| Rest of today | Earnings: MU after the close (Falcon expects 3.7%, options imply 3.1%) and NKE after the close (Falcon expects 5.1%, options imply 7.2%). | Earnings: MU after the close (Expected move: 3.7% either direction; options imply 9.2%, priced Dec 15) and NKE after the close (Expected move: 5.1% either direction; options imply 8.0%, priced Dec 15). |
| Metrics | +1.9% S&P, +2.7% NDX, −6.5% LEN vs sector, −5.0% ACN vs sector, ±3.7% MU | +1.9% S&P, +2.7% NDX, −5.3% LEN (sector +1.2%), −3.7% ACN (sector +1.3%), ±3.7% MU |
| Links | `http://localhost:3000/admin/news?story=...` (admins on localhost only) | `/app?story=filing:1162828026079770` (relative, every reader; opens the member analysis card on Today) |

The "Also affected" companies are the related companies that moved at least
1% more or less than their own sector ETF at 9:50 AM. The other related
companies were measured but did not move that much, so they are not listed.
For LEN those are DHI, PHM, NVR, TOL, MTH, MHO and KBH (peers) and IBP
(supplier). For ACN they are IBM, CTSH, INFY, EPAM and others. For GIS they
are KHC, POST, SJM, MKC, HRL and others, with INGR as a supplier.

## Item 6: the index number and its driver

The number was right. Yahoo's previous close for ^GSPC was 6974.08: the Dec 16
close, where the quote's `regularMarketPreviousClose` and the daily chart
agree. The 5-minute bar ending at 9:50 closed at 7108.83, which is +1.93%. So
"+1.9% as of 9:50 AM ET" is measured against the previous close. The summary
labels the end of the last completed bar (9:50), not the 9:53 page time. The
chart's `chartPreviousClose` (7637.76, three months old) is never used.

**Cause of the missing driver.** The market line only ever gave a reason when
a macro release with a result was on the calendar. `calendar_events` has no
macro entries for Dec 14 to 18, so a +1.9% day was left unexplained.

**Fix.** When the S&P 500 moves 1% or more in the open or after-close edition
and no released report explains it, a second sentence names the driver. The
driver is the high-impact processed story whose company is cited most often
in the market wrap headlines (`news_items`) since the last close. Here that is
Micron, cited in 11 wrap headlines, among them "Chipmakers Pull Wall Street
Off the Mat as Micron Lands an $8.5 Billion Apple Deal" and "Stock Futures
Rise Amid Tech Rebound as Traders Await Micron Earnings". If no story is cited
at least twice, the sentence says "The main driver is not clear yet."

The MU story's analysis has no verified facts, so its headline is quoted
instead of a built clause.

## Item 7: the MU options-implied move

| Input | Value |
|---|---|
| Report | 2026-12-17 after the close, confirmed; reaction day Dec 18 |
| Expiry | 2026-12-18, the first expiry after the report: correct |
| Snapshot | 2026-12-15 15:45 ET (two sessions before the report) |
| Straddle | strike 755: call $35.60 + put $34.225 = $69.83 on spot $755.97, which is **9.2%** |
| Shown "options imply" | 3.1%: the card's event-only figure (`traders`, Method B) |

**Cause.** There are two:

1. **The Dec 16 snapshot is missing.** `options_daily` has no rows at all for
   the Dec 16 session; the latest `as_of` is Dec 15. The daily options job
   stored nothing that day, so the card used the Dec 15 snapshot, three
   sessions from expiry (t1 = 3).
2. **The event-only figure subtracts the ordinary sessions.** It takes two
   ordinary sessions of variance out of the straddle at MU's trailing 20-day
   realized variance (s2 = 0.005967 a day, about 7.7% daily volatility). That
   variance is inflated by MU's November moves of −13.9%, +19% and −11%. What
   is left is e2 = 0.001468, a 3.06% move.

The expiry selection itself is right, so it was not changed.

**Fix.** The brief now shows the straddle's own implied move to that expiry:
9.2% for MU and 8.0% for NKE. When the snapshot is older than the last session,
the snapshot day follows ("priced Dec 15"). The calendar's
`expectedMoveDetails` now also carries `straddleImplied`, `optionsExpiry` and
`optionsSnapshot`. "Falcon expects 3.7%" now reads "Expected move: 3.7% either
direction".

**Not changed.** The v2 model's 3.7% is built from the same 3.06% event-only
figure (0.55 × 0.6 × 3.06% + 0.45 × 5.91%, the median of the last 8
reactions), so it is pulled down the same way. The ticker page's earnings card
also still shows about 3%.

## Peer source (item 1)

`apps/web/lib/news/process/related.ts` is the source the processing already
uses. The brief now calls it at brief time, because the stored affected lists
hold the old peers. It combines:

- **Filing-graph links:** `graph-pit.json`, as known on the event day.
- **Curated value chains:** a new packaged-foods theme lists INGR as a supplier.
- **Industry peers:** SEC SIC codes from `company-industry.json`, now checked
  against the graph:
  - **New industry groups.** Homebuilders (SIC 1520 and 1531) and packaged
    foods (SIC 2000 to 2069 and 2090 to 2099).
  - **Suppliers relabelled.** A company whose reports name customers in the
    primary's industry is labelled a supplier. IBP names MHO as a customer.
  - **Other sectors dropped.** A company whose reports name competitors only
    in another sector is left out. GEO names CXW, a prison operator.
  - **Broad codes.** A broad code (7389, 6770, 9995) never makes peers by
    itself. The industry comes from the SIC codes of the primary's own graph
    competitors, and a peer must be named a competitor by two of them. For ACN
    that gives INFY, WIT, DXC and EPAM, and drops V, MA, UBER and BABA.
  - **Ranking.** Peers are ranked by counterparties shared with the primary,
    then by market cap.

Checked on the real graph (tests in `related.test.ts`):

- **LEN:** DHI, PHM, NVR, TOL, MTH, MHO and KBH are peers and IBP is a
  supplier. GEO is gone.
- **ACN:** CTSH, INOD, GLOB, DOX and IBM (graph competitors) plus INFY, WIT,
  DXC and EPAM. V and MA are gone.
- **GIS:** KHC, POST, FRPT, HSY, SJM, MKC and HRL are peers and INGR is a
  supplier. CPB and CAG are in the industry group but rank past the cap of 8
  peers by market cap. They have no graph links that would lift them.

## Item 4: EPS basis

| | Actual | Consensus | Basis |
|---|---|---|---|
| LEN | $0.79 (Yahoo) | $1.43 (Yahoo) | Adjusted against adjusted. $0.79 equals the release's "Q4 adjusted EPS" (GAAP is $0.06, a figure Yahoo does not use). The miss is real; the line now says "adjusted EPS". |
| ACN | $4.06 (Yahoo) | $3.93 (Yahoo) | $4.06 is the only EPS the release gives (GAAP, no adjusted figure), so there is one basis and no basis word. |
| GIS | $1.06 (verified "Q2 adjusted diluted EPS") | $0.94 (verified, from the article) | Same period; the estimate names no other basis. Yahoo has no GIS consensus. Revenue: $4.7 billion against the $4.71 billion estimate, written "compared with" because the actual's rounding hides the difference. |

The rules in code:

- Yahoo's actual and estimate are compared only when they do not match a GAAP
  figure next to a different adjusted one.
- A verified actual and estimate pair must be for the same period and must not
  name different bases.
- Facts are merged across the event's repeats. GIS's estimate came from a wire
  story, not the release.

## Data gaps

- **Industry data.** No industry data finer than the SEC SIC code is stored.
  There is no GICS sub-industry, so homebuilders and packaged foods are
  hand-made SIC groups, and IT services is inferred from graph competitors.
- **SIC mis-codes.** GEO and IBP are filed under 1520 (builders), ACN under
  7389 (business services) and INGR under 2040 (cereal). The graph rules work
  around them.
- **Sector ETFs.** ACN is benchmarked against XLI because SIC 7389 maps to
  Industrials; XLK fits better. PHM is missing from `company-sic.json`, so it
  is measured against SPY. Not changed.
- **Options.** `options_daily` has no Dec 16 snapshot for any ticker.
- **Driver story.** The MU deal story (news:144689876) has no verified facts.
- **ACN revenue.** The story with ACN's revenue against its estimate
  (news:144690514, "Sales $19.436B Beat $19.326B Estimate") was classified but
  never processed. ACN's line therefore has no revenue comparison; Q1 revenue
  has no Q1 estimate in the facts.
- **Macro calendar.** There are no macro calendar entries for Dec 14 to 18.
