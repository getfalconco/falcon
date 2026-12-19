# Analyst Office

The office of agents behind Falcon (spec: `Falcon_Analist_Ofisi_Sema.pdf`, 19 Dec 2026). Members only ever see Falcon: the Today feed and the chat box. Behind it, agents write immutable documents; Compliance clears each one before a member can see it; Falcon reads and runs the office through its tools.

This folder is the website's door (`server.ts`). The library itself is `packages/engine/src/office/`, shared by the website and the engine worker (the website imports engine code by relative path, as `lib/fund` and `lib/office-setup` do). Tables: `apps/web/supabase/migrations/20261226_analyst_office.sql` (applied to production 2026-12-19, registered in `packages/engine/scripts/migrate.ts`).

```ts
import { officeDb, officeSettings, planOf, memberViewer, searchDocs, enqueueJob /* ... */ } from "@/lib/office/server";
const db = officeDb(); // null without DATABASE_URL: answer 503
```

## Data model (spec section 9)

| Table | What | Who reads | Writes |
|---|---|---|---|
| `office_docs` | every document: `kind`, `scope`/`user_id`, `tickers`, `inputs` (doc ids), `facts` (each with `asOf`), `title`, `summary`, `body`, `status`, `run_id`, `job_id`, `cost_usd`, `day`, `known_at` | shared + cleared: every signed-in member; user + cleared: the owner | service role |
| `office_doc_index` (view) | `office_docs` plus the Falcon Fund's analysis documents from `fund_docs` (idea as `event_note`, quant_report as `test_report`, macro_view), all shared and cleared (fund compliance), `origin` = `fund`. Fund data packs are left out (raw quote tables). `fund_docs` is not changed | service role only (members read through the server) | none |
| `office_runs` | every agent run: agent, layer (company, user, face), trigger, tokens, cost, status, inputs with `asOf` | the owner (user-layer runs); admins through the server | service role |
| `office_jobs` | the queue (below) | the owner of a job (for Realtime); the server for everything else | the `office_job_*` functions |
| `user_theses` | per ticker: thesis, sell rule, source message, confirmed time, last check | owner | service role |
| `watch_rules` | rules from a thesis or settings, `spec` (code's condition), last state | owner | service role |
| `twin_books` | Falcon's paper copy of a member's portfolio: `seed` (what it started from), cached `cash` and `positions`, `last_round_day` | owner | service role |
| `twin_trades` | paper fills, insert only (like `fund_trades`) | owner | service role |
| `feed_items` | every feed entry (first message, message, morning note, alert, Twin trade, job result, thesis) and replies (`kind = reply`, `reply_to`), read, dismissed and notified times, `dedupe_key` | owner | service role |

Rules the database holds:

- RLS on every table; `authenticated` has SELECT only (policies above), `anon` nothing, the service role everything. Queue functions execute for the service role only.
- Immutability: a document never changes except its status (draft to cleared, blocked or superseded; cleared to superseded or blocked), and a new document must be a draft. A run is written once when it finishes. Twin trades are never updated or deleted. Rows of a deleted account go with it (the guards allow a delete only once the member's `auth.users` row is gone).
- Privacy: a shared document never rests on a member's document; a member's document only on shared ones or their own. A company-layer run never names a member. Shared-document bodies may not carry portfolio, thesis or cost keys (code check, `PRIVATE_KEYS`).
- No look-ahead: every fact and run input carries `asOf`; a document's `known_at` is never after it was written. Code compliance also refuses facts stamped after the run started.
- Twin: at most 3 fills a day and 10 in 7 days per book, no sell beyond seed plus fills (no shorts), and the library refuses a buy without cash (no leverage).

## The queue: a plain table, not pg-boss

The spec names pg-boss. It needs a long-lived Node process with a direct Postgres connection that runs its own maintenance; a Netlify function cannot host that, and the interim runner must work before Railway exists. So the queue is a plain table moved by five SQL functions, each one statement (atomic), used the same way from a serverless request and from a worker:

| Function | Library | Does |
|---|---|---|
| `office_job_enqueue(p)` | `enqueueJob(db, req, { config, plan })` | dedupe (returns the queued, running or done job with the same key, free), the member's daily count, the layer's daily cap; refused jobs are written as `state = refused` with the reason (logged, never run) |
| `office_job_claim(p)` | `claimJob(db, { worker, queues, concurrency, jobId, leaseSeconds })` | most urgent runnable job (priority 1 member, 2 alert, 3 schedule), per-queue concurrency exact (claims are serialized), `FOR UPDATE SKIP LOCKED`; a lease that ran out mid-step counts as a failed attempt |
| `office_job_step(p)` | `stepJob(db, id, worker, { step, steps, payload, costUsd, docIds })` | records a step and releases the lease (any runner can take the next step) |
| `office_job_finish(p)` | `finishJob(...)` | done, with the result document |
| `office_job_fail(p)` | `failJob(db, job, worker, { error, noCredit, retryable })` | retry after 30 s, then 2 min (`retryDelaySeconds`), at most 2 retries; `noCredit` ends it as `failed_no_credit`, never retried |

Dedupe key (`jobDedupeKey`): queue, layer, tickers, event, New York day and a hash of the normalized question. Member-started jobs (`layer = requested`) are keyed without the member: the same question on the same ticker the same day is one job, and the next member who asks gets its document free. Per-member work (`layer = user`) carries the member id. An alert job for a story is keyed on the story alone, so the same news never opens a second job. The unique index covers queued, running and done jobs; a failed or refused one leaves room to try again.

### Two runners, one step API

A handler is `{ queue, step(ctx) }` returning `continue` (next step index, card steps, payload for the next step, cost, document ids), `done` or `fail`. `advanceJob(db, { worker, handlers, jobId?, queues?, concurrency, stepMs })` claims one job, runs one step and writes it; a thrown error fails the attempt (`isNoCreditError` makes it terminal).

- Interim runner (now): a route such as `POST /api/office/job/step { jobId }` calls `advanceJob` with `jobId`, `leaseSeconds` about 55 and `stepMs` about 40 000 (Netlify's sync limit is 60 s). The chat's job card drives it: it posts the next step while the job is running and shows `jobView(job).steps`. Steps run whole again after a crash, so a step should first look for the document it would write.
- Worker (Railway later): `runWorker(db, { worker: workerId(), handlers, concurrency: officeSettings().concurrency, signal })` from an engine CLI; several copies can share the queue.

## Budget (spec section 11)

`estimateJobUsd(queue, { stories, withFollowUps })` prices a job with the fund's price list (`fund/llm.ts costOf`) and `fund/estimate.ts analystRunCost` for research, plus a Compliance review per document and a 25% margin. A member's research request with follow-ups is about $0.43. `enqueueJob` passes the estimate and the caps to `office_job_enqueue`, which refuses in the same transaction when:

- the member's member-started jobs today (queued, running or done, not counting automatic follow-ups) reach their plan's limit: early access 3, paid 20 (no billing yet: `planOf` gives admins `admin`, everyone else `early`), admin 50;
- the layer's committed dollars today (spent, or estimated for live jobs) plus this estimate pass the layer's cap: company $10, user $10, requested $20 by default.

`memberUsage(db, userId, plan, config)` is what Falcon reads before `office_run` ("you have 2 research jobs left today"). `jobView(job)` gives the member's card a plain note for refused and failed jobs.

## Documents and compliance

- `writeDraft(db, draft)`: checks (`draftProblems`: kind and scope, member data in shared bodies, `asOf` on every fact, the Twin's `paperNotAdvice: true`), then inserts a draft. Text cites figures as `{F3}`; the model never writes a digit.
- `reviewDoc(db, doc, runStartedAt, hook?, sourceTexts?)`: `codeReview` (fund `compliance.ts`: look-ahead, unknown facts and figures without a source halt, as the spec says; copy slips flag; private keys halt), then the hook's verdict (`ComplianceHook`, default `codeOnlyCompliance`); `finalVerdict` keeps a code halt over a clearing reviewer. Sets cleared or blocked.
- `supersedeDoc(db, oldId, replacement, reason)`: writes the correction as a draft resting on the old one and marks the old superseded.
- `searchDocs(db, { viewer, tickers, kinds, day, from, to, text, ownOnly, limit })`: summaries, newest first, members see cleared shared documents and their own.
- `readDoc(db, id, viewer, depth)`: the whole document and its input chain (only what the viewer may read; the rest is a count).
- `renderDoc(doc)`: values in place of `{F3}` for display.
- `todaysDocs(db, viewer, ticker, kinds)`: the "already researched today" check.

## Runs

`startRun(db, { agent, layer, trigger, userId, jobId, tickers, inputs })` and `finishRun(db, runId, { status, model, usage, notes, error })`. `runCostsByLayer(db, day)` gives the real numbers the spec's cost table should be updated from.

## Env

| Variable | Default | |
|---|---|---|
| `OFFICE_SCHEDULES` | off | scheduled work (morning layer, alerts by schedule); `enqueueJob` refuses `source = schedule` as `disabled` while off |
| `OFFICE_TWIN` | off | Twin rounds (`queue = twin` refused while off) |
| `OFFICE_REQUESTED_DISABLED` | off | stop member-started jobs |
| `OFFICE_CAP_COMPANY_USD`, `OFFICE_CAP_USER_USD`, `OFFICE_CAP_REQUESTED_USD` | 10, 10, 20 | daily caps per layer |
| `OFFICE_LIMIT_EARLY`, `OFFICE_LIMIT_PAID`, `OFFICE_LIMIT_ADMIN` | 3, 20, 50 | member-started jobs a day |

Falcon Fund stays off (`FALCON_FUND_LIVE=0`); its cron in `falcon-fund.yml` and its Ticker row are commented out (run it by hand). Nothing writes `fund_*`.

## Decisions taken while the owner was away

- Twin: one decision round per member per day, only on an event on their holdings (`roundAllowed`); 3 trades a day, 10 a week (`tradesLeft`, and the database); position cap 25%, sector cap 40% (`TWIN_LIMITS`, enforced by the Twin's code); no shorts, no leverage; fills on paper at a quote-checked live price, immutable; shown everywhere with `PAPER_LABEL`.
- Twin round (`handlers/twin.ts`, `twin-plan.ts`): the event is a cleared shared `event_note` or `test_report` on the copy's names that day; Sonnet (weights and tickers, no amounts) picks trim, exit, add or hold with a size word (small 2%, medium 5%, large 10% of the copy, sized by code) and a reason without figures; code clips to the limits (a cap only stops buys, it never forces a sale), fills only at a quote under 20 minutes old that passes the fund's checks (so nothing fills while the market is shut; the round still counts), one `twin_trade` document per fill and one feed post a day (`twin_trade:<day>`). Broad index funds count for no sector; sector funds for theirs. Compliance is code-only until B2's Sonnet hook is passed to `twinHandler({ compliance })`.
- Twin book lifecycle (`twin-book.ts`): made on the member's first save (and when Meet Falcon is written, for earlier members) from their US dollar stocks, ETFs and cash; until its first paper trade every save seeds it again, so it is always exactly their portfolio; after its first trade it is Falcon's own: later real changes never enter it, and it trades only names it started with or holds.
- Falcon vs Yours: the card asks `/api/portfolio/equity?twin=1`; without a paper trade it shows the exact copy as before; with one, Falcon's own value, weights, day move, return against its seed at cost, its line (the member's history before the copy started, then the copy's, trades as rebalances), and its last trade with the paper label. Preview with a fixture trade: `/app?preview=1&sizes=wio&tickers=1&twin=1`. Admin: `pnpm --filter @falcon/engine run office-twin -- --user <uuid>` (or `--fixture`).
- Shared documents are visible to every signed-in member, held or not; a member's documents only to them (admins through the server).
- Databento: documents show derived analysis and computed facts, never raw licensed tables (fund data packs stay out of the index).
- Member-started limits as above; a same-day repeat of the same ticker and question is free.
- The `analyst_theses_v1` user_metadata theses were not copied: production has none (0 members on 2026-12-19). `thesesFromMetadata(userId, user_metadata)` turns them into `saveThesis` inputs for a lazy copy; user_metadata is left as it is.

## What plugs in where

- B1, Falcon AI tools and the chat job card: `office_docs` = `searchDocs`; `office_doc` = `readDoc` + `renderDoc`; `office_portfolio` = the member's holdings (lib/portfolio-*) + `searchDocs({ kinds: ["risk_brief"], ownOnly: true })` + `listTheses` + `listWatchRules`; `office_twin` = `getBook` + `listTwinTrades` (with `PAPER_LABEL`); `office_run` = `memberUsage`, `todaysDocs`, then `enqueueJob({ source: "user", layer: "requested", userId, tickers, question, steps: plannedSteps(...) }, { config: officeSettings(), plan: planOf(user) })`; `office_job` = `getJob` + `jobView` (check the job is the member's, or a shared requested job they asked for); `thesis_save` = `saveThesis` after the member confirmed the rule. Fund ideas in the index carry `direction` and `conviction` from the fund: present them as analysis, never as advice for the member's real portfolio.
- B1 as built (lib/desk/tools/office.ts, registered in app/api/desk/chat/route.ts; system prompt section "The analyst office" in lib/desk/system.ts): `office_run` takes research, quant, risk or macro; it first returns today's document on the same ticker for free (`use_existing`), research and quant go on the `requested` layer, risk on `user`; a quant job tests the latest readable `event_note` on the ticker from the last 10 days (`eventRef`), and without one Falcon offers research instead. Card steps come from `office/steps.ts` with the handlers' own keys and labels. Without a member (dev preview) there is no member limit and the member-only tools refuse. Routes: `GET /api/office/doc?id=` (a document, its figures and its rendered chain, for "How I found this") and `POST /api/office/thesis` (below). The card (app/app/_components/lab/OfficeJobCard.tsx) drives `POST /api/office/job/step` while `pending`, waits `retryInMs`, reads `GET /api/office/job/status` for old cards, and stops on 400/401/403/404; when it saw a job finish, the chat sends Falcon one muted follow-up ("Research on MP finished") and Falcon summarizes with `office_job`. The ids of jobs and documents a reply used go back on the next turn as `<falcon_context kind="office">` (lib/desk/history-context.ts). Tests: `cd apps/web && node --import ../../packages/engine/node_modules/tsx/dist/loader.mjs --test lib/desk/tools/office.test.ts`.
- B4, Meet Falcon reply: POST `/api/office/thesis { ticker, thesis, source: "meet" }` with the member's bearer token (saves the thesis with no rule, as `user_theses`), then open Falcon AI on it so Falcon confirms the sell rule in one sentence and calls `thesis_save`.
- B2, runner, research/quant jobs, compliance: `JobHandler`s for `research`, `quant`, `macro`, `risk`; `advanceJob` behind an interim step route; `runWorker` in an engine CLI; `startRun`/`finishRun` around every model call; `writeDraft` then `reviewDoc` with a Sonnet `ComplianceHook`; enqueue the Quant follow-up with `parentJobId` (not charged to the member); write shared research without the member's question text or holdings.
- B3, Twin: `ensureBook`, `roundAllowed`, `tradesLeft`, `TWIN_LIMITS`, `applyFill`, `recordTwinTrade`, `markRound`; a `twin_trade` document (user scope, `paperNotAdvice: true`) per trade, and `postFeedItem({ kind: "twin_trade", data: { label: PAPER_LABEL } })`.
- B4, theses, morning note, alerts: `saveThesis`, `thesesOnTicker`, `recordThesisCheck`, `saveWatchRule`, `watchRulesOnTicker`, `recordRuleCheck`; `postFeedItem` with `dedupeKey` (`morning_note:<day>`, `alert:<story id>`) and `showAt`; `listFeed`, `markFeedRead`, `replyToFeedItem`, `dismissFeedItem`, `markFeedNotified`. Alert jobs: `enqueueJob({ queue: "alert", source: "alert", layer: "company", eventRef: storyId })`. Push text never carries portfolio, thesis or cost data. `feed_items` is not in the Realtime publication yet; add it when the feed subscribes.

## Checks

```bash
cd packages/engine && node --import tsx --test test/office.test.ts   # pure, no database or model
cd packages/engine && npx tsc --noEmit -p .
cd apps/web && node_modules/.bin/tsc --noEmit -p .
```
