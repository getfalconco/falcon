# News Process: cost cut (process-v1.4)

Date: 2026-12-16. Models unchanged: Opus 5.5 (`claude-opus-5-5`) for Process,
Haiku 5.5 for the primary picker and the origin check. No paid model call was
made for this work: the Anthropic key has returned 401 since 2026-12-12, and
every test mocks the client. All database reads were read-only.

## Data used

- `news_processing`: 1,612 auto attempts (2026-12-07 11:18Z to 2026-12-11
  02:24Z). Of these, 1,600 are done and 12 failed. The done rows split into
  1,472 full analyses ($105.18) and 128 follow-ups ($0.09). There is 1 manual
  attempt. The impact mix is 476 High and 1,136 Mid.
- Stored `result.usage` per attempt (Opus plus the Haiku picker and origin
  check). Origin usage is stored separately and subtracted. Picker usage is
  estimated at about 517 input and 35 output tokens per article.
- Volumes: stories by newest classification impact, by New York event day.
  Classification stopped on 2026-12-10 when the credit ran out, so the real
  last 7 days (12-10 to 12-16) are nearly empty. **The estimate therefore uses
  the last 7 full live days, 2026-12-03 to 2026-12-09: 936 High and 2,928
  Mid**, about 4,065 High and 12,716 Mid a month (x 30.4 / 7).
- Members' tickers: `onboarding_responses` has 1 row, and its watchlist is
  empty. **Today, 0 Mid stories touch a member's holdings.**

## What changed

| Item | Change | Files |
|---|---|---|
| 1 | The auto job takes High only. `AUTO_IMPACTS = ["high"]`; the SQL filters on it; `planAuto` returns Mid as `notAuto`. | `lib/news/process/auto.ts` |
| 2 | Opening a story's card (`GET /api/news/process?...&open=1`) claims and starts a Mid story that has never been processed. The claim's unique index is the lock: two opens start one run and both poll it. The result is stored once and read by every later viewer. Opens count against the manual daily cap. The loading state is the card's existing "Processing..." state. High and Low stories never start on open. | `lib/news/process/server.ts`, `app/api/news/process/route.ts`, `NewsProcessCard.tsx` |
| 3 | Strict same-event dedupe runs before step zero. A story whose event was already analyzed reuses that analysis with its own header, and records `duplicateOf` and the rule. It makes no model call, costs $0 and makes no claims. In one auto run, two stories of the same event never run at the same time; the second waits for the next run and is reused. The card shows "Same event as ...". | `lib/news/process/dedupe.ts` (new), `run.ts` `processAttempt`, `auto.ts`, `types.ts`, `NewsProcessCard.tsx` |
| 4 | The single cache breakpoint stays on the system prompt, now with the 1-hour TTL. The output schema is cached with it, and the story's material follows it. Live and batch calls share one request builder (`opusParams`), so they send the same prefix. 1-hour writes are priced at 2x input in `opusCost`. No breakpoint was added on the user message: only 7 of 1,472 analyses (0.5%) needed the retry call that would read it. | `prompt.ts` (`SYSTEM_BLOCKS`, `SYSTEM_CACHE_TTL`), `run.ts` |
| 5 | Message Batches run inside the existing news-classify job (news-process-auto step), with no waiting. Each run does three steps. (1) It collects ended batches; each answer becomes the story's `news_processing` attempt (trigger auto, half-price usage). (2) It queues Mid stories that name a member's ticker, are 1 to 24 h old and were never opened. (3) It prepares everything queued: the pipeline runs up to the model call, which is captured, not made. A follow-up or same-event story is stored at once. The rest go in one batch. The user message hash and the step zero answers are kept. At collect time the answer is used only if the material is unchanged, and a retry is a live call. Batch requests omit the server-side fallback, which batches do not take. A new `backfill` command queues older stories for the next batch. Every step does nothing while the table is missing. | `lib/news/process/batch.ts` (new), `packages/engine/src/cli/news-process-auto.ts`, migration `20261221` |
| 6 | The directional hypotheses step is removed. No claims or hypotheses are built (`claims: []`); `claimsBlocked` explains why. A linked company's direction learned from the price record (`directionBasis: "record"`) becomes unclear. A stated effect and the primary's direction stay. The system prompt sentence was updated, and `PROCESS_PROMPT_VERSION` moved to `process-v1.4`. `claims.ts`, the scoring scripts and stored rows are unchanged. | `run.ts`, `prompt.ts`, `types.ts` |

No LLM produces a number or score. Dedupe, batching and routing are
code-only, and a duplicate copies the stored analysis.

## Item 3: how many of the last 1,612 were the same event

The comparison runs in processing order. A story counts as a duplicate when an
earlier full analysis matches it. Follow-ups (128) are not counted; they were
already linked to their original.

**Strict (implemented):** the newest classification names the same primary
company and the same event type, the earliest times are at most 6 h apart,
and analyst ratings and "other" are excluded. Roots are full analyses only,
never a duplicate.

| Definition | Duplicates of 1,472 full analyses | Spend on them |
|---|---|---|
| **Strict, as implemented** | **609 (41.4%)**: 245 High, 364 Mid | **$51.29 of $105.18 (48.8%)** |
| Strict, within High only | 232 of 448 High (51.8%) | $21.57 |
| Strict, within Mid only | 295 of 1,024 Mid (28.8%) | $23.16 |
| Same primary and type, 6 h, all types | 651 | $54.15 |
| Same primary and type, 24 h, all types | 784 | $63.98 |
| **Loose: same primary, any type, 24 h** | **864 (58.7%)** | **$70.21** |
| Loose: same primary, any type, 6 h | 716 | $59.47 |
| Headline word overlap 0.5 or more, same primary, 6 h | 132 | |
| Same SEC accession number | 0 | |

The 6 h strict pairs split by type as follows:

| Event type | Pairs |
|---|---|
| earnings_result | 350 |
| m_and_a | 73 |
| guidance_change | 41 |
| fda_or_clinical | 39 |
| buyback_dividend | 37 |
| equity_offering_dilution | 31 |
| analyst_rating (excluded) | 17 |
| executive_change | 16 |
| contract_win_loss | 16 |
| regulatory_or_legal | 11 |
| other types | 20 |

Analyst rating pairs were mostly different brokers, so they are separate
events, and "other" is too broad to merge.

Examples (strict):

- "Toll Brothers stock sinks 9% on EPS miss despite revenue beat" (1.4 h
  after "Toll Brothers Reports FY 2026 Fourth Quarter Results").
- "Array Digital Infrastructure, Inc. to Sell C-Band Spectrum Licenses to
  Verizon for $1.5 billion", plus three other articles about the same sale,
  all after the TDS 8-K that announced it.
- "Verizon strikes $8 billion in deals for Fidium fiber and Array spectrum"
  and the Reuters story, both after Verizon's own release.
- The same pattern repeats elsewhere: a news article after the company's
  8-K or 6-K (SUNB, CEG, SFIX, BIDU), and several articles on one guidance
  update (LULU) or one deal (BMY and Halia).

The loose definition would also merge different events of one company on one
day, for example a dividend and an executive change. That is why the strict
one is implemented.

## Item 4: cache hit rate

**Before (measured from stored usage, 1,472 Opus analyses):**

- Cached prefix: about 3,290 tokens a call (the system prompt plus the
  output schema).
- 81.6% of prefix tokens were cache reads (4.07M read, 0.91M written).
- Of all Opus input tokens, 32.0% were cache reads (7.73M uncached input).
- Calls came 0.2 min apart (median), because Mid and High ran together.

**After (projected, not measured; no call can be made):** simulated on the
real start times of the High stories that are left after dedupe, with the
1-hour TTL.

| | Before (measured) | After, 1-hour TTL (projected) | After with the old 5-minute TTL (projected) |
|---|---|---|---|
| Prefix tokens read from cache | 81.6% | **87.0%** | 36.1% |
| Share of all Opus input tokens read from cache | 32.0% | **29.0%** | 12.0% |
| Prefix cost per call | $0.0036 | $0.0040 | $0.0108 |

Calls become sparse once Mid and duplicates are gone. With the old TTL, the
cache would go cold between runs. With the 1-hour TTL, the prefix hit rate
rises a little. The share of all input read from cache falls, because High
stories carry more story material per call. Caching is a small lever here:
output is about 65% of the bill, and the story material is about 60% of
input.

## Item 7: monthly cost, before and after

### Measured per-story costs (the claude-api skill's Opus 5.5 prices)

The prices are $4 input, $20 output, $0.20 cache read, $5 for a 5-minute
write and $8 for a 1-hour write per million tokens. The Message Batches API
takes 50% off.

| | Cost |
|---|---|
| Full analysis, High | $0.0892 |
| Full analysis, Mid | $0.0637 |
| Follow-up | $0.0007 |
| Follow-up share, High | 5.5% |
| Follow-up share, Mid | 9.1% |
| Duplicate | $0 |
| Mid in a batch | $0.0432 if no cache hit inside the batch (used below); $0.0304 if every request hits |

### Before

| | Per month |
|---|---|
| High (4,065 stories) | $343 |
| Mid (12,716 stories) | $737 |
| **Total, uncapped** | **$1,080** |
| With today's $40 a day auto cap | $860 (busy days stop at the cap, so Mid stories go unprocessed) |

### After, item by item, applied in order

| Step | Monthly cost | Change |
|---|---|---|
| Before (uncapped) | $1,080 | |
| 1. Auto takes High only | $343 | **-$737** |
| 3. Dedupe (51.8% of High full analyses reused) | $165 | **-$178** |
| 4. 1-hour TTL on the system prompt | $166 | +$1 against today's measured hit rate, and -$12 against keeping the 5-minute TTL under the new cadence (prefix $0.0108 a call down to $0.0040) |
| 6. Directional hypotheses removed | $166 | $0: claims were built in code from the model's answer, with no model tokens of their own |
| 2. Mid on demand (opens, processed live) | +$0 / +$26 / +$79 | scenarios S0 / S1 / S2 below |
| 5. Holdings Mid through batches | +$0 / +$18 / +$53 | -$0 / -$9 / -$26 against processing them live |
| **Total after** | **$166 / $211 / $299** | **-85% / -81% / -72% against $1,080** |

Scenarios for Mid processed on demand:

- **S0, today:** no member has tickers, and members have no way to open a
  story's analysis (only the admin card).
- **S1:** 5% of Mid stories opened and 5% touching holdings.
- **S2:** 15% opened and 15% touching holdings.

Mid processed on demand also gets the Mid-only dedupe rate (28.8%).

### Assumptions

- Volumes come from 2026-12-03 to 2026-12-09, as stated above, scaled to a
  30.4-day month. Per-story costs, follow-up shares, dedupe rates and cache
  cadence come from the 1,612 attempts of 12-07 to 12-11.
- Dedupe rates are measured where every Mid and High story was processed.
  With High only, the High-within-High rate (51.8%) is used.
- On-demand Mid shares (S1, S2) are assumptions; nothing measures them today.
- Batch: no cache hit inside a batch is assumed (worst case, best effort
  according to the docs), and the 1-hour write is paid on every request.
- Haiku step zero costs are part of the measured per-story costs.
- Backfills are not included. A backfilled High story costs about $0.045
  through a batch, against $0.089 live.
- Failures (12 rows, $0.05) are ignored.

## Unapplied migration

- `apps/web/supabase/migrations/20261221_news_process_batches.sql` creates
  the `news_process_batches` table (service role only), which is the queue
  for item 5. It is **not applied** and **not registered** in
  `packages/engine/scripts/migrate.ts`. Until it is applied, the batch steps
  log one line and do nothing. Items 1 to 4 and 6 need no schema change: the
  trigger values stay `manual` and `auto`, and `duplicateOf` lives in the
  result JSON.

## Needs approval

1. **Applying migration 20261221.** Item 5 stays inactive until it is
   applied.
2. **The member open trigger.** Members see only labels today: the
   analysis link exists only on the admin card and local admin. So an "open"
   is the admin card's GET with `open=1`. A member-facing trigger needs a
   member route and its own cap; it was not added.
3. **When an open and a batch overlap, the open wins.** If a member opens a
   holdings story while its batch is running, it is processed live and the
   batch answer is dropped (superseded), so that story is paid twice. This
   is rare by construction, because only stories unopened for an hour are
   batched.
4. **Member labels lose record-based directions.** A linked company that
   used to show "likely down" from its own price record now shows unclear
   on new analyses. The stock page reads `result.affected` direction. Old
   rows are unchanged.
5. **On-demand Mid uses the manual cap ($10 a day).** The cap is shared with
   clicks. Raise `NEWS_PROCESS_DAILY_CAP_USD` if opens should go further.

## Tests

- New `lib/news/process/cost.test.ts`, 11 tests, all with mocked clients,
  covering:
  - High-only auto, and the in-run same-event guard.
  - Mid on demand: one claim and one dispatch on open, nothing for High and
    Low.
  - Dedupe rules and the reused analysis ($0, no model call).
  - cache_control placement: one breakpoint, on the system prompt, with the
    1-hour TTL, and the same prefix in batch requests without the fallback.
  - Batch pricing.
  - Batch queue, submit, wait and collect, including superseded, expired,
    the material-changed guard, the live retry and the step zero replay.
  - Dropped record directions.
- Two auto tests in `origin.test.ts` were updated for High-only.
- All 63 tests in `lib/news/process` pass. tsc is clean for apps/web (except
  stale `.next/types` for a deleted `zz-graph-check` page) and for
  packages/engine. `next lint` is clean on the changed files.
