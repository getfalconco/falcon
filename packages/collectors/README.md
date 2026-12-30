# @falcon/collectors

Falcon's data collectors and news analysis as plain functions and a command
line. Nothing is stored: rows come back to the caller, and what a later run
needs from an earlier one goes in as an argument. The package imports nothing
from the rest of the repo; the folder can be copied out and used alone.

## Layout

```
src/sources/<name>/   one folder per source; collect.ts is its entry
src/analysis/         events, classify, process, score, forecast: rule, model and arithmetic steps, input as arguments
src/shared/           http, env, spending, Databento client, calendars, stats
src/universe.ts       the ticker list the analysis steps check against
src/rows.ts           the NDJSON lines the CLI prints and reads
src/cli.ts            pnpm collect
src/index.ts          the function API
data/                 static reference files (filing graph, SIC codes, industries)
scripts/              rebuild reference files by hand: company-data.ts, attention-subjects.ts
test/
```

A source imports its own folder and `shared`. Analysis imports analysis and
`shared`. `shared` imports only itself. `test/imports.test.ts` enforces this,
and that nothing uses a database client or writes a file.

## Command line

```bash
pnpm install
pnpm -s collect --help
pnpm -s collect news --symbols AAPL,NVDA --env-file apps/web/.env.local > news.ndjson
```

`-s` keeps pnpm's own banner out of stdout. File paths are read from the folder
you type the command in.

| Command | Source | Keys | |
|---|---|---|---|
| `news` | Finnhub company news | `FINNHUB_API_KEY` | free |
| `filings` | SEC EDGAR | none | free |
| `options` | Databento OPRA, Yahoo and Nasdaq for liquidity and earnings dates | `DATABENTO_API_KEY` | paid |
| `prices` | Databento EQUS.SUMMARY | `DATABENTO_API_KEY` | paid |
| `short-interest` | FINRA, SEC | none (`FINRA_API_CLIENT_ID`, `FINRA_API_CLIENT_SECRET` optional) | free |
| `attention` | Wikimedia page views | none | free |
| `calendar` | Nasdaq, Yahoo, BLS, BEA, the Fed, EDGAR | none (`FINNHUB_API_KEY` optional) | free |
| `chokepoints` | Open Waters AIS, IMF PortWatch | none (`OPENWATERS_API_KEY`, `OPENWATERS_USER_AGENT` optional) | free |
| `events` | `filings` output, SEC EDGAR, Yahoo closes, Finnhub company news; fixed rules, no model | none (`FINNHUB_API_KEY` for the news check) | free |
| `classify` | Claude Haiku over `news` and `filings` output | `ANTHROPIC_API_KEY` (`OPENROUTER_API_KEY` optional, see below) | paid |
| `process` | Claude Opus over `classify` output | `ANTHROPIC_API_KEY` (`OPENROUTER_API_KEY` optional, see below) | paid |
| `score` | `classify` and `prices` output, Yahoo for the sector ETFs | none | free |

Keys come from the environment. `--env-file <path>` reads a file of
`KEY=value` lines first; a variable that is already set wins. Keys are never
printed. `.env.example` has the names.

### Rows

Each stdout line is `{"kind": "article", "data": {...}}`. The last line of most
sources is `{"kind": "next", "data": {...}}`: the cursor or state for the next
run. Logs and a one-line summary go to stderr.

- `--previous <file>` gives a run its own earlier output: rows already there are
  left out (or, for paid data, not bought again) and `next` is picked up.
- `--in <file>` gives a run another collector's output.

Both can be repeated.

```bash
pnpm -s collect news    --previous news.ndjson > news2.ndjson
pnpm -s collect filings --limit 50 > filings.ndjson
pnpm -s collect classify --in news.ndjson --in filings.ndjson                     # an estimate
pnpm -s collect classify --in news.ndjson --in filings.ndjson --max-usd 0.50 > labels.ndjson
```

### Events

`events` keeps the filings that could move a stock and says why. The rules are
one table, `src/analysis/events/rules.ts`; edit that file, and give every
phrase an example that must match and one that must not.

```bash
pnpm -s collect filings --since 2026-12-22 > filings.ndjson
pnpm -s collect events --in filings.ndjson --env-file apps/web/.env.local > events.ndjson
pnpm -s collect filings | pnpm -s collect events --env-file apps/web/.env.local   # or on stdin
```

Rows are `filing-event`; `--dropped` adds `filing-dropped` with the reason.
`strength` is `strong`, `medium`, `earnings` or `unsorted` (the rules cannot
tell). It is about the kind of event, not about where the price goes.

- Times: `happened` (from the filing, with its basis), `acceptedAt` (SEC),
  `seenAt` with `seenBasis`. `filings` does not record when it saw a row, so
  for past filings `seenAt` is the time of the run, not a detection speed.
- `price.move`: the close 5 sessions before the filing's session to the last
  close. `price.normalMove`: the median absolute 5-session move over the 60
  sessions up to that first close. Null when a close is missing.
- `news.status`: `found`, `not found in scanned sources` or `not checked`. Any
  Finnhub article mainly about the company from the event date on counts, its
  own press release included. Finnhub covers small companies thinly.
- `fresh`: strong or medium, news not found, and a move under 1.5 normal
  moves. Missing data is never fresh.
- `--as-known <n>` judges price and news as they stood n hours after each
  filing; use it for past filings.
- Foreign issuers' 6-K reports have no item numbers: they stay only for a
  phrase of the list, a CEO or CFO change, or results.
- Left out by choice: ordinary bank loans, at-the-market programs, resales by
  holders, debt, and buybacks under 3% of the company's value.
- Late-filing notices (NT 10-K, NT 10-Q) are not in `filings`; `events` reads
  them from EDGAR for the same days (`--no-late` leaves them out).

What was measured on real filings: `EVENTS.md`.

### Money

`options`, `prices`, `classify` and `process` cost money. Without `--max-usd`
they only print an estimate. With `--max-usd <n>` each request's price is
reserved before it is sent, and the run stops before the total would pass `n`.

**Nothing remembers earlier runs.** There is no monthly or daily cap, and the
same data can be bought twice. Keep the output and pass it as `--previous`.

Databento requests are priced with its free cost endpoint. A model request is
reserved at its worst case (every input token and the full output limit), and
the unused part is released after the answer, so a run can stop with some of
its budget left.

### When Claude cannot be had

With `OPENROUTER_API_KEY` set, `classify` and `process` ask a free model on
OpenRouter for what they cannot get from Claude. Without the key nothing
changes. The code is `src/shared/fallback.ts` (when) and
`src/shared/openrouter.ts` (how).

- **When:** Anthropic is unreachable, answers 5xx, or 429 after the usual
  retries, or refuses the account (401, 402, 403, no credit). Not for a request
  that is wrong in itself, a refusal, an answer that fails validation, or a
  budget that is used up. After 3 failures in a row the run goes straight to
  the free models and tries Claude again every 2 minutes.
- **Only free models:** an id must end in `:free`; routers and `~latest`
  aliases are refused. Every request carries a maximum price of 0, and an
  answer whose reported cost is not 0 is thrown away and ends the use of
  OpenRouter for the run. `OPENROUTER_FREE_MODELS` replaces the list
  (`FREE_MODELS`), 1 to 4 ids in the order to try them. Free models come and
  go; one that is gone, busy or wrong is passed over.
- **Limits:** 20 requests a minute and 50 a day (1000 once the account has
  bought 10 credits), kept by the code. When the day's are used up and Claude is
  still away, the run stops and names both. What was not done is taken by a
  later run.
- **A second key:** `OPENROUTER_API_KEY_2` takes over for the rest of the run
  when the first is refused (401) or out of credit (402). Not when the day's
  requests are used up: OpenRouter's terms (section 7) forbid getting around
  its limits with another account.
- **These rows are not Claude's.** They pass the same validation, which checks
  form, numbers and quotes, not judgment. Each has `"service": "openrouter"`,
  the exact `model` and the `host` that ran it (rows without `service` are
  Claude's), and the summary counts them. `score` puts `service` and `model` on
  their outcomes. A free model's high never makes one of Claude's a repeat in
  the impact rule, and `process` never reuses an earlier run's free analysis.
- **Again with Claude:** `--redo-free` takes just the stories of `--previous`
  that only a free model has done, with Claude alone. `classify` needs the same
  `--in` files as then. Where both labels are passed on, `process` and `score`
  use Claude's, in whatever order they come.
- In `process`, the two small checks before the analysis (which company, and
  whether the event is old) stay with Claude. While it is away the company
  comes from the headline and every story counts as new, with a note in the row.
- **What is sent:** the prompt and the story: headline, text or filing,
  publisher, tickers, company links from public filings, analyst consensus.
  Hosts of free models may keep it and train on it, so nothing that is not
  public may be added to those requests.

```bash
pnpm -s collect classify --in news.ndjson --previous labels.ndjson --redo-free --max-usd 0.50 > redone.ndjson
pnpm -s collect score --in labels.ndjson --in redone.ndjson --in prices.ndjson
```

Measured on 2026-12-30 with `particle-ai/particle-1:free`, against labels and
analyses Claude had written earlier for the same public articles:

| | |
|---|---|
| `classify`: answers that passed validation | 24 of 26 |
| same impact as Claude | 17 of 24 (22 within one step) |
| Claude's highs also high | 5 of 8; 2 more highs that Claude did not give |
| same event type | 19 of 24 |
| same primary company | 23 of 24 |
| `process`: analyses that passed every check | 6 of 6 |
| same verdict, same event type as Claude | 5 of 6, 5 of 6 |

A small sample, with few of Claude's "none" and "mid" labels in it. The other
two models of the list were too busy to answer that day.

## Functions

```ts
import { collectNews, collectPrices, databentoClient } from "@falcon/collectors";

const { articles, next } = await collectNews({ key: process.env.FINNHUB_API_KEY!, symbols: ["AAPL"] });
await collectNews({ key, symbols: ["AAPL"], cursor: next, seen: articles.map((a) => a.id) });

const client = databentoClient(process.env, 2);   // at most $2
await collectPrices({ client, tickers: ["AAPL"], mode: "daily", previous, onRows: (rows) => save(rows) });
```

Every collector takes explicit options and returns typed rows; the option types
say what each argument is. `onRows`, `onRow`, `onLabel` and `onResult` hand
over rows as they arrive, so a paid run that is cut short loses nothing. The
package is TypeScript with `.ts` imports: run it with `tsx` or a bundler.

Without a command, functions only: the earnings move forecast
(`analysis/forecast`), and claim scores and link records
(`analysis/score`, which need outcomes gathered over months).

## Reference data

| File | Rebuilt by |
|---|---|
| `data/company-sic.json`, `data/company-industry.json`, `src/shared/former-names.ts` | `scripts/company-data.ts` (SEC, Yahoo; free) |
| `src/sources/attention/subjects.generated.ts` | `scripts/attention-subjects.ts` (Wikidata, Wikipedia; free) |
| `data/graph.json`, `data/graph-pit.json`, `data/graph-ticker-audit.json`, `src/shared/universe-lists.ts` | fixed: their builders are in git history before 2026-12-26 (`packages/engine/scripts`, `packages/backtest/scripts`, `apps/web/scripts`) |

## Checks

```bash
pnpm --filter @falcon/collectors test
pnpm --filter @falcon/collectors typecheck
```

Tests use no network and no keys.
