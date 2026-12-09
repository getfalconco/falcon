/**
 * GET /api/admin/spending: every recorded Anthropic and Databento dollar per
 * cost line and New York day (last 400 days), plus the last 24 hours and the
 * 24 before them. Server only.
 *
 * Where the dollars are (the lines are in aggregate.ts):
 *   news_classifications.cost_usd      News classification (Haiku), per story
 *   news_processing.cost_usd           News Process (Opus), auto and manual;
 *                                      its result's origin usage is the origin
 *                                      and follow-up check (Haiku), split out
 *   desk_usage.usd                     Falcon AI chat, per member and NY day
 *   ripple_judgments.cost_usd          Sightings judge (Sonnet)
 *   options_spend.cost_usd             Databento ledger, charges and refunds
 *                                      per caller (aggregate.ts databentoLine)
 *
 * One grouped query per table, each on its own so a missing table only marks
 * its lines. Kept 60 seconds per instance (one read at a time).
 */

import pg from "pg";
import { EVENTS, LINES, addDays, databentoLine, dayLineWindow, nyDay, nyDayElapsed, type DayRow, type LineId, type SpendingResponse, type WindowRow } from "./aggregate";

let pool: pg.Pool | null = null;
function db(): pg.Pool {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  if (!pool) {
    const local = /@(localhost|127\.0\.0\.1)(:|\/)/.test(url);
    pool = new pg.Pool({ connectionString: url, ssl: local ? false : { rejectUnauthorized: false }, max: 4, idleTimeoutMillis: 10_000, connectionTimeoutMillis: 8_000, statement_timeout: 15_000 });
    pool.on("error", () => undefined);
  }
  return pool;
}

const clean = (err: unknown) => (err instanceof Error ? err.message : String(err)).replace(/postgres(ql)?:\/\/\S+/g, "postgres://***").slice(0, 200);

async function rows<T>(sql: string, params: unknown[] = []): Promise<T[]> {
  return (await db().query(sql, params)).rows as T[];
}

const DAY = (col: string) => `((${col}) at time zone 'America/New_York')::date::text`;
const WINDOW_DAYS = 400;
/** The 24 hours before now (w = 0) and the 24 before them (w = 1). */
const W = (col: string) => `case when ${col} > now() - interval '24 hours' then 0 when ${col} > now() - interval '48 hours' then 1 end`;
const ORIGIN_USD = `coalesce((result->'origin'->'usage'->>'costUsd')::float8, 0)`;

type Num = string | number | null;
const n = (v: Num) => Number(v ?? 0) || 0;

type Bucket = { day: string | null; w: number | null };

async function load(): Promise<SpendingResponse> {
  const nowMs = Date.now();
  const today = nyDay(nowMs);
  const since = addDays(today, -WINDOW_DAYS);
  const days: DayRow[] = [];
  const win: [WindowRow[], WindowRow[]] = [[], []];
  const errors: SpendingResponse["errors"] = [];
  const fail = (lines: LineId[], err: unknown) => {
    const message = clean(err);
    console.error("[admin/spending]", lines.join(","), message);
    for (const line of lines) errors.push({ line, message });
  };
  // A day row, or a 24 hour window row (grouping sets: day or w).
  const add = (b: Bucket, line: LineId, usd: number, count: number) => {
    if (b.day) {
      if (usd !== 0 || count !== 0) days.push({ day: b.day, line, usd, count });
    } else if (b.w === 0 || b.w === 1) win[b.w].push({ line, usd, count });
  };

  // Per day (grouping set 1) and per 24 hour window (grouping set 2) in one query per table.
  const grouped = (col: string, select: string, from: string, where = "true") =>
    `select ${DAY(col)} as day, null::int as w, ${select} from ${from} where ${col} >= $1::date and ${where} group by 1
     union all
     select null, ${W(col)} as w, ${select} from ${from} where ${col} > now() - interval '48 hours' and ${where} group by 2`;

  const reads: Promise<void>[] = [];

  reads.push(
    rows<Bucket & { usd: Num; c: Num }>(grouped("created_at", `sum(cost_usd) usd, count(*) filter (where status <> 'prefiltered') c`, "public.news_classifications"), [since])
      .then((rs) => rs.forEach((r) => add(r, "news-classify", n(r.usd), n(r.c))))
      .catch((e) => fail(["news-classify"], e)),
  );

  reads.push(
    rows<Bucket & { auto_usd: Num; auto_c: Num; man_usd: Num; man_c: Num; origin_usd: Num; origin_c: Num }>(
      grouped(
        "created_at",
        `sum(cost_usd - ${ORIGIN_USD}) filter (where trigger = 'auto') auto_usd, count(*) filter (where trigger = 'auto') auto_c,
         sum(cost_usd - ${ORIGIN_USD}) filter (where trigger <> 'auto') man_usd, count(*) filter (where trigger <> 'auto') man_c,
         sum(${ORIGIN_USD}) origin_usd, count(*) filter (where ${ORIGIN_USD} > 0) origin_c`,
        "public.news_processing",
      ),
      [since],
    )
      .then((rs) =>
        rs.forEach((r) => {
          add(r, "news-process-auto", n(r.auto_usd), n(r.auto_c));
          add(r, "news-process-manual", n(r.man_usd), n(r.man_c));
          add(r, "news-origin", n(r.origin_usd), n(r.origin_c));
        }),
      )
      .catch((e) => fail(["news-process-auto", "news-process-manual", "news-origin"], e)),
  );

  reads.push(
    rows<Bucket & { usd: Num; c: Num }>(grouped("judged_at", `sum(coalesce(cost_usd, 0)) usd, count(*) c`, "public.ripple_judgments"), [since])
      .then((rs) => rs.forEach((r) => add(r, "sightings-judge", n(r.usd), n(r.c))))
      .catch((e) => fail(["sightings-judge"], e)),
  );

  // Databento: grouped by caller prefix, mapped to lines here. Runs = distinct callers (one per job run); pulls = charges.
  const DB_LINES = LINES.filter((l) => l.source === "databento").map((l) => l.id);
  reads.push(
    rows<Bucket & { p: string; usd: Num; runs: Num; pulls: Num }>(
      `select ${DAY("at")} as day, null::int as w, split_part(caller, '@', 1) p, sum(cost_usd) usd, count(distinct caller) runs, count(*) filter (where kind = 'charge') pulls
         from public.options_spend where at >= $1::date group by 1, 3
       union all
       select null, ${W("at")} as w, split_part(caller, '@', 1) p, sum(cost_usd) usd, count(distinct caller) runs, count(*) filter (where kind = 'charge') pulls
         from public.options_spend where at > now() - interval '48 hours' group by 2, 3`,
      [since],
    )
      .then((rs) => {
        // Several callers share a line: add them up per bucket first.
        const acc = new Map<string, { b: Bucket; line: LineId; usd: number; count: number }>();
        for (const r of rs) {
          const line = databentoLine(r.p);
          const key = `${r.day ?? ""}|${r.w ?? ""}|${line}`;
          const t = acc.get(key) ?? { b: { day: r.day, w: r.w }, line, usd: 0, count: 0 };
          t.usd += n(r.usd);
          t.count += line === "db-desk" ? n(r.pulls) : n(r.runs);
          acc.set(key, t);
        }
        for (const t of acc.values()) add(t.b, t.line, t.usd, t.count);
      })
      .catch((e) => fail(DB_LINES, e)),
  );

  // Falcon AI: kept per New York day only, so its 24 hour windows spread each day evenly.
  const elapsed = nyDayElapsed(nowMs);
  reads.push(
    rows<{ day: string; usd: Num; c: Num }>(`select day::text as day, sum(usd) as usd, sum(requests) as c from public.desk_usage where day >= $1::date group by 1`, [since])
      .then((rs) => {
        const usd = new Map<string, number>();
        const req = new Map<string, number>();
        for (const r of rs) {
          add({ day: r.day, w: null }, "falcon-ai", n(r.usd), n(r.c));
          usd.set(r.day, n(r.usd));
          req.set(r.day, n(r.c));
        }
        for (const w of [0, 1] as const) {
          const u = dayLineWindow(usd, today, elapsed, w);
          if (u) win[w].push({ line: "falcon-ai", usd: u, count: Math.round(dayLineWindow(req, today, elapsed, w)) });
        }
      })
      .catch((e) => fail(["falcon-ai"], e)),
  );

  await Promise.all(reads);
  days.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  return {
    generatedAt: new Date(nowMs).toISOString(),
    today,
    todayElapsed: elapsed,
    days,
    last24h: win[0],
    prev24h: win[1],
    errors,
    events: [...EVENTS],
    notes: [
      "Days are New York calendar days. Databento refunds are netted against charges.",
      "Falcon AI chat is recorded per member and day, so its last 24 hours are estimated from today and yesterday.",
    ],
  };
}

const TTL_MS = 60_000;
type Memo = { memo: { at: number; body: SpendingResponse } | null; inflight: Promise<SpendingResponse> | null };
const g = globalThis as typeof globalThis & { __falconSpending?: Memo };
const shared: Memo = (g.__falconSpending ??= { memo: null, inflight: null });

/** The spending answer, kept 60 seconds per instance; callers at the same time share one read. */
export async function loadSpending(): Promise<SpendingResponse> {
  if (shared.memo && Date.now() - shared.memo.at < TTL_MS) return shared.memo.body;
  shared.inflight ??= load()
    .then((body) => {
      shared.memo = { at: Date.now(), body };
      return body;
    })
    .finally(() => {
      shared.inflight = null;
    });
  return shared.inflight;
}
