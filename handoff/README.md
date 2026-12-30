# Handoff, 30 December 2026: the new stock page is not finished

For the session that goes on from here, on another computer. Everything that is needed is in this folder and in the four branches below. Read `CLAUDE.md` first, then `stock-page-v2.md` (the task), then this file, then `PROGRESS-stock-page.md` (decisions, and every sentence that was removed). Where they name `docs/...` or `C:/Users/...`: those exist only on the old computer; the task and the design are here instead. `docs/` is not in git.

## Finished, on `features`

The ten feature tasks, the fast company search, the Portfolio card (Holdings and Transactions), and "The numbers" as a calculation and a component (not on a page yet). typecheck, lint and tests pass (web 555, 7 skipped because they need the price files). `next build` was run on each part before its merge, not again after the last merge.

## Not finished: the stock page

| Branch | What | State |
|---|---|---|
| `stock-page` | Part A, points 1 to 5 and 7: the page itself | Built. typecheck, lint, tests and build pass. Never run against real data |
| `stock-forecast` | Part B: the Falcon Forecast | Built and tested once on the past. typecheck, lint and tests pass, `next build` not run |
| `stock-texts` | Part C: tickers as grey text, no explaining sentences, on all other pages | Done. typecheck, lint and tests pass, `next build` not run |
| `features` | Part A, point 6: `apps/web/app/app/numbers` | Done, not drawn on the page |

### What to do, in this order

1. Merge into `stock-page`: `features`, then `stock-forecast`, then `stock-texts`. Conflicts to expect: the list of tests in `apps/web/package.json` (keep all), `CLAUDE.md`, `Shapes.tsx`, `portfolio.module.css`, `middleware.ts`, `dev.mjs`.
2. Forecast on the page: `apps/web/app/app/company/[ticker]/page.tsx`, about line 34, has a placeholder that says "No forecast". Put `forecastOf` from `app/app/forecast/read.ts` there. Only when `maySeeForecast` (`lib/auth/price-views.ts`) says so.
3. The numbers on the page: the slot is `{numbers}` in `company/Company.tsx`, about line 155. Give it `<Numbers readings={...} />` with `numbersOf(pack, place)` from `app/app/numbers/read.ts`, only inside `prices`. The component has its own panel and heading. It is null when the pack has no `numbers.json`: leave it out then.
4. Delete the old grey box `.ticker` in `portfolio.module.css` when the company page no longer uses it.
5. Run the page against real data for the first time: the candles route (`company/candles/route.ts`, reads `falcon.prices`), a very large, a tiny, a new and a foreign company, a bank, one after a split, one with a loss, an unknown ticker, one with a takeover.
6. Measure: the page has to answer within a second on a warm server.
7. Part D of the task: 1440, 1024 and 390, both charts, beside `design/company-v2-simple.png` and `design/company-v2-technical.png`. Also try the keyboard, a tap, reduced motion, the links into "All events and figures", and what an account without price access gets (nothing worked out from prices, also not in the data behind the page).
8. `CLAUDE.md`: add the lines on the forecast: `price-forecast.ts` calculates, `daily` locks it weekly, pages read only through `app/app/forecast/read.ts`; never one counted now, no new weights, no second final run; the test found it no better than the last close.
9. typecheck, lint, all tests, `pnpm build:web`. Merge `stock-page` into `features`. Write the result in Turkish, one page: what works, how good the forecast is in three plain sentences, what is missing, the owner's list. Remove this folder and its line in the README when all of it is done.

### Known faults

- On a phone, squares that are close together in the year's chart overlap.
- "Insiders sold ..." leaves planned sales out and no longer says so; the table still marks them. The notes on insiders and buybacks were real caveats: a short label may be better than nothing.
- "Too few days" on a tool's button goes by the days of the pack, not by those of the database.
- The text "After events like these" was never seen with its normal content on the new page.
- `editor-skipped-low`, a picture of the workflow editor, could not be taken at 1440 at the end of Part C. Not looked into.

## The Falcon Forecast: the result

`research/forecast/REPORT.md` on `stock-forecast`. **It is no better than the last close**, and the final run must not be made again.

| Middle error | Falcon | Compared with |
|---|---|---|
| Sales, 12 months | 7.5% | same as last year 9.6%, same growth 9.0% |
| Profit per share, companies with a profit | 29.8% | same as last year 29.7% |
| Price, 3 months | 13.4% | last close 13.2% |
| Price, 12 months, not tested enough | 27.8% | last close 26.7% |

Direction after 3 months: right in 50.9 of 100, "always up" 50.1. The test period was opened twice: the first run stopped with an error after the business part, before any price result; only that check was changed. This is written down in `PLAN.md`. 2,702 of 5,946 stocks have a forecast. "The numbers": none of 74 groups is clear, so every line says "could be chance".

## Before it can be live (the owner decides)

- Migration `20261230180000_falcon_price_forecasts.sql` (on `stock-forecast`): written with its rollback and tried locally, NOT applied. The five before it are applied: never edit those.
- The `daily` job has to be deployed: until then new packs have no `numbers.json`, and no forecast is locked. Before the forecast's first week: `impairments.json` beside `covers.json` in the job's figures cache, then `financials-seed` while `daily` is not running. The file is free SEC data and is made by `packages/data-jobs/scripts/forecast/all-facts.ts`.
- `FALCON_FORECAST_VIEWS`: leave it out (`owner`).

## On another computer

- `pnpm install`, then `apps/web/.env.local` with the names in `apps/web/.env.example`. The owner has the values. Never commit them.
- With `FALCON_READER_DATABASE_URL` the app fetches the newest pack of prices and events by itself (`workflows/pack-fetch.ts`). Without it the pages have no prices. Such packs do not have `numbers.json` yet: make it with `src/main.ts numbers --out <folder>` in `packages/data-jobs`.
- The forecast for localhost: `node --max-old-space-size=2500 --import tsx src/main.ts forecast-file --pack DIR --out apps/web/.data/forecast/current.json` in `packages/data-jobs`. DIR needs a `financials.bin` with impairments.
- Everything in `.data` holds licensed prices. This repo is public: it must never be committed, and neither may a close or a forecast of a named company.

## Rules that hold

No deploy and no push to `main` (a push to `main` starts the deploy) until the owner asks for it. No migration on the real database without the owner. No spending, no language model. No em dash, no middle dot, no emoji, no orange in the app; never the words "virtual money" or "test version". Every test and check stays as strict as it is.
