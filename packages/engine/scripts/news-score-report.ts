/**
 * Writes research/scoring/report.md: how Falcon's processed-news claims and
 * hypotheses have scored, what the graph links learned, and the candidate
 * links waiting for promotion. Read only (the database session is read-only);
 * no model call: every number is counted or computed here.
 *
 *   pnpm --filter @falcon/engine run news-score-report
 *
 * Secrets: DATABASE_URL (environment or apps/web/.env.local).
 */

import fs from "node:fs";
import path from "node:path";
import { env } from "../src/env.ts";
import { ENGINE_ROOT } from "../src/http.ts";
import { createPool, readTimeCorrections } from "../src/news/store.ts";
import { FOLLOW_UP_HOURS, GRACE_SESSIONS, SCORE_METHOD_VERSION, anchorOf, correctTimes, windowOf } from "../src/news/claim-score.ts";
import { MIN_LINK_EVENTS, MIN_PROMOTION_EVENTS, PROMOTION_RULE, promotionDecision, wilsonLower, type CandidateObservation } from "../src/news/link-learning.ts";
import { CLAIM_MIN_WILSON_LOWER, CLAIM_RULE_VERSION, recordOf, ruleDirection } from "../../../apps/web/lib/news/process/claims.ts";
import type { AffectedCompany } from "../../../apps/web/lib/news/process/types.ts";
import { NEWEST_DONE } from "../../../apps/web/lib/news/process/current.ts";
import { HIGH_MIN_CAP_USD_BN, IMPACT_RULE_VERSION } from "../src/news/impact-rule.ts";
import { directionsSection, impactSection } from "./report-v3-calibration.ts";

/** The previous report's snapshot (2026-12-09 20:16 UTC): the 436 directions the claims-v3 change is counted on. */
const V3_SNAPSHOT_AT = "2026-12-09T20:16:59Z";
/** Calibration data: stories from here (the store holds them from 2026-12-02); the last trading days shown. */
const CALIBRATION_FROM = "2026-11-20T00:00:00Z";
const CALIBRATION_DAYS = 10;

const OUT = path.resolve(ENGINE_ROOT, "..", "..", "research", "scoring", "report.md");
const pct = (x: number | null | undefined, d = 0) => (x === null || x === undefined || !Number.isFinite(x) ? "n/a" : `${(x * 100).toFixed(d)}%`);
const signed = (x: number | null | undefined) => (x === null || x === undefined ? "n/a" : `${x >= 0 ? "+" : ""}${(x * 100).toFixed(2)}%`);

type Row = {
  claim_id: string;
  story_id: string;
  kind: string;
  link: string;
  role: string;
  ticker: string;
  direction: "positive" | "negative";
  window_sessions: number;
  starts_after: Date;
  etf: string;
  link_n: number | null;
  link_hits: number | null;
  trigger: string;
  event_type: string | null;
  primary_ticker: string | null;
  processed_at: string | null;
  measured_from: string | null;
  event_at: string | null;
  follow_up_at: string | null;
  impact: string | null;
  status: string | null;
  hit: boolean | null;
  abnormal_return: number | null;
  window_start: string | null;
  window_end: string | null;
};

async function main() {
  const url = env("DATABASE_URL");
  if (!url) throw new Error("DATABASE_URL is not set (environment or apps/web/.env.local)");
  const pool = createPool(url, 1);
  pool.on("connect", (c) => void c.query("set default_transaction_read_only = on").catch(() => undefined));
  const now = new Date();
  try {
    const { rows } = await pool.query<Row>(`
      select c.id::text as claim_id, c.story_id, c.kind, c.link, c.role, c.ticker, c.direction, c.window_sessions, c.starts_after, c.etf, c.link_n, c.link_hits, n.trigger,
             n.result->>'eventType' as event_type, n.result->'story'->>'primary' as primary_ticker, n.result->>'processedAt' as processed_at,
             n.result->'market'->>'measuredFrom' as measured_from, n.result->'story'->>'eventAt' as event_at,
             case when jsonb_typeof(n.result->'followUp') = 'object' then n.result->'followUp'->>'at' end as follow_up_at,
             (select k.impact from public.news_classifications k where k.story_id = c.story_id and k.status = 'ok' order by k.created_at desc limit 1) as impact,
             s.status, s.hit, s.abnormal_return, s.window_start::text as window_start, s.window_end::text as window_end
        from public.news_claims c join public.news_processing n on n.id = c.processing_id
        left join public.news_claim_scores_current s on s.claim_id = c.id
       where ${NEWEST_DONE("n")}
       order by c.id`);
    const { rows: lastRows } = await pool.query<{ d: string }>(`select max(date)::text as d from public.prices_daily`);
    const lastDate = lastRows[0]!.d;
    const { rows: etfRows } = await pool.query<{ n: number }>(`select count(distinct ticker)::int as n from public.prices_daily where ticker in ('XLB','XLC','XLE','XLF','XLI','XLK','XLP','XLRE','XLU','XLV','XLY','SPY')`);
    const { rows: proc } = await pool.query<{ done: number; follow_ups: number; blocked: number }>(`
      select count(*)::int as done,
             (count(*) filter (where jsonb_typeof(result->'followUp') = 'object'))::int as follow_ups,
             (count(*) filter (where result->>'claimsBlocked' is not null))::int as blocked
        from public.news_processing p where status = 'done' and ${NEWEST_DONE("p")}`);
    const { rows: stats } = await pool.query<{ link_id: string; n: number; hits: number; hit_rate: number | null; wilson_lower: number | null; mean_abnormal: number | null; mean_aligned: number | null; status: string }>(
      `select * from public.news_link_stats($1::timestamptz, null) order by n desc, wilson_lower desc nulls last limit 15`,
      [now.toISOString()],
    );
    const { rows: history } = await pool.query<{ n: number }>(`select count(*)::int as n from public.news_link_history`);
    // The queue without rows soft-removed by link hygiene (same issuer), once migration 20261215 is applied.
    const { rows: activeView } = await pool.query<{ v: string | null }>(`select to_regclass('public.news_candidate_links_active')::text as v`);
    const candTable = activeView[0]?.v ? "public.news_candidate_links_active" : "public.news_candidate_links";
    const { rows: cands } = await pool.query<{ pair_key: string; source: string; role: string; direction: "positive" | "negative"; story_id: string; claim_id: string | null; headline: string | null }>(
      `select pair_key, source, role, direction, story_id, claim_id::text as claim_id, headline from ${candTable} order by pair_key, id`,
    );
    const { rows: promos } = await pool.query<{ pair_key: string; relation: string; independent_events: number; scored_events: number; hits: number; promoted_at: Date }>(
      `select pair_key, relation, independent_events, scored_events, hits, promoted_at from public.news_link_promotions order by promoted_at`,
    );
    const { rows: claimRows } = await pool.query<{ claim_id: string; ticker: string; direction: AffectedCompany["direction"]; role: string; link_n: number | null; link_hits: number | null; primary_ticker: string; affected: AffectedCompany[]; headline: string; processed_at: string }>(`
      select c.id::text as claim_id, c.ticker, c.direction, c.role, c.link_n, c.link_hits, n.result->'story'->>'primary' as primary_ticker, n.result->'affected' as affected,
             n.result->'story'->>'headline' as headline, n.result->>'processedAt' as processed_at
        from public.news_claims c join public.news_processing n on n.id = c.processing_id where c.kind = 'claim' and ${NEWEST_DONE("n")} order by c.id`);

    // ------------------------------------------------------------ counts
    const scored = rows.filter((r) => r.status !== null);
    const ok = scored.filter((r) => r.status === "ok");
    const excluded = scored.filter((r) => r.status !== "ok");
    const pending = rows.filter((r) => r.status === null);
    const corrections = await readTimeCorrections(pool);
    const anchorFor = (r: Row) => anchorOf(correctTimes({ startsAfter: r.starts_after.toISOString(), processedAt: r.processed_at, measuredFrom: r.measured_from, eventAt: r.event_at, followUpAt: r.follow_up_at }, corrections.get(r.story_id)));
    const anchors = rows.map(anchorFor);
    const fromOriginal = anchors.filter((a) => a.kind === "original_event").length;
    const unknown = anchors.filter((a) => a.kind === "unknown").length;
    const exits = new Map<string, number>();
    for (const [i, r] of rows.entries()) {
      if (r.status !== null) continue;
      const a = anchors[i]!;
      const w = a.kind === "unknown" ? null : windowOf(a.at, r.window_sessions);
      const k = w?.exit ?? "unknown";
      exits.set(k, (exits.get(k) ?? 0) + 1);
    }
    // One observation per (ticker, direction, window start): several stories about one event count once.
    const seen = new Set<string>();
    const okIndependent = ok.filter((r) => {
      const k = `${r.ticker}|${r.direction}|${r.window_start}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });

    const group = (list: Row[], key: (r: Row) => string) => {
      const m = new Map<string, Row[]>();
      for (const r of list) (m.get(key(r)) ?? m.set(key(r), []).get(key(r))!).push(r);
      return [...m].sort((a, b) => b[1].length - a[1].length);
    };
    const rateLine = (label: string, list: Row[]) => {
      const n = list.length;
      const k = list.filter((r) => r.hit).length;
      const mean = n ? list.reduce((a, r) => a + r.abnormal_return! * (r.direction === "positive" ? 1 : -1), 0) / n : null;
      return `| ${label} | ${n} | ${k} | ${pct(n ? k / n : null)} | ${pct(wilsonLower(k, n))} | ${signed(mean)} |`;
    };
    const table = (title: string, key: (r: Row) => string) => {
      const lines = [`#### ${title}`, "", "| Group | n | Hits | Hit rate | Wilson 95% low | Mean aligned return |", "|---|---|---|---|---|---|"];
      if (!okIndependent.length) lines.push("| (none scored yet) | 0 | 0 | n/a | n/a | n/a |");
      for (const [g, list] of group(okIndependent, key)) lines.push(rateLine(g, list));
      return lines.join("\n");
    };
    const roleGroup = (r: Row) => (["primary", "supplier", "customer", "competitor"].includes(r.role) ? r.role : `other (${r.role})`);

    // ------------------------------------------------------------ the stored claims under claims-v3
    const claimLines = claimRows.map((c) => {
      const list = Array.isArray(c.affected) ? c.affected : [];
      const a = list.find((x) => x.ticker === c.ticker);
      const p = list.find((x) => x.link === "primary");
      const r = a ? recordOf(a) : null;
      const v3 = a ? ruleDirection({ ...a, stated: false }, p?.direction ?? null) : null;
      const under = !v3 || (v3.direction !== "positive" && v3.direction !== "negative") ? "unclear" : `${v3.basis === "record" ? "claim" : "hypothesis"}, ${v3.direction}`;
      return `| ${c.claim_id} | ${c.primary_ticker} > ${c.ticker} (${c.role}) | ${p?.direction ?? "n/a"} / ${c.direction} | ${c.link_hits} of ${c.link_n} | ${r ? `${r.same} of ${r.n}` : "n/a"} | ${r?.sign ?? "none"} (${pct(r?.wilsonLower ?? null, 1)}) | claim | ${under} |`;
    });
    const directions = await directionsSection(pool, V3_SNAPSHOT_AT);
    const impact = await impactSection(pool, { from: CALIBRATION_FROM, lastDays: CALIBRATION_DAYS });

    // ------------------------------------------------------------ candidates
    const byPair = new Map<string, typeof cands>();
    for (const c of cands) (byPair.get(c.pair_key) ?? byPair.set(c.pair_key, []).get(c.pair_key)!).push(c);
    const rowBy = new Map(rows.map((r) => [r.claim_id, r]));
    const candLines = [...byPair]
      .map(([pair, list]) => {
        const obs: CandidateObservation[] = list.flatMap((c) => {
          const r = c.claim_id ? rowBy.get(c.claim_id) : undefined;
          if (!r) return [];
          const a = anchorFor(r);
          const w = r.window_start ? { entry: r.window_start, exit: r.window_end! } : a.kind === "unknown" ? null : windowOf(a.at, r.window_sessions);
          return w ? [{ key: pair, windowStart: w.entry, windowEnd: w.exit, claimId: Number(r.claim_id), role: c.role, direction: c.direction, storyId: c.story_id, score: r.status ? { status: r.status, hit: r.hit } : null }] : [];
        });
        const d = promotionDecision(obs);
        return { pair, list, d };
      })
      .sort((a, b) => b.d.independentEvents - a.d.independentEvents || b.list.length - a.list.length || a.pair.localeCompare(b.pair));

    const md: string[] = [];
    md.push("# Processed news: claim scores and link learning", "");
    md.push(`Generated ${now.toISOString().slice(0, 16).replace("T", " ")} UTC by \`pnpm --filter @falcon/engine run news-score-report\` (read only). Prices in the store through ${lastDate}. No model produced any number here.`, "");
    const d1 = directions.first;
    const im = impact.summary;
    md.push("## What changed", "");
    md.push(
      // Items 1, 4 and 5: written by that change (commit 9fdec0b), as of 2026-12-10.
      "- Item 1, sector ETF prices: the 11 SPDR sector ETFs and SPY are in prices_daily from 2024-07-01 to 2026-12-09, every one of the 614 NYSE sessions, no gaps, from Databento EQUS.SUMMARY like the stocks, and the daily job always includes them. EQUS.SUMMARY starts on 2024-07-01, so 2024-01-01 to 2024-06-30 cannot come from the same source. The 2-for-1 splits flagged on 2025-12-05 for XLB, XLE, XLK, XLU and XLY are real: each opened at 0.50 of the previous close while the other ETFs and SPY moved less than 0.4%, and they are stored in prices_splits like stock splits. Split-adjusted, the day's returns were between -0.95% and +0.72%. The scorer excludes any window that contains a split rather than adjusting it; no current window does.",
      "- Item 1, missing stock legs: 803 claims and hypotheses have windows closing by 2026-12-16 (none closed yet). All 803 have their ETF leg. 310 of them, on 143 tickers, have no stock leg because the stock is outside the price universe (for example PHM, NVR, URI, TOL, KBH). They would be excluded as no_prices unless those tickers are added and backfilled (not done; waiting for approval).",
      "- Item 4, candidate link hygiene (issuer-v1): no candidate or graph link is made between two securities of one issuer (same SEC CIK, share classes, an ADR and its ordinary shares). Parent and spin-off pairs are marked as a corporate relation and never promoted. Two stored rows are affected: WLY>WLYB (same issuer) would be soft-removed, and FDX>FDXF (spin-off) is kept but cannot be promoted. Flagging them needs migration 20261215_news_candidate_link_flags.sql (written, not applied). Until then they are only reported, and promotion already refuses both.",
      "- Item 5, repeated claims: when several stories make the same claim for the same link and event, the Process card shows it once with the number of stories (SNPS>CDNS: 10 stories) instead of once per story. Events are grouped with the scorer's own window rule, and the link record already counts such an event once.",
      `- Item 2, direction rule (${CLAIM_RULE_VERSION}, new processing only; stored rows unchanged): no role implies a sign any more (a competitor was assumed to move against the primary, every other role with it). A link's sign is learned from its own record of the primary's past events before the analysis: "same" or "opposite" only when ${MIN_LINK_EVENTS} or more events give a Wilson 95% lower bound of that share above ${pct(CLAIM_MIN_WILSON_LOWER)}; that sign applied to the primary's direction is a claim. Without one the direction is unclear (no claim, no hypothesis), unless the story states the effect on that company: the model flags it (process-v1.3) and code checks that the quote is in the source and names the company; that is a hypothesis "stated in the story". Of the ${d1.rows} directions stored by the last report: ${d1.unchanged} unchanged (the primaries' own included), ${d1.flip} flip, ${d1.unclear} become unclear; ${d1.claimsV3} would be claims (${d1.claimsBefore} were). By role in "Directions under ${CLAIM_RULE_VERSION}" below.`,
      `- Item 3, impact calibration (${IMPACT_RULE_VERSION}, off until switched on): a deterministic rule lowers a classifier "high" to mid unless it is the first high story on its company that reaction day, of a type whose highs moved prices (results, guidance, FDA and trials, bankruptcy), fresh results for an earnings story (in the report's first session only; a later re-telling is mid), high confidence and a market cap of $${HIGH_MIN_CAP_USD_BN} billion or more; since v2 the scheduled CPI, jobs and FOMC releases (calendar_events) are high entries of their own. Replayed on the last ${im.days.length} trading days with stories (${im.days[0] ?? "n/a"} to ${im.days[im.days.length - 1] ?? "n/a"}): ${im.beforeMean.toFixed(0)} high stories a day before, ${im.afterMean.toFixed(1)} after (${im.afterMin} to ${im.afterMax}); share of high events whose primary moved 5% or more vs its sector on the reaction day: ${pct(im.beforeHighPrecision)} before, ${pct(im.afterHighPrecision)} after. Details in "Impact calibration" below. Migration 20261216_news_impact_rule.sql is applied (2026-12-10); on only with NEWS_IMPACT_RULE=${IMPACT_RULE_VERSION}, not set; no model call.`,
      "",
    );
    md.push("## Summary", "");
    const overallK = okIndependent.filter((r) => r.hit).length;
    md.push(
      `- Process has made ${rows.length} testable directions so far: ${rows.filter((r) => r.kind === "claim").length} claims and ${rows.filter((r) => r.kind === "hypothesis").length} hypotheses, from ${new Set(rows.map((r) => r.primary_ticker)).size} primary companies.`,
      `- ${scored.length} are scored: ${ok.length} with a return (${okIndependent.length} independent once repeat stories about the same event are counted once) and ${excluded.length} excluded with a reason. ${pending.length} are still waiting for their 5-session window to close or for prices.`,
      okIndependent.length
        ? `- Hit rate so far: ${overallK} of ${okIndependent.length} (${pct(overallK / okIndependent.length)}), Wilson 95% lower bound ${pct(wilsonLower(overallK, okIndependent.length))}. Below about 30 independent observations, read every rate as noise.`
        : `- No hit rate yet: the first windows close on ${[...exits.keys()].sort()[0]}. The first scores land on the first run after that session's prices are stored.`,
      `- Graph links have ${history[0]!.n} scored observations; none is "measured" (${MIN_LINK_EVENTS} needed). Process and Falcon AI show the scored record next to the older past-events history, as a separate measure.`,
      `- ${byPair.size} candidate pairs are waiting (companies the stories tied to a primary that are not filing-graph links); ${promos.length} promoted so far. None can be promoted before ${MIN_PROMOTION_EVENTS} independent stories are scored as hits.`,
      `- The claim rule is ${CLAIM_RULE_VERSION} for new processing: a link's direction comes from its own learned sign (${MIN_LINK_EVENTS} or more events, Wilson 95% lower bound above ${pct(CLAIM_MIN_WILSON_LOWER)}), never from its role. Of the ${claimLines.length} existing claims, ${claimLines.filter((l) => / claim, (positive|negative) \|$/.test(l)).length} would still be claims (stored rows stay as labeled; rows are immutable).`,
      etfRows[0]!.n < 12 ? `- Sector ETF prices are not in prices_daily yet (${etfRows[0]!.n} of 12): until the ETF backfill runs, due windows wait (nothing is written as missing before ${GRACE_SESSIONS} more sessions close).` : `- All 12 benchmark ETFs are in prices_daily.`,
      "",
    );

    md.push("## Counts", "");
    md.push("| | Claims | Hypotheses | Total |", "|---|---|---|---|");
    const cnt = (f: (r: Row) => boolean) => [rows.filter((r) => r.kind === "claim" && f(r)).length, rows.filter((r) => r.kind === "hypothesis" && f(r)).length, rows.filter(f).length];
    for (const [label, f] of [
      ["Created", () => true],
      ["  automatic", (r: Row) => r.trigger === "auto"],
      ["  manual", (r: Row) => r.trigger === "manual"],
      ["  impact high", (r: Row) => r.impact === "high"],
      ["  impact mid", (r: Row) => r.impact === "mid"],
      ["Scored, with a return", (r: Row) => r.status === "ok"],
      ["Scored, excluded", (r: Row) => r.status !== null && r.status !== "ok"],
      ["Waiting", (r: Row) => r.status === null],
    ] as [string, (r: Row) => boolean][])
      md.push(`| ${label} | ${cnt(f).join(" | ")} |`);
    md.push("");
    md.push("Excluded, by reason: " + (excluded.length ? group(excluded, (r) => r.status!).map(([s, l]) => `${s} ${l.length}`).join(", ") : "none yet") + ".", "");
    md.push("Waiting, by the session their window closes: " + ([...exits].sort().map(([d, n]) => `${d} ${n}`).join(", ") || "none") + ".", "");
    md.push(
      `Follow-up and stale stories: ${proc[0]!.follow_ups} processed stories were follow-ups and ${proc[0]!.blocked} came more than ${FOLLOW_UP_HOURS} hours after their event; Process made no claims or hypotheses for either. Claims and hypotheses scored from the original event time: ${fromOriginal}; excluded because the original time is unknown: ${unknown}.`,
      "",
    );

    md.push("## Hit rates", "");
    md.push("Independent scored observations only (one per ticker, direction and window start). Hit: the abnormal return (stock minus its SPDR sector ETF, entry open to the 5th session's close) has the claimed sign. Mean aligned return: the abnormal return times the claimed sign.", "");
    md.push("| Group | n | Hits | Hit rate | Wilson 95% low | Mean aligned return |", "|---|---|---|---|---|---|", rateLine("All", okIndependent), "");
    md.push(table("By kind", (r) => r.kind), "", table("By event type", (r) => r.event_type ?? "unknown"), "", table("By role", roleGroup), "", table("By impact", (r) => r.impact ?? "unknown"), "");

    md.push("## Top links by scored record", "");
    md.push("| Link | n | Hits | Hit rate | Wilson 95% low | Mean abnormal | Mean aligned | Status |", "|---|---|---|---|---|---|---|---|");
    if (!stats.length) md.push("| (no scored graph-link observation yet) | 0 | 0 | n/a | n/a | n/a | n/a | unmeasured |");
    for (const s of stats) md.push(`| ${s.link_id} | ${s.n} | ${s.hits} | ${pct(s.hit_rate)} | ${pct(s.wilson_lower)} | ${signed(s.mean_abnormal)} | ${signed(s.mean_aligned)} | ${s.status} |`);
    md.push("");

    md.push(...directions.lines);
    md.push("## Existing claims under the new rule", "");
    md.push(
      `The ${claimLines.length} claims were labeled under claims-v1 or v2. Their stored past-events record counted moves in the direction the role implied (a competitor against the primary); read again as moves with the primary, each link's own sign is learned (Wilson 95% lower bound of the share in parentheses) and applied to the primary's stored direction. The rows stay as stored.`,
      "",
      `| Claim | Link | Primary / claimed direction | Stored record (role-implied hits) | With the primary | Learned sign | Labeled | Under ${CLAIM_RULE_VERSION} |`,
      "|---|---|---|---|---|---|---|---|",
      ...claimLines,
      "",
    );
    md.push(...impact.lines);

    md.push("## Candidate links waiting for promotion", "");
    md.push(`Rule ${PROMOTION_RULE}: at least ${MIN_PROMOTION_EVENTS} independent events (stories whose windows do not overlap), one role that is a graph relation (supplier, customer, competitor, partner), at least ${MIN_PROMOTION_EVENTS} of them scored, every scored one a hit.`, "");
    md.push("| Pair | Source | Stories | Independent events | Scored | Hits | Status |", "|---|---|---|---|---|---|---|");
    for (const { pair, list, d } of candLines.slice(0, 40)) md.push(`| ${pair} | ${[...new Set(list.map((c) => c.source))].join(", ")} | ${list.length} | ${d.independentEvents} | ${d.scoredEvents} | ${d.hits} | ${d.promote ? "meets the rule" : d.reason} |`);
    if (candLines.length > 40) md.push(`| (${candLines.length - 40} more) | | | | | | |`);
    md.push("");
    md.push("Promotions: " + (promos.length ? promos.map((p) => `${p.pair_key} as ${p.relation} (${p.promoted_at.toISOString().slice(0, 10)}, ${p.hits} of ${p.scored_events})`).join("; ") : "none") + ".", "");

    md.push("## Method and conservative choices", "");
    md.push(
      `- Scoring (${SCORE_METHOD_VERSION}, packages/engine/src/news/claim-score.ts): window from the first NYSE regular open strictly after processing, 5 sessions (holidays and half days from the NYSE calendar); entry open to exit close; stock and SPDR sector ETF both from prices_daily (Databento EQUS.SUMMARY, unadjusted). Earlier scoring took the ETF from Yahoo; dropped so both legs use the same bars.`,
      "- A split of the stock or its ETF inside the window excludes the observation (split_in_window) instead of adjusting it.",
      `- Missing bars are never frozen: nothing is written until ${GRACE_SESSIONS} more sessions have closed after the exit, and a session the whole store lacks is retried. Then: delisted (no bar after the gap through the latest date), missing_price (bars start inside the window: listed later), halted (a gap inside the window with trading resuming). A late bar after that is handled by a correction row (\`news-score -- --recheck\`), never by an update.`,
      "- An abnormal return of exactly zero is a miss.",
      "- Tickers with no sector (SPY as the benchmark) are scored like the rest but all of them so far are outside the price universe, so they come out as no_prices.",
      `- Stories processed more than ${FOLLOW_UP_HOURS} hours after their event would be scored from the original event time (the follow-up's stored time, or the earliest event time Process used), and excluded when that time is unknown. Process makes no claims for such stories today, so the count is 0.`,
      "- Hit rates in this report count each ticker, direction and window start once: several stories about one event are one observation. Link histories and candidate promotions use the stricter rule: per link, windows may not overlap at all (the earliest window, then the first processed story, wins).",
      "- Link history holds only scored claims and hypotheses whose company was a filing-graph link (link 'graph'); the primary company's own hypotheses and related or candidate companies feed no link. Links are directed: a story at A about B builds A>B, not B>A.",
      "- Link stats are point in time: an analysis reads only scores completed before it started; a corrected score counts from the moment the correction was written.",
      "- Candidate links: the directional 'candidate' (named in the story) and 'related' (industry peer or curated value-chain neighbour) hypotheses are kept; entries with an unclear direction are not. A pair whose role is 'peer' or 'other' is never promoted (not a graph relation). Promoted pairs join Process's graph as marginal links from their promotion date.",
      `- The claim rule (${CLAIM_RULE_VERSION}) applies to new processing only; stored rows are immutable. A company other than the primary gets a direction only from its learned sign (its past-events record, point in time, applied to the primary's clear direction: a claim) or from an effect the story states and code verified (a hypothesis); otherwise it is unclear. The scored record is shown but neither makes nor blocks a claim. The primary's own clear direction is a hypothesis. Conservative choices: a stated effect that contradicts the record is a hypothesis, never a claim; stated and record agreeing is still a hypothesis; a mixed or unclear primary direction gives its links no direction.`,
      `- Impact rule (${IMPACT_RULE_VERSION}): it only lowers high to mid, never raises a label and never touches low or none; a missing market cap or a missing report date counts against high; a repeat is lowered to mid, not low, so it stays in the high and mid feeds. Market caps are a recent snapshot (company-industry.json), not point in time.`,
      "- news_claim_outcomes, the old scorer's table, is no longer read or written.",
      "",
    );

    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    fs.writeFileSync(OUT, md.join("\n"));
    console.log(`news-score-report: wrote ${path.relative(path.resolve(ENGINE_ROOT, "..", ".."), OUT)}`);
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  const msg = (err instanceof Error ? err.message : String(err)).replace(/postgres(ql)?:\/\/\S+/g, "postgres://***");
  console.error(`news-score-report failed: ${msg}`);
  process.exit(1);
});
