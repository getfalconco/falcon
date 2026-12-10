# Processed news: claim scores and link learning

Generated 2026-12-10 18:21 UTC by `pnpm --filter @falcon/engine run news-score-report` (read only). Prices in the store through 2026-12-09. No model produced any number here.

## What changed

- Item 1, sector ETF prices: the 11 SPDR sector ETFs and SPY are in prices_daily from 2024-07-01 to 2026-12-09, every one of the 614 NYSE sessions, no gaps, from Databento EQUS.SUMMARY like the stocks, and the daily job always includes them. EQUS.SUMMARY starts on 2024-07-01, so 2024-01-01 to 2024-06-30 cannot come from the same source. The 2-for-1 splits flagged on 2025-12-05 for XLB, XLE, XLK, XLU and XLY are real: each opened at 0.50 of the previous close while the other ETFs and SPY moved less than 0.4%, and they are stored in prices_splits like stock splits. Split-adjusted, the day's returns were between -0.95% and +0.72%. The scorer excludes any window that contains a split rather than adjusting it; no current window does.
- Item 1, missing stock legs: 803 claims and hypotheses have windows closing by 2026-12-16 (none closed yet). All 803 have their ETF leg. 310 of them, on 143 tickers, have no stock leg because the stock is outside the price universe (for example PHM, NVR, URI, TOL, KBH). They would be excluded as no_prices unless those tickers are added and backfilled (not done; waiting for approval).
- Item 4, candidate link hygiene (issuer-v1): no candidate or graph link is made between two securities of one issuer (same SEC CIK, share classes, an ADR and its ordinary shares). Parent and spin-off pairs are marked as a corporate relation and never promoted. Two stored rows are affected: WLY>WLYB (same issuer) would be soft-removed, and FDX>FDXF (spin-off) is kept but cannot be promoted. Flagging them needs migration 20261215_news_candidate_link_flags.sql (written, not applied). Until then they are only reported, and promotion already refuses both.
- Item 5, repeated claims: when several stories make the same claim for the same link and event, the Process card shows it once with the number of stories (SNPS>CDNS: 10 stories) instead of once per story. Events are grouped with the scorer's own window rule, and the link record already counts such an event once.
- Item 2, direction rule (claims-v3, new processing only; stored rows unchanged): no role implies a sign any more (a competitor was assumed to move against the primary, every other role with it). A link's sign is learned from its own record of the primary's past events before the analysis: "same" or "opposite" only when 10 or more events give a Wilson 95% lower bound of that share above 50%; that sign applied to the primary's direction is a claim. Without one the direction is unclear (no claim, no hypothesis), unless the story states the effect on that company: the model flags it (process-v1.3) and code checks that the quote is in the source and names the company; that is a hypothesis "stated in the story". Of the 436 directions stored by the last report: 335 unchanged (the primaries' own included), 0 flip, 101 become unclear; 8 would be claims (9 were). By role in "Directions under claims-v3" below.
- Item 3, impact calibration (impact-rule-v2, off until switched on): a deterministic rule lowers a classifier "high" to mid unless it is the first high story on its company that reaction day, of a type whose highs moved prices (results, guidance, FDA and trials, bankruptcy), fresh results for an earnings story (in the report's first session only; a later re-telling is mid), high confidence and a market cap of $5 billion or more; since v2 the scheduled CPI, jobs and FOMC releases (calendar_events) are high entries of their own. Replayed on the last 7 trading days with stories (2026-12-02 to 2026-12-10): 168 high stories a day before, 10.9 after (4 to 17); share of high events whose primary moved 5% or more vs its sector on the reaction day: 42% before, 46% after. Details in "Impact calibration" below. Migration 20261216_news_impact_rule.sql is applied (2026-12-10); on only with NEWS_IMPACT_RULE=impact-rule-v2, not set; no model call.

## Summary

- Process has made 839 testable directions so far: 13 claims and 826 hypotheses, from 255 primary companies.
- 0 are scored: 0 with a return (0 independent once repeat stories about the same event are counted once) and 0 excluded with a reason. 839 are still waiting for their 5-session window to close or for prices.
- No hit rate yet: the first windows close on 2026-12-11. The first scores land on the first run after that session's prices are stored.
- Graph links have 0 scored observations; none is "measured" (10 needed). Process and Falcon AI show the scored record next to the older past-events history, as a separate measure.
- 47 candidate pairs are waiting (companies the stories tied to a primary that are not filing-graph links); 0 promoted so far. None can be promoted before 3 independent stories are scored as hits.
- The claim rule is claims-v3 for new processing: a link's direction comes from its own learned sign (10 or more events, Wilson 95% lower bound above 50%), never from its role. Of the 13 existing claims, 10 would still be claims (stored rows stay as labeled; rows are immutable).
- All 12 benchmark ETFs are in prices_daily.

## Counts

| | Claims | Hypotheses | Total |
|---|---|---|---|
| Created | 13 | 826 | 839 |
|   automatic | 13 | 826 | 839 |
|   manual | 0 | 0 | 0 |
|   impact high | 8 | 458 | 466 |
|   impact mid | 5 | 368 | 373 |
| Scored, with a return | 0 | 0 | 0 |
| Scored, excluded | 0 | 0 | 0 |
| Waiting | 13 | 826 | 839 |

Excluded, by reason: none yet.

Waiting, by the session their window closes: 2026-12-11 17, 2026-12-14 110, 2026-12-15 137, 2026-12-16 539, 2026-12-17 36.

Follow-up and stale stories: 83 processed stories were follow-ups and 65 came more than 24 hours after their event; Process made no claims or hypotheses for either. Claims and hypotheses scored from the original event time: 0; excluded because the original time is unknown: 0.

## Hit rates

Independent scored observations only (one per ticker, direction and window start). Hit: the abnormal return (stock minus its SPDR sector ETF, entry open to the 5th session's close) has the claimed sign. Mean aligned return: the abnormal return times the claimed sign.

| Group | n | Hits | Hit rate | Wilson 95% low | Mean aligned return |
|---|---|---|---|---|---|
| All | 0 | 0 | n/a | n/a | n/a |

#### By kind

| Group | n | Hits | Hit rate | Wilson 95% low | Mean aligned return |
|---|---|---|---|---|---|
| (none scored yet) | 0 | 0 | n/a | n/a | n/a |

#### By event type

| Group | n | Hits | Hit rate | Wilson 95% low | Mean aligned return |
|---|---|---|---|---|---|
| (none scored yet) | 0 | 0 | n/a | n/a | n/a |

#### By role

| Group | n | Hits | Hit rate | Wilson 95% low | Mean aligned return |
|---|---|---|---|---|---|
| (none scored yet) | 0 | 0 | n/a | n/a | n/a |

#### By impact

| Group | n | Hits | Hit rate | Wilson 95% low | Mean aligned return |
|---|---|---|---|---|---|
| (none scored yet) | 0 | 0 | n/a | n/a | n/a |

## Top links by scored record

| Link | n | Hits | Hit rate | Wilson 95% low | Mean abnormal | Mean aligned | Status |
|---|---|---|---|---|---|---|---|
| (no scored graph-link observation yet) | 0 | 0 | n/a | n/a | n/a | n/a | unmeasured |

## Directions under claims-v3

The 436 directions stored up to 2026-12-09 20:16 UTC (the set the previous report counted), read again under claims-v3 without rewriting any row: each row's stored past-events record (point in time: the primary's events before that processing) and the primary's stored direction, run through the new rule. Unchanged: the same direction; flip: the opposite one; unclear: no direction under claims-v3 (no claim, no hypothesis). The primary company keeps its own direction. Stored rows have no "stated in the story" flag, so none counts as stated here; "unclear, quote found" is the upper bound on how many a stated effect could keep (an evidence quote found in the source names the company; whether it states the effect is not checked).

| Role | Directions | Unchanged | Flip | Unclear | Unclear, quote found | Claims (stored) | Claims under v3 |
|---|---|---|---|---|---|---|---|
| primary | 327 | 327 | 0 | 0 | 0 | 0 | 0 |
| supplier | 19 | 0 | 0 | 19 | 1 | 0 | 0 |
| customer | 1 | 0 | 0 | 1 | 0 | 0 | 0 |
| competitor | 34 | 7 | 0 | 27 | 7 | 9 | 7 |
| partner | 1 | 0 | 0 | 1 | 0 | 0 | 0 |
| peer | 39 | 1 | 0 | 38 | 1 | 0 | 1 |
| other | 15 | 0 | 0 | 15 | 12 | 0 | 0 |
| **All** | 436 | 335 | 0 | 101 | 21 | 9 | 8 |

All 839 rows stored by now (403 more since then): 629 unchanged, 0 flip, 210 unclear; 11 would be claims (13 stored as claims).

## Existing claims under the new rule

The 13 claims were labeled under claims-v1 or v2. Their stored past-events record counted moves in the direction the role implied (a competitor against the primary); read again as moves with the primary, each link's own sign is learned (Wilson 95% lower bound of the share in parentheses) and applied to the primary's stored direction. The rows stay as stored.

| Claim | Link | Primary / claimed direction | Stored record (role-implied hits) | With the primary | Learned sign | Labeled | Under claims-v3 |
|---|---|---|---|---|---|---|---|
| 178 | SNPS > CDNS (competitor) | positive / positive | 13 of 39 | 26 of 39 | same (51.0%) | claim | claim, positive |
| 182 | SNPS > CDNS (competitor) | positive / positive | 13 of 39 | 26 of 39 | same (51.0%) | claim | claim, positive |
| 217 | LULU > NKE (competitor) | negative / positive | 15 of 39 | 24 of 39 | none (45.9%) | claim | unclear |
| 224 | SNPS > CDNS (competitor) | positive / positive | 13 of 39 | 26 of 39 | same (51.0%) | claim | claim, positive |
| 232 | SNPS > CDNS (competitor) | positive / positive | 13 of 39 | 26 of 39 | same (51.0%) | claim | claim, positive |
| 259 | SNPS > CDNS (competitor) | positive / positive | 13 of 39 | 26 of 39 | same (51.0%) | claim | claim, positive |
| 269 | SNPS > CDNS (competitor) | positive / positive | 13 of 39 | 26 of 39 | same (51.0%) | claim | claim, positive |
| 313 | LULU > NKE (competitor) | mixed / positive | 15 of 39 | 24 of 39 | none (45.9%) | claim | unclear |
| 323 | SNPS > CDNS (competitor) | positive / positive | 13 of 39 | 26 of 39 | same (51.0%) | claim | claim, positive |
| 438 | SNPS > CDNS (competitor) | positive / positive | 13 of 39 | 26 of 39 | same (51.0%) | claim | claim, positive |
| 442 | SNPS > CDNS (competitor) | positive / positive | 13 of 39 | 26 of 39 | same (51.0%) | claim | claim, positive |
| 450 | LULU > NKE (competitor) | mixed / positive | 15 of 39 | 24 of 39 | none (45.9%) | claim | unclear |
| 456 | SNPS > CDNS (competitor) | positive / positive | 13 of 39 | 26 of 39 | same (51.0%) | claim | claim, positive |

## Impact calibration

Stories measured from 2026-11-20 (the store holds stories from 2026-12-02; news_items keeps 14 days), each with its newest label (status ok or prefiltered). Prices in prices_daily through 2026-12-09. An event is one primary company on one reaction day, labeled with the highest label among its stories; "priced" events have the primary and its sector ETF in prices_daily (about 1,600 listed names, so most small caps are not priced).

#### The classifier's label against the realized reaction-day move

| Label | Events | Priced | Median abs. abnormal | Share >= 5% | Share >= 10% | Share >= 3 sd |
|---|---|---|---|---|---|---|
| high | 389 | 327 | 3.8% | 42% (low 36%) | 24% | 26% |
| mid | 1700 | 1497 | 2.1% | 24% (low 22%) | 10% | 4% |
| low | 4679 | 4225 | 1.7% | 17% (low 16%) | 6% | 2% |
| none | 2348 | 2118 | 1.4% | 10% (low 9%) | 3% | 1% |

#### The impact rule (impact-rule-v2) replayed

A model "high" stays high only when it is the first story about its primary company that stays high for its reaction day, its event type is one of earnings_result, guidance_change, fda_or_clinical, bankruptcy_or_going_concern, an earnings_result has a report date in earnings_calendar within 4 days up to the reaction day and the reaction day is that report's first session (the report day before the open, the next session after the close, either when the time is unknown; later re-tellings are mid, while later news of its own type, such as a guidance change, is judged on its own), the classifier's confidence is high and the market cap is at least $5 billion (company-industry.json); otherwise it becomes mid. Nothing else changes on stories. Since v2 the scheduled macro releases (cpi, jobs, fomc; calendar_events, the agencies' own schedules) are high entries of their own at their release time: Falcon stores company news only, so no story is the release itself. Replayed here over the stored labels in time order, as the live job would apply it; no model call.

| Reaction day | Stories | High before | (companies) | High stories after | Macro releases | High after (total) | Mid before | Mid after | Priced movers (>= 10% or >= 4 sd) |
|---|---|---|---|---|---|---|---|---|---|---|
| 2026-12-02 | 2579 | 106 | 42 | 11 | - | 11 | 368 | 463 | 82 |
| 2026-12-03 | 3755 | 222 | 59 | 17 | - | 17 | 607 | 812 | 102 |
| 2026-12-04 | 3566 | 169 | 59 | 14 | JOBS | 15 | 487 | 642 | 79 |
| 2026-12-07 | 4500 | 132 | 59 | 4 | - | 4 | 613 | 741 | 101 |
| 2026-12-08 | 3774 | 164 | 61 | 11 | - | 11 | 601 | 754 | 85 |
| 2026-12-09 | 3881 | 245 | 58 | 12 | FOMC | 13 | 564 | 797 | 97 |
| 2026-12-10 | 2100 | 138 | 51 | 4 | CPI | 5 | 360 | 494 | n/a (no prices yet) |

Times: measured from the corrected story times (view news_story_times; 3746 of the 3746 Benzinga stories here corrected so far). Finnhub stores Benzinga's times 4 hours early, in summer and winter alike (checked against the companies' own 8-K times); ingestion adds the 4 hours back from 2026-12-10 on, and the stored Benzinga stories from before get a recorded correction (migration 20261217_news_time_corrections.sql, its backfill script). Stored rows keep their times.

Mean per trading day with stories: 168.0 high before, 10.9 after, macro releases included (from 4 to 17). Highs lowered to mid, by the first reason: repeat 327, market_cap 281, event_type 262, confidence 180, earnings_retold 30, not_fresh_results 23.

Market cap threshold, everything else as in the rule:

| Minimum market cap | High stories per day (mean) | Range | Priced high events | Share >= 5% |
|---|---|---|---|---|
| $2 billion | 13.0 | 4 to 20 | 86 | 47% (low 36%) |
| $5 billion (the rule) | 10.4 | 4 to 17 | 68 | 46% (low 34%) |
| $10 billion | 7.7 | 3 to 14 | 50 | 40% (low 28%) |
| $20 billion | 5.7 | 3 to 10 | 37 | 35% (low 22%) |

| After the rule | Events | Priced | Median abs. abnormal | Share >= 5% | Share >= 10% | Share >= 3 sd |
|---|---|---|---|---|---|---|
| high | 73 | 68 | 4.1% | 46% (low 34%) | 24% | 35% |
| mid | 2016 | 1756 | 2.2% | 26% (low 24%) | 12% | 7% |
| low | 4679 | 4225 | 1.7% | 17% (low 16%) | 6% | 2% |
| none | 2348 | 2118 | 1.4% | 10% (low 9%) | 3% | 1% |

The rule ships as prompt version news-v1.1+impact-rule-v2 for new stories only, switched off until NEWS_IMPACT_RULE=impact-rule-v2 is set and migration 20261216_news_impact_rule.sql is applied; stored labels stay as they are. No new model call is needed: it reuses the classifier's own labels (event type, confidence, primary) with data Falcon already stores.

## Candidate links waiting for promotion

Rule promote-v1: at least 3 independent events (stories whose windows do not overlap), one role that is a graph relation (supplier, customer, competitor, partner), at least 3 of them scored, every scored one a hit.

| Pair | Source | Stories | Independent events | Scored | Hits | Status |
|---|---|---|---|---|---|---|
| AD>TDS | candidate | 4 | 1 | 0 | 0 | 1 independent event, 3 needed |
| AVGO>MU | related | 4 | 1 | 0 | 0 | 1 independent event, 3 needed |
| AVGO>SKHY | related | 4 | 1 | 0 | 0 | 1 independent event, 3 needed |
| CIEN>FN | related | 4 | 1 | 0 | 0 | 1 independent event, 3 needed |
| CIEN>LITE | related | 4 | 1 | 0 | 0 | 1 independent event, 3 needed |
| TOL>DHI | related | 4 | 1 | 0 | 0 | 1 independent event, 3 needed |
| TOL>GRBK | related | 4 | 1 | 0 | 0 | 1 independent event, 3 needed |
| TOL>KBH | related | 4 | 1 | 0 | 0 | 1 independent event, 3 needed |
| TOL>MHO | related | 4 | 1 | 0 | 0 | 1 independent event, 3 needed |
| TOL>MTH | related | 4 | 1 | 0 | 0 | 1 independent event, 3 needed |
| TOL>NVR | related | 4 | 1 | 0 | 0 | 1 independent event, 3 needed |
| TOL>PHM | related | 4 | 1 | 0 | 0 | 1 independent event, 3 needed |
| BIRK>SHOO | related | 3 | 1 | 0 | 0 | 1 independent event, 3 needed |
| BIRK>WWW | related | 3 | 1 | 0 | 0 | 1 independent event, 3 needed |
| BKV>SM | candidate | 3 | 1 | 0 | 0 | 1 independent event, 3 needed |
| SUNB>EQPT | related | 3 | 1 | 0 | 0 | 1 independent event, 3 needed |
| SUNB>URI | related | 3 | 1 | 0 | 0 | 1 independent event, 3 needed |
| TSLA>SPCX | candidate | 3 | 1 | 0 | 0 | 1 independent event, 3 needed |
| VZ>AD | candidate | 3 | 1 | 0 | 0 | 1 independent event, 3 needed |
| INTC>AMAT | related | 2 | 1 | 0 | 0 | 1 independent event, 3 needed |
| INTC>KLAC | related | 2 | 1 | 0 | 0 | 1 independent event, 3 needed |
| INTC>LRCX | related | 2 | 1 | 0 | 0 | 1 independent event, 3 needed |
| ADBE>ANT | related | 1 | 1 | 0 | 0 | 1 independent event, 3 needed |
| AMAT>KLAC | candidate | 1 | 1 | 0 | 0 | 1 independent event, 3 needed |
| AMD>AMKR | related | 1 | 1 | 0 | 0 | 1 independent event, 3 needed |
| AMD>MU | related | 1 | 1 | 0 | 0 | 1 independent event, 3 needed |
| AMD>SKHY | related | 1 | 1 | 0 | 0 | 1 independent event, 3 needed |
| AZO>ORLY | related | 1 | 1 | 0 | 0 | 1 independent event, 3 needed |
| CHWY>CL | candidate | 1 | 1 | 0 | 0 | 1 independent event, 3 needed |
| CHWY>TSCO | candidate | 1 | 1 | 0 | 0 | 1 independent event, 3 needed |
| CTOR>CTXR | candidate | 1 | 1 | 0 | 0 | 1 independent event, 3 needed |
| DERM>FBIO | candidate | 1 | 1 | 0 | 0 | 1 independent event, 3 needed |
| DNTH>GRFS | candidate | 1 | 1 | 0 | 0 | 1 independent event, 3 needed |
| FDX>FDXF | related | 1 | 1 | 0 | 0 | 1 independent event, 3 needed |
| FIS>ADP | candidate | 1 | 1 | 0 | 0 | 1 independent event, 3 needed |
| FNV>RIO | candidate | 1 | 1 | 0 | 0 | 1 independent event, 3 needed |
| GIII>COLM | related | 1 | 1 | 0 | 0 | 1 independent event, 3 needed |
| LAES>WQEY | candidate | 1 | 1 | 0 | 0 | 1 independent event, 3 needed |
| MOD>JCI | candidate | 1 | 1 | 0 | 0 | 1 independent event, 3 needed |
| MOD>VRT | candidate | 1 | 1 | 0 | 0 | 1 independent event, 3 needed |
| (7 more) | | | | | | |

Promotions: none.

## Method and conservative choices

- Scoring (news-score-v1, packages/engine/src/news/claim-score.ts): window from the first NYSE regular open strictly after processing, 5 sessions (holidays and half days from the NYSE calendar); entry open to exit close; stock and SPDR sector ETF both from prices_daily (Databento EQUS.SUMMARY, unadjusted). Earlier scoring took the ETF from Yahoo; dropped so both legs use the same bars.
- A split of the stock or its ETF inside the window excludes the observation (split_in_window) instead of adjusting it.
- Missing bars are never frozen: nothing is written until 3 more sessions have closed after the exit, and a session the whole store lacks is retried. Then: delisted (no bar after the gap through the latest date), missing_price (bars start inside the window: listed later), halted (a gap inside the window with trading resuming). A late bar after that is handled by a correction row (`news-score -- --recheck`), never by an update.
- An abnormal return of exactly zero is a miss.
- Tickers with no sector (SPY as the benchmark) are scored like the rest but all of them so far are outside the price universe, so they come out as no_prices.
- Stories processed more than 24 hours after their event would be scored from the original event time (the follow-up's stored time, or the earliest event time Process used), and excluded when that time is unknown. Process makes no claims for such stories today, so the count is 0.
- Hit rates in this report count each ticker, direction and window start once: several stories about one event are one observation. Link histories and candidate promotions use the stricter rule: per link, windows may not overlap at all (the earliest window, then the first processed story, wins).
- Link history holds only scored claims and hypotheses whose company was a filing-graph link (link 'graph'); the primary company's own hypotheses and related or candidate companies feed no link. Links are directed: a story at A about B builds A>B, not B>A.
- Link stats are point in time: an analysis reads only scores completed before it started; a corrected score counts from the moment the correction was written.
- Candidate links: the directional 'candidate' (named in the story) and 'related' (industry peer or curated value-chain neighbour) hypotheses are kept; entries with an unclear direction are not. A pair whose role is 'peer' or 'other' is never promoted (not a graph relation). Promoted pairs join Process's graph as marginal links from their promotion date.
- The claim rule (claims-v3) applies to new processing only; stored rows are immutable. A company other than the primary gets a direction only from its learned sign (its past-events record, point in time, applied to the primary's clear direction: a claim) or from an effect the story states and code verified (a hypothesis); otherwise it is unclear. The scored record is shown but neither makes nor blocks a claim. The primary's own clear direction is a hypothesis. Conservative choices: a stated effect that contradicts the record is a hypothesis, never a claim; stated and record agreeing is still a hypothesis; a mixed or unclear primary direction gives its links no direction.
- Impact rule (impact-rule-v2): it only lowers high to mid, never raises a label and never touches low or none; a missing market cap or a missing report date counts against high; a repeat is lowered to mid, not low, so it stays in the high and mid feeds. Market caps are a recent snapshot (company-industry.json), not point in time.
- news_claim_outcomes, the old scorer's table, is no longer read or written.
