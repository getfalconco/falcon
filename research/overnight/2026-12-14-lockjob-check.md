# Lock job check: when Databento publishes the snapshot, and how v2 does on the previous session's snapshot

Checked Mon 2026-12-14, around 12:30 New York (17:30 UTC). Everything was read-only: no merge, no push, no migrations, no DB writes, no LLM calls, no Databento data pulls. Not committed.

Open decision (from the earlier chat): A = lock a separate forecast built only from price history, B = Databento live licence, C = another licensed intraday options source, D = Yahoo delayed options (its terms forbid this use). The rule tested here is a fifth path: keep Falcon v2 and lock at 16:30 ET using the newest snapshot that exists at that moment.

## 1. When Databento's historical API has a session's OPRA data

### Live metadata check: not possible from here

There is no Databento key on this machine. I checked `apps/web/.env.local`, the other `.env*` files, the process environment, the Windows user and machine environment, and the engine config (`packages/engine/src/env.ts` reads only `apps/web/.env.local`). The key exists only as a GitHub secret. An unauthenticated `metadata.get_dataset_range?dataset=OPRA.PILLAR` returns HTTP 401 `auth_authentication_failed`. So I could call neither `get_dataset_range` nor `get_dataset_condition` for today, and could not repeat them during the run.

### Best available evidence: the options-daily job's own range checks (GitHub Actions logs, read-only)

Every options-daily run calls `metadata.get_dataset_range("OPRA.PILLAR")` with the key, then picks the newest session whose 15:45 ET cbbo-1m minute ends inside the range (`chains.ts pickSnapshot`: range end must be at or after 15:46 ET). It logs the session it picked ("names priced at YYYY-MM-DD 15:45 ET"). Reading the logs of all 64 runs since 2026-12-04 (`gh run view --log`) brackets when each session entered the historical range:

| Session (15:45 ET snapshot) | Latest run that did NOT have it (ET) | First run that had it (ET, run start) |
|---|---|---|
| Thu 12/03 | Fri 12/04 07:31 | Fri 12/04 16:05 |
| Fri 12/04 | Sat 12/05 04:35 | Sat 12/05 09:35 |
| Mon 12/07 | Tue 12/08 07:31 | Tue 12/08 11:58 |
| Tue 12/08 | Wed 12/09 08:18 | Wed 12/09 14:12 |
| Wed 12/09 | Thu 12/10 07:30 | Thu 12/10 10:45 |
| Thu 12/10 | Fri 12/11 07:30 | Fri 12/11 11:55 |
| Fri 12/11 | Sat 12/12 06:48 | Sat 12/12 10:54 |
| Mon 12/14 (today) | Mon 12/14 07:30: newest was Fri 12/11 (the last run so far; the session is still trading) | not yet |

- No run on the session's own evening had it. The 16:08 ET run on 12/10, the 17:03 and 17:13 ET runs on 12/11, and every 17:03 / 20:30 / 00:30 ET run found only the previous session.
- So for every session from 12/03 to 12/11, OPRA cbbo-1m entered the historical range the next day: always after about 07:30 ET, and by 09:35 to 14:12 ET where the bracket is tight. This matches when options_daily first stored each session (10:52 to 14:19 ET next day; branch doc `research/earnings-lock/dry-run-2026-12-07.md`).
- Implication: at 16:30 ET on a lock day L, the newest snapshot available is the previous session's (P = the session before L). Today's 15:45 snapshot will most likely appear Tuesday late morning. The margin before 16:30 is usually 2 to 6 hours, but one session (12/08) was ready only at about 14:12 ET, and 12/03 is pinned only to before 16:05 ET.

### Databento docs (docs, not a live check)

- [Choose a service](https://databento.com/docs/quickstart/choose-service): the historical service covers "Historical and delayed intraday data within the exchange's live data restrictions". The live service covers "Intraday data from within the last 24 hours and real-time data", and monthly licence fees apply there.
- Databento's licensing material treats data within 24 hours of receipt as real-time, which needs a licence. Data older than that is historical.
- The [OPRA.PILLAR](https://databento.com/docs/venues-and-datasets/opra-pillar) and [get_dataset_range](https://databento.com/docs/api-historical/metadata/metadata-get-dataset-range) pages give no publication time. The range depends on the account's entitlements.
- So the next-day publication seen above is consistent with an account that has no live licence (option B). Nothing in the docs promises a fixed time of day.

## 2. Backtest: Falcon v2 on the previous session's 15:45 snapshot

### The original backtest

`research/earnings-forecast/report_v2.md`, generated 2026-11-29 by `research/earnings-forecast/run_v2.ts`. It used 8,384 events, reaction days 2025-02-10 to 2026-11-16. Falcon v2 MAE 4.62 pp, event-only implied (Method B) MAE 5.28 pp, naive 4.83 pp. Coverage was 79.2% for the 80% interval and 49.7% for the 50% interval. v2 beat naive by 0.21 pp [0.17, 0.25].

### Why those 8,384 events cannot be rerun on the previous session

The original events' straddles are in `forecast_matchups` (9,406 rows, one per release, `options_session` = the lock session only). The raw Databento quotes behind them are not on this machine: `packages/engine/.cache/databento` does not exist. `options_daily` starts 2026-11-13, and its per-session display straddle (`earnings_straddle_daily`) starts 2026-11-24. So no original event has a stored previous-session snapshot. A rerun on that set would need a Databento pull, which was not allowed. The whole first-expiry backfill cost $0.21, so a previous-session backfill would likely be cheap, but that is your call.

### What was run instead (identical events in both variants)

1. **Main test, stored straddles.** Every release with a known time (before the open or after the close) whose straddle `options_daily` holds at both the lock session's 15:45 and the previous session's 15:45. Reactions run up to 2026-12-11, the last close in `prices_daily`. The code is the production function `computeFalconV2` (`packages/engine/src/forecast/earnings-lock.ts`, shared by the card and the lock) with the live parameters `earnings-move.params.json` (fit 2026-11: c 0.6, w 0.55, residual quantiles from 8,617 past forecasts). Realized move = |close(reaction) / close(session before) - 1|, as in the backtest. The backtest's hygiene rules were applied: option spot within 10% of that session's close, no split within 5 sessions, no zero volume. The only change between the two variants is the snapshot: its straddle, its session, T1 (one more session for the previous-session snapshot) and the daily-variance window ending before it.
2. **Check, stand-in straddle.** For a wider set I used a stand-in straddle built from `options_daily`'s stored term structure on both sessions. It takes the ATM IV of the first expiry on or after the reaction, with implied = 0.798 x IV x sqrt(T1 / 252). Same code, parameters and rules otherwise.

Scratch scripts and per-event rows (not in the repo): `C:\Users\zelqd\AppData\Local\Temp\claude\be17e0526b1cabeb\0e8d8fa7-9b86-4e99-988f-1fae72bc627b\scratchpad\bt\prevsnap.mts`, `proxy.mts`, `prevsnap-rows.csv`, `prevsnap-out.json`, `proxy-out.json`.

### Results

Differences are previous session minus lock session, in percentage points. 95% intervals come from a paired bootstrap that resamples whole reaction sessions (10,000 draws). Coverage changes are also shown as the number of events that fell inside one variant's interval but not the other's.

**Main test (stored straddles):** 51 events, 51 stocks, 8 reaction sessions, 2026-12-01 to 2026-12-11. Losses: 69 had no previous-session straddle, 11 no lock-session straddle, 15 neither, 29 react after 12/11, 5 had too few past reactions.

| | Original backtest (lock day) | Lock-session snapshot | Previous-session snapshot | Difference [95% CI] |
|---|---|---|---|---|
| N | 8,384 | 51 | 51 (same events) | |
| v2 MAE | 4.62 | 6.32 | 6.36 | +0.03 [-0.07, +0.15] |
| Event-only implied MAE | 5.28 | 6.22 | 6.45 | +0.23 [-0.12, +0.63] |
| Raw straddle MAE | 5.94 | 6.96 | 7.15 | |
| Naive MAE (unchanged) | 4.83 | 7.14 | 7.14 | |
| 80% coverage | 79.2% | 84.3% | 82.4% | -2.0 [-5.3, 0]; 1 event inside only with the lock-session snapshot, 0 the other way |
| 50% coverage | 49.7% | 41.2% | 43.1% | +2.0 [0, +8.3]; 0 inside only with the lock-session snapshot, 1 the other way |

By report timing (main test):

| Timing | N (sessions) | v2 MAE lock / previous | Difference [95% CI] | Event-only MAE lock / previous | 80% lock / previous | 50% lock / previous |
|---|---|---|---|---|---|---|
| Before the open | 19 (6) | 5.89 / 5.87 | -0.02 [-0.20, +0.16] | 5.31 / 5.20 | 73.7% / 73.7% | 31.6% / 36.8% |
| After the close | 32 (7) | 6.58 / 6.64 | +0.07 [-0.00, +0.17] | 6.76 / 7.20 (+0.44 [+0.17, +0.78]) | 90.6% / 87.5% | 46.9% / 46.9% |

**Check (stand-in straddle):** 92 events, 15 reaction sessions, 2026-11-17 to 2026-12-11.

| | Lock session | Previous session | Difference [95% CI] |
|---|---|---|---|
| v2 MAE | 5.62 | 5.65 | +0.04 [-0.06, +0.18] |
| Event-only implied MAE | 6.26 | 6.24 | -0.02 [-0.27, +0.26] |
| 80% coverage | 81.5% | 81.5% | 0.0 [-3.0, +2.8]; 1 event flipped each way |
| 50% coverage | 43.5% | 42.4% | -1.1 [-3.2, 0]; 1 flip |
| Before the open (37) v2 MAE | 5.24 | 5.32 | +0.08 [-0.13, +0.32] |
| After the close (55) v2 MAE | 5.87 | 5.88 | +0.01 [-0.12, +0.13] |

Other notes:
- The straddle moved by a median of 5.3% between the two snapshots, but v2 moved by only 2.4%, because v2 puts about 33% of its weight on the options part (w x c = 0.55 x 0.6).
- There is no systematic shift: mean v2 was 7.24% on the lock-session snapshot and 7.25% on the previous session's. Every pair used the same expiry.
- The MAE levels of these December events (realized moves average 9.4%) are not comparable to the original backtest's levels. Only the paired differences matter.

### Reading

- On identical events, the previous session's snapshot gives the same v2 MAE within noise: +0.03 pp (main test) and +0.04 pp (check), and both intervals include zero.
- 80% and 50% coverage are unchanged within one or two events.
- The options part alone is worse after the close in the main test (+0.44 pp, significant). For an after-close report, the previous session is two sessions before the reaction. The blend absorbs most of this.
- These samples are small (51 and 92 events, 8 and 15 sessions). The upper bounds (+0.15 to +0.18 pp) cannot rule out a loss close to v2's whole 0.21 pp edge over naive in the original backtest. "About the same" here means no detectable difference, not proven equivalence.

## 3. Recommendation

The previous session's snapshot performs about the same, so I recommend your rule:

**Lock at 16:30 ET with the latest 15:45 snapshot actually available at that moment, and record which session it came from.**

- In practice this is the previous session's snapshot. Databento publishes each session the next morning or midday, 2 to 6 hours before 16:30.
- Record `snapshot_session` (it already exists on the row) and the lag in sessions, and count these rows as scored. Today the branch counts only lock-session rows (`scored`), and `lockCandidates` accepts only the lock session's snapshot. So this needs a code change and a `LOCK_VERSION` bump, which I have not made.
- It keeps the real Falcon v2 at no new cost. That makes it better than A, which locks a different model, and avoids B and C, which are new licences. D stays ruled out.
- Worth adding when you implement it: if the newest snapshot is older than the previous session (Databento late past 16:30, as nearly on 12/08), lock anyway with lag 2 and flag it, or retry at 17:30 inside the existing window. Lag-2 snapshots were not tested here.
- Optional, for certainty: backfill the previous-session straddle for the original 8,384 events, with `get_cost` first. It is probably cheap. Then rerun `run_v2.ts` on it to confirm on the full set.

## Caveats

- No live Databento metadata call was possible (no key locally). The timing comes from the CI job's logged range decisions, which are bracketed, not exact timestamps. `get_dataset_condition` was not checked.
- The previous-session test is not on the original event set. It covers 51 events (stored straddles) and 92 events (stand-in), all from Nov 17 to Dec 11, a single short period with large moves.
- Timing in these tests comes from the current `earnings_calendar` and the stored straddle's fields, not from 8-K acceptance times as in the original backtest: `historical_events` stops at about 2026-11-17.
- Both variants use one parameter set (the 2026-11 fit) instead of monthly refits. The intervals were not recalibrated for a snapshot that is one session older.
- Monday locks will use Friday's snapshot, three calendar days old. These tests include such cases but did not split them out.
