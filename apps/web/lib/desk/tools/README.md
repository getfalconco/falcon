# Desk data tools

Tools the Desk AI (Claude Opus 5.5, `/api/desk/chat`) calls on its own. Server-only; in-memory caches only (works in a Netlify function).

| Tool | What it returns | Source |
|---|---|---|
| `quote` | last close, change, previous close, day range, volume, 52-week range (Yahoo adds market cap, market state, after-hours / pre-market) | Databento EQUS.SUMMARY end of day; Yahoo v7 quote (crumb), then v8 chart, for a ticker Databento lacks |
| `history` | start/end, price and total return, high/low with dates, max drawdown, volatility, avg volume, up to 120 closes | Databento EQUS.SUMMARY (daily, from 2024-07); Yahoo v8 chart for a longer range (daily; weekly for 10y/max), never mixed |
| `fundamentals` | revenue TTM / 4 quarters / 4 years, margins, diluted EPS, shares, cash, debt, market cap, P/E, P/S, EV/EBITDA, each with its period | SEC XBRL company facts; the valuation block uses Yahoo's last price (per-field `sources`) |
| `earnings` | last 8 quarters (date, before/after market, EPS estimate/actual/surprise), next date and consensus | Yahoo earnings archive + quoteSummary |
| `filings` | filing list (form filter, 8-K items spelled out) or EDGAR full-text search | SEC submissions, efts.sec.gov |
| `filing_text` | bounded excerpt of one filing around a query, section headings, the filing's exhibits | SEC archive |
| `insiders` | open-market Form 4 buys/sells per insider, 10b5-1 and routine (CMP) trades set aside, cluster flags | SEC Form 4 XML (engine F7 rules) |
| `ipo_pricing` | offer price, shares offered (company and selling holders), over-allotment option, gross proceeds, underwriters, pricing date from the final IPO prospectus; first trading day OHLCV and latest close; % moves vs the offer price (split-adjusted on Yahoo); names a direct listing, SPAC or a listing without a prospectus | SEC submissions + the 424B4 (424B1/424B3) document; Databento daily bars, Yahoo v8 daily chart when Databento lacks the first day |
| `chokepoints` | the 28 IMF PortWatch chokepoints: last complete day (total and tanker transits), 7-day and 28-day averages against the same weeks last year and the 3-year same-weeks average (sorted by the 7-day gap to last year), 1-year average and tankers vs 1 year as context, `coverage` (what PortWatch counts), `flows`/`context` (Falcon's curated mapping of what moves through, lib/chokepoints/context.ts); with a name (English or Turkish, fuzzy: lib/desk/tools/places.ts) that one with up to 365 days of daily totals and tankers; `nowcast`: the days after PortWatch's last complete day as Falcon's preliminary AIS estimate, or a note that AIS coverage is too thin | IMF PortWatch Daily_Chokepoints_Data (ArcGIS), read via lib/chokepoints/server.ts `cachedChokepoints` (30 min per instance, shared with GET /api/chokepoints); % changes computed by Falcon (`sources`); `nowcast` from Falcon's AIS count (public.chokepoint_transits_ais, .github/workflows/chokepoint-ais.yml, Open Waters AIS) |
| `vessels` | live AIS positions: by MMSI, by name (Open Waters search, 50 max), by IMO within an area, or a named area / bbox (at most 100 sq deg): counts by type and nav status, tankers, largest and distressed vessels, top destinations and flags, up to 30 vessels; live only, coverage is a floor | Open Waters AIS via lib/vessels-server.ts (20 s cache and 90 calls/min per instance, shared with GET /api/vessels); credit lines in `attribution` (ODbL for volunteer data) |
| `short_interest` | with a ticker: the latest FINRA settlement's shares short, the prior and the change, FINRA's days to cover, % of SEC shares outstanding (not float; null for multi-class and foreign filers), settlement and publication dates (seven NYSE sessions after settlement), and the last 1 to 24 settlement dates; without one: the top N by days to cover, % of shares outstanding, change or shares short (all exchange-listed stocks or the S&P 500, $1 and 200K ADV floors) | FINRA consolidated short interest (FINRA is the owner and source), via lib/short-interest/server.ts `loadShortTicker` / `loadShortInterest` (stored table, local cache, FINRA live; shared with GET /api/short-interest) and `loadShortHistory` (table, else one FINRA request per symbol, 6 h); SEC dei shares outstanding; change and % computed by Falcon (`sources`) |
| `attention` | with a subject (ticker, company or topic, matched loosely in English and Turkish): latest readers, multiple (readers / 90-day median, capped at 8x) and normal, 7- and 30-day averages, high days and top day, up to 3 peaks, a daily series and a `chart` for show_chart; without one: the latest day's most-above-normal list (optionally one group) | Wikimedia pageviews, English Wikipedia, people only, via lib/attention/server.ts `loadAttention` (stored table, local cache, Wikimedia live for 60 subjects; shared with GET /api/attention); multiples and averages computed by Falcon (`sources`) |
| `show_map` | a map in the reply: a snapshot of the vessels in a named area or bbox (at most 100 sq deg), optionally one type, moving or stopped, with up to 20 MMSIs ringed; at most 400 vessels (most recently heard), stored with the reply (lib/desk/map-spec.ts) and drawn by lab/MapBlock.tsx; one map per reply | Open Waters AIS via lib/vessels-server.ts (the same cached call as `vessels`); handled in the chat route like `show_chart` |
| `lookup` | a company name (or part of one, or a ticker) to its US listings: ticker, name, exchange, type (common, ADR, ETF, unit, warrant, preferred...), IPO date, the lists that carry it; says which sources were checked when nothing matches | SEC company_tickers_exchange.json (24 h; Falcon's filing_sweep_state.ciks copy if SEC fails), Nasdaq Trader nasdaqlisted/otherlisted (12 h), Finnhub IPO calendar (daily, lib/desk/ipos.ts), Finnhub /search only when those have no clear match |

```ts
import { DESK_TOOLS, deskToolLabel, runDeskTool } from "@/lib/desk/tools";
```

- `DESK_TOOLS`: `Anthropic.Beta.BetaTool[]`, fixed order (it is part of the cached prompt prefix).
- `runDeskTool(name, input, { signal, timeoutMs })` never throws. It returns `{ ok, content, label, ms }`; `content` is JSON of at most about 4k tokens, `{ "error": "..." }` when `ok` is false.
- `deskToolLabel(name, input, "running" | "done")`: "Looking up AAPL quote" / "Looked up AAPL quote".
- Every result carries `source`: the provider that actually answered this call, named first (a Databento call says Databento, its Yahoo fallback says Yahoo). A result that mixes sources also carries `sources`, a list of `{ covers, label, when? }` groups (lib/desk/citations.ts `FieldSource`) naming each figure's own source; a label for a figure Falcon computed starts with "Computed by Falcon from" and names its inputs. The chat's citation check and source chips read them (citations.ts `fieldSource`), so a figure is never labelled with another input's source.

## Wiring into the chat route (not applied yet)

1. **Request.** Add `tools: DESK_TOOLS` to `client.beta.messages.stream(...)`. Keep `tool_choice` on auto: Opus 5.5 returns 400 for a forced `any` or `tool` choice. Tool inputs are tiny, so `eager_input_streaming` is not needed. Tools render before `system`, so the system block's `cache_control` covers them too.
2. **Loop, up to 6 rounds.** Stream each round and forward `text_delta` text as today, then `await stream.finalMessage()`:
   - On `stop_reason === "tool_use"`, collect every `tool_use` block. Several in one turn is normal; run them in parallel with `Promise.all(blocks.map((b) => runDeskTool(b.name, b.input, { signal, timeoutMs })))`.
   - Append the assistant turn with `msg.content` **unchanged**. Thinking blocks must go back as they came (preserved thinking).
   - Then append **one** user message holding all the `tool_result` blocks: `{ type: "tool_result", tool_use_id, content: r.content, is_error: !r.ok }`. Splitting them over several messages teaches the model to stop calling tools in parallel.
   - Stop on `end_turn`. On `refusal` or `max_tokens`, never run that turn's tools.
   - On the 6th round, or when time is short, send `tool_choice: { type: "none" }` so the model has to answer with what it has. Don't remove `tools`: that would break the cache.
3. **Deadline.** The route's 50 s `DEADLINE_MS` covers the whole loop. Per round, set `timeoutMs = min(9_000, remaining - 15_000)`, leaving about 15 s to stream the final answer. If that is under about 3 s, don't run the tools: return `{ error: "out of time" }` results with `is_error: true` and make the next round `tool_choice: none`. Pass `request.signal` (combined with the deadline) as `signal`.
4. **System prompt (lib/desk/system.ts).** Replace "You do not have live market data or the filings themselves..." with guidance to use the tools for any current figure or filing content, state the source and as-of time or period of each number, quote filings only from `filing_text` excerpts, and say so when a tool returns an error instead of guessing. Keep the hard limits as they are.
5. **Logging.** Log one line per call (`name`, `ok`, `ms`) next to the route's existing log. Inputs are tickers and URLs, never member data.

### Tool activity in the UI

The reply is a plain-text stream, with `\u001e` already reserved for errors. Tool activity can share that stream through a second control character, e.g. `\u001d`, followed by one JSON line:

```
\u001d{"id":"toolu_01..","state":"running","label":"Looking up AAPL quote"}\n
\u001d{"id":"toolu_01..","state":"done","label":"Looked up AAPL quote","ok":true,"ms":412}\n
```

- The route writes `running` (`deskToolLabel(name, input, "running")`) just before `runDeskTool`, and `done` with `r.label` and `ok` once it returns.
- The client (lab/sessions.ts) strips these lines from the text. It shows "Looking up AAPL quote…" as a muted line with a spinner while running, then a quiet "Looked up AAPL quote" (or the error state) above the answer.
- Old clients that don't know `\u001d` would print the lines, so ship the client parser first or together with the route change.

## Limits

- Yahoo endpoints are unofficial: fields can change or the crumb can fail, and its terms forbid automated commercial use. It is a stand-in until a licensed feed. The quote may be delayed up to 15 min. The earnings archive stops in mid 2025, and the summary covers only the last 4 quarters, so one quarter in between can be missing (the result says so).
- XBRL: concepts vary by filer (the most recent of several candidate tags is used). Q4 and cash-flow quarters are derived from year-to-date figures and marked `derived`. Foreign filers (20-F/40-F, IFRS) usually have annual figures only, and multiples are skipped when the filing currency differs from the price currency. Banks and insurers have no gross margin. EV leaves out leases and minority interest.
- EDGAR: acceptance times are not reported (only filing dates). The engine has the clock rules if they are needed. Full-text search defaults to the last 3 years.
- Insiders: reads the newest 40 Form 4s in the window. Routine checks come from each insider's own filing list (one SEC request per insider). Business days are weekdays (holidays not skipped). Amendments (4/A) are not read.

## Checks

```bash
cd apps/web && node_modules/.bin/tsc --noEmit -p .
cd apps/web && node_modules/.bin/next lint --dir lib/desk/tools
cd packages/engine && node --import tsx --test ../../apps/web/lib/desk/tools/tools.test.ts   # mocked fetch
cd packages/engine && node --import tsx ../../apps/web/lib/desk/tools/live.ts AAPL NVDA     # live, dev only
```
