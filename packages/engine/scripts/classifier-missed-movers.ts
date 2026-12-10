/**
 * Classifier audit: stories the news classifier labeled "low" or "mid"
 * whose primary or linked stocks then had a large abnormal move on the
 * reaction session, and how simple promotion rules would have done against
 * that list. Writes research/classifier/missed-movers.md. Read only (one
 * read-only, repeatable-read transaction); no model call: every number is
 * counted or computed here (src/news/missed-movers.ts has the definitions).
 *
 *   pnpm --filter @falcon/engine run classifier-missed-movers [-- options]
 *     --from <iso>     stories measured from (default 2026-12-02 00:00 New York)
 *     --json <file>    also write the rows and stories as JSON (exploration)
 *
 *   - Label: each story's newest classification with status ok or
 *     prefiltered (as the impact calibration reads them).
 *   - Primary: the label's affected company with role primary, else the
 *     story's primary ticker.
 *   - Linked: the affected companies of the story's Process analysis
 *     (news_processing result.affected, the primary left out) and its
 *     claims (news_claims), and the primary's filing-graph neighbours
 *     (graph_edges, both directions, ticker known) when the story had a
 *     Process analysis. Point in time: only a Process analysis finished
 *     before the reaction session's close counts, and only graph edges
 *     updated before the story.
 *
 * Secrets: DATABASE_URL (environment or apps/web/.env.local).
 */

import fs from "node:fs";
import path from "node:path";
import type pg from "pg";
import { env } from "../src/env.ts";
import { ENGINE_ROOT } from "../src/http.ts";
import { createPool } from "../src/news/store.ts";
import { etfFor } from "../src/news/measure.ts";
import { sectorOf } from "../src/news/pipeline.ts";
import { addDays, nyseSessions, sessionCloseMs, sessionOpenMs } from "../src/study/abnormal.ts";
import { firstResultsSession, type EarningsReport } from "../src/news/impact-rule.ts";
import { MIN_HISTORY, MISSED_MOVERS_METHOD, PERCENTILE, TRAILING_SESSIONS, benzingaCorrected, reactionDayOf, reactionMove, ruleScore, type Move, type Series } from "../src/news/missed-movers.ts";

const DEFAULT_FROM = "2026-12-02T05:00:00Z"; // 2026-12-02 00:00 New York: the store holds stories from then
const OUT = path.resolve(ENGINE_ROOT, "..", "..", "research", "classifier", "missed-movers.md");

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const dotted = (t: string) => t.trim().toUpperCase().replace(/-/g, ".");
const dashed = (t: string) => t.replace(/\./g, "-");
const pct = (x: number | null | undefined, d = 1) => (x === null || x === undefined || !Number.isFinite(x) ? "n/a" : `${(x * 100).toFixed(d)}%`);
const signed = (x: number | null | undefined, d = 1) => (x === null || x === undefined || !Number.isFinite(x) ? "n/a" : `${x >= 0 ? "+" : ""}${(x * 100).toFixed(d)}%`);
const cell = (s: string) => s.replace(/\|/g, "/").replace(/\s+/g, " ").trim();
const inc = <K>(m: Map<K, number>, k: K, by = 1) => m.set(k, (m.get(k) ?? 0) + by);

type StoryRow = {
  id: string;
  kind: string;
  source: string | null;
  form: string | null;
  items: string[] | null;
  headline: string;
  primary_ticker: string | null;
  event_at: Date;
  event_at_basis: string | null;
  published_at: Date;
  ingested_at: Date | null;
  view_measure_at: Date | null;
  view_corrected: boolean | null;
  impact: string;
  event_type: string | null;
  confidence: string | null;
  affected: { ticker?: string; role?: string }[] | null;
};

export type AuditStory = {
  id: string;
  kind: string;
  source: string;
  form: string | null;
  items: string[];
  headline: string;
  impact: string;
  eventType: string;
  confidence: string | null;
  primary: string | null;
  capUsdBn: number | null;
  measureAt: string;
  corrected: boolean;
  reactionDay: string | null;
  processed: boolean;
  processedLate: boolean;
  /** A story labeled high about the same primary with the same reaction session: before this one, only after it, or none. */
  highOnDay: "earlier" | "later" | "none";
  /** The story came out after the reaction session opened (part of the move can precede it). */
  afterOpen: boolean;
  /** The reaction session is the first session of an earnings report of the primary (earnings_calendar; impact-rule.ts firstResultsSession). */
  firstResults: boolean;
};

export type AuditRow = { storyId: string; ticker: string; role: string; linkKind: "primary" | "linked"; etf: string; move: Move };

type Linked = { ticker: string; role: string };

async function main() {
  const url = env("DATABASE_URL");
  if (!url) throw new Error("DATABASE_URL is not set (environment or apps/web/.env.local)");
  const from = arg("from") ?? DEFAULT_FROM;
  const pool = createPool(url, 1);
  const db = await pool.connect();
  try {
    await db.query("begin transaction isolation level repeatable read read only");
    const out = await audit(db, from);
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    fs.writeFileSync(OUT, out.markdown);
    const json = arg("json");
    if (json) fs.writeFileSync(json, JSON.stringify({ stories: out.stories, rows: out.rows }, null, 0));
    console.log(`wrote ${path.relative(process.cwd(), OUT)}: ${out.headline}`);
    await db.query("rollback");
  } finally {
    db.release();
    await pool.end();
  }
}

async function audit(db: pg.PoolClient, from: string) {
  // ------------------------------------------------------------ stories and labels
  const { rows: v } = await db.query<{ ok: boolean }>(`select to_regclass('public.news_story_times') is not null as ok`);
  const hasView = !!v[0]?.ok;
  const viewJoin = hasView ? "left join public.news_story_times t on t.story_id = s.id" : "";
  const viewCols = hasView ? "t.measure_at as view_measure_at, t.corrected as view_corrected" : "null::timestamptz as view_measure_at, null::boolean as view_corrected";
  // Read a day early: a Benzinga correction moves times 4 hours later.
  const { rows } = await db.query<StoryRow>(
    `select s.id, s.kind, s.source, s.form, s.items, s.headline, s.primary_ticker, s.event_at, s.event_at_basis, s.published_at, s.ingested_at, ${viewCols},
            c.impact, c.event_type, c.confidence, c.affected
       from public.news_stories s
       ${viewJoin}
       join lateral (select * from public.news_classifications c where c.story_id = s.id and c.status in ('ok', 'prefiltered') order by c.created_at desc, c.id desc limit 1) c on true
      where s.measure_at >= $1::timestamptz - interval '1 day' and c.impact is not null`,
    [from],
  );
  const caps = new Map(
    Object.entries((JSON.parse(fs.readFileSync(path.join(ENGINE_ROOT, "data", "company-industry.json"), "utf8")) as { companies: Record<string, [number, number | null]> }).companies).map(([t, c]) => [dotted(t), c[1]]),
  );
  const all: AuditStory[] = [];
  for (const r of rows) {
    const t = hasView && r.view_measure_at
      ? { measureAt: r.view_measure_at.toISOString(), corrected: !!r.view_corrected }
      : benzingaCorrected({ kind: r.kind, source: r.source, eventAt: r.event_at.toISOString(), eventAtBasis: r.event_at_basis, publishedAt: r.published_at.toISOString(), ingestedAt: r.ingested_at?.toISOString() ?? null });
    if (t.measureAt < from) continue;
    const a = Array.isArray(r.affected) ? r.affected.find((x) => x?.role === "primary" && typeof x.ticker === "string") : null;
    const p = a?.ticker ?? r.primary_ticker;
    const primary = p ? dotted(p) : null;
    all.push({
      id: r.id,
      kind: r.kind,
      source: r.kind === "filing" ? `SEC ${r.form ?? "filing"}` : (r.source ?? "unknown"),
      form: r.form,
      items: r.items ?? [],
      headline: r.headline,
      impact: r.impact,
      eventType: r.event_type ?? "other",
      confidence: r.confidence,
      primary,
      capUsdBn: primary ? (caps.get(primary) ?? null) : null,
      measureAt: t.measureAt,
      corrected: t.corrected,
      reactionDay: reactionDayOf(t.measureAt),
      processed: false,
      processedLate: false,
      highOnDay: "none",
      afterOpen: false,
      firstResults: false,
    });
  }
  // Earnings dates as known at the story's time (first_seen_at).
  const { rows: cal } = await db.query<{ ticker: string; d: string; t: string | null; seen: Date | null }>(`select ticker, report_date::text as d, report_time as t, first_seen_at as seen from public.earnings_calendar where report_date >= $1::date - 30`, [from]);
  const reports = new Map<string, (EarningsReport & { seen: string })[]>();
  for (const r of cal) if (r.seen) (reports.get(dotted(r.ticker)) ?? reports.set(dotted(r.ticker), []).get(dotted(r.ticker))!).push({ date: r.d, time: r.t, seen: r.seen.toISOString() });
  const firstHigh = new Map<string, string>();
  for (const s of all) {
    if (s.impact !== "high" || !s.primary || !s.reactionDay) continue;
    const k = `${s.primary}|${s.reactionDay}`;
    if (!firstHigh.has(k) || s.measureAt < firstHigh.get(k)!) firstHigh.set(k, s.measureAt);
  }
  for (const s of all) {
    if (!s.reactionDay) continue;
    s.afterOpen = Date.parse(s.measureAt) >= sessionOpenMs(s.reactionDay);
    if (!s.primary) continue;
    const h = firstHigh.get(`${s.primary}|${s.reactionDay}`);
    s.highOnDay = !h ? "none" : h <= s.measureAt ? "earlier" : "later";
    s.firstResults = firstResultsSession((reports.get(s.primary) ?? []).filter((r) => r.seen <= s.measureAt), s.reactionDay);
  }
  const audited = all.filter((s) => s.impact === "low" || s.impact === "mid");
  const byId = new Map(audited.map((s) => [s.id, s]));

  // ------------------------------------------------------------ linked tickers (Process, claims, graph)
  const { rows: proc } = await db.query<{ story_id: string; id: string; finished_at: Date | null; affected: { ticker?: string; role?: string; link?: string }[] | null }>(
    `select distinct on (n.story_id) n.story_id, n.id::text as id, n.finished_at, n.result->'affected' as affected
       from public.news_processing n where n.status = 'done' and n.story_id = any($1::text[])
      order by n.story_id, n.finished_at asc nulls last, n.id asc`,
    [[...byId.keys()]],
  );
  const { rows: claims } = await db.query<{ processing_id: string; ticker: string; role: string; link: string }>(
    `select processing_id::text as processing_id, ticker, role, link from public.news_claims where story_id = any($1::text[])`,
    [[...byId.keys()]],
  );
  const { rows: edges } = await db.query<{ root: string; cp: string; category: string; updated_at: Date; valid_from: string | null }>(
    `select root_ticker as root, counterparty_ticker as cp, category, updated_at, valid_from from public.graph_edges where counterparty_ticker is not null and root_ticker is not null`,
  );
  const INVERSE: Record<string, string> = { supplier: "customer", customer: "supplier" };
  const linked = new Map<string, Linked[]>();
  let processedLate = 0;
  for (const p of proc) {
    const s = byId.get(p.story_id)!;
    s.processed = true;
    const closeMs = s.reactionDay ? sessionCloseMs(s.reactionDay) : -Infinity;
    if (!p.finished_at || p.finished_at.getTime() > closeMs) {
      s.processedLate = true;
      processedLate++;
      continue;
    }
    const list = new Map<string, Linked>();
    const add = (t: string | undefined, role: string) => {
      if (!t) return;
      const d = dotted(t);
      if (d !== s.primary && !list.has(d)) list.set(d, { ticker: d, role });
    };
    for (const a of Array.isArray(p.affected) ? p.affected : []) if (a.link !== "primary" && a.role !== "primary") add(a.ticker, `process ${a.link ?? "?"} ${a.role ?? "?"}`);
    for (const c of claims.filter((c) => c.processing_id === p.id && c.link !== "primary")) add(c.ticker, `claim ${c.link} ${c.role}`);
    if (s.primary) {
      const day = s.measureAt.slice(0, 10);
      for (const e of edges) {
        if (e.updated_at.toISOString() >= s.measureAt || (e.valid_from && e.valid_from > day)) continue;
        if (dotted(e.root) === s.primary) add(e.cp, `graph ${e.category}`);
        else if (dotted(e.cp) === s.primary) add(e.root, `graph ${INVERSE[e.category] ?? e.category}`);
      }
    }
    linked.set(s.id, [...list.values()]);
  }

  // ------------------------------------------------------------ prices
  const { rows: lastRows } = await db.query<{ d: string }>(`select max(date)::text as d from public.prices_daily`);
  const lastDate = lastRows[0]!.d;
  const etfOf = (t: string) => etfFor(sectorOf(t));
  const tickers = new Set<string>();
  for (const s of audited) {
    if (s.primary) tickers.add(s.primary);
    for (const l of linked.get(s.id) ?? []) tickers.add(l.ticker);
  }
  const days = [...new Set(audited.map((s) => s.reactionDay).filter((d): d is string => !!d))].sort();
  const firstDay = days[0]!;
  const sessions = nyseSessions(addDays(firstDay, -420), addDays(days[days.length - 1]!, 5));
  const firstIdx = sessions.indexOf(firstDay);
  if (firstIdx < TRAILING_SESSIONS + 1) throw new Error("session calendar too short");
  const priceFrom = sessions[firstIdx - TRAILING_SESSIONS - 1]!;
  const wanted = [...new Set([...tickers, ...[...tickers].map(etfOf)])].map(dashed);
  const series = new Map<string, { close: Map<string, number>; splits: Set<string> }>();
  const get = (t: string) => series.get(t) ?? series.set(t, { close: new Map(), splits: new Set() }).get(t)!;
  for (let i = 0; i < wanted.length; i += 400) {
    const chunk = wanted.slice(i, i + 400);
    const { rows: px } = await db.query<{ ticker: string; d: string; close: number }>(`select ticker, date::text as d, close from public.prices_daily where date >= $1::date and ticker = any($2::text[])`, [priceFrom, chunk]);
    for (const p of px) get(dotted(p.ticker)).close.set(p.d, Number(p.close));
  }
  const { rows: sp } = await db.query<{ ticker: string; d: string }>(`select ticker, date::text as d from public.prices_splits where date >= $1::date`, [priceFrom]);
  for (const s of sp) if (series.has(dotted(s.ticker))) get(dotted(s.ticker)).splits.add(s.d);
  const EMPTY: Series = { close: new Map(), splits: new Set() };
  const moves = new Map<string, Move>();
  const moveOf = (t: string, day: string): Move => {
    const k = `${t}|${day}`;
    let m = moves.get(k);
    if (!m) {
      const etf = etfOf(t);
      m = t === etf ? { status: "no_price", ar: null, threshold: null, sigma: null, n: 0, rank: null, large: false } : reactionMove(series.get(t) ?? EMPTY, series.get(etf) ?? EMPTY, sessions, day, lastDate);
      moves.set(k, m);
    }
    return m;
  };

  const auditRows: AuditRow[] = [];
  for (const s of audited) {
    if (!s.reactionDay) continue;
    if (s.primary) auditRows.push({ storyId: s.id, ticker: s.primary, role: "primary", linkKind: "primary", etf: etfOf(s.primary), move: moveOf(s.primary, s.reactionDay) });
    for (const l of linked.get(s.id) ?? []) auditRows.push({ storyId: s.id, ticker: l.ticker, role: l.role, linkKind: "linked", etf: etfOf(l.ticker), move: moveOf(l.ticker, s.reactionDay) });
  }

  const markdown = report({ from, hasView, lastDate, all, audited, rows: auditRows, processedLate, byId });
  const large = auditRows.filter((r) => r.move.large);
  return { markdown, stories: audited, rows: auditRows, headline: `${new Set(large.map((r) => r.storyId)).size} stories, ${large.length} rows` };
}

// ---------------------------------------------------------------- report

type Ctx = { from: string; hasView: boolean; lastDate: string; all: AuditStory[]; audited: AuditStory[]; rows: AuditRow[]; processedLate: number; byId: Map<string, AuditStory> };

/** Market cap under this (USD billions) is a micro cap for rule C. */
const MICRO_CAP_USD_BN = 0.3;

/** Candidate promotion rules: low or mid stories they would raise to high. Each reads only what is known at the story's time. */
export const RULES: { name: string; text: string; test: (s: AuditStory) => boolean }[] = [
  {
    name: "A. Results filing",
    text: "the story is an SEC 8-K with item 2.02 (results of operations) or a 6-K the classifier typed earnings_result; any label, any cap",
    test: (s) => s.kind === "filing" && ((/^8-K/.test(s.form ?? "") && s.items.includes("2.02")) || (/^6-K/.test(s.form ?? "") && s.eventType === "earnings_result")),
  },
  {
    name: "B. Results session, $5bn+",
    text: "event type earnings_result or guidance_change, the reaction session is the first session of a report date known then (earnings_calendar first_seen_at before the story; impact-rule.ts firstResultsSession), market cap at least $5 billion",
    test: (s) => (s.eventType === "earnings_result" || s.eventType === "guidance_change") && s.firstResults && (s.capUsdBn ?? 0) >= 5,
  },
  {
    name: "C. Micro-cap deal news",
    text: `label mid, event type equity_offering_dilution, contract_win_loss or m_and_a, market cap under $${MICRO_CAP_USD_BN * 1000} million`,
    test: (s) => s.impact === "mid" && ["equity_offering_dilution", "contract_win_loss", "m_and_a"].includes(s.eventType) && s.capUsdBn !== null && s.capUsdBn < MICRO_CAP_USD_BN,
  },
];

function report(c: Ctx): string {
  const days = [...new Set(c.audited.map((s) => s.reactionDay).filter((d): d is string => !!d && d <= c.lastDate))].sort();
  const pricedRows = c.rows.filter((r) => c.byId.get(r.storyId)!.reactionDay! <= c.lastDate);
  const large = pricedRows.filter((r) => r.move.large);
  const largePrimary = large.filter((r) => r.linkKind === "primary");
  const largeLinked = large.filter((r) => r.linkKind === "linked");
  const missedStories = new Set(large.map((r) => r.storyId));
  const missedPrimaryStories = new Set(largePrimary.map((r) => r.storyId));
  const storiesIn = c.audited.filter((s) => s.reactionDay && s.reactionDay <= c.lastDate);
  const pending = c.audited.filter((s) => s.reactionDay && s.reactionDay > c.lastDate).length;
  const status = (kind: "primary" | "linked") => {
    const m = new Map<string, number>();
    for (const r of pricedRows.filter((r) => r.linkKind === kind)) inc(m, r.move.status);
    return m;
  };
  const sP = status("primary");
  const sL = status("linked");
  const fmtStatus = (m: Map<string, number>) => ["ok", "insufficient_history", "no_price", "split"].map((k) => `${k.replace("_", " ")} ${m.get(k) ?? 0}`).join(", ");
  const evaluablePrimary = new Set(pricedRows.filter((r) => r.linkKind === "primary" && r.move.status === "ok").map((r) => r.storyId));
  const missedStoryList = [...missedStories].map((id) => c.byId.get(id)!);

  const countBy = (f: (s: AuditStory) => string, list: AuditStory[]) => {
    const m = new Map<string, number>();
    for (const s of list) inc(m, f(s));
    return [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  };
  const baseBy = (f: (s: AuditStory) => string) => {
    const m = new Map<string, number>();
    for (const s of storiesIn) if (evaluablePrimary.has(s.id)) inc(m, f(s));
    return m;
  };
  const table = (title: string, f: (s: AuditStory) => string, top = 12) => {
    const base = baseBy(f);
    const prim = new Map<string, number>();
    for (const id of missedPrimaryStories) inc(prim, f(c.byId.get(id)!));
    const rowsT = countBy(f, missedStoryList).slice(0, top);
    return [
      `| ${title} | Stories in the list | Primary moved | Low/mid stories with a priced primary | Primary hit rate |`,
      "|---|---|---|---|---|",
      ...rowsT.map(([k, n]) => `| ${k} | ${n} | ${prim.get(k) ?? 0} | ${base.get(k) ?? 0} | ${pct(base.get(k) ? (prim.get(k) ?? 0) / base.get(k)! : null)} |`),
    ];
  };

  const story = (id: string) => c.byId.get(id)!;
  // Stories with no high about their company that day: primary hit rate by label and market cap.
  const CAPS: [string, (x: number) => boolean][] = [["under $0.3bn", (x) => x < 0.3], ["$0.3bn to $2bn", (x) => x >= 0.3 && x < 2], ["$2bn to $10bn", (x) => x >= 2 && x < 10], ["$10bn to $50bn", (x) => x >= 10 && x < 50], ["$50bn and up", (x) => x >= 50]];
  const capLines = CAPS.map(([name, f]) => {
    const cellOf = (label: string) => {
      const ss = storiesIn.filter((s) => s.impact === label && s.highOnDay === "none" && s.capUsdBn !== null && f(s.capUsdBn) && evaluablePrimary.has(s.id));
      const h = ss.filter((s) => missedPrimaryStories.has(s.id)).length;
      return `${h} of ${ss.length} (${pct(ss.length ? h / ss.length : null)})`;
    };
    return `| ${name} | ${cellOf("low")} | ${cellOf("mid")} |`;
  });
  // Per reaction day.
  const perDay = days.map((d) => {
    const ss = storiesIn.filter((s) => s.reactionDay === d);
    const lr = large.filter((r) => c.byId.get(r.storyId)!.reactionDay === d);
    return {
      d,
      stories: ss.length,
      low: ss.filter((s) => s.impact === "low").length,
      mid: ss.filter((s) => s.impact === "mid").length,
      listed: new Set(lr.map((r) => r.storyId)).size,
      prim: new Set(lr.filter((r) => r.linkKind === "primary").map((r) => r.storyId)).size,
      primEvents: new Set(lr.filter((r) => r.linkKind === "primary").map((r) => r.ticker)).size,
      linkedRows: lr.filter((r) => r.linkKind === "linked").length,
      linkedEvents: new Set(lr.filter((r) => r.linkKind === "linked").map((r) => r.ticker)).size,
      noHighEvents: new Set(lr.map((r) => story(r.storyId)).filter((x) => x.primary && x.highOnDay === "none").map((x) => x.primary)).size,
    };
  });
  const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

  // Rules: stories, and company-days (primary and reaction session; the impact rule keeps one high per company-day).
  const evKey = (s: AuditStory) => `${s.primary}|${s.reactionDay}`;
  const evaluableAny = new Set(pricedRows.filter((r) => r.move.status === "ok").map((r) => r.storyId));
  const keysOf = (ids: Iterable<string>, f: (s: AuditStory) => boolean = () => true) => new Set([...ids].map((id) => c.byId.get(id)!).filter((s) => s.primary && f(s)).map(evKey));
  const listEvents = keysOf(missedStories);
  const missedEvents = keysOf(missedStories, (s) => s.highOnDay === "none");
  const evaluableEvents = keysOf(evaluableAny);
  const ruleLines = RULES.map((r) => {
    const promotedStories = storiesIn.filter((s) => r.test(s));
    const st = ruleScore(new Set(promotedStories.map((s) => s.id)), evaluableAny, missedStories, days.length);
    const ev = ruleScore(keysOf(promotedStories.map((s) => s.id)), evaluableEvents, listEvents, days.length);
    const fresh = keysOf(promotedStories.map((s) => s.id), (s) => s.highOnDay === "none");
    const caughtMissed = [...fresh].filter((k) => missedEvents.has(k)).length;
    return `| ${r.name} | ${r.text} | ${st.perDay.toFixed(1)} | ${st.hits} | ${pct(st.precision)} | ${pct(st.recall)} | ${st.extraPerDay.toFixed(1)} | ${ev.perDay.toFixed(1)} | ${pct(ev.precision)} | ${pct(ev.recall)} | ${(fresh.size / days.length).toFixed(1)} | ${caughtMissed} (${pct(missedEvents.size ? caughtMissed / missedEvents.size : null)}) |`;
  });

  const listRow = (r: AuditRow) => {
    const s = story(r.storyId);
    return `| ${s.reactionDay} | ${s.measureAt.slice(0, 16).replace("T", " ")}${s.corrected ? "*" : ""} | ${r.ticker} | ${r.role} | ${s.impact} | ${s.eventType} | ${cell(s.source)} | ${cell(s.headline).slice(0, 110)} | ${signed(r.move.ar)} | ${pct(r.move.threshold)} | ${r.move.sigma === null ? "n/a" : r.move.sigma.toFixed(1)} | ${s.highOnDay} |`;
  };
  const order = (a: AuditRow, b: AuditRow) => story(a.storyId).reactionDay!.localeCompare(story(b.storyId).reactionDay!) || a.ticker.localeCompare(b.ticker) || story(a.storyId).measureAt.localeCompare(story(b.storyId).measureAt);
  const LIST_HEAD = ["| Reaction day | Story time (UTC) | Ticker | Role | Label | Event type | Source | Headline | AR | 95th pct of abs. AR | Sigma | High that day |", "|---|---|---|---|---|---|---|---|---|---|---|---|"];

  // Micron check.
  const mu = c.audited.filter((s) => s.primary === "MU" && /mobile nand/i.test(s.headline) && s.measureAt.startsWith("2026-12-06"));
  const muLines = mu.map((s) => {
    const r = c.rows.find((x) => x.storyId === s.id && x.linkKind === "primary");
    const m = r?.move;
    return `- ${s.id}, "${cell(s.headline)}", ${s.source}, ${s.measureAt.slice(0, 16).replace("T", " ")} UTC, label ${s.impact} (${s.eventType}), reaction day ${s.reactionDay}: MU ${r?.etf ?? "?"}-relative AR ${signed(m?.ar, 2)}, threshold ${pct(m?.threshold, 2)} (95th percentile of |AR| over ${m?.n ?? 0} trailing sessions; this |AR| ranks at the ${pct(m?.rank, 0)} point of that distribution), sigma ${m?.sigma?.toFixed(2) ?? "n/a"}; ${m?.large ? "in the list" : `not in the list (${m?.status === "ok" ? "below the threshold" : m?.status})`}.`;
  });

  const linkedStories = c.audited.filter((s) => s.processed).length;
  const lines = [
    "# Classifier audit: low and mid stories whose stocks then moved",
    "",
    `Generated by \`packages/engine/scripts/classifier-missed-movers.ts\` (${MISSED_MOVERS_METHOD}; \`pnpm --filter @falcon/engine run classifier-missed-movers\`). Read only, no model call. Stories measured from ${c.from.slice(0, 16).replace("T", " ")} UTC; prices through ${c.lastDate}.`,
    "",
    "## Summary",
    "",
    `- Of ${storiesIn.length} stories labeled low or mid with a reaction session through ${c.lastDate} (${storiesIn.filter((s) => s.impact === "low").length} low, ${storiesIn.filter((s) => s.impact === "mid").length} mid), **${missedStories.size}** had a large abnormal move in the primary or a linked stock on the reaction session: **${missedPrimaryStories.size}** through the primary (${largePrimary.length} rows, ${new Set(largePrimary.map((r) => `${r.ticker}|${story(r.storyId).reactionDay}`)).size} distinct company-days) and ${new Set(largeLinked.map((r) => r.storyId)).size} through a linked stock (${largeLinked.length} rows, ${new Set(largeLinked.map((r) => `${r.ticker}|${story(r.storyId).reactionDay}`)).size} company-days). ${pending} more stories react after ${c.lastDate} and are not priced yet.`,
    `- Per trading day: ${mean(perDay.map((x) => x.listed)).toFixed(1)} stories in the list on average (${mean(perDay.map((x) => x.prim)).toFixed(1)} through the primary, about ${mean(perDay.map((x) => x.primEvents)).toFixed(1)} distinct primary companies), from ${Math.min(...perDay.map((x) => x.listed))} to ${Math.max(...perDay.map((x) => x.listed))}.`,
    `- By label: ${["low", "mid"].map((l) => `${l} ${missedStoryList.filter((s) => s.impact === l).length} (primary ${[...missedPrimaryStories].filter((id) => story(id).impact === l).length} of ${storiesIn.filter((s) => s.impact === l && evaluablePrimary.has(s.id)).length} with a measurable primary, ${pct([...missedPrimaryStories].filter((id) => story(id).impact === l).length / Math.max(1, storiesIn.filter((s) => s.impact === l && evaluablePrimary.has(s.id)).length))})`).join("; ")}. By chance alone about 5% of measurable stories would cross their own 95th percentile.`,
    `- Most listed stories are repeats about an event the classifier did flag: ${missedStoryList.filter((s) => s.highOnDay === "earlier").length} came after a story labeled high about the same company and reaction session, ${missedStoryList.filter((s) => s.highOnDay === "later").length} before one, and ${missedStoryList.filter((s) => s.highOnDay === "none").length} had no high story about their company that day. Those last ones are the events the classifier missed outright: **${missedEvents.size} company-days** (${(missedEvents.size / Math.max(1, days.length)).toFixed(1)} per day; the list holds ${listEvents.size} company-days in all).`,
    `- ${missedStoryList.filter((s) => s.afterOpen).length} listed stories came out after the reaction session opened, so part of the close-to-close move can precede them (recaps such as "why the stock is falling" are labeled for a move already under way).`,
    `- Event types most in the list: ${countBy((s) => s.eventType, missedStoryList).slice(0, 5).map(([k, n]) => `${k} ${n}`).join(", ")}. Sources: ${countBy((s) => s.source, missedStoryList).slice(0, 5).map(([k, n]) => `${k} ${n}`).join(", ")}.`,
    `- Micron: ${mu.length ? (mu.some((s) => c.rows.some((r) => r.storyId === s.id && r.linkKind === "primary" && r.move.large)) ? "the 2026-12-06 mobile NAND stories are in the list (details below)." : "the 2026-12-06 mobile NAND stories are NOT in the list (details below).") : "no 2026-12-06 MU mobile NAND story found among low/mid labels."}`,
    "",
    "### Micron, 2026-12-06 (mobile NAND)",
    "",
    ...muLines,
    "",
    "### Per reaction day",
    "",
    "Primary companies: distinct primaries with a listed story that day; no high: of the companies behind that day's listed stories, those with no story labeled high about them that day.",
    "",
    "| Reaction day | Low/mid stories | Low | Mid | Stories in the list | Through the primary | Primary companies | Linked rows | Linked companies | Companies with no high that day |",
    "|---|---|---|---|---|---|---|---|---|---|",
    ...perDay.map((x) => `| ${x.d} | ${x.stories} | ${x.low} | ${x.mid} | ${x.listed} | ${x.prim} | ${x.primEvents} | ${x.linkedRows} | ${x.linkedEvents} | ${x.noHighEvents} |`),
    "",
    "### By label, event type and source",
    "",
    "Stories in the list (primary or linked), of them those whose primary moved, and the primary hit rate among low/mid stories whose primary could be measured (the base rate under no information is about 5%).",
    "",
    ...table("Label", (s) => s.impact),
    "",
    ...table("Event type", (s) => s.eventType, 25),
    "",
    ...table("Source", (s) => s.source, 15),
    "",
    "Stories with no high about their company that day, primary moved over measurable, by label and market cap (company-industry.json):",
    "",
    "| Market cap | Low | Mid |",
    "|---|---|---|",
    ...capLines,
    "",
    "## Candidate promotion rules (not implemented)",
    "",
    `Each rule raises the low and mid stories it matches to high; nothing else changes. Measured over the same ${days.length} reaction days against the list above (primary or linked moves). Stories: promoted per day; hits, the promoted stories in the list; precision, hits over the promoted stories that could be measured; recall, hits over the ${missedStories.size} listed stories; extra, promoted stories per day not in the list. Company-days (primary and reaction session, the unit the impact rule keeps one high for): promoted per day, precision and recall against the ${listEvents.size} listed company-days; new, promoted company-days per day with no high story that day; missed caught, how many of the ${missedEvents.size} company-days with no high story the rule reaches. All rules use only what was known at the story's time; market caps are company-industry.json (Yahoo, 2026-12-06), as the impact rule reads them. For scale: all low and mid stories cover ${(evaluableEvents.size / Math.max(1, days.length)).toFixed(0)} measurable company-days a day, ${pct(evaluableEvents.size ? [...evaluableEvents].filter((k) => listEvents.has(k)).length / evaluableEvents.size : null)} of them in the list.`,
    "",
    "| Rule | Promotes | Stories per day | Hits | Precision | Recall | Extra stories per day | Company-days per day | Precision (days) | Recall (days) | New company-days per day | Missed company-days caught |",
    "|---|---|---|---|---|---|---|---|---|---|---|---|",
    ...ruleLines,
    "",
    "Reading: A and B are precise, but most of what they catch the classifier already flagged with another story labeled high that day (their \"missed company-days caught\" are few); they would mainly fix the label of repeat stories. Moves the classifier missed outright are spread thin (the table by label and market cap above): for low labels on larger companies the hit rate is close to the 5% expected by chance, and it is highest for mid labels on micro caps, which is what C targets. C reaches more real misses, but it promotes more company-days a day than the impact rule's whole target of 5 to 15 highs.",
    "",
    "## Method",
    "",
    `- Stories: each story's newest classification with status ok or prefiltered, impact low or mid, measured from ${c.from.slice(0, 10)}. Primary: the label's affected company with role primary, else the story's primary ticker.`,
    `- Story time: ${c.hasView ? "public.news_story_times (the stored times with the recorded corrections)." : "public.news_story_times is not in the database yet, so Finnhub's Benzinga times (stored 4 hours early) get the view's correction here: 4 hours on the publish time, and on the event time when it is the publish time; the measure time is the earlier of the two. A row ingested less than 4 hours after its stored time is taken as already corrected."} Corrected times are marked * in the list.`,
    "- Reaction session: the first NYSE session whose close comes after the story time (impact-rule.ts reactionDayOf, the same as the impact rule).",
    "- AR: the stock's close over the previous session's close minus the same for its SPDR sector ETF (the claim scorer's map: SIC to sector, src/news/pipeline.ts sectorOf, then study/earnings-events.ts SECTOR_ETF; SPY when the sector is unknown). Unadjusted prices_daily closes.",
    `- Large: |AR| strictly above the ${PERCENTILE * 100}th percentile of the stock's own daily |AR| over the ${TRAILING_SESSIONS} NYSE sessions before the reaction session (all closed before the story), at least ${MIN_HISTORY} usable sessions; otherwise insufficient history and the row is skipped. Percentile: linear interpolation between order statistics (type 7). Sigma: AR over the sample standard deviation of the same trailing ARs.`,
    `- Linked: the affected companies of the story's Process analysis and its claims, and the primary's filing-graph neighbours (graph_edges, both directions; a counterparty's supplier edge reads as customer from the other side) for stories with a Process analysis. ${linkedStories} low/mid stories had a Process analysis; ${c.processedLate} of them finished after the reaction session's close and give no linked stocks (point in time).`,
    `- Measurability: primary rows ${fmtStatus(sP)}; linked rows ${fmtStatus(sL)}.`,
    "",
    "### Choices made on ambiguity (the conservative option)",
    "",
    "- A Process analysis counts for linked stocks only when it finished before the reaction session's close; later analyses are left out even though their company lists come from the story's text and the graph.",
    "- Graph edges count only when updated before the story (all were: the graph was last updated 2026-10-25) and valid from before the story's date.",
    "- A split of the stock or its ETF on a session removes that session from the history; a split on the reaction session skips the row. Missing closes are not filled.",
    "- Strictly above the percentile; ties do not count. No minimum absolute size is added.",
    "- Every low or mid story is listed on its own, so one company-day with several stories shows several rows (the per-day table also counts distinct companies).",
    "- The classifier's own affected companies other than the primary are not linked stocks here (only Process, claims and the graph, as specified).",
    "- Market caps for the rules are a 2026-12-06 snapshot, not a value as of each story; with the window this short that is close to point in time.",
    "",
    `## The list: primary moves (${largePrimary.length} rows, ${missedPrimaryStories.size} stories)`,
    "",
    ...LIST_HEAD,
    ...[...largePrimary].sort(order).map(listRow),
    "",
    `## The list: linked moves (${largeLinked.length} rows, ${new Set(largeLinked.map((r) => r.storyId)).size} stories)`,
    "",
    ...LIST_HEAD,
    ...[...largeLinked].sort(order).map(listRow),
    "",
  ];
  return lines.join("\n");
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
