/**
 * One stock's material, gathered by code for the Data agent's pack and the
 * sector analyst's note. Every read is bounded by the run's time (t0): no
 * story, label, bar or calendar row the office could not have known then.
 *
 *   stories   public.news_stories (news and SEC filings) with their newest
 *             classification made by t0 (impact, event type, labels,
 *             Falcon's own summary), last 30 days
 *   prices    public.prices_daily through fund/material.ts priceContext,
 *             plus a year of closes for the 1-year move and the distance
 *             from the high
 *   earnings  public.earnings_calendar (next report), Yahoo's last quarters
 *             (EPS against the consensus)
 *   options   public.options_daily: derived figures only (implied
 *             volatility, its rank, the implied move); never raw OPRA rows
 *   short     public.short_interest (FINRA), the latest settlement known
 *   profile   Yahoo assetProfile: sector and industry (sector from the
 *             office's own map first), the business in two sentences
 *
 * Figures become facts (FactBook): value, unit, source and asOf.
 */

import { addDays } from "../../study/abnormal.ts";
import { barAvailableMs, lastReadableBarDate, type Bar, type StoryRow } from "../../fund/data.ts";
import { FactBook } from "../../fund/facts.ts";
import { priceContext, priceFacts, primaryDirection, storyInput, storyLine, storyText } from "../../fund/material.ts";
import { etfOfSector, sectorOfTicker } from "../../fund/sectors.ts";
import type { InputRef } from "../../fund/types.ts";
import type { Db } from "../db.ts";
import type { OfficeDeps } from "./deps.ts";
import { earningsOfSummary, profileOfSummary, YAHOO_SECTOR_TO_GICS, type EarningsQuarter } from "./yahoo.ts";

export const STORY_DAYS = 30;
export const MAX_STORIES = 30;

/* ------------------------------------------------------------------ reads */

type StoryDb = {
  id: string;
  kind: "news" | "filing";
  primary_ticker: string | null;
  headline: string;
  body: string;
  url: string;
  source: string;
  form: string | null;
  published_at: Date;
  classified_at: Date;
  impact: StoryRow["impact"];
  event_type: string | null;
  confidence: string | null;
  summary: string;
  affected: StoryRow["affected"] | null;
};

/** A stock's classified stories and filings published in [from, t0], labels made by t0, newest first. */
export async function tickerStories(db: Db, ticker: string, from: string, t0: string, limit = MAX_STORIES): Promise<StoryRow[]> {
  const r = await db.query<StoryDb>(
    `select s.id, s.kind, s.primary_ticker, s.headline, left(coalesce(s.body, ''), 800) as body, coalesce(s.url, '') as url, coalesce(s.source, '') as source, coalesce(s.form, '') as form,
            s.published_at, c.created_at as classified_at, c.impact, c.event_type, c.confidence, coalesce(c.summary, '') as summary, c.affected
     from public.news_stories s
     join lateral (
       select * from public.news_classifications c
       where c.story_id = s.id and c.status = 'ok' and c.created_at <= $3
       order by c.created_at desc, c.id desc limit 1
     ) c on true
     where s.symbols @> array[$1]::text[] and s.published_at >= $2 and s.published_at <= $3
     order by s.published_at desc limit $4`,
    [ticker, from, t0, limit],
  );
  return r.rows.map((x) => ({
    id: x.id,
    kind: x.kind,
    ticker: x.primary_ticker ?? ticker,
    headline: x.headline,
    summary: x.summary,
    body: x.body,
    url: x.url,
    source: x.source,
    form: x.form ?? "",
    publishedAt: new Date(x.published_at).toISOString(),
    classifiedAt: new Date(x.classified_at).toISOString(),
    impact: x.impact,
    eventType: x.event_type ?? "other",
    confidence: x.confidence,
    affected: Array.isArray(x.affected) ? x.affected : [],
  }));
}

export type NextEarnings = { date: string; time: string; status: string; seenAt: string };

export async function nextEarnings(db: Db, ticker: string, t0: string): Promise<NextEarnings | null> {
  const r = await db.query<{ date: string; time: string; status: string; seen: Date }>(
    "select report_date::text as date, coalesce(report_time, '') as time, coalesce(status, '') as status, first_seen_at as seen from public.earnings_calendar where ticker = $1 and report_date >= $2::date and first_seen_at <= $3 order by report_date limit 1",
    [ticker, t0.slice(0, 10), t0],
  );
  const x = r.rows[0];
  return x ? { date: x.date, time: x.time, status: x.status, seenAt: new Date(x.seen).toISOString() } : null;
}

/** The derived options block (atmIv, ivPct, impliedMove5/20, asOf), never the raw chain. */
export type OptionsBlock = { asOf: string; atmIv: number | null; ivPct: number | null; move5: number | null; move20: number | null };

export async function optionsBlock(db: Db, ticker: string, t0: string): Promise<OptionsBlock | null> {
  const r = await db.query<{ block: Record<string, unknown> | null }>("select metrics->'block' as block from public.options_daily where ticker = $1 and skip is null and created_at <= $2 order by as_of desc limit 1", [ticker, t0]);
  return optionsOfBlock(r.rows[0]?.block ?? null, t0);
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** The figures read from an options_daily block (percent fields become shares). Null when stale or after t0. Pure. */
export function optionsOfBlock(b: Record<string, unknown> | null, t0: string): OptionsBlock | null {
  if (!b || typeof b.asOf !== "string") return null;
  const at = Date.parse(b.asOf);
  if (!Number.isFinite(at) || at > Date.parse(t0) + 60_000 || Date.parse(t0) - at > 10 * 86_400_000) return null;
  const pct = (v: unknown) => (num(v) === null ? null : num(v)! / 100);
  const move = (m: unknown) => (m && typeof m === "object" ? pct((m as { rawPct?: unknown }).rawPct) : null);
  return { asOf: new Date(at).toISOString(), atmIv: pct(b.atmIv), ivPct: pct(b.ivPct), move5: move(b.impliedMove5), move20: move(b.impliedMove20) };
}

export type ShortRead = { settlementDate: string; pctFloat: number | null; daysToCover: number | null; fetchedAt: string };

export async function shortInterest(db: Db, ticker: string, t0: string): Promise<ShortRead | null> {
  const r = await db.query<{ d: string; pct: number | null; dtc: number | null; f: Date }>(
    "select settlement_date::text as d, pct_float as pct, days_to_cover as dtc, fetched_at as f from public.short_interest where ticker = $1 and fetched_at <= $2 order by settlement_date desc limit 1",
    [ticker, t0],
  );
  const x = r.rows[0];
  if (!x) return null;
  // pct_float is stored in percent.
  return { settlementDate: x.d, pctFloat: num(x.pct === null ? null : Number(x.pct)) === null ? null : Number(x.pct) / 100, daysToCover: x.dtc === null ? null : Number(x.dtc), fetchedAt: new Date(x.f).toISOString() };
}

/* ------------------------------------------------------------------ pure fact builders */

/** The 1-year move and the distance from the year's high, from daily closes. Pure. */
export function yearLine(book: FactBook, ticker: string, bars: readonly Bar[], asOf: string): string | null {
  if (bars.length < 120) return null;
  const last = bars[bars.length - 1]!;
  const first = bars[0]!;
  const high = bars.reduce((m, b) => (b.close > m.close ? b : m), first);
  const r1y = first.close > 0 ? last.close / first.close - 1 : null;
  const fromHigh = high.close > 0 ? last.close / high.close - 1 : null;
  const parts = [
    r1y !== null ? `since ${first.date} {${book.add(`${ticker} return since ${first.date}`, r1y, "ret", "prices_daily", asOf)}}` : null,
    fromHigh !== null ? `against its highest close of the period (${high.date}) {${book.add(`${ticker} close against its highest close since ${first.date}`, fromHigh, "ret", "prices_daily", asOf)}}` : null,
  ].filter(Boolean);
  return parts.length ? `${ticker} over the past year: ${parts.join(", ")}.` : null;
}

/** EPS against the consensus for the last quarters Yahoo reports. Pure. */
export function earningsLine(book: FactBook, ticker: string, quarters: readonly EarningsQuarter[], asOf: string): string | null {
  const q = quarters.filter((x) => x.epsActual !== null).slice(-4);
  if (!q.length) return null;
  const parts = q.map((x) => {
    const a = book.add(`${ticker} EPS, ${x.quarter}`, x.epsActual!, "usd", "Yahoo Finance earnings", asOf);
    const e = x.epsEstimate !== null ? book.add(`${ticker} EPS consensus, ${x.quarter}`, x.epsEstimate, "usd", "Yahoo Finance earnings", asOf) : null;
    return `${x.quarter} EPS {${a}}${e ? ` against a consensus of {${e}}` : ""}`;
  });
  return `${ticker} recent quarters: ${parts.join("; ")}.`;
}

/** Options figures as facts. Pure. */
export function optionsLine(book: FactBook, ticker: string, o: OptionsBlock): string | null {
  const src = "options_daily (OPRA via Databento), derived";
  const parts = [
    o.atmIv !== null ? `at-the-money implied volatility {${book.add(`${ticker} 30-day at-the-money implied volatility (annualized)`, o.atmIv, "pct", src, o.asOf)}}` : null,
    o.ivPct !== null ? `its rank against the past year {${book.add(`${ticker} implied volatility percentile against the past year`, o.ivPct, "pct", src, o.asOf)}}` : null,
    o.move5 !== null ? `move the options price in over about a week {${book.add(`${ticker} implied move, about 5 sessions (either way)`, o.move5, "pct", src, o.asOf)}}` : null,
    o.move20 !== null ? `over about a month {${book.add(`${ticker} implied move, about 20 sessions (either way)`, o.move20, "pct", src, o.asOf)}}` : null,
  ].filter(Boolean);
  return parts.length ? `${ticker} options as of ${o.asOf}: ${parts.join(", ")}.` : null;
}

export function shortLine(book: FactBook, ticker: string, s: ShortRead): string | null {
  const src = `FINRA short interest, settlement ${s.settlementDate}`;
  const parts = [
    s.pctFloat !== null ? `share of float sold short {${book.add(`${ticker} short interest, share of float (${s.settlementDate})`, s.pctFloat, "pct", src, s.fetchedAt)}}` : null,
    s.daysToCover !== null ? `days to cover {${book.add(`${ticker} days to cover (${s.settlementDate})`, Math.round(s.daysToCover * 10) / 10, "level", src, s.fetchedAt)}}` : null,
  ].filter(Boolean);
  return parts.length ? `${ticker} short interest: ${parts.join(", ")}.` : null;
}

/** A story as the pack's body lists it (no body text). Pure. */
export function storyCard(s: StoryRow) {
  return { id: s.id, kind: s.kind, headline: s.headline, summary: s.summary, eventType: s.eventType, impact: s.impact, label: primaryDirection(s), publishedAt: s.publishedAt, url: s.url };
}

/* ------------------------------------------------------------------ gather */

export type TickerData = {
  ticker: string;
  t0: string;
  sector: string | null;
  industry: string | null;
  etf: string;
  business: string | null;
  book: FactBook;
  /** Material lines citing the book's facts. */
  lines: string[];
  inputs: InputRef[];
  sourceTexts: string[];
  stories: StoryRow[];
  nextEarnings: NextEarnings | null;
  /** What code could not find (shown to the agent as is). */
  gaps: string[];
  lastBarDate: string | null;
};

const IMPACT_RANK: Record<string, number> = { high: 0, mid: 1, low: 2, none: 3 };

/** Gathers one stock's material at t0. Network reads (Yahoo) are best effort. */
export async function gatherTicker(db: Db, deps: OfficeDeps, ticker: string, t0: string, signal?: AbortSignal): Promise<TickerData> {
  const book = new FactBook();
  const inputs: InputRef[] = [];
  const gaps: string[] = [];
  const lines: string[] = [];
  const data = deps.data();
  const yahooSignal = AbortSignal.any([AbortSignal.timeout(7_000), ...(signal ? [signal] : [])]);
  const [stories, earn, opts, short, summary] = await Promise.all([
    tickerStories(db, ticker, new Date(Date.parse(t0) - STORY_DAYS * 86_400_000).toISOString(), t0),
    nextEarnings(db, ticker, t0),
    optionsBlock(db, ticker, t0),
    shortInterest(db, ticker, t0),
    deps.quoteSummary(ticker, "assetProfile,earnings", yahooSignal),
  ]);
  const profile = profileOfSummary(summary);
  const sector = sectorOfTicker(ticker) ?? (profile.sector ? YAHOO_SECTOR_TO_GICS[profile.sector] ?? null : null);
  const etf = etfOfSector(sector);

  const lastReadable = lastReadableBarDate(t0);
  const [pc, year] = await Promise.all([priceContext(data, [ticker], t0), data.bars([ticker], addDays(lastReadable, -366), lastReadable, t0)]);
  const p = pc.ctx.get(ticker);
  const bars = year.get(ticker) ?? [];
  const lastBarDate = p?.lastDate ?? null;
  if (p) {
    lines.push(`PRICES (stored daily closes; today's session is not in them):\n${priceFacts(book, p)}`);
    inputs.push({ kind: "prices", id: `bars:${ticker}:${p.lastDate}`, label: `${ticker} daily bars to ${p.lastDate}`, asOf: new Date(barAvailableMs(p.lastDate)).toISOString() });
    const y = yearLine(book, ticker, bars, inputs[inputs.length - 1]!.asOf);
    if (y) lines.push(y);
  } else gaps.push(`No stored daily prices for ${ticker}.`);

  const ranked = [...stories].sort((a, b) => (IMPACT_RANK[a.impact] ?? 4) - (IMPACT_RANK[b.impact] ?? 4) || (a.publishedAt < b.publishedAt ? 1 : -1));
  const shown = ranked.slice(0, 20).sort((a, b) => (a.publishedAt < b.publishedAt ? 1 : -1));
  for (const s of shown) inputs.push(storyInput(s));
  const fStories = book.add(`${ticker} stories and filings Falcon classified in the last month`, stories.length, "count", "news_classifications", t0);
  const high = stories.filter((s) => s.impact === "high" || s.impact === "mid").length;
  const fHigh = book.add(`${ticker} high or mid impact stories in the last month`, high, "count", "news_classifications", t0);
  lines.push(`STORIES AND FILINGS (last month: {${fStories}} in all, {${fHigh}} high or mid impact; the most important shown, newest first):\n${shown.map(storyLine).join("\n") || "none"}`);
  if (!stories.length) gaps.push(`No classified stories or filings on ${ticker} in the last month.`);

  if (earn) {
    inputs.push({ kind: "calendar", id: `earnings:${ticker}:${earn.date}`, label: `${ticker} next earnings date`, asOf: earn.seenAt });
    lines.push(`NEXT EARNINGS REPORT: ${earn.date} ${earn.time} (${earn.status || "unconfirmed"}).`);
  } else lines.push("NEXT EARNINGS REPORT: not on the calendar.");
  const quarters = earningsOfSummary(summary);
  const el = earningsLine(book, ticker, quarters, t0);
  if (el) {
    lines.push(el);
    inputs.push({ kind: "test", id: `yahoo:earnings:${ticker}`, label: `${ticker} recent quarters (Yahoo Finance)`, asOf: t0 });
  }
  if (opts) {
    const ol = optionsLine(book, ticker, opts);
    if (ol) {
      lines.push(ol);
      inputs.push({ kind: "test", id: `options:${ticker}:${opts.asOf.slice(0, 10)}`, label: `${ticker} options, derived figures`, asOf: opts.asOf });
    }
  } else gaps.push(`No recent options figures for ${ticker}.`);
  if (short) {
    const sl = shortLine(book, ticker, short);
    if (sl) {
      lines.push(sl);
      inputs.push({ kind: "test", id: `short:${ticker}:${short.settlementDate}`, label: `${ticker} short interest`, asOf: short.fetchedAt });
    }
  }
  return {
    ticker,
    t0,
    sector,
    industry: profile.industry,
    etf,
    business: profile.business,
    book,
    lines,
    inputs,
    sourceTexts: shown.map(storyText),
    stories: shown,
    nextEarnings: earn,
    gaps,
    lastBarDate,
  };
}
