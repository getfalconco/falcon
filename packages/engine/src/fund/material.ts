/**
 * Building blocks of the agents' material: price context for a set of
 * tickers (computed from stored bars and turned into facts), story lines,
 * and the input references that stamp what each agent saw and when.
 */

import { addDays } from "../study/abnormal.ts";
import { lastReadableBarDate, barAvailableMs, type Bar, type FundData, type StoryRow } from "./data.ts";
import { FactBook } from "./facts.ts";
import { averageDollarVolume } from "./risk.ts";
import { etfOfTicker, marketCapBn, sectorOfTicker } from "./sectors.ts";
import type { FundDoc, InputRef, SourceRef } from "./types.ts";

export type PriceContext = {
  ticker: string;
  sector: string | null;
  etf: string;
  lastDate: string;
  close: number;
  r1: number | null;
  r5: number | null;
  r20: number | null;
  abn1: number | null;
  adv20: number | null;
  capBn: number | null;
};

const r = (bars: readonly Bar[], n: number): number | null => {
  const a = bars[bars.length - 1 - n];
  const b = bars[bars.length - 1];
  return a && b && a.close > 0 ? b.close / a.close - 1 : null;
};

/** Price context per ticker from stored bars readable at asOf (tickers without bars are absent). */
export async function priceContext(data: FundData, tickers: readonly string[], asOf: string): Promise<{ ctx: Map<string, PriceContext>; lastBarDate: string }> {
  const last = lastReadableBarDate(asOf);
  const etfs = [...new Set(tickers.map(etfOfTicker))];
  const bars = await data.bars([...new Set([...tickers, ...etfs])], addDays(last, -45), last, asOf);
  const out = new Map<string, PriceContext>();
  for (const t of tickers) {
    const b = bars.get(t);
    if (!b || !b.length) continue;
    const etf = etfOfTicker(t);
    const e = bars.get(etf) ?? [];
    const lastBar = b[b.length - 1]!;
    const e1 = e.length && e[e.length - 1]!.date === lastBar.date ? r(e, 1) : null;
    const r1 = r(b, 1);
    out.set(t, { ticker: t, sector: sectorOfTicker(t), etf, lastDate: lastBar.date, close: lastBar.close, r1, r5: r(b, 5), r20: r(b, 20), abn1: r1 !== null && e1 !== null && t !== etf ? r1 - e1 : null, adv20: averageDollarVolume(b), capBn: marketCapBn(t) });
  }
  return { ctx: out, lastBarDate: last };
}

/** Adds a ticker's price context to a fact book; returns the line that cites them. */
export function priceFacts(book: FactBook, p: PriceContext): string {
  const asOf = new Date(barAvailableMs(p.lastDate)).toISOString();
  const src = "prices_daily";
  const parts = [
    `close ${p.lastDate} {${book.add(`${p.ticker} close on ${p.lastDate}`, p.close, "usd", src, asOf)}}`,
    p.r1 !== null ? `1 session {${book.add(`${p.ticker} return, last session`, p.r1, "ret", src, asOf)}}` : null,
    p.abn1 !== null ? `against ${p.etf} {${book.add(`${p.ticker} return against ${p.etf}, last session`, p.abn1, "ret", src, asOf)}}` : null,
    p.r5 !== null ? `5 sessions {${book.add(`${p.ticker} return, 5 sessions`, p.r5, "ret", src, asOf)}}` : null,
    p.r20 !== null ? `20 sessions {${book.add(`${p.ticker} return, 20 sessions`, p.r20, "ret", src, asOf)}}` : null,
    p.adv20 !== null ? `20-day dollar volume {${book.add(`${p.ticker} average daily dollar volume, 20 sessions`, p.adv20, "usd", src, asOf)}}` : null,
    p.capBn !== null ? `market value {${book.add(`${p.ticker} market value`, p.capBn * 1e9, "usd", "company-industry.json (Yahoo market cap, 2026-12-06)", "2026-12-06T00:00:00.000Z")}}` : null,
  ].filter(Boolean);
  return `${p.ticker} (${p.sector ?? "sector unknown"}, ETF ${p.etf}): ${parts.join(", ")}`;
}

/** The labeled direction of a story's primary company, or null. Pure. */
export function primaryDirection(s: StoryRow): string | null {
  const a = s.affected.find((x) => x.role === "primary" && (!s.ticker || x.ticker === s.ticker)) ?? s.affected.find((x) => x.role === "primary");
  return a?.direction ?? null;
}

/** One story as the agents read it. Pure. */
export function storyLine(s: StoryRow): string {
  const others = s.affected.filter((a) => a.role !== "primary").map((a) => `${a.ticker} ${a.role} ${a.direction}`);
  return [
    `[${s.id}] ${s.ticker ?? "no ticker"} | ${s.impact} impact | ${s.eventType} | label ${primaryDirection(s) ?? "none"}${s.confidence ? ` (${s.confidence} confidence)` : ""} | published ${s.publishedAt}`,
    `  Headline: ${s.headline}`,
    s.summary ? `  Summary: ${s.summary}` : null,
    others.length ? `  Also affected (labels): ${others.join("; ")}` : null,
  ]
    .filter(Boolean)
    .join("\n");
}

/** What a story contributes to the number check: its own words. Pure. */
export function storyText(s: StoryRow): string {
  return `${s.headline}\n${s.summary}\n${s.body}`;
}

export function storyInput(s: StoryRow): InputRef {
  return { kind: "story", id: s.id, label: s.headline.slice(0, 120), asOf: s.classifiedAt > s.publishedAt ? s.classifiedAt : s.publishedAt };
}

export function storySource(s: StoryRow): SourceRef {
  return { kind: "story", id: s.id, label: s.headline.slice(0, 160), url: s.url || undefined, asOf: s.publishedAt };
}

export function docInput(d: FundDoc): InputRef {
  return { kind: "doc", id: d.id, label: d.title, asOf: d.at };
}

export function barsInput(tickers: readonly string[], lastDate: string): InputRef {
  return { kind: "prices", id: `bars:${lastDate}`, label: `Daily bars to ${lastDate} for ${tickers.length} tickers`, asOf: new Date(barAvailableMs(lastDate)).toISOString() };
}

/** Text of a document for the agents (title, summary). Pure. */
export function docLine(d: FundDoc): string {
  return `[${d.id}] ${d.kind} by ${d.agentId} at ${d.at}: ${d.title}\n  ${d.summary}`;
}
