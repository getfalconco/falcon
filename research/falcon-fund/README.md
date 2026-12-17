# Falcon Fund

The page is getfalcon.co/hedgefund (local: http://localhost:3000/hedgefund). It shows an investment office of twenty-one language model agents (eleven departments, with Research split into eleven sector analysts), organized like a hedge fund. They trade $1,000,000 of paper money on live prices and are compared with the S&P 500 (SPY). The page shows everything the agents read, think, say and decide. Every number is computed by code.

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

Departments and agents: one agent per department, except Research, which has one Sector Analyst per GICS sector (eleven, since the evening of 2026-12-17).

| Department | Agent | Model | Does |
|---|---|---|---|
| Data | Nora Vale | Haiku 5.5 | Code checks the inputs (missing bars, stale quotes, gaps); she writes the data pack and highlights |
| Research | 11 sector analysts (below) | Opus 5.5 | Each reads the high impact stories, news on held names and watched earnings in its own sector; writes idea notes with kill criteria |
| Quant Research | Iris Kato | Sonnet 5.5 | Code runs the tests on stored history; she reads the results and gives a verdict |
| Macro / Strategy | Elena Ruiz | Sonnet 5.5 | FRED, the ETF tape, VIX, rates, dollar, oil; overnight read and sector tilts |
| Portfolio Management | Marcus Hale | Opus 5.5 | Picks ideas and target weights; code clamps weights to the limits and converts them to shares |
| Investment Committee | Ruth Okafor | Opus 5.5 | Weekly: sets limits (code clamps them to bounds), questions positions |
| Risk | Victor Stein | Sonnet 5.5 | Code rules first (size, gross, shorts, sector, names, cash, loss stop, price, ADV, stress); he decides on proposals that pass the rules |
| Trading | Sam Reyes | Haiku 5.5 | Executes or defers; fills are computed by code |
| Operations | June Park | Haiku 5.5 | NAV at the close, reconciliation, idea scoreboard, daily report |
| Investor Relations | Clara Bennett | Sonnet 5.5 | Weekly and monthly letters |
| Compliance | Owen Shah | Sonnet 5.5 | Code halts (look-ahead, unknown sources, limits); he reviews the chain and can halt |

Sector analysts (Research). Theo Marsh covered every sector on day 1 and took Industrials, so his day-1 ideas stay his:

| Sector | Analyst |
|---|---|
| Communication Services | Maya Lindqvist |
| Consumer Discretionary | Diego Alvarez |
| Consumer Staples | Hannah Weiss |
| Energy | Kofi Mensah |
| Financials | Priya Raman |
| Health Care | Lena Novak |
| Industrials | Theo Marsh |
| Information Technology | Arjun Mehta |
| Materials | Sofia Brandt |
| Real Estate | Daniel Cho |
| Utilities | Grace Holloway |

- The sector comes from the fixed SIC map (sic-sectors.mjs with its overrides). Stories on names with no known sector are listed on the slot as not covered.
- To control cost, an analyst runs only when its sector has input: a high impact story, a mid impact story on a held name, a held position, or a watched name (held or open idea) reporting earnings today or the next session. The others are recorded on the 08:30 slot as "no input today" (`planAnalysts` in desk-morning.ts).
- A news wake-up goes only to the analyst of each story's sector; held positions wait for the morning.
- Each analyst's prompt names its sector and what to watch there (`focus` in roster.ts). Attribution counts ideas, tests, proposals and trades per analyst (the Experiment section).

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
- Routing: the analyst of the story's sector first. If there is an idea, Quant tests it and the PM decides; Risk, Compliance and Trading follow only when a trade is proposed.

## The rules that keep it honest

- **The experiment's rules** (from the experiment doc, approved 2026-12-17): no short selling, no single position above 10% of NAV, no sector above 30%, no new risk after a 3% daily loss. They live in one place, `EXPERIMENT_RULES` in config.ts:
  - the Investment Committee's prompt lists them as fixed, and `clampLimits` holds its answer to them;
  - Risk reads them through `limitsOf`, which applies them over any stored limits (day 1's committee had set 5%, 25% shorts, 25% and 2%);
  - the PM is told no negative weights, and code drops one if it comes;
  - the page's Rules section shows them.
  - The Committee still sets the other limits (gross up to 100%, names, cash, minimum price, liquidity, stress).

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

Tables are in `apps/web/supabase/migrations/20261222_falcon_fund.sql`, registered in packages/engine/scripts/migrate.ts and applied on 2026-12-17 (`migrate -- --only 20261222_falcon_fund.sql`). The day-1 history was then copied from the local files with `falcon-fund -- import-files` (it checks the counts per collection; runs 16, messages 21, docs 18, trades 2, NAV 1, wakes 2, slots 5, state 7 keys). The local folder stays as a gitignored backup. The tables:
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
pnpm run falcon-fund -- import-files         # copy the local file store into Postgres and check the counts (no model call)
pnpm run falcon-fund -- status | ready
# with the tables in place, --store auto (the default) writes to Postgres; --store file for a local trial
# add --dry-run to mock the model (writes to .falcon-fund/dry-run, never to Postgres)
# --store auto|file|pg, --cap <usd>
pnpm exec node --import tsx --test test/falcon-fund.test.ts
```

## Workflow and gates

The Ticker (`.github/scripts/ticker.mjs`) starts `.github/workflows/falcon-fund.yml` every 5 minutes from 07:01 to 16:46 New York on weekdays (118 runs a day). Its row has the cron `1-56/5 11-21 * * 1-5` plus a New York window, so daylight saving time costs no extra dispatch. Holidays still dispatch and exit at once. The workflow's own cron (every 15 minutes) stays as a fallback.

GitHub Actions use: about 2,500 runs a month (21 trading days). With `FALCON_FUND_LIVE` off, each run stops after the first step: 1 billed minute, about 2,500 minutes a month. When live, each run installs the engine and ticks: about 2 billed minutes, about 5,000 minutes a month, plus a few minutes for each slot that calls models. Standard runners are free for public repositories.

It runs only when all of these hold:
- the repo variable `FALCON_FUND_LIVE` is `1`;
- the `DATABASE_URL` and `ANTHROPIC_API_KEY` secrets are set;
- `falcon-fund -- ready` says the tables exist (it never applies migrations).

Spend controls:
- `FALCON_FUND_DAILY_CAP_USD` (default 15) caps model spend per New York day.
- Before each call, code checks the worst case cost of that call against what is left. A step that would pass the cap is skipped and recorded.



## Models and cost

Request settings:
- Opus 5.5 for the sector analysts (effort medium), the PM and the Committee; Sonnet 5.5 for Quant, Macro, Risk, IR and Compliance (its checks run in code; it reads the code's report and decides); Haiku 5.5 for Data, Trading and Operations.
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
| Split analysts, research slot on 2026-12-17 data (scratch store): 8 of 11 had input, 39 stories, 1 idea | $0.2658 |
| Close 16:00 and weekly (see below) | filled in after the close |

Expected cost with eleven analysts: about $0.75 to $1.5 a trading day. The research slot costs about $0.15 to $0.35, depending on how many sectors have news (8 of 11 on day 1; each analyst about $0.01 to $0.05). The rest of the morning is about $0.35; add the close and a few wakes, more when wakes reach Risk, Compliance and Trading. Add about $0.3 a week for the committee and the letter. That comes to roughly $18 to $35 a month at list price, well under the $15 daily cap.

## What is left

- Push, then set `FALCON_FUND_LIVE=1`. The cap stays at the default $15; the capital stays at $1,000,000. The fund already exists in Postgres: day 1 was imported.
- Possible later work:
  - intraday stop checks for held names;
  - a "since inception" chart once enough closes exist (it draws from the second close on).
- Avatars: the original OrbBloop in `apps/web/components/ui/orb-bloop.tsx` with its helpers in `components/ui/orb-bloop-utils/` (see below).

## Avatars

- Each agent's avatar is the original `OrbBloop` Kuzey sent (21st.dev, adrielzimbril/orb-bloop), kept as published. It draws the original bloop shader with WebGPU through `vgpu`.
- Where the files come from (each file's header names its source):
  - The component is Space UI's Bloop Orb, MIT License (Copyright (c) 2026 Space UI): https://github.com/usespaceui/ui at 6489d244, `src/registry/components/orb/bloop/` (index.tsx, bloop.wgsl.ts, types.ts, palettes.ts), `orb/smooth/` (use-orb-audio.ts, audio-analyzer.ts), `lib/gpu-runtime`, `utils/logger`, `primitives/toast`, `button`, `spinner`.
  - The 21st.dev registry needs an API key, so the 21st.dev copies (the same files with import paths rewritten to `orb-bloop-utils`, and without Space UI's `demoMode` prop) come from a public mirror of that registry: https://github.com/Vinstroom/DevSampler at 91115298, `data/sources/adrielzimbril/orb-bloop/`. Kuzey's paste of orb-bloop.tsx matches it byte for byte; every helper matches Space UI apart from those import paths. palettes.ts is not in the mirror and comes from Space UI as is.
  - Only header comments were added: source, license, and for orb-bloop.tsx `@ts-nocheck` and one eslint-disable, because the original fails this repo's strict null checks.
- vgpu 0.4.1 (vercel-labs/vgpu, MIT), the line Space UI uses (`^0.4.0`); 0.5 and later no longer take a WGSL string. Its Node dependencies (`@vgpu/adapter-node`, `webgpu`) have postinstall steps that download a native Dawn build; they are listed in `pnpm.ignoredBuiltDependencies`, so they never run. The site imports only the browser entry, dynamically, on the client.
- How the page uses it (`app/hedgefund/_components/AgentAvatar.tsx`):
  - Live: the profile and agents that are working, waiting or speaking run the real OrbBloop, at most eight at once, since each opens its own GPU device.
  - Still: the other list avatars show one frame of the same shader, drawn by one shared device (`orb-stills.ts`) at 256 px with the uniforms OrbBloop sends, a minute in when every entry animation has settled.
  - Without WebGPU: the earlier look-alike (`components/ui/orb-bloop-fallback/`, WebGL2, then Canvas 2D) draws instead, so an avatar is never blank. Before the browser is known, a CSS orb holds the place.
  - The original pauses off screen, in a hidden tab and while scrolling, and drops to 160 px at about 14 frames a second on phones and small machines.
  - Idle and sleeping agents show the listening circle: the original's idle shape starts from nothing and grows for half a minute, which read as an empty avatar. The circle covers about 80% of its canvas, so the canvas is drawn larger than the avatar box (still frames are cropped) to fill it.
  - Sizes: 48 px in the office cards, 40 px in Activity and Library, 80 px in the profile.
- The microphone is never used (audio mode is "ambient").
- Colors: each agent gets one of the original palettes (Space UI's palettes.ts), turned in OKLCH so its deep tone sits on the agent's hue, keeping the palette's light, airy ramp. The hue comes from the roster place (golden angle), mapped past the mustard and olive bands; chroma is eased by 15%. The old palettes (mid-lightness main color) went dark under the shader's linear-burn blend.
- Status maps to motion: working thinks, a message in the last 2 minutes speaks, waiting listens, idle and sleeping rest.

Model change 2026-12-17: Research moved to Opus (ideas start there, the biggest lever on returns; day-1 research cost would have gone from about $0.28 to about $0.55), Compliance moved to Sonnet.

## Questions for Kuzey

None open. Decided 2026-12-17: the hero says twenty-one agents; the eleven-analyst cost ($0.75 to $1.5 a trading day) is fine.
