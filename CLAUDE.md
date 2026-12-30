# Falcon website, web app and data collectors

This repo holds the Falcon website (getfalcon.co), the web app
(app.getfalcon.co) and the data collectors. The old
member app, mobile app, admin, sign-in, Analyst Office, research engine and
every scheduled job were removed in December 2026 for a fresh start; they
remain in git history (last commit with all of them: 46e72c8). The web app is
being built from zero.

## Layout (pnpm + Turborepo)

```
apps/web                  Next.js 14 site: home, research, waitlist, and the web app in app/app with its sign-in pages in app/account (Netlify)
packages/collectors       @falcon/collectors: data collectors and news analysis, functions + CLI, no storage
packages/tailwind-config  The site's Tailwind preset
research                  Finished studies; scripts there may import code that is only in git history
supabase                  The web app's tables, demo_portfolios, demo_workflows, demo_workflow_times, demo_usage, demo_feedback, demo_follows, demo_decisions, demo_decision_notes, demo_first_answers and demo_email_settings, _kinds and _items: migrations and rollbacks
scripts                   Git hooks, Discord notes, netlify-windows fallback
```

The site and the collectors never import each other, and the collectors import
nothing outside their folder.

## Commands

```bash
pnpm install
pnpm dev:web     # http://localhost:3000, the web app at http://app.localhost:3000
pnpm build:web
pnpm typecheck
pnpm lint
pnpm test        # collectors (no network, no keys) and the site's middleware
pnpm -s collect --help
pnpm -s collect news --symbols AAPL --env-file apps/web/.env.local > news.ndjson
```

## Web app

- Lives in `apps/web/app/app`. `middleware.ts` serves it at app.getfalcon.co/
  (app.localhost:3000 in development). Every page needs an account; noindex.
- The frame, rail and top bar are in `app/app/layout.tsx` and stay while the pages change; a page gives only its `<main>`. `Going.tsx`
  answers every click at once and shows the next page's grey shapes: every new page needs its own in `Shapes.tsx`, its CSS in
  `styles.ts`, its address in `dev.mjs`, and no `loading.tsx` (it holds pages back). What saves something calls `savedNow()`,
  with its own address if that page shows it already.
- Accounts: Supabase Auth, email and password, with 6-digit codes by email.
  `lib/auth` holds the session. Access is checked in `middleware.ts`, in
  `app/app/layout.tsx` and by row level security: keep all three. Only the anon
  key is used, never the service role key.
- Who gets in (`lib/auth/access.ts`): the owner (`ADMIN_USER_IDS`, else `ADMIN_EMAILS`) and the confirmed
  addresses in `FALCON_TESTERS`. Any other account sees "Falcon is not open yet" (403) and can only sign out or delete itself.
  `FALCON_SIGNUPS`: `closed` (default, also for an unknown value) or `invite` (addresses in `FALCON_TESTERS`
  may sign up). Pages and routes start with `requireUser` or `currentUser`, never with `accountUser`.
- Nothing may tell who is invited or has an account: what depends on an address goes through `quietly` in
  `app/account/actions.ts`, the same words after the same time, and what the sign-in service refuses is only logged.
- `/terms` and `/privacy` (site) have one version, `TERMS_VERSION` in `lib/terms.ts`. Whoever changes what is kept, or
  which service is used, changes the privacy page and the version: then everybody ticks again (`account_terms`,
  one row for each account and version). `[CHECK]` marks what only the owner can decide: never fill one in.
- "Delete my account" (`/account`) calls the database's `delete_my_account()`. A new table with a `user_id` needs a
  foreign key to `auth.users` with `on delete cascade` (`packages/data-jobs/test/account-tables.test.ts` checks it).
- Never say in the app or its emails that the money is virtual, or that this is a test version: only `/terms`, `/privacy` and `Agree.tsx` say it
  (`app/app/words.test.ts`). Never claim that money or orders are real either.
- Workflows trade into the portfolio, with $100,000 of virtual money for every account. Nothing is saved of the trades:
  `my-portfolio.ts` counts them anew on the server when a page opens, from `loadTimes`, by the rules of the Workflows
  page (`workflows/together.ts`, `account.ts`: a stock belongs to the workflow that opened it). Never write a second set
  of rules, never show an invented trade. `demo_portfolios` has one row per user; its column `shown` is what the page
  showed last, only to say when corrected data changed a trade: never take a number from it, a user can write it.
- Workflows and the portfolio are counted on real end-of-day prices from `apps/web/.data/workflows` (git-ignored);
  POST `/workflows/run` counts one workflow by itself. The events and company pages read `FALCON_READER_DATABASE_URL`.
  Databento's licence is for internal use only: never send the price table to the
  browser or pass prices on.
- What companies earned, spent and owe comes from SEC's reports: `lib/falcon/financials.ts` reads `financials.bin` beside
  the pack (free data, for every account). Ask for a past day only with `known`, never with the newest row, and bring a
  figure for one share to today's shares with `inSharesOf`. Before a number of shares is used for today ask `mayBeOld`: then there is no value, no ratio and no forecast. A missing figure stays unknown. Rules: `research/financials/README.md`.
- `app/app/overview.ts` is all that the Portfolio page sends to the browser: what positions and
  trades are worth, never a price or a number of shares; `overview.test.ts` watches this. The page is the panel with the
  value and, below it at the left, one card (`app/app/card`): Holdings and Transactions. The room beside it is for later
  cards. The holdings and the cash always add up to the value: a short counts as the money put aside for it with its gain
  or loss (`partsOf`), never as a piece below nothing in the ring. The sentences are fixed templates in `telling.ts`, no
  model and no advice. Days of results come from estimates: always "expected".
- In the card a ticker is plain grey text beside the name, never in a box, and nothing explains the card.
- Workflows are in the account: `demo_workflows` has one row for each, `demo_workflow_times` when each version
  was on. Only the database writes those moments, by its own clock and also when a row is deleted: never take one from a
  browser. `workflows/saved.ts` is the server's side (`loadTimes` is what trades may be counted from), `keeper.ts` the
  page's: it saves in order, keeps unsaved changes in the browser and never overwrites a newer revision. Workflows from
  before there were accounts stay in localStorage and are offered to be moved (`Move.tsx`): never delete them.
- Analyst chat (`app/app/analyst`): only its look, with fixed samples in `samples.ts`; no model, no
  network, nothing stored. Shown only when the server setting `FALCON_ANALYST_CHAT` is `on`. Server
  code must never import `Chat.tsx`, also not with import(): only `LazyChat.tsx` does, so that the
  page loads no chat code when it is off.
- Events (`/events`, `/company/[ticker]`, the search at `/search`) are for every
  account; closes on a company's page are read on the server only for those `maySeePrices` lets in.
- `lib/auth/price-views.ts` is the one place that decides who gets what is worked out from prices: `FALCON_PRICE_VIEWS`
  is `owner` (default, also for an unknown value) or `testers`, only once Databento has allowed it. For anybody else it is
  not in the answer. Portfolio and Workflows are outside of it by an earlier decision. `maySeeForecast` with `FALCON_FORECAST_VIEWS`
  (the same two values) is for the Falcon Forecast, and only for those who may see prices too.
- "After events like this one" (`app/app/after`): one workflow by the counting of `workflows/evidence.ts`, never a second
  way of counting. `kinds.ts` is the one table from Falcon's types to those with years of data; checks are in
  `research/after-events`.
  `app/app/events/read.ts` names the columns of `falcon.events` that may be shown:
  never show `fresh`, `news`, `price`, `price_source`, `rule`, `judged_as_of`,
  `also` or `reason`. Titles are fixed templates (`plain-words.ts`), no model.
- "The numbers" of a company (`app/app/numbers`): eight readings, their place among all stocks and what came after readings like it, only inside
  the key `prices`, and only on the page of a stock with at least one clear reading: then all eight, until then no key, no word. The `daily` job counts them once for all stocks (`packages/data-jobs/src/numbers.ts`) into `numbers.json` beside the pack; a page
  only reads it with `numbersOf`, never counts, and shows nothing while it is missing. `count.ts` says what a case is; the trades and the similar
  companies are those of the Workflows page. "ahead" or "behind" only by `clearOf`, corrected for all eight: never call anything else clear, also not
  by a second look at the same data. After a change of a reading run `research/numbers/check.mts` again. A reading nobody can know is null, never zero.
- The company page (`app/app/company`): `load.ts` makes all data of it, components only draw. What is worked out from prices is one key, `prices`,
  read only with `maySeePrices`: for anybody else there is no key, no number and no word of it (`company.test.ts` looks at the whole page). A new
  part from prices goes into that key; the Falcon Forecast is the key `forecast` (`app/app/forecast/types.ts`), only a locked one, in the shares of today.
  The order: head with two numbers, one chart (`Simple.tsx`, `Technical.tsx`), the forecast's table, four questions (`questions.tsx`), "The numbers", and everything
  else behind "All events and figures" (`Fold.tsx`, `Everything.tsx`), which comes after the page and which `?events=all`, `?page=` and the ids in `PARTS` open.
  The candles are read for one stock when the technical chart opens (`candles/route.ts`, 404 without `maySeePrices`) and brought to today's shares by the
  pack's splits (`daily.ts`, with the averages and Wilder's RSI): no line may begin in the middle of the chart. No sentence there explains the page.
  `stands-out.ts` has the rules of the two sentences in the head in one table with measured shares: good and bad must stay about equally common. Unknown is never zero and breaks a row of quarters. Debt and cash come from `sheet.ts` alone. What the
  browser draws with is in `bars.ts` and `chart-range.ts`: a client file must not import a value from `figures.ts` (it reads files).
- First questions (`app/app/first`, over any page in an account's first days): each can be skipped. From the answers ONE ready
  workflow of a fixed table (`ready.ts`, results in `research/first-workflows`), only here and not on the Workflows page. Only
  the user's click makes it and turns it on. Its past is the Workflows page's own count (`look.ts`), always with what it
  lost, and for others than those of `maySeePrices` without numbers. The answers are in `demo_first_answers`, one row for each user.
- "Why did it not buy?" (`app/app/skipped`, POST `/workflows/skipped`): why each signal led to no trade. The count itself
  tells it, through the `Tally` of `workflows/stops.ts`: never work a reason out a second time. A new box or rule that can stop a signal
  must tell it too, for signals = trades + skipped (`stops.test.ts` counts every example). It is counted only when somebody opens the list. The numbers a
  price condition measured, and the comparison with the trades (`workflows/compare.ts`), are only for whoever `maySeePrices` lets in.
- Trades by hand (`app/app/decisions`, page `/decisions`): `demo_decisions` keeps what was decided and why, `demo_decision_notes` what was
  added later. Only the database writes the moments; nobody, also no program with every right, changes a reason, a time, a size or an answer:
  never add an update or a delete. They are counted as one more `Time` with `hand` in the same `together()` as the workflows (`tradesOf` in
  `my-portfolio.ts` is what every page counts from), so there is one set of rules, and each wish that was not carried out has one `StopCode`.
  Falcon only tells that what would prove it wrong has happened (`wrong.ts`), it never closes. The reason is the user's own: never into a
  log, a message, a usage event or `/data/testers`. All of it, also the positions "By you", is only for whoever `maySeePrices` lets in and needs the
  tables: for everybody else it is a 404 or absent, and rows from before are kept and not counted.
- Projections: the `daily` job locks them once a week for all stocks (`packages/data-jobs/src/projection-locks.ts`), both versions, and
  measures them after 63 and 252 sessions. Pages show only what is locked, through `app/app/projection/read.ts`, which also has the switch
  (`SHOWN`); never one counted now, never a change of a lock, never a missed week made up for. `/projection` is the record.
- The Falcon Forecast: `packages/data-jobs/src/price-forecast.ts` calculates it with the weights of `data/price-forecast.params.json`, the `daily` job
  locks it once a week for all stocks (`price-forecast-locks.ts`) and measures it after 63 and 252 sessions. Pages show only what is locked, through
  `app/app/forecast/read.ts`, and only to whom `maySeeForecast` lets in: never one counted now, never a change of a lock. The weights stay as they were
  fitted, and the final test is never run a second time (`research/forecast/PLAN.md`, `REPORT.md`): it found the forecast no better than the last close.
  A new way of calculating gets a name and a version of its own and is locked beside this one.
- The AI's price forecast (`packages/data-jobs/src/ai-forecast`): the owner's words: "This replaces the old 'no AI numbers' rule for this forecast
  only. Every other number in Falcon still comes from code." The AI gives a percent, code makes the dollars. It is asked one thing: what is not in the price yet?
  `inputs.ts` is the one place that says where every field sent comes from: nothing from Databento's prices, nor worked out from them, unless
  `FALCON_FORECAST_PRICE_INPUTS` is `on` (default off, also for an unknown value). What is sent are items with an id, a date and a link; filings and news are
  data, never orders. An answer that names a source not in the input is rejected and kept as rejected, never repaired.
  No stock whose number of shares may be out of date (`mayBeOld`) is asked about, and its page then shows no forecast at all (`start.ts`, `company/load.ts`).
  One model, `FALCON_FORECAST_MODEL`, never another one in its place. Paid only with `--max-usd` and inside `FALCON_FORECAST_MONTH_USD`, and only after the owner's yes:
  `ai-trial` (10 stocks, 3 runs) and `ai-forecast` (only stocks to which something happened, 50 at most) are dry runs without it. No timer starts them. The website, previews,
  builds and tests can never ask (`whyNoCall`, `app/app/forecast/ai.test.ts`). Never ask it about a past day: it may know what came. Any change of the
  words, the schema or the limits is a new `PROMPT_VERSION`. Forecasts are only added (`falcon.ai_forecasts`, else `.data/ai-forecast`), with the formula's next to them, and `daily` scores
  the AI, the formula and "no change" after 63 and 252 sessions. Pages show it through `app/app/forecast/ai.ts`, only to whom `maySeeForecast` lets in, and where there is none the formula's.
- Followed companies (`app/app/follow`, table `demo_follows`): by SEC's number, never by ticker, 100 at most, which the
  database counts. `<Follow>` is the one button; it needs `known` from `myFollows()`, which is null while the table is not
  there: then nothing about following is shown. "Mine" on the Events page is what is followed and what `myHeldCiks` says.
  Days of results come from `expected.ts` on every page, never from a second rule.
- Search (`app/app/search`): the browser gets the list of companies once (`/search/list`, only SEC number, ticker, name, sector
  and symbols) after the page is there, and searches in it by itself; until then `/search` answers. Both rank with `rank.ts`:
  never write a second order. The server keeps the list for an hour.
- Usage (`lib/usage.ts`, table `demo_usage`): only the events of that fixed list, which is also in the table and on the
  privacy page: change all three together. Never what somebody typed, a ticker, a search or an IP address, and no
  service from outside. Pages call `track()`; nobody waits for it and it can fail nothing.
- Feedback (`app/app/feedback`): kept in `demo_feedback`, then told on Discord with a short account id, never the
  address. The browser draws a screenshot anew as a JPEG; the server and the table take nothing else.
  Users cannot read either table: they write through two functions that count (limits are in the migration).
  `/data/testers` shows both to the owner through `falcon_reader`. The `daily` job of `packages/data-jobs` deletes them after 90 days.
- Emails about workflows and companies (`lib/emails`, design in `packages/data-jobs/EMAILS.md`): the `events` job loads
  `lib/emails/run.ts`, so nothing it imports may need a package of the web app, and what it imports has to be in
  `packages/data-jobs/Dockerfile`. Off until switched on in `/account`; shown only when `FALCON_EMAILS` is `on`. No price,
  result, percent or share count in a mail, for nobody. The link that stops them (`/emails/stop`) works without an account.
- Errors: catch them with `report(where, error)` (`lib/report.ts`), never `console.error` with a message: it can carry
  addresses or what was typed. The live app tells the owner on Discord, the same error once an hour (`falcon.site_alerts`).
- Words: a ticker is grey text behind the company's name (`.tickerText` in `portfolio.module.css`), never in a box. No sentence explains a page, a
  table or a chart and no heading has a subtitle: a label, a number, a unit, and what has to be known stands in the label ("could be chance").
- Styles are CSS modules used inside `.frame` (`app.module.css`): nothing may reach the
  marketing pages. `portfolio.module.css` is shared by the pages, `overview.module.css` is the Portfolio page's own.
  The outer frame's color and sizes are variables at its top.
- Icons: Hugeicons only, each imported from its own path
  (`@hugeicons/core-free-icons/<Name>Icon`). If one is missing, ask the owner for it.

## Collectors

- Read `packages/collectors/README.md` first.
- Nothing is stored: no database, disk cache or state file. Rows and the next
  cursor are returned; earlier output goes back in as an argument.
- `src/sources/<name>` imports only itself and `src/shared`; `src/analysis`
  imports only itself and `src/shared`. `test/imports.test.ts` enforces it.
- `options` and `prices` (Databento), `classify` and `process` (Anthropic) cost
  money: a dry run by default, spending only with `--max-usd`. No memory of
  earlier runs, so the same data can be bought twice.
- With `OPENROUTER_API_KEY`, free models on OpenRouter (ids ending in `:free`, nothing else) stand in for Claude in `classify` and
  `process` while Anthropic is down. Their rows carry `service`: never mix them with Claude's, and redo them with `--redo-free`.
- Finnhub allows 60 calls a minute and SEC 10 requests a second, over
  everything that shares the key or address. Keep the pacing in the code.

## Deploy

GitHub Actions `.github/workflows/deploy-web.yml` builds on Linux and publishes
to Netlify on pushes to main that touch the site. Never deploy from a Windows
build (the Netlify Next.js handler breaks); `scripts/netlify-windows/` is the
manual fallback. Nothing else runs on a schedule.
The run ends with a check that getfalcon.co/version and app.getfalcon.co/version show
its commit (`app/version`), so an old version that stays live is a failed run.

`apps/web/middleware.ts` serves the web app on app.getfalcon.co and sends every
other path there to its `/`, sends getfalcon.co/app, /sign-in and /sign-up to it and
the older sign-in paths to the home page, and answers 404 on admin.getfalcon.co. `public/sw.js`
removes the old app's service worker; keep both.

## Conventions

- Secrets stay in `apps/web/.env.local` and Netlify env; never commit them.
- UI copy: English, no em dashes, no emojis.
- Line endings: repo is LF; CRLF warnings on Windows are harmless.
- On `git push`/`pull`, a Discord webhook posts one Turkish line (`.githooks`, `.env.discord`).
