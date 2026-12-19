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
| `twin_books` | Falcon's own paper portfolio per member (product name: Falcon Duo), started with the member's money: `seed`, `start_value`, cached `cash` and `positions`, `last_round_day`, `built_at` (null until the build round filled), `last_build_day` | owner | service role |
| `twin_trades` | paper fills, insert only (like `fund_trades`); `build` marks the build round's fills | owner | service role |
| `feed_items` | every feed entry (first message, message, morning note, alert, Twin trade, job result, thesis) and replies (`kind = reply`, `reply_to`), read, dismissed and notified times, `dedupe_key` | owner | service role |

Rules the database holds:

- RLS on every table; `authenticated` has SELECT only (policies above), `anon` nothing, the service role everything. Queue functions execute for the service role only.
- Immutability: a document never changes except its status (draft to cleared, blocked or superseded; cleared to superseded or blocked), and a new document must be a draft. A run is written once when it finishes. Twin trades are never updated or deleted. Rows of a deleted account go with it (the guards allow a delete only once the member's `auth.users` row is gone).
- Privacy: a shared document never rests on a member's document; a member's document only on shared ones or their own. A company-layer run never names a member. Shared-document bodies may not carry portfolio, thesis or cost keys (code check, `PRIVATE_KEYS`).
- No look-ahead: every fact and run input carries `asOf`; a document's `known_at` is never after it was written. Code compliance also refuses facts stamped after the run started.
- Twin: at most 3 fills a day and 10 in 7 days per book, no sell beyond seed plus fills (no shorts), and the library refuses a buy without cash (no leverage). Build fills (`build = true`, migration `20261228_twin_own_portfolio.sql`) skip the 3 and 10 counts, only on the book's `last_build_day` and at most 60 that day.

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
| `OFFICE_SCHEDULES` | off | scheduled work (morning notes, the drain, alerts from the news classifier); `enqueueJob` refuses `source = schedule` as `disabled` while off; also a GitHub repo variable for news-classify.yml |
| `OFFICE_TWIN` | off | Twin rounds (`queue = twin` refused while off) |
| `OFFICE_REQUESTED_DISABLED` | off | stop member-started jobs |
| `OFFICE_CAP_COMPANY_USD`, `OFFICE_CAP_USER_USD`, `OFFICE_CAP_REQUESTED_USD` | 10, 10, 20 | daily caps per layer |
| `OFFICE_LIMIT_EARLY`, `OFFICE_LIMIT_PAID`, `OFFICE_LIMIT_ADMIN` | 3, 20, 50 | member-started jobs a day |
| `OFFICE_DB_SESSION` | off | website only: keep the session pooler (5432) instead of the transaction pooler (6543) derived from `DATABASE_URL` |

Falcon Fund stays off (`FALCON_FUND_LIVE=0`); its cron in `falcon-fund.yml` and its Ticker row are commented out (run it by hand). Nothing writes `fund_*`.

## Decisions taken while the owner was away

- Product name: members see the Twin as "Falcon Duo" (card, feed posts, trade documents, Falcon AI's wording); code, tables, env flags and this README keep "Twin".
- Twin: Falcon's own long-only paper portfolio, started with the member's money and built by Falcon from any US stock or ETF it has data for (no shorts, leverage, options or crypto). One build round per book, then at most one decision round a day: on an event on its holdings (`roundAllowed`) or the weekly review; 3 trades a day, 10 a week (`tradesLeft`, and the database; build fills excepted); position cap 25%, sector cap 40% (`TWIN_LIMITS`, enforced by the Twin's code); fills on paper at a quote-checked live price, immutable; shown everywhere with `PAPER_LABEL`.
- Build round (`twin-build.ts`, `handlers/twin-candidates.ts`, `decideBuildRound`): for a book with `built_at` null. Candidates from code: the book's names, a fixed list of broad, bond, gold and sector funds (`CORE_FUNDS`) and the largest US companies by market value (`largestCompanies`, about 180), each with figures as fact ids (market value, 1, 3, 6 and 12 month returns and volatility from `prices_daily`, distance from the high, P/E, forward P/E and yield from a Yahoo quote), plus 14 days of cleared shared documents and the macro view. Opus (`TWIN_BUILD_AGENT`) answers with 5 to 20 picks, each a weight word (small, standard, core) and a reason that cites figures only as `{F#}`, and a cash word (low 2%, medium 8%, high 20%). Code turns the words into weights (`buildTargets`: water-filled under 24.5% a name and 39.5% a sector, the rest cash) and the orders (`buildOrders`: sells of what does not fit first, then buys, never past the cash). `claimBuild` marks the day (one build a day per book, and the day's round), fills go out as `build` trades, `markBuilt` sets `built_at` once anything filled (a build with a shut market fills nothing and runs again another day), and one feed post says what was built (`twin_build:<day>`). An old book that never traded is first set to cash equal to its value (`resetToCash`); a book with trades keeps them and the build sells what does not fit. The build needs a step of at least 150 s (`TWIN_BUILD_STEP_MS`): the admin CLI or the worker with `--step-ms 180000`; a shorter step fails the job without a model call.
- Decision round (`handlers/twin.ts`, `twin-plan.ts`): the event mode needs a cleared shared `event_note` or `test_report` on the book's names that day; the weekly review (`mode: "review"`) reads the last 7 days. Sonnet (weights, tickers and about 40 candidates with fact ids, no amounts) picks trim, exit, add or hold for held names, or add for a candidate, with a size word (small 2%, medium 5%, large 10% of the book, sized by code) and a reason in the first person that cites figures only as `{F#}`; code clips to the limits (a cap only stops buys, it never forces a sale), fills only at a quote under 20 minutes old that passes the fund's checks (so nothing fills while the market is shut; the round still counts), one `twin_trade` document per fill and one feed post per trade (`twin_trade:<day>:<ticker>`, title from code like "Putting $14k into KKR", `data.trade` with shares, fill price and amount for the post's card). Broad index funds count for no sector; sector funds for theirs. The trade documents get B2's code + Sonnet review (`officeCompliance`, wired in `handlers/index.ts`). Two queue steps: the decision, then the fills.
- Twin book lifecycle (`twin-book.ts`): made on the member's first save (and when Meet Falcon is written, for earlier members) as cash equal to their US dollar stocks, ETFs and cash (`startingCash`); until it is built every save sets that money again; once built it is Falcon's own and later real changes never enter it.
- Falcon vs Yours: the card asks `/api/portfolio/equity?twin=1`; before the book's first paper trade both sides show the member's portfolio; after it, Falcon Duo's own value, weights, day move, return, its line (the member's history before it started, then its own), and its last trade with the paper label. A trade post in the feed (`today/TwinTradePost.tsx`) shows the price now, the move since the trade, the price line with the fill and Falcon Duo's gain on it. Preview with a fixture trade and post: `/app?preview=1&sizes=wio&tickers=1&twin=1`. Admin: `pnpm --filter @falcon/engine run office-twin -- --user <uuid>` (`--review` for the weekly review, `--dry-run` copies the book into memory with a mocked model and writes nothing, `--last-close` lets it fill at the last close, or `--fixture`).
- Shared documents are visible to every signed-in member, held or not; a member's documents only to them (admins through the server).
- Databento: documents show derived analysis and computed facts, never raw licensed tables (fund data packs stay out of the index).
- Member-started limits as above; a same-day repeat of the same ticker and question is free.
- The `analyst_theses_v1` user_metadata theses were not copied: production has none (0 members on 2026-12-19). `thesesFromMetadata(userId, user_metadata)` turns them into `saveThesis` inputs for a lazy copy; user_metadata is left as it is.

## What plugs in where

- B1, Falcon AI tools and the chat job card: `office_docs` = `searchDocs`; `office_doc` = `readDoc` + `renderDoc`; `office_portfolio` = the member's holdings (lib/portfolio-*) + `searchDocs({ kinds: ["risk_brief"], ownOnly: true })` + `listTheses` + `listWatchRules`; `office_twin` = `getBook` + `listTwinTrades` (with `PAPER_LABEL`); `office_run` = `memberUsage`, `todaysDocs`, then `enqueueJob({ source: "user", layer: "requested", userId, tickers, question, steps: plannedSteps(...) }, { config: officeSettings(), plan: planOf(user) })`; `office_job` = `getJob` + `jobView` (check the job is the member's, or a shared requested job they asked for); `thesis_save` = `saveThesis` after the member confirmed the rule. Fund ideas in the index carry `direction` and `conviction` from the fund: present them as analysis, never as advice for the member's real portfolio.
- B1 as built (lib/desk/tools/office.ts, registered in app/api/desk/chat/route.ts; system prompt section "The analyst office" in lib/desk/system.ts): `office_run` takes research, quant, risk or macro; it first returns today's document on the same ticker for free (`use_existing`), research and quant go on the `requested` layer, risk on `user`; a quant job tests the latest readable `event_note` on the ticker from the last 10 days (`eventRef`), and without one Falcon offers research instead. Card steps come from `office/steps.ts` with the handlers' own keys and labels. Without a member (dev preview) there is no member limit and the member-only tools refuse. Routes: `GET /api/office/doc?id=` (a document, its figures and its rendered chain, for "How I found this") and `POST /api/office/thesis` (below). The card (app/app/_components/lab/OfficeJobCard.tsx) drives `POST /api/office/job/step` while `pending`, waits `retryInMs`, reads `GET /api/office/job/status` for old cards, and stops on 400/401/403/404; when it saw a job finish, the chat sends Falcon one muted follow-up ("Research on MP finished") and Falcon summarizes with `office_job`. The ids of jobs and documents a reply used go back on the next turn as `<falcon_context kind="office">` (lib/desk/history-context.ts). Tests: `cd apps/web && node --import ../../packages/engine/node_modules/tsx/dist/loader.mjs --test lib/desk/tools/office.test.ts`.
- B4, Meet Falcon reply: POST `/api/office/thesis { ticker, thesis, source: "meet" }` with the member's bearer token (saves the thesis with no rule, as `user_theses`), then open Falcon AI on it so Falcon confirms the sell rule in one sentence and calls `thesis_save`.
- B2, runner, research/quant jobs, compliance: `JobHandler`s for `research`, `quant`, `macro`, `risk`; `advanceJob` behind an interim step route; `runWorker` in an engine CLI; `startRun`/`finishRun` around every model call; `writeDraft` then `reviewDoc` with a Sonnet `ComplianceHook`; enqueue the Quant follow-up with `parentJobId` (not charged to the member); write shared research without the member's question text or holdings.
- B3, Twin: `ensureBook`, `roundAllowed`, `buildAllowed`, `needsBuild`, `tradesLeft`, `TWIN_LIMITS`, `applyFill`, `recordTwinTrade` (with `build`), `markRound`, `claimBuild`, `markBuilt`, `resetBookToCash`; a `twin_trade` document (user scope, `paperNotAdvice: true`) per trade, and `postFeedItem({ kind: "twin_trade", data: { label: PAPER_LABEL, trade, bookReturn } })` per trade (one post for a build).
- B4, theses, morning note, alerts: `saveThesis`, `thesesOnTicker`, `recordThesisCheck`, `saveWatchRule`, `watchRulesOnTicker`, `recordRuleCheck`; `postFeedItem` with `dedupeKey` (`morning_note:<day>`, `alert:<story id>`) and `showAt`; `listFeed`, `markFeedRead`, `replyToFeedItem`, `dismissFeedItem`, `markFeedNotified`. Alert jobs: `enqueueJob({ queue: "alert", source: "alert", layer: "company", eventRef: storyId })`. Push text never carries portfolio, thesis or cost data. `feed_items` is in the Realtime publication (migration 20261227_feed_items_realtime.sql).
- B4 as built (engine `src/office/handlers/notes.ts`, `thesis.ts`, `morning.ts`, `alert.ts`, registered in `handlers/index.ts`; web `lib/office/notes-server.ts`, `lib/office/feed-view.ts`, `lib/today/feed-items.ts`):
  - Today feed: `GET /api/today/feed` (member's own items, newest first, kinds message, morning_note, alert, twin_trade, job_result, thesis; Meet Falcon's thread; `unread`; `nextShowAt` for a timer) and `POST` read, dismiss, reply, notified. The browser (app/app/_components/today/feed-store.ts) asks again on a Realtime change of the member's rows, on focus, and when a held item is due; it never polls. A browser notification only with the permission already granted and `data.notify` (the push channel), with a generic title. `next dev` only: `/app?preview=1&feedUser=<member id>` reads that member's feed read-only.
  - Thesis talk (spec 7E): `POST /api/today/thesis { step: "propose" | "confirm" | "change" }`. The answer to Meet Falcon's question goes under a `first_message` item (dedupe `first_message`) as a reply; the reason is kept at once (`saveThesis`, no rule); one Haiku call (`proposeThesis`, checked by `proposalProblems`: the condition starts with "if", any figure is from the member's words) gives the sentence "I'll watch this: if ..., I'll tell you. Right?"; Yes saves the thesis with `confirmedAt` and a `thesis_rule` watch rule (`saveConfirmedThesis`). Meet Falcon no longer writes `analyst_theses_v1`; it still reads it as answered. `/api/office/thesis` (B1) stays for Falcon AI.
  - Thesis watcher (queue `thesis`): `enqueueThesisChecks(db, doc, config)` runs when a shared `event_note` or `test_report` clears (`triggers.ts afterDocCleared`, called by B2's review phase); one job per member with an active thesis on its tickers, a Haiku read per thesis, a `thesis_check` document (user scope), `recordThesisCheck` and `recordRuleCheck`; a triggered rule queues a member alert (`eventRef rule:<rule>:<doc>`).
  - Alerts (queue `alert`, spec 7B): `enqueueStoryAlert(db, storyId, config)` for a story the classifier marked high impact (one company job per story, `eventRef` the story), which writes a shared alert document and one member job per holder; each member's Haiku match decides relevance and level against their alert setting and theses; inside quiet hours the alert is kept (`body.held`) and goes into the next morning note; else a feed item `alert:<story>`. The live news classifier queues it for new high impact stories on held tickers while `OFFICE_SCHEDULES` is on (`triggers.ts queueStoryAlerts`).
  - Morning note (queue `morning`, spec 7A): `enqueueMorningNote(db, userId, config, { source, deliverNow })`; the portfolio part is the Daily summary pipeline (`setMorningSource(summaryMorningSource(db))`, one Haiku call, money amounts left out), plus theses saved, checks that question a reason, and held alerts; kept to the member's length and topics; posted with `showAt` at their time (`morning_note:<day>`), `data.notify` only with the push channel. Scheduled runs wait for `OFFICE_SCHEDULES` (`netlify/functions/office-schedule.mts`).
  - Admin triggers: `POST /api/admin/office/notes { action: "morning", userId, now } | { action: "alert", storyId } | { action: "thesis", docId } | { action: "drain" }`, or `cd apps/web && node_modules/.bin/tsx --env-file=.env.local scripts/office-notes.ts morning --user <id> --now` (also `alert --story`, `thesis --doc`, `drain`). Tests: `cd packages/engine && node --import tsx --test test/office-notes.test.ts ../../apps/web/lib/today/feed.test.ts`.

- B2 as built (engine `src/office/handlers/`: `research.ts`, `quant.ts`, `data.ts`, `macro.ts`, `risk.ts`, with `pipeline.ts` (phases), `compliance.ts` (Sonnet hook), `model.ts` (one logged call), `sources.ts`, `yahoo.ts`, `deps.ts`; web `lib/office/runner.ts`, routes `app/api/office/job/step` and `app/api/office/job/status`):
  - Handlers and models. `data`: code reads the stock's prices, year, stories and filings (last month, by impact), options and short interest, EPS against consensus (Yahoo), next earnings, then Haiku (Nora Vale) writes a shared `data_pack`, reused all day. `research`: the pack (or today's), then the sector's analyst on Opus (effort low, one call per step) writes a shared `event_note` (read positive, negative, mixed or unclear; horizon; trigger story; sources), then enqueues `quant` (`parentJobId`, `eventRef` the note, same layer and member, not charged). `quant`: the fund's `testIdea` (same event, own moves, earnings gap: Wilson interval, p-value, bootstrap mean, base rate) on the note's read, Sonnet explains it in a shared `test_report` (supports, mixed, contradicts, insufficient). `macro`: FRED rates, inflation and jobs, SPY and the sector funds, live index, volatility, dollar, oil and gold quotes, the macro calendar and market-wide stories; Sonnet writes a shared `macro_view` (stance, sector tailwinds and headwinds, risks). `risk` (layer `user`): the member's holdings as weights only (cash included, no dollar amounts), concentration (largest, top three, effective number), look-through via each fund's Yahoo top ten holdings, sector weights (funds by Yahoo's split), shared key suppliers or customers from the filing graph; Haiku writes the member's own `risk_brief`.
  - Every document: figures only as `{F3}` facts with value, source and as-of (the writer sees the fact list; a digit of its own is sent back once); inputs (pack, earlier notes and test reports on the ticker, the day's macro view, fund documents labeled "Falcon Fund (paper experiment)") make the "How I found this" chain; draft, then `reviewDoc` with `officeCompliance` (code first: advice phrases, five words of the member's question in a shared document, fund `codeReview`; Sonnet only for wording and claims, with the sources the writer had); a blocked document is rewritten once with the reason, then the job fails with it. The member's question reaches the analyst only as a focus line with its digits removed, never to be quoted; research never sees holdings.
  - Card steps (`researchCard`, `quantCard`, `dataCard`, `macroCard`, `riskCard`, keys collect, write, check, quant, test): a phase that needs a model call with under 20 s left in the step ends the step and runs on the next request.
  - Step route: `POST /api/office/job/step { jobId }` (bearer token) -> `200 { job: JobView, followUps: JobView[], pending, retryInMs, outcome: "stepped" | "busy" | "waiting" | "idle" }`; 400 bad id, 401, 404 not visible, 429, 503. One step of the job, or of its first unfinished follow-up once the job is done, so one card drives research and then its quant test. `stepMs` 45 000, lease 58 s, `maxDuration` 60. Claimed with a lease (`office_job_claim` with `jobId`), so two tabs never run the same step: the second answers `busy`. Who drives: the job's member, an admin (`ADMIN_EMAILS`), or any signed-in member for a shared member-started job nobody has moved for 90 s; others read it (`busy`).
  - Status route: `GET /api/office/job/status?id=<uuid>` -> the same shape with `outcome: "idle"`; the member's own jobs, any shared job, admins all. Reading never runs a step.
  - Other runners: `officeCompliance({ db, model, layer, trigger, jobId, userId, question })` returns `{ hook, costUsd }` for `reviewDoc`; B3 can pass `hook` to `twinHandler({ compliance })`. `setOfficeDeps({ model, data, quoteSummary, graphEdges, now })` swaps parts (tests; `mockOfficeModel()` spends nothing).
  - Tests: `cd packages/engine && node --import tsx --test test/office-handlers.test.ts` (no database or model).

## Integration pass (2026-12-19)

### Compliance: one hook per kind of document

- Shared research (data pack, event note, test report, macro view), the member's risk brief and the Twin's trade documents: `officeCompliance` (code first, then Sonnet for wording and claims; `handlers/compliance.ts`). The Twin passes it through `twinHandler({ compliance })` in `handlers/index.ts`.
- Morning note, member alert lines (story match and triggered rule) and thesis checks: `officeCodeCompliance()`: docs.ts `codeReview` plus the office's advice patterns (`ADVICE_PATTERNS`), no model. Why not Sonnet: each of these is one Haiku call of a few tenths of a cent, written for one member and never shared; a Sonnet review costs about $0.03 a document, roughly ten times the document, and would run per member per day. They still pass the no-advice rule twice: the writer checks the model's text (`notes.ts memberTextProblems`: advice words in English and Turkish, figures only from facts or the member's own words) and falls back to code's template, and the hook blocks any advice phrase left. Their estimates (`budget.ts CODE_REVIEWED_QUEUES`) no longer include a Sonnet review.
- The shared alert document of a story (`alert.ts storyRoot`) stays on plain code checks: it is the story's headline and summary in quotes, no Falcon wording, and a press release's "we recommend" must not stop the alert.

### Database connections

- Website (Next routes on Netlify and the scheduled function): one pool per function instance, `officePool()` in `server.ts`, at most 2 connections, shared by the office library, the handlers' market data (`pgFundData(pool)`, set by `web-deps.ts installWebDeps`) and the morning note's summary reads (`notes-server.ts`). Before: office 2 + market data 4 + news 2 per instance.
- It connects to Supabase's transaction pooler: `serverlessDbUrl(DATABASE_URL)` (engine `db.ts`) swaps port 5432 for 6543 on the `*.pooler.supabase.com` host; nothing to set in Netlify. Checked against production (read only, 2026-12-19): parallel parameterized queries (pg sends unnamed statements only), a read-only transaction on a checked-out client (fund data), and `office_job_claim` (advisory locks are `pg_advisory_xact_lock`, `FOR UPDATE SKIP LOCKED` inside one statement; every queue function is one statement). No session state is used anywhere in the office. `OFFICE_DB_SESSION=1` goes back to the session pooler.
- The rest of the website (news, calendar, admin and others) still opens its own small pools on the session pooler; that is unchanged.
- Engine worker and CLIs: unchanged, `DATABASE_URL` as given, larger pools (see Worker below).

### Triggers and their switches (`handlers/triggers.ts`)

| What | Sets off | Gate |
|---|---|---|
| A shared `event_note` or `test_report` clears (B2's review phase) | `enqueueThesisChecks`: one `thesis` job per member with an active thesis on its tickers (layer `user`, counts against the user cap) | event driven: runs with `OFFICE_SCHEDULES` off, but then only for documents of a member-asked (`requested`) job |
| A shared `test_report` clears | `enqueueTwinRounds`: one `twin` job per member whose active book holds its tickers, one a member a day (key without the document) | `OFFICE_TWIN` (the queue refuses twin jobs while it is off), and the same member-asked rule while schedules are off |
| `office-schedule.mts`, on NYSE session days (`enqueueTwinSchedule`, `twinScheduleDue`) | from 10:00 New York to 30 minutes before the close, a build job (`eventRef twin:build`, Opus estimate) for every active book not built; on Wednesday (Thursday when Wednesday is a holiday) from 11:00, a weekly review job (`twin:weekly`, `mode: "review"`) for every built one; never for a book that already had its round that day | `OFFICE_SCHEDULES` and `OFFICE_TWIN` both on |
| The live news classifier (`cli/news-classify.ts live`, news-classify.yml) labels a story high impact | `enqueueStoryAlert`, only when a member holds one of its tickers (an alert job for nobody would still reserve its estimate against the company cap) | `OFFICE_SCHEDULES` (repo variable for the workflow) |
| `netlify/functions/office-schedule.mts`, every 10 minutes | morning notes due in the next 30 minutes (or missed by under 3 hours), then about 22 s of draining `alert`, `thesis`, `morning` (and `twin` with `OFFICE_TWIN`), steps back to back, never a sleep | returns before loading anything while `OFFICE_SCHEDULES` is off |

Who runs the event-driven jobs while schedules are off and no worker exists: the chat card that wrote the document. Once its job and follow-ups are done, the step route (`runner.ts driveOneStep`) drives the thesis checks and Twin rounds its documents set off (`eventJobsOf`, through `event_ref`), one step per request, without showing them on the card (they are other members' jobs); `pending` stays true until they end. If the member closes the tab first, they wait for the scheduled function (once on), the worker or an admin `drain`.

### Twin round in two steps

`handlers/twin.ts`: step 0 `decideTwinRound` (a build round for a book not built, else a decision round: inputs, one model call, sizing and clipping, the round marked as run) puts the plan (`TwinPlan`, plain JSON, `kind` build, event or review) in the job's payload; step 1 `fillTwinRound` (per order a fresh checked quote, the document, Compliance, the paper fill and, in a decision round, its feed post; then the build's post and `markBuilt`, and the run closed). A fill step stops between orders when under 20 s is left and continues as step 1 with its progress; a rerun after a crash skips orders already filled in the round (`twin_trades.round_id`). A round without orders ends in step 0. `runTwinRound` still runs both in one go (admin CLI, tests).

### Sector table on Netlify

The Twin's sector cap reads `data/company-industry.json` from disk, which a bundled function cannot. `web-deps.ts` imports the file statically (as `lib/office-setup` already does), so it ships in the bundle, and hands it to `fund/sectors.ts setSectorTable`; the filing graph stays a lazy import. Without either, every stock's sector is unknown and only funds count toward the sector cap.

### Other fixes

- `lib/office/member.ts` passes `dayChangePct` (the day's move as a percent; the dollar day change stays out) to `office_portfolio`.

## Left for the user

- Nothing to set for the database change (derived in code). Optional: `OFFICE_DB_SESSION=1` in Netlify only if the transaction pooler ever misbehaves.
- To turn the scheduled office on: `OFFICE_SCHEDULES=1` in Netlify (morning notes, the drain) and the same repo variable `OFFICE_SCHEDULES=1` in GitHub (Settings > Secrets and variables > Actions > Variables) so the news classifier queues alerts. Keep both equal. Caps default to $10 company, $10 user, $20 member-asked a day (`OFFICE_CAP_*`, also readable by the workflow as repo variables).
- Twin rounds: `OFFICE_TWIN=1` in Netlify when ready (a decision round is one Sonnet call plus a Sonnet review per trade; a build one Opus call, about $0.5 to $1, plus a review per fill; all on the user cap). The migration `20261228_twin_own_portfolio.sql` is applied. The build needs a long step: the Netlify drain (about 22 s) cannot run it, so builds wait for the worker started with `--step-ms 180000` or an admin run (`office-twin -- --user <uuid>`) during market hours.
- Railway worker: not deployed (see Worker). With it, consider giving it the transaction pooler URL (port 6543) so it does not take session pooler slots.
- Legal: the Twin's "paper, not advice" wording and thesis rules are on the lawyer list; the Databento licence question is open.
- Push and deploy (GitHub Actions deploy-web.yml), then check the new scheduled function `office-schedule` appears in Netlify (it returns `skipped` while `OFFICE_SCHEDULES` is off).

## Worker (Railway, not deployed yet)

`pnpm --filter @falcon/engine run office-worker` claims office jobs and runs their steps with the same handlers as the step route (`src/cli/office-worker.ts`). Flags: `--parallel N` (steps at a time, default 2), `--queues research,quant`, `--job <uuid>` (drive one job and its follow-ups to the end, then exit), `--once`, `--dry-run` (mocked model), `--step-ms`. The first SIGINT or SIGTERM finishes the steps in flight and takes no new ones; a second exits at once (the lease runs out and the next claim retries the step). Logs carry queue, job id, state, step and cost only.

Railway service: start command `pnpm --filter @falcon/engine run office-worker -- --parallel 4`, root the repo (pnpm install at the root). Env: `DATABASE_URL` (Supabase pooler; the worker opens about `--parallel` + 2 connections for the queue plus its own pool of 4 for market data, on whatever port the URL names; the session pooler (5432) allows 15 clients in all, so with `--parallel 4` the worker takes 10 of them, or give it the transaction pooler URL (port 6543), which works for every office query), `ANTHROPIC_API_KEY`, and the office switches above (`OFFICE_SCHEDULES`, `OFFICE_TWIN`, caps and limits). Several copies can share the queue. While it runs, the step route keeps working: whoever claims a step first runs it.

## Checks

```bash
cd packages/engine && node --import tsx --test test/office.test.ts test/office-handlers.test.ts test/office-notes.test.ts test/office-twin.test.ts test/office-triggers.test.ts   # pure, no database or model
cd apps/web && node --import ../../packages/engine/node_modules/tsx/dist/loader.mjs --test lib/office/runner.test.ts lib/desk/tools/office.test.ts lib/today/feed.test.ts
cd packages/engine && npx tsc --noEmit -p .
cd apps/web && node_modules/.bin/tsc --noEmit -p .
```
