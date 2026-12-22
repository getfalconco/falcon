/**
 * The command form of a Desk tool call, for the chat's tool rows:
 * quote(AAPL) -> "/quote AAPL", filings(NVDA, 8-K) -> "/filings NVDA 8-K".
 * Pure (no server imports), so the client can use it too. The route sends it
 * with each tool's "running" event as `cmd`; `ref` carries a filing URL so the
 * client can name the filing's form and date from an earlier filings result.
 */

import { EVENTS_TOOL_NAME, eventsCommand } from "./events";
import { LOAD_EVENTS_TOOL_NAME, loadEventsCommand } from "./load-events";
import { LOAD_GRAPH_TOOL_NAME, loadGraphCommand } from "./load-graph";

type Input = Record<string, unknown>;

const MAX_ARG = 32;

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const clip = (s: string, n = MAX_ARG) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const quoted = (s: string) => `"${clip(s.replace(/"/g, "'"))}"`;

function ticker(i: Input): string {
  const t = str(i.ticker);
  return t ? clip(t.toUpperCase().replace(/^\$/, ""), 10) : "?";
}

/** "nvda-20240128.htm" -> { ticker: "NVDA", date: "2024-01-28" }; the document name otherwise. */
export function filingDoc(url: string): { ticker?: string; date?: string; name: string } {
  const file = (/\/([^/?#]+)$/.exec(url)?.[1] ?? url).replace(/\.(htm|html|xml|txt)$/i, "");
  const m = /^([a-z]{1,5})-(\d{4})(\d{2})(\d{2})/i.exec(file);
  return m ? { ticker: m[1]!.toUpperCase(), date: `${m[2]}-${m[3]}-${m[4]}`, name: file } : { name: file };
}

/** "2020-01-02" and "2025-06-30" -> "2020-2025"; one year -> "2024". */
function years(start: unknown, end: unknown): string | undefined {
  const a = str(start)?.slice(0, 4);
  const b = str(end)?.slice(0, 4);
  if (a && b) return a === b ? a : `${a}-${b}`;
  return a ? `${a}-now` : b;
}

/** Any other tool: "/name" and its short arguments (lists counted, dates folded into years). */
function generic(name: string, i: Input): string {
  if (/code_execution|python/i.test(name)) return /bash/i.test(name) ? "/run bash" : /editor/i.test(name) ? "/edit file" : "/run python";
  const args: string[] = [];
  const span = years(i.start, i.end);
  for (const [k, v] of Object.entries(i)) {
    if (k === "start" || k === "end" || v === undefined || v === null || v === "") continue;
    if (Array.isArray(v)) {
      if (k === "fields") continue;
      args.push(v.length <= 3 && v.every((x) => typeof x === "string") ? v.map((x) => clip(String(x), 10)).join(" ") : `${v.length} ${k}`);
    } else if (typeof v === "string") args.push(/\s/.test(v) ? quoted(v) : clip(v));
    else if (typeof v === "number" && /^(ticker|universe|range|form|days)$/.test(k)) args.push(String(v));
    if (args.length >= 3) break;
  }
  if (span) args.push(span);
  return [`/${name}`, ...args].join(" ");
}

export function deskToolCommand(name: string, input: unknown): { cmd: string; ref?: string } {
  const i = (input && typeof input === "object" && !Array.isArray(input) ? input : {}) as Input;
  switch (name) {
    case "quote":
    case "fundamentals":
    case "earnings":
    case "insiders":
      return { cmd: `/${name} ${ticker(i)}` };
    case "history":
      return { cmd: `/history ${ticker(i)} ${str(i.range) ?? "1y"}` };
    case "filings": {
      const form = str(i.form) && i.form !== "any" ? ` ${str(i.form)}` : "";
      const q = str(i.query);
      return { cmd: `/filings ${ticker(i)}${form}${q ? ` ${quoted(q)}` : ""}` };
    }
    case "filing_text": {
      const url = str(i.url) ?? "";
      const doc = filingDoc(url);
      const head = doc.ticker ? `${doc.ticker}${doc.date ? ` ${doc.date}` : ""}` : clip(doc.name || "document");
      const q = str(i.query);
      return { cmd: `/filing ${head}${q ? ` ${quoted(q)}` : ""}`, ...(url ? { ref: url.slice(0, 300) } : {}) };
    }
    case "ipo_pricing":
      // lib/desk/tools/ipo.ts: "/ipo ASPE"
      return { cmd: `/ipo ${ticker(i)}` };
    case "chokepoints": {
      // lib/desk/tools/chokepoints.ts: "/chokepoints", "/chokepoints Hormuz", "/chokepoints \"Strait of Hormuz\" 365"
      const n = str(i.name);
      const days = typeof i.days === "number" ? ` ${Math.round(i.days)}` : "";
      return { cmd: n ? `/chokepoints ${/\s/.test(n) ? quoted(n) : clip(n)}${days}` : "/chokepoints" };
    }
    case "vessels": {
      // lib/desk/tools/vessels.ts: "/vessels \"Strait of Hormuz\" tanker", "/vessels --mmsi 636026627", "/vessels --name \"EVER GIVEN\""
      const q = (s: string) => (/\s/.test(s) ? quoted(s) : clip(s));
      const cat = str(i.category) ? ` ${clip(str(i.category)!, 12)}` : "";
      if (str(i.mmsi)) return { cmd: `/vessels --mmsi ${clip(str(i.mmsi)!.replace(/\s+/g, ""))}` };
      if (str(i.name)) return { cmd: `/vessels --name ${q(str(i.name)!)}${str(i.area) ? ` ${q(str(i.area)!)}` : ""}${cat}` };
      const imo = typeof i.imo === "number" ? ` --imo ${Math.round(i.imo)}` : "";
      if (str(i.area)) return { cmd: `/vessels ${q(str(i.area)!)}${imo}${cat}` };
      if (Array.isArray(i.bbox)) return { cmd: `/vessels --bbox ${i.bbox.slice(0, 4).map((x) => (typeof x === "number" ? Math.round(x * 100) / 100 : "?")).join(",")}${imo}${cat}` };
      return { cmd: `/vessels${imo}` };
    }
    case "show_map": {
      // lib/desk/tools/map.ts: "/map \"Strait of Hormuz\" tanker", "/map --bbox 55.9,24.9,57.6,27.3"
      const q = (s: string) => (/\s/.test(s) ? quoted(s) : clip(s));
      const extra = `${str(i.category) ? ` ${clip(str(i.category)!, 12)}` : ""}${str(i.status) ? ` ${clip(str(i.status)!, 8)}` : ""}`;
      if (str(i.area)) return { cmd: `/map ${q(str(i.area)!)}${extra}` };
      if (Array.isArray(i.bbox)) return { cmd: `/map --bbox ${i.bbox.slice(0, 4).map((x) => (typeof x === "number" ? Math.round(x * 100) / 100 : "?")).join(",")}${extra}` };
      return { cmd: `/map${extra}` };
    }
    case "short_interest": {
      // lib/desk/tools/short-interest.ts: "/short GME", "/short", "/short --sort pct_shares_out --universe sp500"
      if (str(i.ticker)) return { cmd: `/short ${ticker(i)}` };
      const sort = str(i.sort) && i.sort !== "days_to_cover" ? ` --sort ${clip(str(i.sort)!, 16)}` : "";
      const order = i.order === "asc" ? " --asc" : "";
      const universe = i.universe === "sp500" ? " --universe sp500" : "";
      return { cmd: `/short${sort}${order}${universe}` };
    }
    case "attention": {
      // lib/desk/tools/attention.ts: "/attention NVDA", "/attention \"Strait of Hormuz\"", "/attention", "/attention --group crypto"
      const n = str(i.subject);
      if (n) return { cmd: `/attention ${/\s/.test(n) ? quoted(n) : clip(n)}` };
      return { cmd: `/attention${str(i.group) ? ` --group ${clip(str(i.group)!, 12)}` : ""}` };
    }
    case "lookup": {
      // lib/desk/tools/lookup.ts: "/lookup Palantir", "/lookup \"Space Exploration\""
      const q = str(i.query) ?? "?";
      return { cmd: `/lookup ${/\s/.test(q) ? quoted(q) : clip(q)}` };
    }
    case "show_chart": {
      const title = str(i.title);
      return { cmd: `/chart ${clip(str(i.kind) ?? "line", 12)}${title ? ` ${quoted(title)}` : ""}` };
    }
    case "remember":
    case "forget": {
      // lib/desk/tools/memory.ts
      const what = str(i.text) ?? str(i.id);
      return { cmd: `/${name}${what ? ` ${quoted(what)}` : ""}` };
    }
    // Falcon's own data and the app actions (lib/desk/tools/falcon.ts). falcon_sightings and open_sighting: chats saved before Sightings was removed.
    case "falcon_sightings": {
      const list = str(i.list) && i.list !== "all" ? ` ${str(i.list)}` : "";
      return { cmd: `/sightings${list}${str(i.ticker) ? ` ${ticker(i)}` : ""}${str(i.sector) ? ` ${quoted(str(i.sector)!)}` : ""}` };
    }
    case "falcon_graph":
      return { cmd: `/graph ${ticker(i)}${str(i.relation) ? ` ${str(i.relation)}` : ""}${str(i.as_of) ? ` --as-of ${clip(str(i.as_of)!, 10)}` : ""}` };
    case LOAD_GRAPH_TOOL_NAME:
      // lib/desk/tools/load-graph.ts: "/load_graph --as-of 2018-06-30 [--include-ended] [--tickers NVDA]"
      return { cmd: loadGraphCommand(i) };
    case "falcon_options": {
      // lib/desk/tools/iv.ts
      const detail = str(i.detail) && i.detail !== "summary" ? ` ${clip(str(i.detail)!, 8)}` : "";
      const exp = str(i.expiration) ? ` ${clip(str(i.expiration)!, 10)}` : "";
      const range = i.detail === "history" ? ` ${clip(str(i.range) ?? "1y", 3)}` : "";
      return { cmd: `/options ${ticker(i)}${detail}${range}${exp}${i.live === true ? " live" : ""}` };
    }
    case "falcon_company":
      return { cmd: `/company ${ticker(i)}` };
    case EVENTS_TOOL_NAME:
      // lib/desk/tools/events.ts: "/events NVDA", "/events --min-return 10% --since 2024-01-01"
      return { cmd: eventsCommand(i) };
    case LOAD_EVENTS_TOOL_NAME:
      // lib/desk/tools/load-events.ts: "/load_events --min-return 10% --since 2016-01-01 [--kinds all] [--sector XLK] [--tickers AAPL,MSFT]"
      return { cmd: loadEventsCommand(i) };
    case "falcon_scoreboard":
      // lib/desk/tools/scoreboard.ts: "/scoreboard", "/scoreboard NVDA", "/scoreboard documented", "/scoreboard earnings"
      return { cmd: ["/scoreboard", str(i.ticker) ? ticker(i) : "", clip(str(i.tier)?.toLowerCase() ?? "", 12), i.kind === "earnings" ? "earnings" : ""].filter(Boolean).join(" ") };
    // News (lib/desk/tools/news.ts): "/news", "/news AAPL"; an article's text: "/article 144023649".
    case "list_news":
      return { cmd: str(i.symbol) ? `/news ${clip(str(i.symbol)!.toUpperCase().replace(/^\$/, ""), 10)}` : "/news" };
    case "get_news_article":
      return { cmd: `/article ${typeof i.id === "number" || typeof i.id === "string" ? clip(String(i.id), 20) : "?"}` };
    case "open_ticker":
      return { cmd: `/open ${ticker(i)}` };
    case "show_in_graph":
      return { cmd: `/show-graph ${ticker(i)}` };
    case "set_graph_filters":
      return { cmd: i.clear === true && Object.keys(i).length === 1 ? "/filter graph clear" : "/filter graph" };
    case "open_sighting":
      return { cmd: "/open sighting" };
    case "open_dashboard":
      return { cmd: `/open ${i.view === "sightings" ? "sightings" : "dashboard"}` };
    // The Analyst Office (lib/desk/tools/office.ts): "/docs MP", "/doc od_...", "/portfolio", "/research MP", "/job", "/thesis MP".
    case "office_docs": {
      const list = Array.isArray(i.tickers) ? i.tickers.filter((t): t is string => typeof t === "string").slice(0, 3).map((t) => clip(t.toUpperCase(), 10)) : [];
      return { cmd: ["/docs", ...list, i.my_tickers === true ? "--mine" : "", i.today === true ? "--today" : ""].filter(Boolean).join(" ") };
    }
    case "office_doc":
      return { cmd: `/doc ${str(i.id) ? clip(str(i.id)!, 32) : "?"}` };
    case "office_portfolio":
      return { cmd: "/portfolio" };
    case "office_run":
      return { cmd: [`/${str(i.queue) && /^(research|quant|risk|macro)$/.test(str(i.queue)!) ? str(i.queue) : "research"}`, str(i.ticker) ? ticker(i) : ""].filter(Boolean).join(" ") };
    case "office_job":
      return { cmd: "/job" };
    case "thesis_save":
      return { cmd: `/thesis ${ticker(i)}` };
    default:
      return { cmd: generic(name, i) };
  }
}
