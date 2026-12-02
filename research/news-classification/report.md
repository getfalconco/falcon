# News classification v1: report

Generated 2026-12-02T19:23:08.776Z by `pnpm --filter @falcon/engine run news-classify -- report --files .cache/news-classify/sample`. Model `claude-haiku-5-5`, prompt version `news-v1.0`. Source: the local sample files (packages/engine/.cache/news-classify/sample), not the database.

## Pre-filter (whole store, no model)

- Source rows: 49600. Stories after dedupe: 49439.
- Linked as exact duplicates (same headline or URL): 37. Linked as near duplicates: 124.
- Labeled impact none by rule (no model call, kept and hidden from feeds): buy_teaser 20, what_if 11, listicle 3.
- Stories left for the model: 49405.

The news sweeper dropped clickbait before storing until this change, so the stored rows hold only what slipped past the older rules; the counts above are what the new rule groups catch among them.

## Sample run

- 85 stories (ok 80, prefiltered 5), run 2026-12-02T18:43:34.869Z.
- Tokens: 47766 input, 227612 cache read, 11824 cache write, 17615 output. Cost $0.0173 at list price.
- Impact: low 46, mid 18, none 10, high 6.
- Event type: other 22, earnings_result 11, m_and_a 11, analyst_rating 8, equity_offering_dilution 6, executive_change 5, debt_financing 4, guidance_change 3, contract_win_loss 3, activist_or_13d 3, buyback_dividend 2, geopolitical 1, regulatory_or_legal 1.
- Confidence: medium 37, high 28, low 15.
- Dropped tickers: FTNT (graph_link_without_direction), CRDO (graph_link_without_direction), ALAB (graph_link_without_direction), FTNT (graph_link_without_direction), CRDO (graph_link_without_direction), CRI (graph_link_without_direction), INTC (graph_link_without_direction), SAFX (not_in_universe).

## Test case: Marvell's Dec 1, 2026 earnings

The 8-K (item 2.02), the two 425 filings on the Lumentum deal filed the same evening, and the articles about the results and the spillover to optics and interconnect names.

| story | published | headline | impact | event type | affected (role, direction, channel) |
|---|---|---|---|---|---|
| news:144270825 | 2026-12-01 21:05Z | Marvell Technology, Inc. Reports Third Quarter of Fiscal Year 2027 Financial Results and Provides Update on Lu | mid | earnings_result | MRVL (primary, unclear, sentiment); LITE (other, unclear, capital) |
| filing:1110465926133339 | 2026-12-01 21:06Z | MRVL 8-K: Results of Operations. Marvell Technology, Inc. Reports Third Quarter of Fiscal Year 2027 | low | earnings_result | MRVL (primary, unclear, sentiment) |
| filing:1110465926133342 | 2026-12-01 21:06Z | LITE 425: Merger or Deal Communication. Pursuant to Section 13 or 15(d) of the Securities Exchange Act of 1934 | low | m_and_a | LITE (primary, unclear, other) |
| filing:1110465926133394 | 2026-12-01 21:43Z | MRVL 425: Merger or Deal Communication. under the Securities Exchange Act of 1934 | none | other | MRVL (primary, unclear, other) |
| news:144271222 | 2026-12-01 21:44Z | Marvell beats Q3 estimates, Q4 revenue outlook tops consensus | high | earnings_result | MRVL (primary, positive, demand) |
| news:144271150 | 2026-12-01 22:13Z | Marvell Stock Falls After Earnings as Details of $115 Billion Lumentum Bet Emerge | mid | earnings_result | MRVL (primary, negative, sentiment); LITE (other, unclear, capital) |
| news:144271218 | 2026-12-01 23:04Z | MRVL Stock Drops 5% After-Hours As Q4 Sales Outlook Misses Lofty Wall Street Hopes | high | guidance_change | MRVL (primary, negative, sentiment) |
| news:144274818 | 2026-12-02 00:14Z | What Marvell Technology (MRVL) Said on Its Q3 Earnings Call | high | guidance_change | MRVL (primary, positive, demand) |
| news:144278634 | 2026-12-02 02:07Z | Marvell CEO Calls ‘Scale-Up And Scale-In’ Key To Lumentum Deal — Sees $11B In Additional Sales By 2031 | low | m_and_a | MRVL (primary, unclear, capital); LITE (primary, unclear, capital) |
| news:144296947 | 2026-12-02 11:47Z | Marvell Shares Fall 7% as Lumentum Acquisition Concerns Overshadow Record Revenue and Improved Outlook | mid | m_and_a | MRVL (primary, negative, capital); LITE (other, mixed, capital) |
| news:144297671 | 2026-12-02 13:53Z | Astera Labs Stock Sinks After Marvell’s CEO Says There’s “No Longer a Market” for UALink Switches | low | other | MRVL (primary, unclear, sentiment); ALAB (competitor, negative, competition) |
| news:144298207 | 2026-12-02 14:02Z | Marvell Falls 6% Despite Raised Outlook as Jefferies Cuts Price Target to $250 From $450; Lumentum Drops 6%, N | low | analyst_rating | MRVL (primary, negative, sentiment); LITE (other, negative, sentiment); NVDA (competitor, unclear, sentiment) |
| news:144299957 | 2026-12-02 15:15Z | Astera Labs, Coherent, Applied Optoelectronics Drop. Why Marvell Hit Networking Stocks. | low | earnings_result | MRVL (primary, unclear, sentiment); ALAB (competitor, negative, sentiment); COHR (peer, negative, sentiment); AAOI (peer, negative, sentiment) |
| news:144299969 | 2026-12-02 15:53Z | Applied Optoelectronics Falls 6% as Marvell’s Report Hits Optics and Networking Stocks; Coherent Drops 3%, Lum | low | earnings_result | MRVL (primary, mixed, sentiment); AAOI (peer, negative, sentiment); COHR (peer, negative, sentiment); LITE (peer, negative, sentiment) |

Summaries:

- news:144270825: Marvell Technology reported its third quarter of fiscal year 2027 financial results and provided an update on the Lumentum transaction.
- filing:1110465926133339: Marvell Technology reported results for the third quarter of fiscal year 2027 in an 8-K filing dated December 1, 2026.
- filing:1110465926133342: Lumentum Holdings Inc. filed a Form 425 merger or deal communication, but the excerpt contains only boilerplate cover-page text.
- filing:1110465926133394: Marvell filed a Form 425 merger communication containing standard forward-looking statements cautionary language, with no deal terms stated in the text.
- news:144271222: Marvell Technology reported third-quarter fiscal 2027 adjusted earnings and revenue slightly ahead of analyst expectations, and its fourth-quarter revenue outlook came in well above consensus.
- news:144271150: Marvell reported 52% year-over-year revenue growth, while its deal to acquire Lumentum drew attention and its stock fell after earnings.
- news:144271218: Marvell Technology reported strong third-quarter revenue growth driven by artificial intelligence chip demand, and its shares fell after-hours as the Q4 sales outlook missed lofty Wall Street hopes.
- news:144274818: Marvell Technology raised its fiscal 2028 revenue outlook to more than $22 billion, citing accelerating demand for data center connectivity and switching products.
- news:144278634: Marvell CEO Matt Murphy said the Lumentum acquisition would deliver scale-up and scale-in strategic benefits that strengthen the interconnect business growth potential.
- news:144296947: Marvell shares fell 7% pre-market over concerns about the regulatory outlook for its proposed $115 billion acquisition of Lumentum, despite stronger-than-expected quarterly results.
- news:144297671: Marvell's CEO said there is no longer a market for UALink switches, and Astera Labs shares slid in after-hours trading even though the company was not named.
- news:144298207: Marvell shares fell 6% despite a raised outlook, as Jefferies cut its price target to $250 from $450 amid analyst disagreement over its Lumentum bet.
- news:144299957: Astera Labs, Coherent and Applied Optoelectronics shares dropped as Marvell earnings sent jitters through the networking sector.
- news:144299969: Marvell raised its outlook, but price target cuts followed and optics stocks Applied Optoelectronics, Coherent and Lumentum fell.

Affected across the case (role/direction): MRVL primary/unclear, primary/positive, primary/negative, primary/mixed; LITE other/unclear, primary/unclear, other/mixed, other/negative, peer/negative; ALAB competitor/negative; NVDA competitor/unclear; COHR peer/negative; AAOI peer/negative.
Required tickers present: LITE yes, AAOI yes, COHR yes, ALAB yes.

## Measurement

Outcome rows: 154 (ok 88, no_prices 66). Every number below comes from prices; none from the model.

Observations: 88 ticker-window outcomes with prices, 86 after keeping one per ticker, entry session, window and impact level.

### Window 1 session (t open to the close of session t+0)

By impact, primary tickers:

| group | n | median abs AR | 95% CI (bootstrap) | direction hits | Wilson 95% low |
|---|---:|---:|---|---:|---:|
| high | 2 | 3.33% | 0.51% to 6.15% | 0/1 (0%) | 0% |
| mid | 8 | 2.33% | 0.73% to 3.82% | 2/6 (33%) | 10% |
| low | 17 | 0.96% | 0.39% to 1.99% | 1/4 (25%) | 5% |
| none | 5 | 0.64% | 0.38% to 5.53% | n/a | n/a |

By impact, linked tickers (every role but primary):

| group | n | median abs AR | 95% CI (bootstrap) | direction hits | Wilson 95% low |
|---|---:|---:|---|---:|---:|
| high | 2 | 1.56% | 1.05% to 2.06% | n/a | n/a |
| mid | 5 | 0.83% | 0.27% to 3.46% | 1/2 (50%) | 9% |
| low | 4 | 1.84% | 0.43% to 2.47% | 1/1 (100%) | 21% |
| none | 0 | n/a | n/a | n/a | n/a |

By event type, all roles:

| group | n | median abs AR | 95% CI (bootstrap) | direction hits | Wilson 95% low |
|---|---:|---:|---|---:|---:|
| activist_or_13d | 1 | 1.59% | n/a | n/a | n/a |
| analyst_rating | 6 | 1.36% | 0.36% to 5.78% | 1/4 (25%) | 5% |
| buyback_dividend | 1 | 1.73% | n/a | n/a | n/a |
| contract_win_loss | 5 | 0.83% | 0.05% to 2.14% | 1/3 (33%) | 6% |
| debt_financing | 1 | 0.78% | n/a | n/a | n/a |
| earnings_result | 1 | 3.46% | n/a | n/a | n/a |
| equity_offering_dilution | 1 | 0.39% | n/a | n/a | n/a |
| executive_change | 2 | 1.47% | 0.27% to 2.66% | n/a | n/a |
| geopolitical | 3 | 3.46% | 0.27% to 4.22% | 2/3 (67%) | 21% |
| guidance_change | 1 | 6.15% | n/a | 0/1 (0%) | 0% |
| m_and_a | 6 | 1.56% | 0.53% to 2.37% | n/a | n/a |
| other | 14 | 1.09% | 0.60% to 2.47% | 1/3 (33%) | 6% |
| regulatory_or_legal | 1 | 0.67% | n/a | n/a | n/a |

By role, all impact levels:

| group | n | median abs AR | 95% CI (bootstrap) | direction hits | Wilson 95% low |
|---|---:|---:|---|---:|---:|
| customer | 5 | 1.22% | 0.27% to 3.46% | 1/2 (50%) | 9% |
| other | 5 | 1.05% | 0.43% to 2.22% | n/a | n/a |
| peer | 1 | 2.47% | n/a | 1/1 (100%) | 21% |
| primary | 32 | 1.13% | 0.65% to 2.14% | 3/11 (27%) | 10% |

Gate (primary tickers, 1-session window): FAIL, medians are ordered but the bootstrap CIs overlap.

### Window 5 sessions (t open to the close of session t+4)

By impact, primary tickers:

| group | n | median abs AR | 95% CI (bootstrap) | direction hits | Wilson 95% low |
|---|---:|---:|---|---:|---:|
| high | 2 | 8.48% | 3.77% to 13.18% | 0/1 (0%) | 0% |
| mid | 8 | 4.00% | 2.68% to 9.75% | 2/6 (33%) | 10% |
| low | 17 | 2.15% | 1.38% to 6.89% | 1/4 (25%) | 5% |
| none | 5 | 4.76% | 0.31% to 13.43% | n/a | n/a |

By impact, linked tickers (every role but primary):

| group | n | median abs AR | 95% CI (bootstrap) | direction hits | Wilson 95% low |
|---|---:|---:|---|---:|---:|
| high | 2 | 4.37% | 2.91% to 5.84% | n/a | n/a |
| mid | 5 | 8.52% | 0.59% to 15.33% | 2/2 (100%) | 34% |
| low | 4 | 2.16% | 1.94% to 8.84% | 1/1 (100%) | 21% |
| none | 0 | n/a | n/a | n/a | n/a |

By event type, all roles:

| group | n | median abs AR | 95% CI (bootstrap) | direction hits | Wilson 95% low |
|---|---:|---:|---|---:|---:|
| activist_or_13d | 1 | 3.55% | n/a | n/a | n/a |
| analyst_rating | 6 | 1.33% | 0.49% to 13.26% | 1/4 (25%) | 5% |
| buyback_dividend | 1 | 1.12% | n/a | n/a | n/a |
| contract_win_loss | 5 | 5.46% | 0.59% to 15.33% | 1/3 (33%) | 6% |
| debt_financing | 1 | 2.94% | n/a | n/a | n/a |
| earnings_result | 1 | 3.00% | n/a | n/a | n/a |
| equity_offering_dilution | 1 | 2.06% | n/a | n/a | n/a |
| executive_change | 2 | 4.16% | 1.44% to 6.89% | n/a | n/a |
| geopolitical | 3 | 6.89% | 3.44% to 8.52% | 3/3 (100%) | 44% |
| guidance_change | 1 | 13.18% | n/a | 0/1 (0%) | 0% |
| m_and_a | 6 | 7.25% | 3.34% to 10.55% | n/a | n/a |
| other | 14 | 2.19% | 1.71% to 6.72% | 1/3 (33%) | 6% |
| regulatory_or_legal | 1 | 14.34% | n/a | n/a | n/a |

By role, all impact levels:

| group | n | median abs AR | 95% CI (bootstrap) | direction hits | Wilson 95% low |
|---|---:|---:|---|---:|---:|
| customer | 5 | 6.89% | 0.59% to 8.84% | 2/2 (100%) | 34% |
| other | 5 | 5.84% | 2.31% to 15.33% | n/a | n/a |
| peer | 1 | 2.01% | n/a | 1/1 (100%) | 21% |
| primary | 32 | 3.49% | 2.11% to 6.09% | 3/11 (27%) | 10% |

Gate (primary tickers, 5-session window): FAIL, medians are ordered but the bootstrap CIs overlap.

A sample this small cannot pass or fail the gate in a meaningful way; the numbers show the pipeline works end to end. The gate is meant for the backfill.

## Backfill cost estimate

Counted 2026-12-02T18:46:31.586Z: 49405 stories for the model out of 49439 (the rest are labeled by rule). System prompt and output schema 2963 tokens (the same in every request); story and context 597 tokens on average (count_tokens on 60 stories spread over the store); output assumed 400 tokens per story (JSON plus low-effort thinking).

- Live calls at list price (system prompt cached): $14.29.
- Message Batches API (half price), assuming no cache hits: $13.73; with cache hits on the system prompt: $7.15.
- By kind: 25956 article stories and 23449 filing stories (the store holds about 26,000 articles, pruned after 14 days, and about 23,000 filings, kept 90 days). Articles alone would be about 7.22 dollars at batch price without cache hits.
- Under $50. Not run: the user approves it separately (`news-classify -- backfill --submit --approved-usd N`).

## What is labeled in production

The full backfill is not run. Of the stories stored before the live job, only those of 2026-12-02 are labeled; the rest stay unlabeled. A story belongs to 2026-12-02 when its earliest timestamp (the earlier of event_at and published_at, the measure time) falls on that day in America/New_York time (2026-12-02T05:00:00.000Z to 2026-12-03T05:00:00.000Z). Rows from the 72 hours before are read too, so a 2026-12-02 row that repeats an earlier story joins that story (and stays unlabeled with it) instead of starting a new one.

- Counted 2026-12-02T19:19:36.000Z: 1201 rows make 1198 stories (1 exact and 2 near duplicates linked); 1196 go to the model (1051 articles, 145 filings), 2 are labeled by rule. Expected cost with live calls: $0.35 (batch would be $0.33; too small to be worth the batch wait). The day was still in progress when counted: the day run takes every row of the day stored by the time it runs, and the live job any that arrive after.
- How it runs: the first run of the News classify workflow after the migration (`news-classify -- day --date 2026-12-02 --once`, live calls, 4 at a time, at most $3 and 10 minutes per run) labels the day; when a run stops early the next scheduled run continues, and once a finished run leaves nothing it is skipped (news_classify_runs). A call that gets no answer at all (rate limit, outage) is not stored, so a later run tries it again.
- From then on the live job (every 15 minutes) labels only rows fetched since its last run, never stories that start before 2026-12-02 or more than a day before its window (rows a news sweep fetches again keep their old time), at most $1 a run and $2 in any 24 hours of live spend; at the cap it logs a warning and labels nothing until the trailing 24 hours fall under it again. Stories a stopped run left unlabeled are picked up by later runs within 72 hours.

## Choices made (the conservative option where it was ambiguous)

- Universe: a ticker is kept when it is in Falcon's news universe (public.news_sweep_state.universe, Finnhub's US common stocks, ADRs and REITs). A ticker the model gives that is in the universe but neither named in the text, tagged by the feed nor among the primary company's graph links is dropped too (reason not_in_text_or_graph), so no affected company comes from the model's own knowledge.
- event_at for articles is the publisher's time (event_at_basis published_at): v1 has no reliable earlier estimate, and a model-made time would put a model number into measurement. Stories that report a move after it happened ("X falls after Y's report") therefore start measuring after the move; their labels are judged on what came next.
- event_at for filings is the EDGAR acceptance time (news_filings.published_at once the filing header was read; the feed time for the few not yet enriched, basis sec_feed).
- Windows follow the engine's DRIFT_L convention: [t, t+1 session] is t's open to t's close, [t, t+5 sessions] is t's open to the close four sessions later.
- Abnormal return is the stock's buy-and-hold return minus its SPDR sector ETF's (no beta), sector from the SIC code (company-sic.json, sic-sectors.mjs), SPY when unknown. Stock prices are prices_daily (unadjusted, splits applied between entry and exit, prices_listings cuts honored); ETF prices are Yahoo bars, split-adjusted only. Dividends are ignored on both sides (at most a few basis points over 5 sessions).
- Tickers missing from prices_daily (about 1,600 tickers are there) get status no_prices and are left out of the statistics; no other price source is mixed in.
- Dedupe: articles merge on the same normalized headline (sharing a ticker) or the same URL within 72 hours, or on headline word overlap (Jaccard) of at least 0.85 with the same numbers within 36 hours, sharing a ticker. The bar is high so two analysts' notes on one company stay two events. Filings never merge (two filings are two events), and an article never merges with a filing, even when it is the same press release.
- A company that is only a graph link of the primary (the text does not name it) is kept only with a direction; listed as unclear it is dropped (graph_link_without_direction), since the story gave no reason to list it.
- Filings are classified on the text the store keeps: the headline built from the form and items, and the press release's lead (or the main document's opening). The Marvell 8-K's stored text is one sentence, so its label is conservative (low, direction unclear); the articles carry the numbers.
- "Key Takeaways" is a clickbait pattern in headlines only. Yahoo's analysis pieces also open their summary with "Key Takeaways", and those carry real news (rating changes), so the summary is not checked.
- Clickbait is now stored by the news sweeper (it was dropped before storing) and hidden at read time; news-clean.ts no longer deletes it.
- Statistics keep one observation per ticker, entry session, window and impact level, because many stories about one event measure the same move. The gate is read on primary tickers; it needs every level to have at least two observations.
- Direction hits count positive and negative labels only; mixed and unclear are left out, and a zero abnormal return is a miss.
- Impact is defined for the model as new information at publication time, and it is told to pick the lower level when unsure.
- Thinking is left on at effort low (the default adaptive mode); max_tokens 2048 leaves room for it and the JSON.
- A batch answer that fails validation gets its one retry as a live call (full price), then is stored as failed.

