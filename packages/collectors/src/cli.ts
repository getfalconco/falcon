/**
 * pnpm collect <name> [options]
 *
 * Rows go to stdout as NDJSON (rows.ts), logs and the summary to stderr.
 * Nothing is kept: a later run knows an earlier one only through the file
 * given as --previous. Paid commands only print an estimate unless --max-usd
 * is given.
 */

import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs, type ParseArgsConfig } from "node:util";
import { parseLines, Rows } from "./rows.ts";
import { loadUniverse } from "./universe.ts";
import { databentoClient } from "./shared/databento.ts";
import { buildCikMap } from "./shared/edgar.ts";
import { secGet } from "./shared/http.ts";
import { fetchEarningsCalendar } from "./shared/earnings-calendar-sources.ts";
import { releasesForStraddles } from "./shared/earnings-calendar.ts";
import { envValue, loadEnvFile, requireEnv, type Env } from "./shared/env.ts";
import { loadGraph } from "./shared/graph.ts";
import type { FreeStats } from "./shared/openrouter.ts";
import { universeTickers } from "./shared/tickers.ts";
import { collectAttention, type AttentionState } from "./sources/attention/collect.ts";
import { collectCalendar } from "./sources/calendar/collect.ts";
import { CALENDAR_TYPES, type CalendarType, type MarketEvent } from "./sources/calendar/events.ts";
import { backfillChokepoints, collectChokepoints, dailyNowcast, type State } from "./sources/chokepoints/collect.ts";
import { GATES } from "./sources/chokepoints/gates.ts";
import type { CrossingRecord, RunRecord } from "./sources/chokepoints/types.ts";
import { collectFilings, type FilingRow, type FilingsCursor, type PendingFiling } from "./sources/filings/collect.ts";
import { collectNews, type NewsCursor, type NewsRow } from "./sources/news/collect.ts";
import { collectOptions } from "./sources/options/collect.ts";
import { yahooMarketData } from "./sources/options/market.ts";
import type { OptionsRow } from "./sources/options/rows.ts";
import { collectPrices, pricesUniverse } from "./sources/prices/collect.ts";
import type { Listing as PriceListing } from "./sources/prices/listings.ts";
import type { PriceRow } from "./sources/prices/types.ts";
import { graphTickers, loadPitEdges, mergeUniverse } from "./sources/prices/universe.ts";
import { collectShortInterest } from "./sources/short-interest/collect.ts";
import { preferClaude, type ClassificationRecord } from "./analysis/classify/classify.ts";
import { classifyNews, planClassification, type ClassifyState } from "./analysis/classify/run.ts";
import type { Story } from "./analysis/classify/stories.ts";
import type { EarningsReport } from "./analysis/classify/impact-rule.ts";
import { finnhubNews } from "./analysis/events/news.ts";
import { collectEvents, type EventRow } from "./analysis/events/run.ts";
import type { Analyzed } from "./analysis/process/dedupe.ts";
import { estimateProcessing, processStories } from "./analysis/process/run.ts";
import { ALL_ETFS, fetchEtfBars, measureLabels } from "./analysis/score/measure.ts";
import type { DayBar, Listing, Split } from "./analysis/score/types.ts";

type Flags = Record<string, string | boolean | string[] | undefined>;
type FlagSpec = Record<string, { type: "string" | "boolean"; multiple?: boolean; help: string }>;

export type Io = {
  env: Env;
  /** One output row. */
  row: (kind: string, data: unknown) => void;
  log: (line: string) => void;
  signal: AbortSignal;
};

type Run = { flags: Flags; previous: Rows; input: Rows; io: Io };
type Command = { what: string; keys: string; paid?: string; stoppable?: boolean; flags: FlagSpec; run: (r: Run) => Promise<string> };

class UsageError extends Error {}

const str = (f: Flags, k: string): string | undefined => (typeof f[k] === "string" ? (f[k] as string) : undefined);
const int = (f: Flags, k: string, min = 1): number | undefined => {
  const v = str(f, k);
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min) throw new UsageError(`--${k} is a whole number of at least ${min}`);
  return n;
};
const day = (f: Flags, k: string): string | undefined => {
  const v = str(f, k);
  if (v !== undefined && (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v)))) throw new UsageError(`--${k} is a date, YYYY-MM-DD`);
  return v;
};
const list = (f: Flags, k: string): string[] | undefined => {
  const v = str(f, k)?.split(",").map((s) => s.trim()).filter(Boolean);
  if (v && !v.length) throw new UsageError(`--${k} is a list, comma separated`);
  return v;
};
/** Tickers, with share classes the way the source writes them: "BRK.B" or "BRK-B". */
const tickers = (f: Flags, k: string, sep: "." | "-"): string[] | undefined => list(f, k)?.map((t) => t.toUpperCase().replace(/[.-]/g, sep));

/** The budget of a paid run, or null for a dry run. */
function budget(f: Flags): number | null {
  const v = str(f, "max-usd");
  if (v === undefined) return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) throw new UsageError("--max-usd is an amount in US dollars above 0");
  return n;
}

const usd = (x: number) => `$${x.toFixed(x < 0.1 ? 4 : 2)}`;
const DRY = "dry run, nothing bought; --max-usd <n> spends up to n dollars";

const PREVIOUS = { type: "string", multiple: true, help: "output of an earlier run of this command; repeatable" } as const;
const INPUT = (what: string) => ({ type: "string", multiple: true, help: `output of ${what}; repeatable` }) as const;
const MAX_USD = { type: "string", help: "spend up to this many US dollars (without it: a dry run)" } as const;

/** What is piped into the command; empty at a terminal. */
async function stdin(): Promise<string> {
  if (process.stdin.isTTY) return "";
  const parts: Buffer[] = [];
  for await (const c of process.stdin) parts.push(Buffer.from(c as Buffer));
  return Buffer.concat(parts).toString("utf8");
}

/** Earnings events of the calendar command as report dates by dotted ticker. */
function earningsOf(events: readonly MarketEvent[]): Array<EarningsReport & { ticker: string; time: string; status: string }> {
  return events.flatMap((e) => (e.type === "earnings" && e.ticker ? [{ ticker: e.ticker.replace(/-/g, "."), date: e.date, time: typeof e.details.time === "string" ? e.details.time : "unknown", status: e.status }] : []));
}

const byTicker = <T extends { ticker: string }>(rows: readonly T[]): Map<string, T[]> => {
  const out = new Map<string, T[]>();
  for (const r of rows) out.set(r.ticker, [...(out.get(r.ticker) ?? []), r]);
  return out;
};

/** The labels to work from, Claude's before a free model's, with a word about any that a free model wrote. */
function labelsOf(input: Rows, log: (line: string) => void): ClassificationRecord[] {
  const labels = preferClaude(input.of<ClassificationRecord>("label"));
  const free = labels.filter((l) => l.service).length;
  if (free) log(`${free} of ${labels.length} labels are a free model's, not Claude's (their rows have "service": "openrouter"); classify --redo-free labels those stories again with Claude`);
  return labels;
}

/** What the free models did in a run, for its summary; empty when none was asked. */
function freeLine(rows: number, f: FreeStats | null): string {
  if (!f?.requests) return "";
  return `; ${rows} of them by free models instead of Claude (${Object.entries(f.byModel).map(([m, n]) => `${m} ${n}`).join(", ") || "none answered"}; ${f.requests} requests, ${f.rejected} answers failed validation, ${usd(f.costUsd)})`;
}

export const COMMANDS: Record<string, Command> = {
  news: {
    what: "Finnhub company news",
    keys: "FINNHUB_API_KEY",
    stoppable: true,
    flags: {
      symbols: { type: "string", help: "these tickers alone, comma separated (default: the S&P 500 and a walk over every US listing)" },
      since: { type: "string", help: "look back to this day (default: 3 days)" },
      limit: { type: "string", help: "most Finnhub calls (default 40, or one per symbol)" },
      previous: PREVIOUS,
    },
    async run({ flags, previous, io }) {
      const since = day(flags, "since");
      const symbols = tickers(flags, "symbols", ".");
      const limit = int(flags, "limit");
      const r = await collectNews({
        key: requireEnv(io.env, "FINNHUB_API_KEY"),
        cursor: previous.next<NewsCursor>() ?? {},
        seen: previous.of<NewsRow>("article").map((a) => a.id),
        ...(symbols ? { symbols } : {}),
        ...(limit ? { maxCalls: limit } : {}),
        ...(since ? { days: Math.max(1, Math.ceil((Date.now() - Date.parse(since)) / 86_400_000)) } : {}),
        signal: io.signal,
        log: io.log,
      });
      for (const a of r.articles) io.row("article", a);
      io.row("next", r.next);
      return `${r.articles.length} articles, ${r.counts.calls} calls, ${r.counts.errors} errors; stopped by ${r.stoppedBy}`;
    },
  },

  filings: {
    what: "SEC EDGAR filings (8-K, 10-Q, 13D and others)",
    keys: "none",
    stoppable: true,
    flags: {
      symbols: { type: "string", help: "these tickers alone, comma separated (default: every NYSE, Nasdaq, Cboe and Texas Stock Exchange listing)" },
      since: { type: "string", help: "also read EDGAR's daily indexes back to this day" },
      limit: { type: "string", help: "most filings completed; the rest come back as pending" },
      previous: PREVIOUS,
    },
    async run({ flags, previous, io }) {
      const since = day(flags, "since");
      const universe = tickers(flags, "symbols", ".");
      const limit = int(flags, "limit");
      const done = previous.of<FilingRow>("filing");
      const seen = new Set(done.map((f) => f.accession));
      const r = await collectFilings({
        cursor: previous.next<FilingsCursor>() ?? {},
        seen,
        pending: [...new Map(previous.of<PendingFiling>("pending").map((p) => [p.accession, p])).values()].filter((p) => !seen.has(p.accession)),
        ...(universe ? { universe } : {}),
        ...(since ? { since, indexDays: 400 } : {}),
        ...(limit ? { limit } : {}),
        onRow: (f) => io.row("filing", f),
        signal: io.signal,
        log: io.log,
      });
      for (const p of r.pending) io.row("pending", p);
      io.row("next", r.next);
      return `${r.filings.length} filings, ${r.pending.length} pending, ${r.counts.calls} calls; stopped by ${r.stoppedBy}`;
    },
  },

  options: {
    what: "Options chains at 15:45 New York: implied volatility, skew, term structure, earnings straddles (Databento OPRA)",
    keys: "DATABENTO_API_KEY",
    paid: "Databento",
    flags: {
      tickers: { type: "string", help: "these tickers alone, comma separated (default: the graph's names)" },
      limit: { type: "string", help: "the first n tickers" },
      sessions: { type: "string", help: "sessions filled, newest first (default 3)" },
      "no-liquidity": { type: "boolean", help: "price every ticker, also the thinly traded ones" },
      "no-earnings": { type: "boolean", help: "leave out the earnings straddles" },
      "max-usd": MAX_USD,
      previous: PREVIOUS,
    },
    async run({ flags, previous, io }) {
      const maxUsd = budget(flags);
      const all = tickers(flags, "tickers", "-") ?? universeTickers(loadGraph());
      const sessions = int(flags, "sessions");
      const r = await collectOptions({
        client: databentoClient(io.env, maxUsd ?? 0),
        market: yahooMarketData(),
        tickers: all.slice(0, int(flags, "limit") ?? all.length),
        dryRun: maxUsd === null,
        previous: previous.of<OptionsRow>("option"),
        onRows: (rows) => rows.forEach((x) => io.row("option", x)),
        noLiquidity: flags["no-liquidity"] === true,
        ...(sessions ? { sessions } : {}),
        ...(flags["no-earnings"]
          ? {}
          : {
              earnings: async (names, from, to) => {
                const { entries, problems } = await fetchEarningsCalendar(names, from, to);
                return { releases: releasesForStraddles(entries), problems };
              },
            }),
        log: io.log,
      });
      if (r.accountError) throw new Error(r.accountError);
      return maxUsd === null ? `${r.line} (${DRY})` : r.line;
    },
  },

  prices: {
    what: "Daily stock and ETF bars, splits and listing restarts (Databento EQUS.SUMMARY)",
    keys: "DATABENTO_API_KEY",
    paid: "Databento",
    flags: {
      tickers: { type: "string", help: "these tickers, comma separated (the sector ETFs are always added; default: the graph's names)" },
      limit: { type: "string", help: "the first n tickers" },
      since: { type: "string", help: "first session (default: 10 days back)" },
      to: { type: "string", help: "last session (default: the newest)" },
      backfill: { type: "boolean", help: "from the dataset's first day" },
      "max-usd": MAX_USD,
      previous: PREVIOUS,
    },
    async run({ flags, previous, io }) {
      const maxUsd = budget(flags);
      const since = day(flags, "since");
      const to = day(flags, "to");
      const names = tickers(flags, "tickers", "-") ?? mergeUniverse(graphTickers(loadGraph(), loadPitEdges()));
      const r = await collectPrices({
        client: databentoClient(io.env, maxUsd ?? 0),
        tickers: pricesUniverse(names, int(flags, "limit")),
        mode: flags.backfill || since ? "backfill" : "daily",
        dryRun: maxUsd === null,
        previous: previous.of<PriceRow>("bar"),
        listings: previous.of<PriceListing>("listing"),
        ...(since ? { from: since } : {}),
        ...(to ? { to } : {}),
        onRows: (rows) => rows.forEach((x) => io.row("bar", x)),
        log: io.log,
      });
      for (const s of r.splits) io.row("split", s);
      for (const l of r.listings) io.row("listing", l);
      if (r.accountError) throw new Error(r.accountError);
      return maxUsd === null ? `${r.line} (${DRY})` : r.line;
    },
  },

  "short-interest": {
    what: "FINRA short interest with SEC shares outstanding",
    keys: "none (FINRA_API_CLIENT_ID and FINRA_API_CLIENT_SECRET optional)",
    flags: {
      tickers: { type: "string", help: "return these tickers alone, comma separated (FINRA is read whole either way)" },
      limit: { type: "string", help: "settlement dates read, newest first (default 1, at most 26)" },
      since: { type: "string", help: "settlement dates on or after this day" },
      in: INPUT("prices (volume for the rows FINRA has none for)"),
      previous: PREVIOUS,
    },
    async run({ flags, previous, input, io }) {
      const since = day(flags, "since");
      const only = tickers(flags, "tickers", "-");
      const periods = int(flags, "limit");
      const listed = new Map(input.of<Listing>("listing").map((l) => [l.ticker, l.listedFrom]));
      const volumes = new Map([...byTicker(input.of<PriceRow>("bar"))].map(([t, bars]) => [t, { bars, listedFrom: listed.get(t) ?? null }]));
      const r = await collectShortInterest({
        env: io.env,
        have: previous.next<{ dates: string[] }>()?.dates ?? [],
        volumes,
        ...(periods ? { periods } : {}),
        ...(since ? { since } : {}),
        ...(only ? { tickers: only } : {}),
        onRows: (rows) => rows.forEach((x) => io.row("short", x)),
        log: io.log,
      });
      io.row("next", r.next);
      for (const p of r.problems) io.log(`problem: ${p}`);
      return `${r.rows.length} rows, ${r.problems.length} problems`;
    },
  },

  attention: {
    what: "Daily Wikipedia page views of companies and topics (Wikimedia)",
    keys: "none",
    flags: {
      subjects: { type: "string", help: "these subject ids alone, comma separated (AAPL, w:Bitcoin)" },
      limit: { type: "string", help: "the first n subjects" },
      days: { type: "string", help: "history on a subject's first read, 7 to 1000 days (default 490)" },
      previous: PREVIOUS,
    },
    async run({ flags, previous, io }) {
      const only = list(flags, "subjects");
      const limit = int(flags, "limit");
      const days = int(flags, "days", 7);
      const r = await collectAttention({
        state: previous.next<AttentionState>() ?? {},
        ...(only ? { only } : {}),
        ...(limit ? { limit } : {}),
        ...(days ? { days } : {}),
        onRows: (rows) => rows.forEach((x) => io.row("views", x)),
        log: io.log,
      });
      io.row("next", r.next);
      for (const p of r.problems) io.log(`problem: ${p}`);
      return `${r.rows.length} daily counts through ${r.counts.through}, ${r.counts.ok} subjects read, ${r.counts.failed} failed`;
    },
  },

  calendar: {
    what: "Dated events: earnings, macro releases, dividends, lock-ups, FDA dates, index changes, options expiries",
    keys: "none (FINNHUB_API_KEY optional, adds its IPO list)",
    flags: {
      types: { type: "string", help: `these types alone, comma separated (${CALENDAR_TYPES.join(", ")})` },
      tickers: { type: "string", help: "earnings, dividends and lock-ups of these tickers alone, comma separated" },
      since: { type: "string", help: "the day the windows start from (default today)" },
      until: { type: "string", help: "ends every window early" },
      limit: { type: "string", help: "most filings read for the FDA dates and most filers for the lock-ups" },
      in: INPUT("news and filings (index changes and FDA dates are read from them)"),
    },
    async run({ flags, input, io }) {
      const types = list(flags, "types") as CalendarType[] | undefined;
      const bad = types?.find((t) => !CALENDAR_TYPES.includes(t));
      if (bad) throw new UsageError(`--types: unknown type ${bad}`);
      const today = day(flags, "since");
      const until = day(flags, "until");
      const only = tickers(flags, "tickers", "-");
      const limit = int(flags, "limit");
      const r = await collectCalendar({
        finnhubKey: envValue(io.env, "FINNHUB_API_KEY"),
        news: input.of<NewsRow>("article"),
        filings: input.of<FilingRow>("filing"),
        ...(types ? { types } : {}),
        ...(today ? { today } : {}),
        ...(until ? { until } : {}),
        ...(only ? { tickers: only } : {}),
        ...(limit ? { limit } : {}),
        log: io.log,
      });
      for (const e of r.events) io.row("event", e);
      for (const x of r.reports) for (const p of x.problems) io.log(`problem (${x.type}): ${p}`);
      return r.reports.map((x) => `${x.type} ${x.events}`).join(", ");
    },
  },

  chokepoints: {
    what: "Ship crossings of 28 maritime chokepoints (Open Waters AIS), daily estimates against IMF PortWatch",
    keys: "none (OPENWATERS_API_KEY and OPENWATERS_USER_AGENT optional)",
    flags: {
      gates: { type: "string", help: "these gate ids alone, comma separated (chokepoint1)" },
      limit: { type: "string", help: "the first n gates" },
      backfill: { type: "string", help: "read the last n days of tracks (1 to 30) instead of the live positions" },
      daily: { type: "boolean", help: "also print the daily estimates from the crossings given and found" },
      previous: PREVIOUS,
    },
    async run({ flags, previous, io }) {
      const want = list(flags, "gates");
      const unknown = want?.find((id) => !GATES.some((g) => g.id === id));
      if (unknown) throw new UsageError(`--gates: unknown gate ${unknown}`);
      const gates = GATES.filter((g) => !want || want.includes(g.id)).slice(0, int(flags, "limit") ?? GATES.length);
      const before = previous.of<CrossingRecord>("crossing");
      const state = previous.next<{ state: State }>()?.state;
      const opts = { env: io.env, gates, recent: before.filter((c) => c.t > Date.now() - 48 * 3_600_000), log: io.log, ...(state ? { state } : {}) };
      const backfill = int(flags, "backfill");
      const r = await (backfill ? backfillChokepoints(backfill, opts) : collectChokepoints(opts));
      for (const c of r.crossings) io.row("crossing", c);
      io.row("run", r.run);
      for (const e of r.errors) io.log(`problem: ${e}`);
      if (flags.daily) for (const d of await dailyNowcast([...before, ...r.crossings], [...previous.of<RunRecord>("run"), r.run], { gates })) io.row("chokepoint-day", d);
      io.row("next", { state: r.state });
      return `${r.crossings.length} crossings at ${gates.length} gates, ${r.run.calls} calls, ${r.errors.length} problems`;
    },
  },

  events: {
    what: "Filings that could move a stock, by fixed rules: event, evidence, times, price move, news found (EDGAR, Yahoo, Finnhub)",
    keys: "none (FINNHUB_API_KEY optional; without it news is not checked and nothing is fresh)",
    flags: {
      in: INPUT("filings (default: read from stdin)"),
      dropped: { type: "boolean", help: "also print the filings left out, with the reason" },
      "as-known": { type: "string", help: "for past filings: judge price and news as they stood n hours after each filing (default: now)" },
      "no-late": { type: "boolean", help: "leave out the late-filing notices (NT 10-K, NT 10-Q), which filings does not read" },
      previous: PREVIOUS,
    },
    async run({ flags, previous, input, io }) {
      const hours = int(flags, "as-known");
      const filings = (flags.in ? input : new Rows(parseLines(await stdin()))).of<FilingRow>("filing");
      if (!filings.length) throw new UsageError("no filings: give the output of filings as --in or on stdin");
      const key = envValue(io.env, "FINNHUB_API_KEY");
      const ciks = flags["no-late"] ? null : buildCikMap(JSON.parse(await secGet("https://www.sec.gov/files/company_tickers_exchange.json")) as { fields?: string[]; data?: unknown[][] }, new Set());
      const r = await collectEvents({
        filings,
        seen: [...previous.of<EventRow>("filing-event"), ...previous.of<{ accession: string }>("filing-dropped")].map((e) => e.accession),
        ...(ciks ? { ciks } : {}),
        ...(key ? { news: finnhubNews(key) } : {}),
        ...(hours ? { asKnownHours: hours } : {}),
        onEvent: (e) => io.row("filing-event", e),
        ...(flags.dropped ? { onDropped: (d) => io.row("filing-dropped", d) } : {}),
        log: io.log,
      });
      const { events: n, ...c } = r.counts;
      return `${c.filings} filings and ${c.late} late notices in; ${n.strong} strong, ${n.medium} medium, ${n.earnings} earnings, ${n.unsorted} unsorted, ${c.dropped} dropped; ${c.fresh} fresh; ${c.unread} documents not read`;
    },
  },

  classify: {
    what: "Groups articles and filings into stories and labels each one: impact, event type, affected companies (Claude Haiku)",
    keys: "ANTHROPIC_API_KEY to spend (FINNHUB_API_KEY optional, narrows the ticker list; OPENROUTER_API_KEY optional, free models while Claude cannot be had)",
    paid: "Anthropic",
    flags: {
      in: INPUT("news and filings"),
      limit: { type: "string", help: "the first n stories" },
      "impact-rule": { type: "boolean", help: "apply the impact rule to each label (earnings dates come from calendar output in --in)" },
      "redo-free": { type: "boolean", help: "only the stories --previous has a free model's label for, again, with Claude alone (--in: the same rows as then)" },
      "max-usd": MAX_USD,
      previous: PREVIOUS,
    },
    async run({ flags, previous, input, io }) {
      const maxUsd = budget(flags);
      const articles = input.of<NewsRow>("article");
      const filings = input.of<FilingRow>("filing");
      if (!articles.length && !filings.length) throw new UsageError("--in has no articles or filings");
      const limit = int(flags, "limit");
      const redo = flags["redo-free"] ? new Set(preferClaude(previous.of<ClassificationRecord>("label")).filter((l) => l.service).map((l) => l.storyId)) : null;
      if (redo && !redo.size) throw new UsageError("--previous has no label of a free model that Claude has not replaced");
      const plan = { universe: await loadUniverse(io.env), previous: previous.next<ClassifyState>(), log: io.log, ...(redo ? { redo } : {}), ...(limit ? { limit } : {}) };
      if (maxUsd === null) {
        const { stories, estimate: e } = planClassification(articles, filings, plan);
        return `${stories.length} stories, ${e.toModel} for the model: about ${usd(e.expectedUsd)}, at most ${usd(e.worstUsd)} (${DRY})`;
      }
      const r = await classifyNews(articles, filings, {
        ...plan,
        env: io.env,
        maxUsd,
        ...(flags["impact-rule"] ? { rule: { earnings: byTicker(earningsOf(input.of<MarketEvent>("event"))) } } : {}),
        onLabel: (l) => io.row("label", l),
      });
      for (const s of r.stories) io.row("story", s);
      io.row("next", r.next);
      return `${r.labels.length} of ${r.stories.length} stories labeled, ${usd(r.costUsd)} spent${freeLine(r.labels.filter((l) => l.service).length, r.fallback)}${r.stoppedBy ? `; stopped: ${r.stoppedBy}` : ""}`;
    },
  },

  process: {
    what: "Full analysis of labeled stories: verified facts, surprise, affected companies, market move (Claude Opus)",
    keys: "ANTHROPIC_API_KEY to spend (FINNHUB_API_KEY optional; OPENROUTER_API_KEY optional, free models while Claude cannot be had)",
    paid: "Anthropic",
    flags: {
      in: INPUT("classify, and of news, filings and calendar for context"),
      stories: { type: "string", help: "these story ids alone, comma separated (news:123)" },
      impact: { type: "string", help: "labels to analyze, comma separated (default high)" },
      limit: { type: "string", help: "the first n stories" },
      "redo-free": { type: "boolean", help: "only the stories --previous has a free model's analysis for, again, with Claude alone" },
      "max-usd": MAX_USD,
      previous: PREVIOUS,
    },
    async run({ flags, previous, input, io }) {
      const maxUsd = budget(flags);
      const labels = new Map(labelsOf(input, io.log).map((l) => [l.storyId, l.label]));
      const analyses = previous.of<Analyzed>("analysis");
      const byClaude = new Set(analyses.filter((a) => !a.result.service).map((a) => a.result.storyId));
      const redo = flags["redo-free"] ? analyses.filter((a) => a.result.service && !byClaude.has(a.result.storyId)).map((a) => a.result.storyId) : undefined;
      if (redo && !redo.length) throw new UsageError("--previous has no analysis of a free model that Claude has not replaced");
      const want = redo ?? list(flags, "stories");
      const impacts = new Set<string>(list(flags, "impact") ?? ["high"]);
      const filings = input.of<FilingRow>("filing");
      const documents = new Map(filings.map((f) => [`filing:${f.id}`, f.documents]));
      const picked = [...new Map(input.of<Story>("story").map((s) => [s.id, s])).values()]
        .filter((s) => (want ? want.includes(s.id) : impacts.has(labels.get(s.id)?.impact ?? "")))
        .slice(0, int(flags, "limit") ?? Infinity);
      if (!picked.length) throw new UsageError("--in has no such stories (it needs the output of classify)");
      if (maxUsd === null) {
        const e = estimateProcessing(picked.length);
        return `${e.stories} stories: about ${usd(e.expectedUsd)}, at most ${usd(e.worstUsd)} (${DRY})`;
      }
      const events = input.of<MarketEvent>("event");
      const r = await processStories(
        picked.map((story) => ({ story, label: labels.get(story.id) ?? null, documents: documents.get(story.id) ?? [] })),
        {
          data: { universe: await loadUniverse(io.env), filings, news: input.of<NewsRow>("article"), earnings: earningsOf(events), calendar: events },
          env: io.env,
          maxUsd,
          previous: analyses,
          claudeOnly: Boolean(redo),
          onResult: (a) => io.row("analysis", a),
          log: io.log,
        },
      );
      return `${r.results.length} of ${picked.length} stories analyzed, ${r.failed.length} failed, ${usd(r.costUsd)} spent${freeLine(r.results.filter((a) => a.result.service).length, r.fallback)}; stopped by ${r.stoppedBy}`;
    },
  },

  score: {
    what: "What labeled stories' companies did after them, against their sector ETF (1 and 5 sessions; ETFs from Yahoo)",
    keys: "none",
    flags: { in: INPUT("classify and prices") },
    async run({ input, io }) {
      const dotted = <T extends { ticker: string }>(rows: T[]): T[] => rows.map((r) => ({ ...r, ticker: r.ticker.replace(/-/g, ".") }));
      const bars = byTicker(dotted(input.of<PriceRow>("bar")));
      const labels = labelsOf(input, io.log);
      const days = [...bars.values()].flatMap((b) => b.map((x) => x.date)).sort();
      if (!labels.length || !days.length) throw new UsageError("--in needs the output of classify and of prices");
      const lastDate = days.at(-1)!;
      const outcomes = measureLabels(labels, input.of<Story>("story"), {
        lastDate,
        stockBars: new Map([...bars].map(([t, b]) => [t, new Map<string, DayBar>(b.map((x) => [x.date, x]))])),
        etfBars: await fetchEtfBars(ALL_ETFS, days[0]!, lastDate, io.log),
        splits: dotted(input.of<Split>("split")),
        listings: dotted(input.of<Listing>("listing")),
      });
      for (const o of outcomes) io.row("outcome", o);
      return `${outcomes.length} outcomes through ${lastDate}`;
    },
  },
};

const COMMON: FlagSpec = {
  "env-file": { type: "string", help: "read keys from this KEY=value file (a variable already set wins)" },
  help: { type: "boolean", help: "this text" },
};

/** The text of --help. Pure. */
export function helpText(name?: string): string {
  const c = name ? COMMANDS[name] : undefined;
  if (name && c) {
    const flags = Object.entries({ ...c.flags, ...COMMON }).map(([k, f]) => `  --${`${k}${f.type === "string" ? " <v>" : ""}`.padEnd(20)} ${f.help}`);
    return [`pnpm collect ${name} [options]`, "", c.what, `Keys: ${c.keys}`, ...(c.paid ? [`Paid (${c.paid}): prints an estimate unless --max-usd is given. Nothing remembers earlier runs: without --previous the same data is bought again.`] : []), "", ...flags].join("\n");
  }
  return [
    "pnpm collect <name> [options]",
    "",
    ...Object.entries(COMMANDS).map(([k, x]) => `  ${k.padEnd(15)} ${x.paid ? "paid  " : "free  "} ${x.what}`),
    "",
    "pnpm collect <name> --help lists a collector's options.",
    "Rows go to stdout as NDJSON, logs to stderr. Nothing is stored.",
  ].join("\n");
}

/** Runs one command. Returns the exit code. */
export async function main(argv: readonly string[], io: Io, cwd = process.cwd()): Promise<number> {
  const [name, ...rest] = argv[0] === "--" ? argv.slice(1) : argv;
  if (!name || name === "--help" || name === "-h" || name === "help") {
    io.log(helpText());
    return name ? 0 : 2;
  }
  const c = Object.hasOwn(COMMANDS, name) ? COMMANDS[name]! : null;
  if (!c) {
    io.log(`unknown collector "${name}"\n\n${helpText()}`);
    return 2;
  }
  try {
    const spec = { ...c.flags, ...COMMON };
    const options = Object.fromEntries(Object.entries(spec).map(([k, f]) => [k, { type: f.type, ...(f.multiple ? { multiple: true } : {}) }])) as NonNullable<ParseArgsConfig["options"]>;
    let flags: Flags;
    try {
      flags = parseArgs({ args: rest, options, strict: true, allowPositionals: false }).values as Flags;
    } catch (err) {
      throw new UsageError((err as Error).message);
    }
    if (flags.help) {
      io.log(helpText(name));
      return 0;
    }
    const files = (k: string) => ((flags[k] as string[] | undefined) ?? []).map((f) => path.resolve(cwd, f));
    const envFile = str(flags, "env-file");
    if (envFile) loadEnvFile(path.resolve(cwd, envFile), io.env);
    const summary = await c.run({ flags, previous: Rows.read(files("previous")), input: Rows.read(files("in")), io });
    io.log(`${name}: ${summary}`);
    return 0;
  } catch (err) {
    io.log(`${name}: ${err instanceof Error ? err.message : String(err)}${err instanceof UsageError ? ` (pnpm collect ${name} --help)` : ""}`);
    return err instanceof UsageError ? 2 : 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const stop = new AbortController();
  // The first Ctrl+C lets news and filings finish the request they are on and print `next`; the second one, or any other command's first, ends the process.
  if (COMMANDS[process.argv[2] ?? ""]?.stoppable) process.once("SIGINT", () => stop.abort());
  process.stdout.on("error", (err: NodeJS.ErrnoException) => process.exit(err.code === "EPIPE" ? 0 : 1));
  process.exitCode = await main(
    process.argv.slice(2),
    { env: process.env, row: (kind, data) => void process.stdout.write(`${JSON.stringify({ kind, data })}\n`), log: (l) => void process.stderr.write(`${l}\n`), signal: stop.signal },
    // pnpm runs scripts in the package's folder; INIT_CWD is where the command was typed.
    process.env.INIT_CWD ?? process.cwd(),
  );
}
