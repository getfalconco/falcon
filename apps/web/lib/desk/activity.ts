/**
 * Falcon AI's activity in a reply, for the chat's trace (components/ui/thinking.tsx via lab/ToolRun.tsx).
 * Pure (no React), so it is tested on its own:
 *
 * - `activityKind` picks the trace's variant for a run of tool calls and code: code execution, price and
 *   event loads, event tests and audits are "coding"; a run of news calls only is "search"; anything
 *   else (quotes, history, filings, vessels...) is "steps".
 * - `newsResults` and `articleResult` read the headlines and links out of a list_news or get_news_article
 *   result (lib/desk/tools/news.ts). A stored result is cut at 6,000 characters (lab/sessions.ts), so they
 *   scan the JSON text instead of parsing it and keep every row that is whole.
 */

export type ActivityKind = "steps" | "search" | "coding";

/** Commands (lib/desk/tools/command.ts) that write, load for or run code in the sandbox. */
const CODING = /^\/(run|edit|load_prices|load_events|load_graph|event_backtest|audit_run)(\s|$)/;
/** News commands: /news (list_news), /article (get_news_article). */
const NEWS = /^\/(news|article)(\s|$)/;

export function activityKind(cmds: readonly string[], scripts = 0): ActivityKind {
  if (scripts > 0 || cmds.some((c) => CODING.test(c))) return "coding";
  if (cmds.length > 0 && cmds.every((c) => NEWS.test(c))) return "search";
  return "steps";
}

export type NewsResult = { id: string; kind: "news" | "filing"; headline: string; publisher: string; url?: string };

/** A JSON string body (between quotes), escapes kept. */
const S = String.raw`"((?:[^"\\]|\\.)*)"`;

function unescape(s: string): string {
  try {
    return JSON.parse(`"${s}"`) as string;
  } catch {
    return s;
  }
}

/** Each whole article row of a list_news result, in order, with the filing links from its `sources`; `count` is the result's own count. */
export function newsResults(result: string): { items: NewsResult[]; count: number | null } {
  const urls = new Map<string, string>();
  const src = new RegExp(String.raw`"when":\{"id":${S}\},"url":${S}`, "g");
  for (let m = src.exec(result); m; m = src.exec(result)) urls.set(unescape(m[1]!), unescape(m[2]!));
  const row = new RegExp(String.raw`\{"id":(\d+),"kind":"(news|filing)","published":${S},"source":${S},"publisher":${S},(?:"form":${S},)?(?:"items":\[[^\]]*\],)?"headline":${S}`, "g");
  const items: NewsResult[] = [];
  for (let m = row.exec(result); m; m = row.exec(result)) {
    const id = m[1]!;
    const url = urls.get(id);
    items.push({ id, kind: m[2] as "news" | "filing", publisher: unescape(m[5]!), headline: unescape(m[7]!), ...(url ? { url } : {}) });
  }
  const count = /"count":(\d+)/.exec(result);
  return { items, count: count ? Number(count[1]) : null };
}

/** The headline, publisher and link of a get_news_article result; null when it has no headline. */
export function articleResult(result: string): { headline: string; publisher?: string; url?: string } | null {
  const pick = (key: string) => {
    const m = new RegExp(`"${key}":${S}`).exec(result);
    return m ? unescape(m[1]!) : undefined;
  };
  const headline = pick("headline");
  if (!headline) return null;
  const publisher = pick("publisher");
  const url = pick("url");
  return { headline, ...(publisher ? { publisher } : {}), ...(url && /^https?:\/\//.test(url) ? { url } : {}) };
}

/** "www.reuters.com" -> "reuters.com"; null for a link that does not parse. */
export function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}
