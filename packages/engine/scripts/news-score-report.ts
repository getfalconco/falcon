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
import { createPool } from "../src/news/store.ts";
import { FOLLOW_UP_HOURS, GRACE_SESSIONS, SCORE_METHOD_VERSION, anchorOf, windowOf } from "../src/news/claim-score.ts";
import { MIN_LINK_EVENTS, MIN_PROMOTION_EVENTS, PROMOTION_RULE, promotionDecision, wilsonLower, type CandidateObservation } from "../src/news/link-learning.ts";
import { CLAIM_MIN_WILSON_LOWER, CLAIM_RULE_VERSION, claimSupport } from "../../../apps/web/lib/news/process/claims.ts";
import type { AffectedCompany } from "../../../apps/web/lib/news/process/types.ts";

const OUT = path.resolve(ENGINE_ROOT, "..", "..", "research", "scoring", "report.md");
const pct = (x: number | null | undefined, d = 0) => (x === null || x === undefined || !Number.isFinite(x) ? "n/a" : `${(x * 100).toFixed(d)}%`);
const signed = (x: number | null | undefined) => (x === null || x === undefined ? "n/a" : `${x >= 0 ? "+" : ""}${(x * 100).toFixed(2)}%`);

type Row = {
  claim_id: string;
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
      select c.id::text as claim_id, c.kind, c.link, c.role, c.ticker, c.direction, c.window_sessions, c.starts_after, c.etf, c.link_n, c.link_hits, n.trigger,
             n.result->>'eventType' as event_type, n.result->'story'->>'primary' as primary_ticker, n.result->>'processedAt' as processed_at,
             n.result->'market'->>'measuredFrom' as measured_from, n.result->'story'->>'eventAt' as event_at,
             case when jsonb_typeof(n.result->'followUp') = 'object' then n.result->'followUp'->>'at' end as follow_up_at,
             (select k.impact from public.news_classifications k where k.story_id = c.story_id and k.status = 'ok' order by k.created_at desc limit 1) as impact,
             s.status, s.hit, s.abnormal_return, s.window_start::text as window_start, s.window_end::text as window_end
        from public.news_claims c join public.news_processing n on n.id = c.processing_id
        left join public.news_claim_scores_current s on s.claim_id = c.id
       order by c.id`);
    const { rows: lastRows } = await pool.query<{ d: string }>(`select max(date)::text as d from public.prices_daily`);
    const lastDate = lastRows[0]!.d;
    const { rows: etfRows } = await pool.query<{ n: number }>(`select count(distinct ticker)::int as n from public.prices_daily where ticker in ('XLB','XLC','XLE','XLF','XLI','XLK','XLP','XLRE','XLU','XLV','XLY','SPY')`);
    const { rows: proc } = await pool.query<{ done: number; follow_ups: number; blocked: number }>(`
      select count(*)::int as done,
             (count(*) filter (where jsonb_typeof(result->'followUp') = 'object'))::int as follow_ups,
             (count(*) filter (where result->>'claimsBlocked' is not null))::int as blocked
        from public.news_processing where status = 'done'`);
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
        from public.news_claims c join public.news_processing n on n.id = c.processing_id where c.kind = 'claim' order by c.id`);

    // ------------------------------------------------------------ counts
    const scored = rows.filter((r) => r.status !== null);
    const ok = scored.filter((r) => r.status === "ok");
    const excluded = scored.filter((r) => r.status !== "ok");
    const pending = rows.filter((r) => r.status === null);
    const anchors = rows.map((r) => anchorOf({ startsAfter: r.starts_after.toISOString(), processedAt: r.processed_at, measuredFrom: r.measured_from, eventAt: r.event_at, followUpAt: r.follow_up_at }));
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

    // ------------------------------------------------------------ the 9 claims under claims-v2
    const claimLines = claimRows.map((c) => {
      const list = Array.isArray(c.affected) ? c.affected : [];
      const a = list.find((x) => x.ticker === c.ticker);
      const p = list.find((x) => x.link === "primary");
      const sup = a ? claimSupport(a, p?.direction ?? null) : [];
      const s = sup.find((x) => x.source === "historical_events");
      const v2 = sup.some((x) => x.supports) ? "claim" : "hypothesis";
      return `| ${c.claim_id} | ${c.primary_ticker} > ${c.ticker} (${c.role}) | ${p?.direction ?? "n/a"} / ${c.direction} | ${c.link_hits} of ${c.link_n} (${pct(c.link_n ? (c.link_hits ?? 0) / c.link_n : null)}) | ${s ? `${s.k} of ${s.n}` : "n/a"} | ${pct(s?.wilsonLower ?? null, 1)} | claim | ${v2} |`;
    });

    // ------------------------------------------------------------ candidates
    const byPair = new Map<string, typeof cands>();
    for (const c of cands) (byPair.get(c.pair_key) ?? byPair.set(c.pair_key, []).get(c.pair_key)!).push(c);
    const rowBy = new Map(rows.map((r) => [r.claim_id, r]));
    const candLines = [...byPair]
      .map(([pair, list]) => {
        const obs: CandidateObservation[] = list.flatMap((c) => {
          const r = c.claim_id ? rowBy.get(c.claim_id) : undefined;
          if (!r) return [];
          const a = anchorOf({ startsAfter: r.starts_after.toISOString(), processedAt: r.processed_at, measuredFrom: r.measured_from, eventAt: r.event_at, followUpAt: r.follow_up_at });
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
      `- The claim rule is stricter now (${CLAIM_RULE_VERSION}): a link needs ${MIN_LINK_EVENTS} or more events and a Wilson 95% lower bound above ${pct(CLAIM_MIN_WILSON_LOWER)} in the claimed direction. ${claimLines.filter((l) => l.endsWith("| hypothesis |")).length} of the ${claimLines.length} existing claims would be hypotheses under it (they stay as labeled; rows are immutable).`,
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

    md.push("## Existing claims under the new rule", "");
    md.push(
      `The ${claimLines.length} claims were labeled under claims-v1 (n >= ${MIN_LINK_EVENTS} only). Their past-events record counts moves in the direction the role implies relative to the primary's move; the claimed direction is read against the primary's stated direction. The rows stay as stored.`,
      "",
      "| Claim | Link | Primary / claimed direction | Stored record (role-implied hits) | In the claimed direction | Wilson 95% low | Labeled | Under claims-v2 |",
      "|---|---|---|---|---|---|---|---|",
      ...claimLines,
      "",
    );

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
      `- The claim rule (${CLAIM_RULE_VERSION}) applies to new processing only; stored rows are immutable. A graph link's direction becomes a claim when either record supports it on its own: the past-events record (read against the primary's stated direction; no clear primary direction, no support) or the scored record.`,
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
