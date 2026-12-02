/**
 * The Desk AI's data tools: Anthropic tool definitions (DESK_TOOLS), one
 * executor (runDeskTool) that never throws and returns compact JSON for a
 * tool_result, and short labels for the UI (deskToolLabel). Server-only.
 * Wiring into /api/desk/chat: see README.md in this folder.
 */

import type Anthropic from "@anthropic-ai/sdk";
import { DeadlineError } from "@falcon/backtest/data";
import { ATTENTION_DAYS_DEFAULT, ATTENTION_DAYS_MAX, ATTENTION_DAYS_MIN, ATTENTION_GROUPS, ATTENTION_LIST_DEFAULT, ATTENTION_LIST_MAX, ATTENTION_TOOL_NAME, attentionTool } from "./attention";
import { CHOKEPOINTS_TOOL_NAME, CHOKEPOINT_DAYS_DEFAULT, CHOKEPOINT_DAYS_MAX, chokepointsTool } from "./chokepoints";
import { earningsTool } from "./earnings";
import { FORM_FILTERS, MAX_LIMIT, filingTextTool, filingsTool, type FormFilter } from "./filings";
import { fundamentalsTool } from "./fundamentals";
import { HISTORY_RANGES, historyTool, type HistoryRange } from "./history";
import { flowTool } from "./flow";
import { insidersTool } from "./insiders";
import { IPO_TOOL_NAME, ipoPricingTool } from "./ipo";
import { LOOKUP_DEFAULT, LOOKUP_MAX, lookupTool } from "./lookup";
import { quoteTool } from "./quote";
import { SecError } from "./sec";
import { SHORT_INTEREST_TOOL_NAME, SHORT_PERIODS_DEFAULT, SHORT_PERIODS_MAX, SHORT_SCREEN_DEFAULT, SHORT_SCREEN_MAX, SHORT_SORTS, shortInterestTool } from "./short-interest";
import { VESSELS_TOOL_NAME, VESSEL_CATEGORIES, VESSEL_LIST_MAX, vesselsTool } from "./vessels";
import { DEFAULT_TOOL_TIMEOUT_MS, ToolError, deadline, fitResult, normalizeTicker, type DeskToolContext } from "./util";

export type { DeskToolContext } from "./util";

const ticker = {
  type: "string",
  description: "US stock ticker, e.g. AAPL, NVDA, BRK.B. Symbols only, not company names.",
  minLength: 1,
  maxLength: 10,
} as const;

/** Tool definitions in the order the model sees them (keep it fixed: it is part of the cached prefix). */
export const DESK_TOOLS = [
  {
    name: "quote",
    description:
      "Last close of a US-listed stock: Databento end-of-day data (the last completed session, not a live price): close, change and % change on the day, previous close, open, day range, volume, 52-week range and its date. Falls back to Yahoo Finance (with market cap, market state and after-hours price) for a ticker Databento does not cover. Use for any question about where a stock closed or how it moved last session.",
    input_schema: { type: "object", properties: { ticker }, required: ["ticker"], additionalProperties: false },
  },
  {
    name: "history",
    description:
      "Price history summary for a US stock over a range (daily bars; weekly for 10y and max): start and end close, price return and total return with dividends, high and low with dates, maximum drawdown, annualized volatility, average volume, and up to 120 evenly spaced closes to describe the path. Use for performance over a period, drawdowns, ranges or trends. Ranges: 1m, 3m, 6m, ytd, 1y, 2y, 5y, 10y, max.",
    input_schema: {
      type: "object",
      properties: { ticker, range: { type: "string", enum: [...HISTORY_RANGES], description: "Period ending today. Default 1y." } },
      required: ["ticker"],
      additionalProperties: false,
    },
  },
  {
    name: "fundamentals",
    description:
      "Financials from the company's own SEC XBRL filings: revenue (TTM, last 4 quarters, last 4 fiscal years), gross / operating / net margins (TTM, last quarter, last fiscal year), diluted EPS (TTM and quarters), shares outstanding, cash and debt; plus market cap, P/E, price-to-sales and EV/EBITDA from Yahoo's last price. Each figure carries its period end; money is in the filing currency as reported (not millions). US filers have quarters; foreign filers (20-F) usually annual figures only.",
    input_schema: { type: "object", properties: { ticker }, required: ["ticker"], additionalProperties: false },
  },
  {
    name: "earnings",
    description:
      "Earnings record from Yahoo Finance: the last 8 reported quarters (release date, before/after the market, EPS estimate, actual and surprise %) and the next earnings date with the EPS and revenue consensus when known. EPS is Yahoo's figure (usually adjusted, non-GAAP).",
    input_schema: { type: "object", properties: { ticker }, required: ["ticker"], additionalProperties: false },
  },
  {
    name: "filings",
    description:
      "A company's SEC filings. Without query: its filings newest first, with date, form, 8-K item numbers and meanings, title and document URL (insider and routine paperwork left out unless you filter for form 4 or 144). With query: EDGAR full-text search of the company's filings (last 3 years unless days is set, up to 10 years; newest matches first; use double quotes for an exact phrase). Follow up with filing_text to read and quote a filing.",
    input_schema: {
      type: "object",
      properties: {
        ticker,
        form: { type: "string", enum: [...FORM_FILTERS], description: "Form type filter (amendments included). SC 13D / SC 13G include the newer SCHEDULE 13D/G names. Default: all material filings." },
        query: { type: "string", maxLength: 200, description: "Words or a quoted phrase to search the filings' full text for." },
        days: { type: "integer", minimum: 1, maximum: 3650, description: "Only filings from the last N days." },
        limit: { type: "integer", minimum: 1, maximum: MAX_LIMIT, description: "How many filings to return (default 15)." },
      },
      required: ["ticker"],
      additionalProperties: false,
    },
  },
  {
    name: "filing_text",
    description:
      "Reads one SEC filing document (a URL from the filings tool, https://www.sec.gov/Archives/edgar/data/...) and returns a bounded excerpt: the passages that best match query, each with its whole section, or the start of the document and its section headings without one. Tables come whole (title, unit line such as 'in thousands', column headers, every row); a query naming a statement ('statements of operations', 'balance sheet', 'cash flows', 'non-GAAP reconciliation') returns that table first. Use it before quoting or describing what a filing says; quote only text in the excerpts.",
    input_schema: {
      type: "object",
      properties: {
        url: { type: "string", maxLength: 300, description: "SEC archive document or filing index URL from the filings tool." },
        query: { type: "string", maxLength: 200, description: "What to find, e.g. 'risk factors China', 'guidance', 'Item 2.02', 'statements of operations'." },
        maxChars: { type: "integer", minimum: 1000, maximum: 20000, description: "Excerpt length (default 10000)." },
      },
      required: ["url"],
      additionalProperties: false,
    },
  },
  {
    name: "insiders",
    description:
      "Insider trading at a company from SEC Form 4 filings: open-market purchases and sales by officers, directors and 10% owners, with 10b5-1 plan trades and routine insiders (Cohen-Malloy-Pomorski: trades in the same month every year) set aside and counted separately, totals per insider, and cluster flags (3+ insiders buying or selling within 5 business days; officer or director purchases of $100k+). Reads up to the 40 newest Form 4s in the window.",
    input_schema: {
      type: "object",
      properties: { ticker, days: { type: "integer", minimum: 7, maximum: 365, description: "Look-back window in days (default 180)." } },
      required: ["ticker"],
      additionalProperties: false,
    },
  },
  {
    name: "flow",
    description:
      "Volume delta (aggressor buy volume minus aggressor sell volume) for a US stock over the last 1 to 5 completed regular sessions, from Nasdaq's own trade feed (Databento XNAS.ITCH): per session buy and sell volume, delta and delta % of volume, cumulative delta every 30 minutes with the price, VWAP, close-to-close change, Nasdaq's share of consolidated volume and the 5 largest prints with their side; plus the multi-day cumulative delta. Nasdaq prints only (about 10-15% of all volume; no NYSE, other venues or dark pools). Paid data: call only when the member asks about buying/selling pressure, order flow or volume delta, with the fewest days that answer it.",
    input_schema: {
      type: "object",
      properties: {
        ticker,
        days: { type: "integer", minimum: 1, maximum: 5, description: "Completed sessions to cover, newest last (default 1)." },
        session: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$", description: "Last session to include (YYYY-MM-DD, New York date). Default: the latest completed session." },
      },
      required: ["ticker"],
      additionalProperties: false,
    },
  },
  {
    name: "lookup",
    description:
      "Finds a company's current US listing from its name, part of its name or a ticker: ticker, name, exchange, security type (common, ADR, ETF, unit, warrant, preferred ...), IPO date for a recent IPO, and which lists carry it. Searches SEC's company tickers, Nasdaq Trader's symbol files (every Nasdaq, NYSE, NYSE American, NYSE Arca and Cboe listing, ETFs and new listings included) and Finnhub's recent IPO calendar, all refreshed daily, then Finnhub's live symbol search only when those find nothing. Legal suffixes (Inc, Corp, Holdings, Class A) are ignored; best match first (ticker, exact name, alias, prefix, contains, close spelling). With no match it says which sources were checked. Use it whenever a company is named by name and its ticker is not already certain from a tool result, and always before saying a company is private, not public or not listed.",
    input_schema: {
      type: "object",
      properties: {
        query: { type: "string", minLength: 1, maxLength: 80, description: "Company name, part of one, or a ticker, e.g. 'Palantir', 'berkshire', 'Space Exploration Technologies'. Name only, no extra words." },
        limit: { type: "integer", minimum: 1, maximum: LOOKUP_MAX, description: `Most matches to return (default ${LOOKUP_DEFAULT}).` },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: IPO_TOOL_NAME,
    description:
      "How a company's IPO went: the offer terms from its final IPO prospectus on SEC EDGAR (424B4, or 424B1/424B3 when that is what was filed): offer price per share, shares offered (by the company and by selling holders), the over-allotment option, gross proceeds, underwriters with their allocations, pricing date and the prospectus URL; plus the first trading day's open, high, low, close and volume and the latest close (Databento daily bars, Yahoo when Databento lacks the day), and the % moves of the first-day open and close and the latest close against the offer price. Says when there is no priced prospectus (a direct listing, a SPAC unit IPO, a merger or spin-off listing) or when the first day is not in the price data. Use it first for any question about an IPO's pricing or performance.",
    input_schema: { type: "object", properties: { ticker }, required: ["ticker"], additionalProperties: false },
  },
  {
    name: CHOKEPOINTS_TOOL_NAME,
    description:
      "Ship transits through the 28 IMF PortWatch chokepoints (Strait of Hormuz, Bosporus, Suez Canal, Bab el-Mandeb, Panama Canal, Malacca, Gibraltar, Dover, Taiwan Strait, Cape of Good Hope and others), counted daily by IMF PortWatch from AIS. Without name: every chokepoint's last complete day (total and tanker transits), 7-day and 1-year average daily transits, the 7-day average against the 1-year average (deviationPct) and tankers against their 1-year average, sorted by the largest deviation either way. With name: that chokepoint plus `days` of daily total and tanker transits and the window's average, high and low. Names match in English or Turkish and loosely ('Hürmüz', 'İstanbul Boğazı', 'Süveyş', 'Red Sea' = Bab el-Mandeb). PortWatch's newest day trails today by a few days; an incomplete newest day is left out and named. Use it for shipping and trade disruption through straits and canals.",
    input_schema: {
      type: "object",
      properties: {
        name: { type: "string", maxLength: 80, description: "A chokepoint's name, e.g. 'Strait of Hormuz', 'Hürmüz', 'Suez', 'Bosporus'. Leave out to list all 28." },
        days: { type: "integer", minimum: 7, maximum: CHOKEPOINT_DAYS_MAX, description: `With name: days of daily series ending on the last complete day (default ${CHOKEPOINT_DAYS_DEFAULT}).` },
      },
      additionalProperties: false,
    },
  },
  {
    name: VESSELS_TOOL_NAME,
    description:
      "Live ship positions from Open Waters AIS (volunteer and partner receivers). Give one of: mmsi (up to 10, each vessel's last known position); name (Open Waters' name search: names starting with the text, at most 50, with the place nearest each); imo (Open Waters only searches IMO numbers for feeder tokens, so pass an area with it to find that IMO there, or use the name); area (a named strait, canal, port or region such as 'Strait of Hormuz', 'Bosporus', 'Suez Canal', 'Red Sea', 'Rotterdam', 'Singapore', 'Persian Gulf', 'Black Sea', in English or Turkish) or bbox [west, south, east, north] of at most 100 square degrees. An area returns counts by type and navigational status, tankers (at anchor, moored, stopped, under way), the largest vessels, distress statuses, top destinations and flags, and up to 30 vessels (name, MMSI, IMO, type, flag, speed, status, destination, ETA, length, draught, position, last heard). Positions are live, not a history, and only what receivers in range heard: counts are a floor, never complete coverage.",
    input_schema: {
      type: "object",
      properties: {
        mmsi: { type: "string", maxLength: 120, description: "One or more nine-digit MMSI numbers, comma separated (up to 10)." },
        imo: { type: "integer", minimum: 1000000, maximum: 9999999, description: "Seven-digit IMO number; searched within area or bbox when given." },
        name: { type: "string", minLength: 2, maxLength: 40, description: "Ship name or its start, e.g. 'EVER GIVEN'." },
        area: { type: "string", maxLength: 80, description: "A named strait, canal, port or region, e.g. 'Strait of Hormuz', 'Rotterdam', 'Persian Gulf'." },
        bbox: { type: "array", items: { type: "number" }, minItems: 4, maxItems: 4, description: "[west, south, east, north] in degrees, at most 100 square degrees; instead of area." },
        category: { type: "string", enum: [...VESSEL_CATEGORIES], description: "Only list this type (the area's counts still cover every type)." },
        limit: { type: "integer", minimum: 1, maximum: VESSEL_LIST_MAX, description: `Vessels to list (default ${VESSEL_LIST_MAX}).` },
      },
      additionalProperties: false,
    },
  },
  {
    name: SHORT_INTEREST_TOOL_NAME,
    description:
      "FINRA consolidated short interest for US exchange-listed stocks, settled twice a month (mid-month and month end) and published by FINRA about seven business days later. With ticker: the latest settlement's shares short, the prior settlement's and the change, FINRA's days to cover (shares short / FINRA's average daily volume, at least 1.00), short interest as % of SEC shares outstanding (not float; null for multi-class issuers and foreign filers), the settlement and publication dates, and the last `periods` settlement dates for the trend. Without ticker: a screen of the top `limit` stocks by sort (days_to_cover, pct_shares_out, change or shares_short) over all exchange-listed stocks or the S&P 500, price at least $1 and FINRA average volume at least 200,000 shares a day. Use it for short interest, short squeeze and days-to-cover questions.",
    input_schema: {
      type: "object",
      properties: {
        ticker: { ...ticker, description: "US stock ticker for one stock's short interest. Leave out for a screen." },
        sort: { type: "string", enum: [...SHORT_SORTS], description: "Screen order (default days_to_cover)." },
        order: { type: "string", enum: ["desc", "asc"], description: "Screen direction: desc (default, highest first) or asc (e.g. the largest falls in shares short with sort change)." },
        universe: { type: "string", enum: ["all", "sp500"], description: "Screen universe: all exchange-listed stocks (default) or the S&P 500." },
        limit: { type: "integer", minimum: 1, maximum: SHORT_SCREEN_MAX, description: `Screen rows (default ${SHORT_SCREEN_DEFAULT}).` },
        periods: { type: "integer", minimum: 1, maximum: SHORT_PERIODS_MAX, description: `With ticker: settlement dates of history, newest first (default ${SHORT_PERIODS_DEFAULT}, about six months).` },
      },
      additionalProperties: false,
    },
  },
  {
    name: ATTENTION_TOOL_NAME,
    description:
      "Public attention from Wikimedia pageviews: daily English Wikipedia readers (people only) for 594 subjects, the S&P 500 companies plus private companies (OpenAI, SpaceX), themes (AI, quantum computing, meme stocks), crypto, assets (gold, oil), macro (inflation, the Fed, tariffs) and geopolitical topics (Strait of Hormuz, Taiwan Strait). The multiple is readers that day / the median of the 90 days before, capped at 8x. With subject (a ticker such as NVDA or a name, matched loosely in English or Turkish): the latest day's readers, multiple and normal, the 7-day and 30-day averages, high days (1.5x or more) and top day, the window's peaks with dates, a daily series of readers and the multiple, and a `chart` for show_chart. Without subject: the latest day's subjects most above their normal (optionally one group). Readership is not sentiment or price direction.",
    input_schema: {
      type: "object",
      properties: {
        subject: { type: "string", maxLength: 80, description: "A ticker (NVDA), company name (Nvidia) or topic (Bitcoin, inflation, Hürmüz). Leave out for the day's most-above-normal list." },
        days: { type: "integer", minimum: ATTENTION_DAYS_MIN, maximum: ATTENTION_DAYS_MAX, description: `With subject: days of daily series ending on the latest day (default ${ATTENTION_DAYS_DEFAULT}).` },
        group: { type: "string", enum: [...ATTENTION_GROUPS], description: "Without subject: only this group's subjects." },
        limit: { type: "integer", minimum: 1, maximum: ATTENTION_LIST_MAX, description: `Without subject: rows of the list (default ${ATTENTION_LIST_DEFAULT}).` },
      },
      additionalProperties: false,
    },
  },
] satisfies Anthropic.Beta.BetaTool[];

export type DeskToolName = (typeof DESK_TOOLS)[number]["name"];
export const DESK_TOOL_NAMES = DESK_TOOLS.map((t) => t.name) as DeskToolName[];

export type DeskToolOutcome = {
  name: string;
  /** False when the result is `{ error }` (send it with is_error: true). */
  ok: boolean;
  /** JSON for the tool_result content (at most about 4k tokens). */
  content: string;
  /** For the UI, past tense: "Looked up AAPL quote". */
  label: string;
  ms: number;
};

type Input = Record<string, unknown>;

const str = (v: unknown) => (typeof v === "string" ? v : undefined);
const int = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.round(v) : typeof v === "string" && /^\d+$/.test(v.trim()) ? Number(v) : undefined);

function docName(url: unknown): string {
  const m = typeof url === "string" ? /\/data\/(\d+)\/\d{18}\/([^/?#]+)$/.exec(url) : null;
  return m ? m[2]!.replace(/\.(htm|html|xml|txt)$/i, "") : "SEC filing";
}

function safeTicker(input: Input): string {
  try {
    return normalizeTicker(input.ticker).replace("-", ".");
  } catch {
    return typeof input.ticker === "string" ? input.ticker.slice(0, 10).toUpperCase() : "?";
  }
}

/**
 * A short line for the UI. `running`: "Looking up AAPL quote" (show with an
 * ellipsis while the tool runs); `done`: "Looked up AAPL quote".
 */
export function deskToolLabel(name: string, input: unknown, phase: "running" | "done" = "done"): string {
  const i = (input && typeof input === "object" ? input : {}) as Input;
  const t = safeTicker(i);
  const run = phase === "running";
  switch (name) {
    case "quote":
      return `${run ? "Looking up" : "Looked up"} ${t} quote`;
    case "history":
      return `${run ? "Loading" : "Loaded"} ${t} ${str(i.range) ?? "1y"} price history`;
    case "fundamentals":
      return `${run ? "Reading" : "Read"} ${t} fundamentals from SEC filings`;
    case "earnings":
      return `${run ? "Checking" : "Checked"} ${t} earnings record`;
    case "filings": {
      const q = str(i.query)?.trim();
      const form = str(i.form) && i.form !== "any" ? `${i.form} ` : "";
      if (q) return `${run ? "Searching" : "Searched"} ${t} ${form}filings for "${q.length > 40 ? `${q.slice(0, 40)}...` : q}"`;
      return `${run ? "Listing" : "Listed"} ${t} ${form}filings`;
    }
    case "filing_text":
      return `${run ? "Reading" : "Read"} ${docName(i.url)}`;
    case "insiders":
      return `${run ? "Checking" : "Checked"} ${t} insider trades`;
    case "flow": {
      const n = int(i.days) ?? 1;
      return `${run ? "Measuring" : "Measured"} ${t} volume delta${n > 1 ? ` over ${n} sessions` : ""}`;
    }
    case "lookup": {
      const q = str(i.query)?.trim() ?? "?";
      return `${run ? "Looking up" : "Looked up"} "${q.length > 40 ? `${q.slice(0, 40)}...` : q}" in US listings`;
    }
    case IPO_TOOL_NAME:
      return `${run ? "Reading" : "Read"} ${t} IPO prospectus and first trading day`;
    case CHOKEPOINTS_TOOL_NAME: {
      const n = str(i.name)?.trim();
      return n ? `${run ? "Checking" : "Checked"} ${n.length > 40 ? `${n.slice(0, 40)}...` : n} transits` : `${run ? "Checking" : "Checked"} chokepoint transits`;
    }
    case VESSELS_TOOL_NAME: {
      const what = str(i.name)?.trim() || (str(i.mmsi)?.trim() ? `MMSI ${str(i.mmsi)!.trim()}` : "") || (typeof i.imo === "number" && !str(i.area) && !Array.isArray(i.bbox) ? `IMO ${i.imo}` : "");
      if (what) return `${run ? "Looking up" : "Looked up"} vessel ${what.length > 40 ? `${what.slice(0, 40)}...` : what}`;
      const where = str(i.area)?.trim() || "the area";
      return `${run ? "Checking" : "Checked"} vessels in ${where.length > 40 ? `${where.slice(0, 40)}...` : where}`;
    }
    case SHORT_INTEREST_TOOL_NAME:
      return str(i.ticker)?.trim() ? `${run ? "Reading" : "Read"} ${t} short interest from FINRA` : `${run ? "Screening" : "Screened"} FINRA short interest`;
    case ATTENTION_TOOL_NAME: {
      const n = str(i.subject)?.trim();
      return n ? `${run ? "Checking" : "Checked"} Wikipedia readers for ${n.length > 40 ? `${n.slice(0, 40)}...` : n}` : `${run ? "Checking" : "Checked"} what drew the most attention`;
    }
    default:
      return run ? `Running ${name}` : `Ran ${name}`;
  }
}

function errorMessage(err: unknown, signal: AbortSignal, parentAborted: boolean): string {
  if (err instanceof ToolError) return err.message;
  if (parentAborted) return "Cancelled.";
  if (err instanceof DeadlineError || signal.aborted || (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError"))) {
    return "The data source did not answer in time. Try again, or answer without this data and say so.";
  }
  if (err instanceof SecError) {
    if (err.status === 404) return "SEC has no such record for this company.";
    if (err.status === 429 || err.status === 403) return "SEC is rate-limiting requests right now. Try again shortly.";
    return `SEC EDGAR is unavailable right now (HTTP ${err.status}).`;
  }
  return "The data source is unavailable right now. Answer without it and say so.";
}

async function dispatch(name: string, input: Input, ctx: DeskToolContext, signal: AbortSignal, budgetMs: number): Promise<unknown> {
  switch (name) {
    case "quote":
      return quoteTool(normalizeTicker(input.ticker), ctx, signal);
    case "history": {
      const range = (str(input.range) ?? "1y").toLowerCase();
      if (!(HISTORY_RANGES as readonly string[]).includes(range)) throw new ToolError(`range must be one of ${HISTORY_RANGES.join(", ")}.`);
      return historyTool(normalizeTicker(input.ticker), range as HistoryRange, ctx, signal);
    }
    case "fundamentals":
      return fundamentalsTool(normalizeTicker(input.ticker), ctx, signal);
    case "earnings":
      return earningsTool(normalizeTicker(input.ticker), ctx, signal);
    case "filings": {
      const form = str(input.form);
      if (form !== undefined && !(FORM_FILTERS as readonly string[]).includes(form)) throw new ToolError(`form must be one of ${FORM_FILTERS.join(", ")}.`);
      return filingsTool(normalizeTicker(input.ticker), { form: form as FormFilter | undefined, query: str(input.query), days: int(input.days), limit: int(input.limit) }, ctx, signal);
    }
    case "filing_text":
      if (!str(input.url)) throw new ToolError("url is required (a document URL from the filings tool).");
      return filingTextTool({ url: str(input.url)!, query: str(input.query), maxChars: int(input.maxChars) }, ctx, signal);
    case "insiders":
      return insidersTool(normalizeTicker(input.ticker), { days: int(input.days) }, ctx, signal, budgetMs);
    case "flow":
      return flowTool(normalizeTicker(input.ticker), { days: int(input.days), session: str(input.session) }, ctx, signal);
    case "lookup":
      return lookupTool({ query: input.query, limit: int(input.limit) }, ctx, signal);
    case IPO_TOOL_NAME:
      return ipoPricingTool(normalizeTicker(input.ticker), ctx, signal);
    case CHOKEPOINTS_TOOL_NAME:
      return chokepointsTool({ name: input.name, days: int(input.days) }, ctx, signal);
    case VESSELS_TOOL_NAME:
      return vesselsTool({ mmsi: input.mmsi, imo: input.imo, name: input.name, area: input.area, bbox: input.bbox, category: input.category, limit: int(input.limit) }, ctx, signal);
    case SHORT_INTEREST_TOOL_NAME:
      return shortInterestTool({ ticker: input.ticker, sort: input.sort, universe: input.universe, order: input.order, limit: int(input.limit), periods: int(input.periods) }, ctx, signal);
    case ATTENTION_TOOL_NAME:
      return attentionTool({ subject: input.subject, days: int(input.days), group: input.group, limit: int(input.limit) }, ctx, signal);
    default:
      throw new ToolError(`Unknown tool "${name}". Available: ${DESK_TOOL_NAMES.join(", ")}.`);
  }
}

/**
 * Runs one tool call. Never throws: failures come back as `{ "error": "..." }`
 * with ok false. The result is compact JSON (about 4k tokens at most).
 */
export async function runDeskTool(name: string, input: unknown, ctx: DeskToolContext = {}): Promise<DeskToolOutcome> {
  const started = Date.now();
  const budgetMs = ctx.timeoutMs ?? DEFAULT_TOOL_TIMEOUT_MS;
  const signal = deadline(ctx, budgetMs);
  const args = (input && typeof input === "object" && !Array.isArray(input) ? input : {}) as Input;
  const label = deskToolLabel(name, args, "done");
  try {
    const result = await dispatch(name, args, ctx, signal, budgetMs);
    return { name, ok: true, content: fitResult(result), label, ms: Date.now() - started };
  } catch (err) {
    const message = errorMessage(err, signal, ctx.signal?.aborted === true);
    if (!(err instanceof ToolError)) console.error("[desk/tools]", JSON.stringify({ tool: name, error: err instanceof Error ? `${err.name}: ${err.message}` : String(err), ms: Date.now() - started }));
    return { name, ok: false, content: JSON.stringify({ error: message }), label, ms: Date.now() - started };
  }
}
