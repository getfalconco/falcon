/**
 * News processing scores and link learning (no model call anywhere):
 *
 *   pnpm --filter @falcon/engine run news-score [-- --dry-run] [-- --recheck]
 *   pnpm --filter @falcon/engine run news-score -- ready     # ready=1 when the tables exist
 *
 * Once per trading day after the close (.github/workflows/news-score.yml,
 * started by the Ticker after options-daily stored the session's prices):
 *
 *   1. scores: every claim and hypothesis in public.news_claims without a
 *      score whose window has closed, into public.news_claim_scores
 *      (src/news/claim-score.ts: NYSE calendar, prices_daily for the stock
 *      and its SPDR sector ETF, splits in the window excluded, halts and
 *      delistings told apart, follow-ups from the original event time).
 *      Nothing is written while a bar may still arrive (a late bar or a
 *      session the store lacks is retried on the next run). --recheck also
 *      recomputes the current non-ok scores whose cause can change and, when
 *      the result differs, writes a correction row (supersedes_id).
 *   2. link history: each 'ok' score of a graph-link claim or hypothesis
 *      adds a row to public.news_link_history, one per link and independent
 *      event (src/news/link-learning.ts).
 *   3. candidate links: every 'candidate' or 'related' claim or hypothesis
 *      (a clear direction) is kept in public.news_candidate_links, except a
 *      pair of one issuer (share classes, one CIK, ADR and ordinary;
 *      src/news/issuer.ts), which is never written. With migration
 *      20261215 applied, public.news_candidate_link_flags logs link
 *      hygiene: stored same-issuer rows soft-removed, parent and spin-off
 *      rows marked not promotable (without it the run only prints them).
 *   4. promotions: candidate pairs that meet PROMOTION_RULE are logged in
 *      public.news_link_promotions; same-issuer pairs and corporate
 *      relations never are.
 *
 * public.news_claim_outcomes (the old scorer's table) is never read or
 * written here. --dry-run reads only and prints what it would write.
 * Secrets: DATABASE_URL (environment or apps/web/.env.local).
 */

import type pg from "pg";
import { env } from "../env.ts";
import { createPool, readTimeCorrections, type DayBar, type Listing, type Split } from "../news/store.ts";
import { addDays, isNyseSession } from "../study/abnormal.ts";
import { SCORE_METHOD_VERSION, SCORE_PRICE_SOURCE, anchorOf, correctTimes, scoreClaimWindow, windowOf, type ScoreRow } from "../news/claim-score.ts";
import { ISSUER_RULE_VERSION, NO_ISSUER_INFO, candidateFlagOf, issuerInfo, issuerRelation, type IssuerInfo } from "../news/issuer.ts";
import { GRAPH_RELATIONS, LINK_METHOD_VERSION, PROMOTION_RULE, eventKeyOf, independent, linkIdOf, pairKeyOf, promotionDecision, type CandidateObservation } from "../news/link-learning.ts";
import { NEWEST_DONE } from "../../../../apps/web/lib/news/process/current.ts";

const log = (l: string) => console.log(l);
const dashed = (t: string) => t.replace(/\./g, "-");
const dotted = (t: string) => t.replace(/-/g, ".");
const iso = (d: Date | string | null) => (d === null ? null : d instanceof Date ? d.toISOString() : d);
/** Statuses whose cause can change with later data (--recheck). */
const RECHECK = ["no_prices", "missing_price", "halted", "delisted", "no_etf_prices"];

type ClaimRow = {
  id: string;
  processing_id: string;
  story_id: string;
  ticker: string;
  kind: "claim" | "hypothesis";
  link: string;
  role: string;
  direction: "positive" | "negative";
  window_sessions: number;
  starts_after: Date;
  etf: string;
  processed_at: string | null;
  measured_from: string | null;
  event_at: string | null;
  follow_up_at: string | null;
  primary_ticker: string | null;
  event_type: string | null;
  impact: string | null;
  headline: string | null;
  affected: unknown;
};

const CLAIMS_SQL = `
  select c.id::text as id, c.processing_id::text as processing_id, c.story_id, c.ticker, c.kind, c.link, c.role, c.direction, c.window_sessions, c.starts_after, c.etf,
         n.result->>'processedAt' as processed_at, n.result->'market'->>'measuredFrom' as measured_from, n.result->'story'->>'eventAt' as event_at,
         case when jsonb_typeof(n.result->'followUp') = 'object' then n.result->'followUp'->>'at' end as follow_up_at,
         n.result->'story'->>'primary' as primary_ticker, n.result->>'eventType' as event_type, n.result->'story'->>'headline' as headline,
         (select k.impact from public.news_classifications k where k.story_id = c.story_id and k.status = 'ok' order by k.created_at desc limit 1) as impact,
         (select a from jsonb_array_elements(coalesce(n.result->'affected', '[]'::jsonb)) a where a->>'ticker' = c.ticker limit 1) as affected
    from public.news_claims c join public.news_processing n on n.id = c.processing_id
   where ${NEWEST_DONE("n")}`;

type Affected = { link?: string; role?: string; reason?: string; graph?: { relation?: string; tier?: string } | null; evidence?: { quote?: string; found?: boolean } | null; sourceLabel?: string | null };

async function main() {
  const url = env("DATABASE_URL");
  if (!url) throw new Error("DATABASE_URL is not set (environment or apps/web/.env.local)");
  const dry = process.argv.includes("--dry-run");
  const recheck = process.argv.includes("--recheck");
  const pool = createPool(url, 2);
  if (dry) pool.on("connect", (c) => void c.query("set default_transaction_read_only = on").catch(() => undefined));
  try {
    const { rows: ready } = await pool.query<{ a: string | null; b: string | null; c: string | null }>(
      `select to_regclass('public.news_claim_scores')::text as a, to_regclass('public.news_link_history')::text as b, to_regclass('public.news_candidate_links')::text as c`,
    );
    const isReady = !!(ready[0]?.a && ready[0]?.b && ready[0]?.c);
    if (process.argv.includes("ready")) return log(`ready=${isReady ? 1 : 0}`);
    if (!isReady) return log("news-score: the score tables are missing (migrations 20261212 to 20261214 not applied); nothing to do");

    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
    const { rows: lastRows } = await pool.query<{ d: string | null }>(`select max(date)::text as d from public.prices_daily`);
    const lastDate = lastRows[0]?.d;
    if (!lastDate) return log("news-score: prices_daily is empty");
    log(`news-score: ${today} (New York) is ${isNyseSession(today) ? "an NYSE session" : "not an NYSE session (holiday or weekend)"}; prices through ${lastDate}${dry ? "; dry run, nothing written" : ""}`);

    const { rows: claims } = await pool.query<ClaimRow>(CLAIMS_SQL + " order by c.id");
    const { rows: current } = await pool.query<{ id: string; claim_id: string; status: string; hit: boolean | null; abnormal_return: number | null; window_start: string | null; window_end: string | null; scored_at: Date }>(
      `select id::text as id, claim_id::text as claim_id, status, hit, abnormal_return, window_start::text as window_start, window_end::text as window_end, scored_at from public.news_claim_scores_current`,
    );
    const currentBy = new Map(current.map((r) => [r.claim_id, r]));
    // Anchors measure from corrected story times (news_time_corrections; the stored rows keep theirs).
    const timeCorrections = await readTimeCorrections(pool);
    const anchors = new Map(claims.map((c) => [c.id, anchorOf(correctTimes({ startsAfter: c.starts_after.toISOString(), processedAt: c.processed_at, measuredFrom: c.measured_from, eventAt: c.event_at, followUpAt: c.follow_up_at }, timeCorrections.get(c.story_id)))]));

    // ---------------------------------------------------------- 1. scores
    const todo = claims.filter((c) => !currentBy.has(c.id) || (recheck && RECHECK.includes(currentBy.get(c.id)!.status)));
    const due = todo.filter((c) => {
      const a = anchors.get(c.id)!;
      if (a.kind === "unknown") return true;
      const w = windowOf(a.at, c.window_sessions);
      return !!w && w.exit <= lastDate;
    });
    const unscored = claims.filter((c) => !currentBy.has(c.id)).length;
    const followUps = claims.filter((c) => anchors.get(c.id)!.kind !== "processing").length;
    log(`news-score: ${claims.length} claims and hypotheses, ${unscored} unscored, ${due.length} with a closed window to score${recheck ? " or recheck" : ""}; ${followUps} anchored at the original event or with an unknown original time`);

    let written = 0;
    let corrected = 0;
    const pending = new Map<string, number>();
    if (due.length) {
      const entries = due.flatMap((c) => {
        const a = anchors.get(c.id)!;
        const w = a.kind === "unknown" ? null : windowOf(a.at, 1);
        return w ? [w.entry] : [];
      });
      const from = entries.sort()[0] ?? lastDate;
      const tickers = [...new Set(due.flatMap((c) => [dashed(c.ticker), dashed(c.etf)]))];
      const bars = await readBars(pool, tickers, from, lastDate);
      const { rows: ever } = await pool.query<{ ticker: string }>(`select distinct ticker from public.prices_daily where ticker = any($1::text[])`, [tickers]);
      const everPriced = new Set(ever.map((r) => dotted(r.ticker)));
      const { rows: counts } = await pool.query<{ d: string; n: number }>(`select date::text as d, count(*)::int as n from public.prices_daily where date >= $1::date group by 1`, [addDays(from, -10)]);
      const peak = Math.max(0, ...counts.map((r) => r.n));
      const marketDays = new Set(counts.filter((r) => r.n >= peak * 0.5).map((r) => r.d));
      const { splits, listings } = await readSplitsAndListings(pool, tickers);
      for (const c of due) {
        const t = dotted(c.ticker);
        const res = scoreClaimWindow({
          ticker: t,
          etf: dotted(c.etf),
          direction: c.direction,
          windowSessions: c.window_sessions,
          anchor: anchors.get(c.id)!,
          lastDate,
          marketDays,
          stock: bars.get(t) ?? new Map(),
          everPriced: everPriced.has(t),
          etfBars: bars.get(dotted(c.etf)) ?? new Map(),
          splits,
          listings,
        });
        if (res.kind === "pending") {
          const k = res.reason.replace(/\d{4}-\d{2}-\d{2}(, )?/g, "").trim();
          pending.set(k, (pending.get(k) ?? 0) + 1);
          continue;
        }
        const prev = currentBy.get(c.id);
        if (prev && prev.status === res.row.status && prev.hit === res.row.hit) continue;
        log(`  ${prev ? "correct" : "score"} claim ${c.id} ${c.ticker} ${c.direction} (${c.kind}): ${res.row.status}${res.row.abnormalReturn !== null ? ` abnormal ${(res.row.abnormalReturn * 100).toFixed(2)}% ${res.row.hit ? "hit" : "miss"}` : ""}${res.row.windowStart ? ` (${res.row.windowStart} to ${res.row.windowEnd})` : ""}${res.row.reason ? `: ${res.row.reason}` : ""}`);
        if (dry) continue;
        await insertScore(pool, c, res.row, prev?.id ?? null);
        if (prev) corrected++;
        else written++;
      }
    }
    for (const [k, n] of pending) log(`  pending (${n}): ${k}`);
    log(`news-score: ${written} scores written, ${corrected} corrections`);

    // ---------------------------------------------------------- 2. link history
    const claimBy = new Map(claims.map((c) => [c.id, c]));
    const { rows: okScores } = await pool.query<{ id: string; claim_id: string; window_start: string; window_end: string; abnormal_return: number; hit: boolean; scored_at: Date }>(
      `select s.id::text as id, s.claim_id::text as claim_id, s.window_start::text as window_start, s.window_end::text as window_end, s.abnormal_return, s.hit, s.scored_at
         from public.news_claim_scores_current s join public.news_claims c on c.id = s.claim_id
        where s.status = 'ok' and c.link = 'graph'
          and not exists (select 1 from public.news_link_history h where h.score_id = s.id)`,
    );
    const { rows: kept } = await pool.query<{ link_id: string; window_start: string; window_end: string; claim_id: string; event_key: string }>(
      `select link_id, window_start::text as window_start, window_end::text as window_end, claim_id::text as claim_id, event_key from public.news_link_history`,
    );
    const candidates = okScores.flatMap((s) => {
      const c = claimBy.get(s.claim_id);
      const a = (c?.affected ?? null) as Affected | null;
      const relation = a?.graph?.relation;
      if (!c || !c.primary_ticker || !relation || !(GRAPH_RELATIONS as readonly string[]).includes(relation)) {
        log(`  link history: claim ${s.claim_id} skipped (no primary or no graph relation)`);
        return [];
      }
      return [{ key: linkIdOf(c.primary_ticker, c.ticker, relation), windowStart: s.window_start, windowEnd: s.window_end, claimId: Number(s.claim_id), s, c, relation }];
    });
    // A correction of a score already in the history is the same event: it joins its event, it does not compete with it.
    const keptByClaim = new Map(kept.map((k) => [k.claim_id, k]));
    const corrections = candidates.filter((x) => keptByClaim.has(String(x.claimId)));
    const fresh = independent(candidates.filter((x) => !keptByClaim.has(String(x.claimId))), kept.map((k) => ({ key: k.link_id, windowStart: k.window_start, windowEnd: k.window_end, claimId: Number(k.claim_id) })));
    let history = 0;
    for (const x of [...corrections, ...fresh]) {
      const eventKey = keptByClaim.get(String(x.claimId))?.event_key ?? eventKeyOf(x.c.primary_ticker!, x.s.window_start);
      log(`  link ${x.key} event ${eventKey}: ${x.c.direction} ${(x.s.abnormal_return * 100).toFixed(2)}% ${x.s.hit ? "hit" : "miss"}`);
      if (dry) continue;
      const res = await pool.query(
        `insert into public.news_link_history (link_id, primary_ticker, ticker, relation, role, event_key, story_id, claim_id, score_id, claim_kind, event_type, impact, direction, window_start, window_end, abnormal_return, hit, scored_at, method_version)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::date, $15::date, $16, $17, $18, $19) on conflict do nothing`,
        [x.key, dotted(x.c.primary_ticker!), dotted(x.c.ticker), x.relation, x.c.role, eventKey, x.c.story_id, x.c.id, x.s.id, x.c.kind, x.c.event_type, x.c.impact, x.c.direction, x.s.window_start, x.s.window_end, x.s.abnormal_return, x.s.hit, x.s.scored_at, LINK_METHOD_VERSION],
      );
      history += res.rowCount ?? 0;
    }
    log(`news-score: ${history} link history rows written (${candidates.length - fresh.length - corrections.length} overlapping an event already counted)`);

    // ---------------------------------------------------------- 3. candidate links
    const issuers = await readIssuerInfo(pool);
    const { rows: flagReady } = await pool.query<{ f: string | null }>(`select to_regclass('public.news_candidate_link_flags')::text as f`);
    const canFlag = !!flagReady[0]?.f;
    const { rows: haveCand } = await pool.query<{ processing_id: string; ticker: string }>(`select processing_id::text as processing_id, ticker from public.news_candidate_links`);
    const have = new Set(haveCand.map((r) => `${r.processing_id}|${r.ticker}`));
    const newCand = claims.filter((c) => (c.link === "candidate" || c.link === "related") && c.primary_ticker && !have.has(`${c.processing_id}|${dotted(c.ticker)}`));
    let cand = 0;
    let sameIssuer = 0;
    for (const c of newCand) {
      const a = (c.affected ?? {}) as Affected;
      const flag = candidateFlagOf(c.primary_ticker!, c.ticker, issuers);
      if (flag?.action === "removed") {
        sameIssuer++;
        log(`  candidate ${pairKeyOf(c.primary_ticker!, c.ticker)} not written: ${flag.reason}`);
        continue;
      }
      if (dry) {
        cand++;
        continue;
      }
      const res = await pool.query<{ id: string }>(
        `insert into public.news_candidate_links (pair_key, primary_ticker, ticker, source, role, direction, reason, evidence_quote, evidence_found, related_label, story_id, processing_id, claim_id, headline, event_type, processed_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16) on conflict do nothing returning id::text as id`,
        [pairKeyOf(c.primary_ticker!, c.ticker), dotted(c.primary_ticker!), dotted(c.ticker), c.link, c.role, c.direction, a.reason ?? null, a.evidence?.quote ?? null, a.evidence ? a.evidence.found === true : null, a.sourceLabel ?? null, c.story_id, c.processing_id, c.id, c.headline, c.event_type, c.starts_after],
      );
      cand += res.rowCount ?? 0;
    }
    log(`news-score: ${cand} candidate link rows ${dry ? "to write" : "written"}${sameIssuer ? `, ${sameIssuer} same-issuer pair(s) left out` : ""}`);

    // Link hygiene over the stored queue (new corporate-relation rows included): flags, never edits or deletes.
    const { rows: stored } = await pool.query<{ id: string; pair_key: string; primary_ticker: string; ticker: string }>(`select id::text as id, pair_key, primary_ticker, ticker from public.news_candidate_links order by id`);
    const flagged = canFlag ? new Set((await pool.query<{ k: string }>(`select candidate_id::text || '|' || flag as k from public.news_candidate_link_flags where rule_version = $1`, [ISSUER_RULE_VERSION])).rows.map((r) => r.k)) : new Set<string>();
    let flags = 0;
    for (const r of stored) {
      const f = candidateFlagOf(r.primary_ticker, r.ticker, issuers);
      if (!f || flagged.has(`${r.id}|${f.flag}`)) continue;
      log(`  candidate row ${r.id} ${r.pair_key}: ${f.action === "removed" ? "soft-remove" : "not promotable"} (${f.flag}): ${f.reason}${canFlag ? "" : " [flags table missing, migration 20261215 not applied: nothing written]"}`);
      if (dry || !canFlag) continue;
      const res = await pool.query(
        `insert into public.news_candidate_link_flags (candidate_id, pair_key, flag, action, reason, rule_version) values ($1, $2, $3, $4, $5, $6) on conflict do nothing`,
        [r.id, r.pair_key, f.flag, f.action, f.reason, ISSUER_RULE_VERSION],
      );
      flags += res.rowCount ?? 0;
    }
    log(`news-score: ${flags} candidate link flags written${canFlag ? "" : " (news_candidate_link_flags missing)"}`);

    // ---------------------------------------------------------- 4. promotions
    const { rows: candRows } = await pool.query<{ pair_key: string; primary_ticker: string; ticker: string; role: string; direction: "positive" | "negative"; story_id: string; claim_id: string | null }>(
      `select l.pair_key, l.primary_ticker, l.ticker, l.role, l.direction, l.story_id, l.claim_id::text as claim_id from public.news_candidate_links l
        where not exists (select 1 from public.news_link_promotions p where p.pair_key = l.pair_key and p.rule_version = $1)`,
      [PROMOTION_RULE],
    );
    const pairs = new Map<string, CandidateObservation[]>();
    for (const r of candRows) {
      const c = r.claim_id ? claimBy.get(r.claim_id) : undefined;
      if (!c) continue;
      const s = currentBy.get(c.id);
      const a = anchors.get(c.id)!;
      const w = s?.window_start ? { entry: s.window_start, exit: s.window_end! } : a.kind !== "unknown" ? windowOf(a.at, c.window_sessions) : null;
      if (!w) continue;
      const obs: CandidateObservation = { key: r.pair_key, windowStart: w.entry, windowEnd: w.exit, claimId: Number(c.id), role: r.role, direction: r.direction, storyId: r.story_id, score: s ? { status: s.status, hit: s.hit } : null };
      (pairs.get(r.pair_key) ?? pairs.set(r.pair_key, []).get(r.pair_key)!).push(obs);
    }
    let promoted = 0;
    for (const [pair, obs] of pairs) {
      const [pp, tt] = pair.split(">") as [string, string];
      const d = promotionDecision(obs, issuerRelation(pp, tt, issuers));
      if (!d.promote || !d.relation) continue;
      const [p, t] = pair.split(">") as [string, string];
      log(`  promote ${pair} as ${d.relation}: ${d.reason}`);
      if (dry) continue;
      const res = await pool.query(
        `insert into public.news_link_promotions (pair_key, primary_ticker, ticker, relation, independent_events, scored_events, hits, rule_version, detail)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb) on conflict do nothing`,
        [pair, p, t, d.relation, d.independentEvents, d.scoredEvents, d.hits, PROMOTION_RULE, JSON.stringify({ reason: d.reason, events: d.events })],
      );
      promoted += res.rowCount ?? 0;
    }
    log(`news-score: ${pairs.size} candidate pairs checked, ${promoted} promoted`);
  } finally {
    await pool.end();
  }
}

/** Ticker -> SEC CIK and name from the news sweep's SEC map (public.filing_sweep_state.ciks); none when unreadable. */
async function readIssuerInfo(pool: pg.Pool): Promise<IssuerInfo> {
  try {
    const { rows } = await pool.query<{ ciks: Record<string, [string, string[]]> | null }>(`select ciks from public.filing_sweep_state where id = 1`);
    return rows[0]?.ciks ? issuerInfo(rows[0].ciks) : NO_ISSUER_INFO;
  } catch {
    return NO_ISSUER_INFO;
  }
}

async function readBars(pool: pg.Pool, tickers: string[], from: string, to: string): Promise<Map<string, Map<string, DayBar>>> {
  const { rows } = await pool.query<{ ticker: string; d: string; open: number; close: number }>(
    `select ticker, date::text as d, open, close from public.prices_daily where ticker = any($1::text[]) and date between $2::date and $3::date`,
    [tickers, from, to],
  );
  const out = new Map<string, Map<string, DayBar>>();
  for (const r of rows) {
    const t = dotted(r.ticker);
    (out.get(t) ?? out.set(t, new Map()).get(t)!).set(r.d, { date: r.d, open: Number(r.open), close: Number(r.close) });
  }
  return out;
}

async function readSplitsAndListings(pool: pg.Pool, tickers: string[]): Promise<{ splits: Split[]; listings: Listing[] }> {
  const s = await pool.query<{ ticker: string; d: string; ratio: number }>(`select ticker, date::text as d, ratio from public.prices_splits where ticker = any($1::text[])`, [tickers]);
  const l = await pool.query<{ ticker: string; d: string; status: string }>(`select ticker, listed_from::text as d, status from public.prices_listings where ticker = any($1::text[])`, [tickers]);
  return {
    splits: s.rows.map((r) => ({ ticker: dotted(r.ticker), date: r.d, ratio: Number(r.ratio) })),
    listings: l.rows.map((r) => ({ ticker: dotted(r.ticker), listedFrom: r.d, status: r.status })),
  };
}

async function insertScore(pool: pg.Pool, c: ClaimRow, r: ScoreRow, supersedes: string | null): Promise<void> {
  await pool.query(
    `insert into public.news_claim_scores (claim_id, supersedes_id, ticker, etf, direction, anchor, anchor_at, window_sessions, window_start, window_end, stock_return, etf_return, abnormal_return, hit, status, reason, price_source, method_version)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9::date, $10::date, $11, $12, $13, $14, $15, $16, $17, $18)`,
    [c.id, supersedes, c.ticker, c.etf, c.direction, r.anchor, iso(r.anchorAt), c.window_sessions, r.windowStart, r.windowEnd, r.stockReturn, r.etfReturn, r.abnormalReturn, r.hit, r.status, r.reason, SCORE_PRICE_SOURCE, SCORE_METHOD_VERSION],
  );
}

main().catch((err) => {
  const msg = (err instanceof Error ? err.message : String(err)).replace(/postgres(ql)?:\/\/\S+/g, "postgres://***");
  console.error(`news-score failed: ${msg}`);
  process.exit(1);
});
