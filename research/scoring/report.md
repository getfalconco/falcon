# Processed news: claim scores and link learning

Generated 2026-12-09 20:16 UTC by `pnpm --filter @falcon/engine run news-score-report` (read only). Prices in the store through 2026-12-08. No model produced any number here.

## Summary

- Process has made 436 testable directions so far: 9 claims and 427 hypotheses, from 154 primary companies.
- 0 are scored: 0 with a return (0 independent once repeat stories about the same event are counted once) and 0 excluded with a reason. 436 are still waiting for their 5-session window to close or for prices.
- No hit rate yet: the first windows close on 2026-12-11. The first scores land on the first run after that session's prices are stored.
- Graph links have 0 scored observations; none is "measured" (10 needed). Process and Falcon AI show the scored record next to the older past-events history, as a separate measure.
- 26 candidate pairs are waiting (companies the stories tied to a primary that are not filing-graph links); 0 promoted so far. None can be promoted before 3 independent stories are scored as hits.
- The claim rule is stricter now (claims-v2): a link needs 10 or more events and a Wilson 95% lower bound above 50% in the claimed direction. 2 of the 9 existing claims would be hypotheses under it (they stay as labeled; rows are immutable).
- Sector ETF prices are not in prices_daily yet (0 of 12): until the ETF backfill runs, due windows wait (nothing is written as missing before 3 more sessions close).

## Counts

| | Claims | Hypotheses | Total |
|---|---|---|---|
| Created | 9 | 427 | 436 |
|   automatic | 9 | 427 | 436 |
|   manual | 0 | 0 | 0 |
|   impact high | 7 | 285 | 292 |
|   impact mid | 2 | 142 | 144 |
| Scored, with a return | 0 | 0 | 0 |
| Scored, excluded | 0 | 0 | 0 |
| Waiting | 9 | 427 | 436 |

Excluded, by reason: none yet.

Waiting, by the session their window closes: 2026-12-11 17, 2026-12-14 110, 2026-12-15 137, 2026-12-16 172.

Follow-up and stale stories: 41 processed stories were follow-ups and 24 came more than 24 hours after their event; Process made no claims or hypotheses for either. Claims and hypotheses scored from the original event time: 0; excluded because the original time is unknown: 0.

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

## Existing claims under the new rule

The 9 claims were labeled under claims-v1 (n >= 10 only). Their past-events record counts moves in the direction the role implies relative to the primary's move; the claimed direction is read against the primary's stated direction. The rows stay as stored.

| Claim | Link | Primary / claimed direction | Stored record (role-implied hits) | In the claimed direction | Wilson 95% low | Labeled | Under claims-v2 |
|---|---|---|---|---|---|---|---|
| 178 | SNPS > CDNS (competitor) | positive / positive | 13 of 39 (33%) | 26 of 39 | 51.0% | claim | claim |
| 182 | SNPS > CDNS (competitor) | positive / positive | 13 of 39 (33%) | 26 of 39 | 51.0% | claim | claim |
| 217 | LULU > NKE (competitor) | negative / positive | 15 of 39 (38%) | 15 of 39 | 24.9% | claim | hypothesis |
| 224 | SNPS > CDNS (competitor) | positive / positive | 13 of 39 (33%) | 26 of 39 | 51.0% | claim | claim |
| 232 | SNPS > CDNS (competitor) | positive / positive | 13 of 39 (33%) | 26 of 39 | 51.0% | claim | claim |
| 259 | SNPS > CDNS (competitor) | positive / positive | 13 of 39 (33%) | 26 of 39 | 51.0% | claim | claim |
| 269 | SNPS > CDNS (competitor) | positive / positive | 13 of 39 (33%) | 26 of 39 | 51.0% | claim | claim |
| 313 | LULU > NKE (competitor) | mixed / positive | 15 of 39 (38%) | n/a | n/a | claim | hypothesis |
| 323 | SNPS > CDNS (competitor) | positive / positive | 13 of 39 (33%) | 26 of 39 | 51.0% | claim | claim |

## Candidate links waiting for promotion

Rule promote-v1: at least 3 independent events (stories whose windows do not overlap), one role that is a graph relation (supplier, customer, competitor, partner), at least 3 of them scored, every scored one a hit.

| Pair | Source | Stories | Independent events | Scored | Hits | Status |
|---|---|---|---|---|---|---|
| AD>TDS | candidate | 4 | 1 | 0 | 0 | 1 independent event, 3 needed |
| TOL>DHI | related | 4 | 1 | 0 | 0 | 1 independent event, 3 needed |
| TOL>GRBK | related | 4 | 1 | 0 | 0 | 1 independent event, 3 needed |
| TOL>KBH | related | 4 | 1 | 0 | 0 | 1 independent event, 3 needed |
| TOL>MHO | related | 4 | 1 | 0 | 0 | 1 independent event, 3 needed |
| TOL>MTH | related | 4 | 1 | 0 | 0 | 1 independent event, 3 needed |
| TOL>NVR | related | 4 | 1 | 0 | 0 | 1 independent event, 3 needed |
| TOL>PHM | related | 4 | 1 | 0 | 0 | 1 independent event, 3 needed |
| BKV>SM | candidate | 3 | 1 | 0 | 0 | 1 independent event, 3 needed |
| SUNB>EQPT | related | 3 | 1 | 0 | 0 | 1 independent event, 3 needed |
| SUNB>URI | related | 3 | 1 | 0 | 0 | 1 independent event, 3 needed |
| TSLA>SPCX | candidate | 3 | 1 | 0 | 0 | 1 independent event, 3 needed |
| VZ>AD | candidate | 3 | 1 | 0 | 0 | 1 independent event, 3 needed |
| AZO>ORLY | related | 1 | 1 | 0 | 0 | 1 independent event, 3 needed |
| CHWY>CL | candidate | 1 | 1 | 0 | 0 | 1 independent event, 3 needed |
| CHWY>TSCO | candidate | 1 | 1 | 0 | 0 | 1 independent event, 3 needed |
| FDX>FDXF | related | 1 | 1 | 0 | 0 | 1 independent event, 3 needed |
| FIS>ADP | candidate | 1 | 1 | 0 | 0 | 1 independent event, 3 needed |
| FNV>RIO | candidate | 1 | 1 | 0 | 0 | 1 independent event, 3 needed |
| GIII>COLM | related | 1 | 1 | 0 | 0 | 1 independent event, 3 needed |
| MOD>JCI | candidate | 1 | 1 | 0 | 0 | 1 independent event, 3 needed |
| MOD>VRT | candidate | 1 | 1 | 0 | 0 | 1 independent event, 3 needed |
| NEE>D | related | 1 | 1 | 0 | 0 | 1 independent event, 3 needed |
| ROIV>IMVT | candidate | 1 | 1 | 0 | 0 | 1 independent event, 3 needed |
| VZ>TDS | candidate | 1 | 1 | 0 | 0 | 1 independent event, 3 needed |
| WLY>WLYB | related | 1 | 1 | 0 | 0 | 1 independent event, 3 needed |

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
- The claim rule (claims-v2) applies to new processing only; stored rows are immutable. A graph link's direction becomes a claim when either record supports it on its own: the past-events record (read against the primary's stated direction; no clear primary direction, no support) or the scored record.
- news_claim_outcomes, the old scorer's table, is no longer read or written.
