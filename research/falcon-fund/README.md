# Falcon Fund

The page is getfalcon.co/hedgefund (local: http://localhost:3000/hedgefund). It shows an investment office of eleven language model agents, organized like a hedge fund. They trade $1,000,000 of paper money on live prices and are compared with the S&P 500 (SPY). The page shows everything the agents read, think, say and decide. Every number is computed by code.

Status on 2026-12-17: built, tested, and seeded with one real local day. It is not deployed, and the migration is not applied.

## Architecture

```
packages/engine/src/fund/        engine (Node, TypeScript), no web code
  roster.ts       departments and agents (config: adding an agent is one entry)
  schedule.ts     New York schedule, DST, holidays, early closes, market status
  orchestrator.ts runSlot, tick, wake (news routing), runDay
  desk-morning.ts Data, Macro, Research, Quant steps
  desk-trade.ts   PM, Risk, Compliance, Trading steps
  desk-close.ts   Operations (NAV, reconciliation), Committee, Investor Relations
  quant.ts        event studies run by code (Wilson interval, binomial p, bootstrap, base rate)
  risk.ts         risk rules and stress loss (code)
  compliance.ts   look-ahead, unsourced numbers, limits (code)
  paper.ts        fill model, book, NAV, S&P comparison
  facts.ts        fact book: every figure an agent may cite ({F3} placeholders)
  copy.ts         copy rules (no em dashes, middle dots, emojis, hype), number scanner
  llm.ts          Anthropic client, prices, cost, mock model
  prompts.ts      shared rules, one role prompt per department, JSON schemas
  context.ts      askAgent: spend cap, call, one send-back on rule breaks, run record
  attribution.ts  which departments and data each idea and trade rested on
  data.ts         read-only Supabase reads (each query in a read-only transaction)
  market.ts       Yahoo quotes (batched, cached 30 s), FRED series
  store*.ts, file-store.ts, sql.ts   storage (Postgres, local files, memory)
packages/engine/src/cli/falcon-fund.ts   CLI
packages/engine/test/falcon-fund.test.ts tests (model mocked)
apps/web/lib/fund/server.ts      reads the store and builds the public view (FundView)
apps/web/app/api/hedgefund/      GET, polled by the page (?v=1 returns only the version)
apps/web/app/hedgefund/          the page (server component + client sections)
.github/workflows/falcon-fund.yml  the schedule (gated, see below)
```

The website only reads stored state and never runs a model. Model calls happen in the engine CLI only: locally, or later in GitHub Actions. They never happen in a Netlify function.

## Flow

Departments and agents (one agent per department for now):

| Department | Agent | Model | Does |
|---|---|---|---|
| Data | Nora Vale | Haiku 5.5 | Code checks the inputs (missing bars, stale quotes, gaps); she writes the data pack and highlights |
| Research | Theo Marsh | Sonnet 5.5 | Reads high impact stories and news on held names; writes idea notes with kill criteria |
| Quant Research | Iris Kato | Sonnet 5.5 | Code runs the tests on stored history; she reads the results and gives a verdict |
| Macro / Strategy | Elena Ruiz | Sonnet 5.5 | FRED, the ETF tape, VIX, rates, dollar, oil; overnight read and sector tilts |
| Portfolio Management | Marcus Hale | Opus 5.5 | Picks ideas and target weights; code clamps weights to the limits and converts them to shares |
| Investment Committee | Ruth Okafor | Opus 5.5 | Weekly: sets limits (code clamps them to bounds), questions positions |
| Risk | Victor Stein | Sonnet 5.5 | Code rules first (size, gross, shorts, sector, names, cash, loss stop, price, ADV, stress); he decides on proposals that pass the rules |
| Trading | Sam Reyes | Haiku 5.5 | Executes or defers; fills are computed by code |
| Operations | June Park | Haiku 5.5 | NAV at the close, reconciliation, idea scoreboard, daily report |
| Investor Relations | Clara Bennett | Sonnet 5.5 | Weekly and monthly letters |
| Compliance | Owen Shah | Opus 5.5 | Code halts (look-ahead, unknown sources, limits); he reviews the chain and can halt |

Daily (New York, trading days only):
- 08:00: data pack and macro.
- 08:30: analysts.
- 09:00: quant.
- 09:15: PM, then Risk, then Compliance.
- 09:30: trading.
- 16:00: operations.
- Last session of the week: committee and investor letter 30 minutes after the close (monthly letter on the last session of the month).

Deferred orders are offered again every 15 minutes while the market is open. Unexecuted proposals expire at the close.

News wake-ups during the session (07:00 to 16:00) happen once the morning orders are placed:
- What wakes the office:
  - every high impact story;
  - mid impact earnings or guidance stories on held or watched names (the fund's own positions and open ideas).
- Macro stories and stories without a ticker are excluded, and a story already read today is not read again.
- Routing: the analyst first. If there is an idea, Quant tests it and the PM decides; Risk, Compliance and Trading follow only when a trade is proposed.

## The rules that keep it honest

- **Numbers come from code.** Agents cite facts as `{F3}`, and code fills in the computed value, its source and its time. Verbatim quotes in double quotes are allowed only when they match the given text exactly.
  - The scanner flags any other figure. The answer is sent back once with the list, and whatever remains is recorded as an issue on the run and shown on the page.
  - Weights, limits and verdicts are validated and clamped by code, and every change is logged ("Code: ...").
- **No look-ahead.** Every input carries `asOf`:
  - a story carries its classification time;
  - a daily bar is stamped 18:00 NY on its date;
  - a quote carries its own timestamp.
  - askAgent rejects inputs stamped after the run started.
  - Quant tests only use events whose outcome window closed before the test.
  - Compliance halts any trade whose chain shows otherwise.
- **Fills:**
  - A market order fills at the ask (buy) or the bid (sell), but only when the quote brackets the last price and the spread is at most 100 bps. Otherwise it fills at the last price plus 5 bps against the fund.
  - Every fill also pays 2 bps of impact.
  - Commission is $0.005 a share, minimum $1, maximum 1% of the trade.
  - Yahoo's bid and ask are often stale or far off, so most fills use the last price.
- **Quote check (code, before Trading runs; agents cannot override it):** a quote is rejected when its bid and ask do not bracket the last trade within 2%, or when its spread is over 100 bps for a stock trading over $50M a day (`QUOTE_CHECK` in config.ts, `quoteProblem` in paper.ts).
  - A rejected quote is fetched once more, skipping the cache. If it still fails, the order is deferred with the reason "bad quote" and Compliance gets an alert.
  - The close step audits every fill against the same check (`auditFills`, or `falcon-fund -- audit`). A fill that fails gets a Compliance record "Filled on a bad quote", and the trade itself is kept: trades are never edited or deleted.
  - Day 1: ESLT filled with bid/ask 729.80/737.98 against a last price of 834.81, and CTAS with a 1482 bps spread on about $503M a day. Both fills used the last price (so the bad bid and ask did not set the price), and both are flagged on the record.
- **Sector:** SIC code from data/company-industry.json, mapped by apps/web/scripts/sic-sectors.mjs, where `SECTOR_OVERRIDES` fixes companies whose SIC code misleads (CTAS Industrials, ACN Information Technology, FDS Financials, RSVR Communication Services).
  - When a correction changes an idea's sector ETF, `falcon-fund -- retest --idea <id> --why "<reason>"` runs the quant test again. The old report stays on the record, marked superseded, and points at the new one; the idea keeps a note of the correction.
  - The trade row stores the quote, its time, the bid and ask, the cost and the commission. Trades are insert-only (a trigger in Postgres).
- **Copy:** no em dashes, middle dots, emojis or hype labels. The rules are spelled out in every prompt, and copy.ts cleans what slips through.

## Price source and limits

- Live quotes: the Yahoo Finance v7 quote endpoint, with a cookie and crumb.
  - **TODO before going public:** this is an unofficial endpoint, fine for private testing only. /hedgefund cannot go public on it: replace it with a licensed quote feed first (the same TODO is in packages/engine/src/fund/market.ts).
  - One batched request (up to 50 symbols) per trading step, cached for 30 seconds.
  - The real day used 1 to 3 requests per step.
- Delay: real time for most Nasdaq and NYSE listings, up to 15 minutes for some venues. Every fill keeps the quote's own timestamp, and Trading refuses quotes older than 20 minutes.
- History, returns and volatility: the stored daily bars (public.prices_daily, Databento), adjusted with public.prices_splits.
- Macro: FRED CSV (no key).
- No Finnhub calls at all. The news sweep keeps the shared 60 calls a minute to itself.

## Storage

All storage goes through the `FundStore` interface, with three implementations:
- Postgres (`public.fund_*`);
- local JSONL files (one file per collection, and the last line per id wins);
- memory (tests).

`openStore("auto")` uses Postgres only when the tables exist. Otherwise it uses `<repo>/.falcon-fund` (or `FALCON_FUND_DIR`), which is gitignored.

The website does the same (apps/web/lib/fund/server.ts):
- It uses Postgres when the tables exist.
- Otherwise it reads the local folder, in development only (or anywhere if `FALCON_FUND_DIR` is set).
- Otherwise it shows an empty "not started" page.

Tables are in `apps/web/supabase/migrations/20261222_falcon_fund.sql` (not applied, not registered in packages/engine/scripts/migrate.ts):
- fund_runs (every agent and code run, with inputs, thinking, reasoning, answer, issues, usage, cost)
- fund_messages
- fund_docs (ideas, quant reports, macro views, data packs, proposals, reviews, records, executions, reports, minutes, letters, with facts and sources)
- fund_trades (insert-only)
- fund_nav
- fund_wakes
- fund_slots
- fund_state

RLS is enabled with no policies, and grants go to service_role only. The page reads through the server, never from the browser.

## Running it locally

From packages/engine (secrets come from apps/web/.env.local):

```bash
pnpm run falcon-fund -- inception            # start the fund, first committee meeting
pnpm run falcon-fund -- tick                 # what a scheduled run does: due slots, retries, wake check
pnpm run falcon-fund -- run --slot 0800      # one slot now (0800 0830 0900 0915 0930 1600 weekly)
pnpm run falcon-fund -- day [--close] [--weekly]   # all of today's slots in order, now
pnpm run falcon-fund -- wake --story news:144690042 --force   # simulated wake with stored stories
pnpm run falcon-fund -- audit                # Compliance checks past fills against the quote check (no model call)
pnpm run falcon-fund -- retest --idea <id> --why "<reason>"   # quant test again after a correction; old report marked superseded
pnpm run falcon-fund -- status | ready
# add --dry-run to mock the model (writes to .falcon-fund/dry-run, never to Postgres)
# --store auto|file|pg, --cap <usd>
pnpm exec node --import tsx --test test/falcon-fund.test.ts
```

## Workflow and gates

`.github/workflows/falcon-fund.yml` runs a `tick` every 15 minutes on weekdays, 11:00 to 22:59 UTC. That covers 07:00 to 18:00 New York in both EST and EDT; daylight saving time is handled in code.

It runs only when all of these hold:
- the repo variable `FALCON_FUND_LIVE` is `1`;
- the `DATABASE_URL` and `ANTHROPIC_API_KEY` secrets are set;
- `falcon-fund -- ready` says the tables exist (it never applies migrations).

Spend controls:
- `FALCON_FUND_DAILY_CAP_USD` (default 15) caps model spend per New York day.
- Before each call, code checks the worst case cost of that call against what is left. A step that would pass the cap is skipped and recorded.

GitHub's cron drops runs here (see ticker.yml). To make it reliable, add `{ workflow: "falcon-fund.yml", cron: "*/15 11-22 * * 1-5" }` to TABLE in `.github/scripts/ticker.mjs`. That file was not changed.

## Models and cost

Request settings:
- Opus 5.5 for the PM, the Committee and Compliance; Sonnet 5.5 for Research, Quant, Macro, Risk and IR; Haiku 5.5 for Data, Trading and Operations.
- Adaptive thinking with `display: "summarized"`. The summary is stored and shown as "Thinking (summary returned by the model)", next to the agent's own structured `reasoning` field.
- Structured outputs (strict JSON schemas), with prompt caching on the shared system prefix and per-agent effort.
- Opus and Sonnet calls enable the server-side refusal fallback (`fallbacks: "default"`, beta `server-side-fallback-2026-07-01`). If a call is declined by a safety classifier, the API retries it on a fallback model, and the run records the model that answered.

Every run records its model, tokens (input, cache read, cache write, output) and cost. The page shows them per agent and per model.

Measured on 2026-12-17 (real calls, local store):

| Run | Cost |
|---|---|
| Inception committee (Opus) | $0.1148 |
| Morning day 08:00 to 09:30 (8 runs) | $0.4442 |
| Real wake, 9 stories, analyst passed | $0.0348 |
| Simulated wake, MRNA and AAPL stories, Research, Quant, PM (PM passed) | $0.1073 |
| Trading retry (2 fills) | $0.0012 |
| CTAS quant retest against XLI (Sonnet) | $0.0141 |
| Close 16:00 and weekly (see below) | filled in after the close |

Expected cost: about $0.5 to $1 a trading day (morning about $0.45, close and a few wakes, more when wakes reach Risk, Compliance and Trading), plus about $0.3 a week for the committee and the letter. That comes to roughly $12 to $25 a month at list price, well under the $15 daily cap.

## What is left

- Apply the migration, then set `FALCON_FUND_LIVE=1` (and, if wanted, `FALCON_FUND_DAILY_CAP_USD`, `FALCON_FUND_CAPITAL`). The first scheduled run starts the fund (inception) at whatever time it runs. Run `falcon-fund -- inception --store pg` once by hand to hold the first committee meeting.
- Optionally drive the workflow from the Ticker (above).
- The local seed day lives only in `.falcon-fund/` (gitignored). Production starts from zero.
- Possible later work:
  - split Research into sector analysts (one ROSTER entry each, plus a sector filter in analystStories);
  - intraday stop checks for held names;
  - a "since inception" chart once enough closes exist (it draws from the second close on).
- The swappable avatar is a placeholder (apps/web/app/hedgefund/_components/AgentAvatar.tsx).

## Questions for Kuzey

1. The avatar component you mentioned was not attached. I built a placeholder at `apps/web/app/hedgefund/_components/AgentAvatar.tsx`: a seeded color orb with initials, using the props `seed`, `name`, `size` and `colors`. Send the component and I will swap it in.
2. May I apply `20261222_falcon_fund.sql` (and register it in migrate.ts)?
3. Should `FALCON_FUND_LIVE` be turned on, and with what daily cap (default $15; expected spend is under $1 a day)?
4. Is the starting capital fine at $1,000,000? It can be changed with `FALCON_FUND_CAPITAL`.
5. Should Research be split into sector analysts now? Each extra analyst adds about $0.1 to $0.2 a day.
6. May I add falcon-fund.yml to the Ticker table (`.github/scripts/ticker.mjs`) so the schedule is reliable?
7. The limits in code differ from the experiment doc (no shorts, 10% position, 30% sector, 3% daily loss). A patch that puts them in one config is ready at `research/falcon-fund/limits-config.patch`, not applied. May I apply it?
8. Should the page link from the site navbar or footer? It is unlisted now: reachable by URL only.
