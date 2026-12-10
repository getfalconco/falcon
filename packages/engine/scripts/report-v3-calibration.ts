/**
 * Two sections of research/scoring/report.md (news-score-report.ts), read
 * only, no model call:
 *
 *   directionsSection  how the stored claims and hypotheses would come out
 *                      under claims-v3 (apps/web/lib/news/process/claims.ts):
 *                      each row's stored past-events record and the primary's
 *                      stored direction, run through ruleDirection. Rows are
 *                      never rewritten. Stored rows carry no "stated in the
 *                      story" flag (it is new in process-v1.3), so none
 *                      counts as stated; the evidence quotes found in the
 *                      sources give an upper bound on how many could.
 *   impactSection      the classifier's impact against the primary's realized
 *                      reaction-day abnormal return, and the impact rule
 *                      (packages/engine/src/news/impact-rule.ts) replayed
 *                      over the same stories: high stories per trading day
 *                      before and after.
 *
 * Reaction-day abnormal return: the primary's close on the first NYSE
 * session whose close comes after the story's measure time over the close
 * of the session before, minus the same for its SPDR sector ETF (SPY when
 * the sector is unknown), prices_daily for both (unadjusted; a split of the
 * stock that day leaves the story out). z: that return over the standard
 * deviation of the 60 daily abnormal returns before it (40 needed).
 */

import fs from "node:fs";
import path from "node:path";
import type pg from "pg";
import { ENGINE_ROOT } from "../src/http.ts";
import { addDays, nyseSessions } from "../src/study/abnormal.ts";
import { etfFor } from "../src/news/measure.ts";
import { sectorOf } from "../src/news/pipeline.ts";
import { wilsonLower } from "../src/news/link-learning.ts";
import { HIGH_EVENT_TYPES, HIGH_MACRO_RELEASES, HIGH_MIN_CAP_USD_BN, IMPACT_RULE_VERSION, RULED_PROMPT_VERSION, applyImpactRule, scheduledMacroHighs, type ImpactRuleReason, type RuledStory } from "../src/news/impact-rule.ts";
import type { Impact } from "../src/news/classify.ts";
import { CLAIM_RULE_VERSION, ruleDirection } from "../../../apps/web/lib/news/process/claims.ts";
import { mentionAt, nameAliases } from "../../../apps/web/lib/news/relevance.ts";
import type { AffectedCompany } from "../../../apps/web/lib/news/process/types.ts";

const pct = (x: number | null | undefined, d = 0) => (x === null || x === undefined || !Number.isFinite(x) ? "n/a" : `${(x * 100).toFixed(d)}%`);
const dotted = (t: string) => t.trim().toUpperCase().replace(/-/g, ".");

// ---------------------------------------------------------------- item 2: directions under claims-v3

type DirRow = { id: string; ticker: string; kind: string; link: string; role: string; direction: string; created_at: Date; affected: AffectedCompany[] | null };
export type DirectionCounts = { rows: number; unchanged: number; flip: number; unclear: number; claimsV3: number; claimsBefore: number; unclearWithQuote: number };
type Outcome = "unchanged" | "flip" | "unclear";

/** The claims-v3 outcome of one stored row: its direction kept, flipped or unclear, and whether it would be a claim; `quote`: its evidence quote is in the source and names it. Pure. */
export function v3Outcome(row: { ticker: string; link: string; direction: string }, affected: readonly AffectedCompany[]): { outcome: Outcome; claim: boolean; quote: boolean } {
  if (row.link === "primary") return { outcome: "unchanged", claim: false, quote: false };
  const a = affected.find((x) => dotted(x.ticker) === dotted(row.ticker));
  const p = affected.find((x) => x.link === "primary");
  if (!a) return { outcome: "unclear", claim: false, quote: false };
  // Stored rows predate the "stated" flag: none counts as stated.
  const r = ruleDirection({ ...a, stated: false, modelDirection: undefined, direction: a.modelDirection ?? a.direction }, p ? (p.modelDirection ?? p.direction) : null);
  // An upper bound on "stated in the story": the quote is in the source and names the company (whether it states the effect is not checked).
  const quote = !!a.evidence?.found && mentionAt(a.evidence.quote, dotted(a.ticker), nameAliases(a.name ?? "")) >= 0;
  if (r.direction !== "positive" && r.direction !== "negative") return { outcome: "unclear", claim: false, quote };
  return { outcome: r.direction === row.direction ? "unchanged" : "flip", claim: r.basis === "record", quote };
}

export async function directionsSection(pool: pg.Pool, snapshotAt: string): Promise<{ lines: string[]; first: DirectionCounts; all: DirectionCounts }> {
  const { rows } = await pool.query<DirRow>(`
    select c.id::text as id, c.ticker, c.kind, c.link, c.role, c.direction, c.created_at, n.result->'affected' as affected
      from public.news_claims c join public.news_processing n on n.id = c.processing_id order by c.id`);
  const zero = (): DirectionCounts => ({ rows: 0, unchanged: 0, flip: 0, unclear: 0, claimsV3: 0, claimsBefore: 0, unclearWithQuote: 0 });
  const byRole = new Map<string, DirectionCounts>();
  const all = zero();
  const first = zero();
  const add = (c: DirectionCounts, o: ReturnType<typeof v3Outcome>, wasClaim: boolean) => {
    c.rows++;
    c[o.outcome]++;
    if (o.claim) c.claimsV3++;
    if (wasClaim) c.claimsBefore++;
    if (o.outcome === "unclear" && o.quote) c.unclearWithQuote++;
  };
  for (const r of rows) {
    const o = v3Outcome(r, Array.isArray(r.affected) ? r.affected : []);
    const role = r.role;
    if (r.created_at.toISOString() <= snapshotAt) {
      add(first, o, r.kind === "claim");
      add(byRole.get(role) ?? byRole.set(role, zero()).get(role)!, o, r.kind === "claim");
    }
    add(all, o, r.kind === "claim");
  }
  const ORDER = ["primary", "supplier", "customer", "competitor", "partner", "peer", "other"];
  const line = (label: string, c: DirectionCounts) => `| ${label} | ${c.rows} | ${c.unchanged} | ${c.flip} | ${c.unclear} | ${c.unclearWithQuote} | ${c.claimsBefore} | ${c.claimsV3} |`;
  const lines = [
    `## Directions under ${CLAIM_RULE_VERSION}`,
    "",
    `The ${first.rows} directions stored up to ${snapshotAt.slice(0, 16).replace("T", " ")} UTC (the set the previous report counted), read again under ${CLAIM_RULE_VERSION} without rewriting any row: each row's stored past-events record (point in time: the primary's events before that processing) and the primary's stored direction, run through the new rule. Unchanged: the same direction; flip: the opposite one; unclear: no direction under ${CLAIM_RULE_VERSION} (no claim, no hypothesis). The primary company keeps its own direction. Stored rows have no "stated in the story" flag, so none counts as stated here; "unclear, quote found" is the upper bound on how many a stated effect could keep (an evidence quote found in the source names the company; whether it states the effect is not checked).`,
    "",
    "| Role | Directions | Unchanged | Flip | Unclear | Unclear, quote found | Claims (stored) | Claims under v3 |",
    "|---|---|---|---|---|---|---|---|",
    ...[...byRole].sort((a, b) => (ORDER.indexOf(a[0]) + 99 * Number(!ORDER.includes(a[0]))) - (ORDER.indexOf(b[0]) + 99 * Number(!ORDER.includes(b[0])))).map(([role, c]) => line(role, c)),
    line("**All**", first),
    "",
    `All ${all.rows} rows stored by now (${all.rows - first.rows} more since then): ${all.unchanged} unchanged, ${all.flip} flip, ${all.unclear} unclear; ${all.claimsV3} would be claims (${all.claimsBefore} stored as claims).`,
    "",
  ];
  return { lines, first, all };
}

// ---------------------------------------------------------------- item 3: impact against realized moves

type StoryRow = { id: string; source: string; primary_ticker: string | null; measure_at: Date; impact: Impact; event_type: string | null; confidence: string | null; affected: { ticker?: string; role?: string }[] | null; prompt_version: string };
type Obs = { id: string; primary: string | null; at: string; day: string | null; before: Impact; after: Impact; reason: ImpactRuleReason | null; ar: number | null; z: number | null };

export type ImpactSummary = { days: string[]; beforeMean: number; afterMean: number; afterMin: number; afterMax: number; beforeHighPrecision: number | null; afterHighPrecision: number | null };

export async function impactSection(pool: pg.Pool, opts: { from: string; lastDays: number }): Promise<{ lines: string[]; summary: ImpactSummary }> {
  const { rows } = await pool.query<StoryRow>(
    `select s.id, s.source, s.primary_ticker, s.measure_at, c.impact, c.event_type, c.confidence, c.affected, c.prompt_version
       from public.news_stories s
       join lateral (select * from public.news_classifications c where c.story_id = s.id and c.status in ('ok', 'prefiltered') order by c.created_at desc, c.id desc limit 1) c on true
      where s.measure_at >= $1::timestamptz and c.impact is not null`,
    [opts.from],
  );
  const caps = new Map(
    Object.entries((JSON.parse(fs.readFileSync(path.join(ENGINE_ROOT, "data", "company-industry.json"), "utf8")) as { companies: Record<string, [number, number | null]> }).companies).map(([t, v]) => [dotted(t), v[1]]),
  );
  const { rows: cal } = await pool.query<{ ticker: string; d: string }>(`select ticker, report_date::text as d from public.earnings_calendar`);
  const reports = new Map<string, string[]>();
  for (const r of cal) (reports.get(dotted(r.ticker)) ?? reports.set(dotted(r.ticker), []).get(dotted(r.ticker))!).push(r.d);

  const primaryOf = (r: StoryRow) => {
    const a = Array.isArray(r.affected) ? r.affected.find((x) => x?.role === "primary" && typeof x.ticker === "string") : null;
    const t = a?.ticker ?? r.primary_ticker;
    return t ? dotted(t) : null;
  };
  const ruled: RuledStory[] = rows.map((r) => {
    const p = primaryOf(r);
    return { id: r.id, measureAt: r.measure_at.toISOString(), impact: r.impact, eventType: r.event_type ?? "other", confidence: r.confidence, primary: p, marketCapUsdBn: p ? (caps.get(p) ?? null) : null, reportDates: p ? (reports.get(p) ?? []) : [] };
  });
  const after = applyImpactRule(ruled);

  // Prices: the primaries and their ETFs, from 100 days before the first reaction day.
  const primaries = [...new Set(ruled.map((r) => r.primary).filter((p): p is string => !!p))];
  const etfOf = (t: string) => etfFor(sectorOf(t));
  const tickers = [...new Set([...primaries, ...primaries.map(etfOf)])];
  const days = [...new Set([...after.values()].map((x) => x.reactionDay).filter((d): d is string => !!d))].sort();
  const firstDay = days[0] ?? opts.from.slice(0, 10);
  const lastDay = days[days.length - 1] ?? firstDay;
  const { rows: px } = await pool.query<{ ticker: string; d: string; close: number }>(`select ticker, date::text as d, close from public.prices_daily where date >= $1::date and ticker = any($2::text[])`, [addDays(firstDay, -110), tickers]);
  const close = new Map<string, Map<string, number>>();
  for (const p of px) (close.get(p.ticker) ?? close.set(p.ticker, new Map()).get(p.ticker)!).set(p.d, Number(p.close));
  const { rows: sp } = await pool.query<{ ticker: string; d: string }>(`select ticker, date::text as d from public.prices_splits where date >= $1::date`, [firstDay]);
  const splitDays = new Set(sp.map((s) => `${s.ticker}|${s.d}`));
  const sessions = nyseSessions(addDays(firstDay, -110), addDays(lastDay, 3));
  const index = new Map(sessions.map((d, i) => [d, i]));
  const abn = (t: string, i: number): number | null => {
    const s = close.get(t);
    const e = close.get(etfOf(t));
    const a = sessions[i - 1];
    const b = sessions[i];
    if (!s || !e || !a || !b) return null;
    const [sa, sb, ea, eb] = [s.get(a), s.get(b), e.get(a), e.get(b)];
    return sa && sb && ea && eb ? sb / sa - eb / ea : null;
  };
  const sigma = (t: string, i: number): number | null => {
    const xs: number[] = [];
    for (let k = i - 60; k < i; k++) {
      const v = k >= 1 ? abn(t, k) : null;
      if (v !== null) xs.push(v);
    }
    if (xs.length < 40) return null;
    const m = xs.reduce((x, y) => x + y, 0) / xs.length;
    return Math.sqrt(xs.reduce((x, y) => x + (y - m) ** 2, 0) / (xs.length - 1));
  };
  const obs: Obs[] = ruled.map((r) => {
    const a = after.get(r.id)!;
    let ar: number | null = null;
    let z: number | null = null;
    const i = a.reactionDay ? index.get(a.reactionDay) : undefined;
    if (r.primary && i !== undefined && !splitDays.has(`${r.primary}|${a.reactionDay}`)) {
      ar = abn(r.primary, i);
      const sd = ar === null ? null : sigma(r.primary, i);
      z = ar !== null && sd ? Math.abs(ar) / sd : null;
    }
    return { id: r.id, primary: r.primary, at: r.measureAt, day: a.reactionDay, before: r.impact, after: a.impact, reason: a.reason, ar, z };
  });

  // Events: one per primary and reaction day, labeled with its highest label (before, after).
  const RANK: Record<Impact, number> = { high: 3, mid: 2, low: 1, none: 0 };
  const events = new Map<string, { before: Impact; after: Impact; ar: number | null; z: number | null; day: string }>();
  for (const o of obs) {
    if (!o.primary || !o.day) continue;
    const k = `${o.primary}|${o.day}`;
    const e = events.get(k);
    if (!e) events.set(k, { before: o.before, after: o.after, ar: o.ar, z: o.z, day: o.day });
    else {
      if (RANK[o.before] > RANK[e.before]) e.before = o.before;
      if (RANK[o.after] > RANK[e.after]) e.after = o.after;
    }
  }
  const ev = [...events.values()];
  const median = (xs: number[]) => {
    if (!xs.length) return null;
    const s = [...xs].sort((a, b) => a - b);
    return s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2;
  };
  const moveLine = (label: string, list: typeof ev) => {
    const priced = list.filter((e) => e.ar !== null);
    const a = priced.map((e) => Math.abs(e.ar!));
    const zs = priced.filter((e) => e.z !== null);
    const k5 = a.filter((x) => x >= 0.05).length;
    return `| ${label} | ${list.length} | ${priced.length} | ${pct(median(a), 1)} | ${pct(priced.length ? k5 / priced.length : null)} (low ${pct(wilsonLower(k5, priced.length))}) | ${pct(priced.length ? a.filter((x) => x >= 0.1).length / priced.length : null)} | ${pct(zs.length ? zs.filter((e) => e.z! >= 3).length / zs.length : null)} |`;
  };
  const IMPACTS: Impact[] = ["high", "mid", "low", "none"];

  const recent = days.slice(-opts.lastDays);
  // v2: the scheduled macro releases (calendar_events), one high entry each on its reaction day.
  const { rows: mac } = await pool.query<{ id: string; release: string; title: string; at: Date | null }>(
    `select id, details->>'release' as release, title, starts_at as at from public.calendar_events where type = 'macro' and event_date between $1::date and $2::date`,
    [addDays(firstDay, -4), lastDay],
  );
  const macro = scheduledMacroHighs(mac.map((m) => ({ id: m.id, release: m.release ?? "", title: m.title, at: m.at ? m.at.toISOString() : null })));
  const macroOn = (d: string) => macro.filter((m) => m.reactionDay === d);
  // Sensitivity: Benzinga's stored times run about 4 hours early (see the note under the table); the same replay with them moved 4 hours later.
  const shifted = applyImpactRule(ruled.map((r, i) => (rows[i]!.source === "Benzinga" ? { ...r, measureAt: new Date(Date.parse(r.measureAt) + 4 * 3_600_000).toISOString() } : r)));
  const shiftedOn = (d: string) => [...shifted.values()].filter((v) => v.reactionDay === d && v.impact === "high").length;
  const count = (day: string, f: (o: Obs) => boolean) => obs.filter((o) => o.day === day && f(o)).length;
  const perDay = recent.map((d) => {
    const priced = ev.filter((e) => e.day === d && e.ar !== null);
    return {
      d,
      stories: count(d, () => true),
      hb: count(d, (o) => o.before === "high"),
      hbp: new Set(obs.filter((o) => o.day === d && o.before === "high" && o.primary).map((o) => o.primary)).size,
      ha: count(d, (o) => o.after === "high"),
      mac: macroOn(d).map((m) => m.release.toUpperCase()),
      sh: shiftedOn(d) + macroOn(d).length,
      mb: count(d, (o) => o.before === "mid"),
      ma: count(d, (o) => o.after === "mid"),
      movers: priced.length ? priced.filter((e) => Math.abs(e.ar!) >= 0.1 || (e.z ?? 0) >= 4).length : null,
    };
  });
  const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
  const full = perDay.filter((x) => x.stories > 0);
  const reasons = new Map<string, number>();
  for (const o of obs) if (o.before === "high" && o.after !== "high") reasons.set(o.reason ?? "?", (reasons.get(o.reason ?? "?") ?? 0) + 1);
  const precision = (list: typeof ev) => {
    const p = list.filter((e) => e.ar !== null);
    return p.length ? p.filter((e) => Math.abs(e.ar!) >= 0.05).length / p.length : null;
  };
  const summary: ImpactSummary = {
    days: recent,
    beforeMean: mean(full.map((x) => x.hb)),
    afterMean: mean(full.map((x) => x.ha + x.mac.length)),
    afterMin: full.length ? Math.min(...full.map((x) => x.ha + x.mac.length)) : 0,
    afterMax: full.length ? Math.max(...full.map((x) => x.ha + x.mac.length)) : 0,
    beforeHighPrecision: precision(ev.filter((e) => e.before === "high")),
    afterHighPrecision: precision(ev.filter((e) => e.after === "high")),
  };
  // Sensitivity: the market cap threshold (the other conditions as they are).
  const capLines = [2, 5, 10, 20].map((cap) => {
    const alt = applyImpactRule(ruled, new Set(), cap);
    const per = recent.map((d) => [...alt.entries()].filter(([, v]) => v.reactionDay === d && v.impact === "high").length).filter((_, i) => perDay[i]!.stories > 0);
    const evAlt = new Map<string, { ar: number | null }>();
    for (const o of obs) {
      const v = alt.get(o.id)!;
      if (v.impact === "high" && o.primary && o.day) evAlt.set(`${o.primary}|${o.day}`, { ar: o.ar });
    }
    const p = [...evAlt.values()].filter((e) => e.ar !== null);
    const k = p.filter((e) => Math.abs(e.ar!) >= 0.05).length;
    return `| $${cap} billion${cap === HIGH_MIN_CAP_USD_BN ? " (the rule)" : ""} | ${mean(per).toFixed(1)} | ${per.length ? Math.min(...per) : 0} to ${per.length ? Math.max(...per) : 0} | ${p.length} | ${pct(p.length ? k / p.length : null)} (low ${pct(wilsonLower(k, p.length))}) |`;
  });
  const storiesFrom = rows.length ? rows.reduce((m, r) => (r.measure_at < m ? r.measure_at : m), rows[0]!.measure_at).toISOString().slice(0, 10) : "n/a";

  const lines = [
    "## Impact calibration",
    "",
    `Stories measured from ${opts.from.slice(0, 10)} (the store holds stories from ${storiesFrom}; news_items keeps 14 days), each with its newest label (status ok or prefiltered). Prices in prices_daily through ${[...close.values()].reduce((m, c) => [...c.keys()].reduce((x, y) => (y > x ? y : x), m), "")}. An event is one primary company on one reaction day, labeled with the highest label among its stories; "priced" events have the primary and its sector ETF in prices_daily (about 1,600 listed names, so most small caps are not priced).`,
    "",
    "#### The classifier's label against the realized reaction-day move",
    "",
    "| Label | Events | Priced | Median abs. abnormal | Share >= 5% | Share >= 10% | Share >= 3 sd |",
    "|---|---|---|---|---|---|---|",
    ...IMPACTS.map((i) => moveLine(i, ev.filter((e) => e.before === i))),
    "",
    `#### The impact rule (${IMPACT_RULE_VERSION}) replayed`,
    "",
    `A model "high" stays high only when it is the first story about its primary company that stays high for its reaction day, its event type is one of ${HIGH_EVENT_TYPES.join(", ")}, an earnings_result has a report date in earnings_calendar within 4 days up to the reaction day, the classifier's confidence is high and the market cap is at least $${HIGH_MIN_CAP_USD_BN} billion (company-industry.json); otherwise it becomes mid. Nothing else changes on stories. Since v2 the scheduled macro releases (${HIGH_MACRO_RELEASES.join(", ")}; calendar_events, the agencies' own schedules) are high entries of their own at their release time: Falcon stores company news only, so no story is the release itself. Replayed here over the stored labels in time order, as the live job would apply it; no model call.`,
    "",
    "| Reaction day | Stories | High before | (companies) | High stories after | Macro releases | High after (total) | Total, Benzinga +4 h | Mid before | Mid after | Priced movers (>= 10% or >= 4 sd) |",
    "|---|---|---|---|---|---|---|---|---|---|---|",
    ...perDay.map((x) => `| ${x.d} | ${x.stories} | ${x.hb} | ${x.hbp} | ${x.ha} | ${x.mac.join(", ") || "-"} | ${x.ha + x.mac.length} | ${x.sh} | ${x.mb} | ${x.ma} | ${x.movers ?? "n/a (no prices yet)"} |`),
    "",
    "Benzinga's times: Finnhub's Benzinga articles carry a publish time about 4 hours before the event (Broadcom's results, released after the 2026-12-09 close at 21:15 UTC, show at 17:15 UTC; 157 of 197 Benzinga results stories precede the company's own 8-K by more than 30 minutes, median 3.99 hours, while Yahoo's follow it; no Benzinga row was fetched sooner than 4.1 hours after its stored time, Yahoo's 0.2 hours). So an after-the-close report shows up as high on its report day too, before any price could react (Broadcom and Adobe on 2026-12-09). The \"Benzinga +4 h\" column replays the rule with those times moved 4 hours later; the stored times are not changed here.",
    "",
    `Mean per trading day with stories: ${summary.beforeMean.toFixed(1)} high before, ${summary.afterMean.toFixed(1)} after, macro releases included (from ${summary.afterMin} to ${summary.afterMax}). Highs lowered to mid, by the first reason: ${[...reasons].sort((a, b) => b[1] - a[1]).map(([r, n]) => `${r} ${n}`).join(", ") || "none"}.`,
    "",
    "Market cap threshold, everything else as in the rule:",
    "",
    "| Minimum market cap | High stories per day (mean) | Range | Priced high events | Share >= 5% |",
    "|---|---|---|---|---|",
    ...capLines,
    "",
    "| After the rule | Events | Priced | Median abs. abnormal | Share >= 5% | Share >= 10% | Share >= 3 sd |",
    "|---|---|---|---|---|---|---|",
    ...IMPACTS.map((i) => moveLine(i, ev.filter((e) => e.after === i))),
    "",
    `The rule ships as prompt version ${RULED_PROMPT_VERSION} for new stories only, switched off until NEWS_IMPACT_RULE=${IMPACT_RULE_VERSION} is set and migration 20261216_news_impact_rule.sql is applied; stored labels stay as they are. No new model call is needed: it reuses the classifier's own labels (event type, confidence, primary) with data Falcon already stores.`,
    "",
  ];
  return { lines, summary };
}
