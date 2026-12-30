/** Events: SEC filings through `collect filings` and `collect events`, every 15 minutes while SEC takes filings. */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { collectEvents, collectFilings, finnhubNews, type EventRow, type FilingsCursor, type PendingFiling } from "@falcon/collectors";
import { addDays, newYork } from "./calendar.ts";
import { companyRows, facts, saveCompanies, type CikMap } from "./companies.ts";
import type { Db, Query } from "./db.ts";
import { openDays, withRun, type RunCounts } from "./runs.ts";

/** How far back a first run reads, and the most a run catches up after an outage. */
const FIRST_DAYS = 3;
const CATCH_UP_DAYS = 30;
/** Filings judged and saved at a time: a run cut short loses at most this many, and the next one reads them again. */
const BATCH = 40;
/** The next run starts after 15 minutes. */
const BUDGET_MS = 12 * 60_000;

type Pending = PendingFiling & { seenAt: string };
/** What the next run starts from (falcon.runs.state). */
export type EventsState = { cursor: FilingsCursor; pending: Pending[]; since: string; lateAt: string | null };

export type EventsDeps = { filings?: typeof collectFilings; events?: typeof collectEvents; finnhubKey?: string | null; nowMs?: number; budgetMs?: number; log: (line: string) => void };

/** Names the rules that judge: a hash of their files. They have known mistakes and will be changed. */
let version: string | null = null;
export function rulesVersion(): string {
  if (version) return version;
  const dir = path.join(path.dirname(fileURLToPath(import.meta.resolve("@falcon/collectors"))), "analysis", "events");
  const hash = crypto.createHash("sha256");
  for (const file of fs.readdirSync(dir).sort()) hash.update(`${file}\n`).update(fs.readFileSync(path.join(dir, file), "utf8").replace(/\r\n/g, "\n"));
  return (version = hash.digest("hex").slice(0, 12));
}

/** Saves events that are not stored yet. Returns how many were new. */
export async function saveEvents(q: Query, rows: readonly EventRow[], origin: "live" | "backfill" = "live"): Promise<number> {
  if (!rows.length) return 0;
  const live = origin === "live";
  const json = rows.map((r) => ({
    accession: r.accession, cik: Number(/\/data\/(\d+)\//.exec(r.url)?.[1] ?? 0), ticker: r.ticker, symbols: r.symbols, company: r.company, form: r.form, items: r.items, type: r.type,
    strength: r.strength, rule: r.rule, rules: rulesVersion(), reason: r.reason, evidence: r.evidence, also: r.also, url: r.url, document_url: r.documentUrl, ex991: r.ex991, ex992: r.ex992,
    happened_on: r.happened.date, happened: r.happened, accepted_at: r.acceptedAt, seen_at: live ? r.seenAt : null, size_group: r.size.group,
    price: r.price, price_source: r.priceSource, news: r.news, judged_as_of: r.judgedAsOf, fresh: live ? r.fresh : null,
  }));
  const cols = "ticker, symbols, company, form, items, type, strength, rule, rules, reason, evidence, also, url, document_url, ex991, ex992, happened_on, happened, accepted_at, seen_at, size_group, price, price_source, news, judged_as_of, fresh";
  return (
    await q(
      `insert into falcon.events (accession, cik, origin, ${cols})
       select x.accession, c.cik, $2, ${cols.split(", ").map((c) => `x.${c}`).join(", ")}
       from jsonb_to_recordset($1::jsonb) as x(accession text, cik bigint, ticker text, symbols text[], company text, form text, items text[], type text, strength text, rule text, rules text, reason text,
         evidence text, also jsonb, url text, document_url text, ex991 text, ex992 text, happened_on date, happened jsonb, accepted_at timestamptz, seen_at timestamptz, size_group text,
         price jsonb, price_source text, news jsonb, judged_as_of timestamptz, fresh boolean)
       left join falcon.companies c on c.cik = x.cik
       on conflict (accession) do nothing returning accession`,
      [JSON.stringify(json), origin],
    )
  ).length;
}

/** The accessions of `list` that were judged before, kept or not. */
async function known(db: Db, list: readonly string[]): Promise<Set<string>> {
  if (!list.length) return new Set();
  const rows = await db.query(
    `select a from unnest($1::text[]) a where exists (select 1 from falcon.events e where e.accession = a)
     union select a from falcon.runs r cross join lateral unnest(r.judged) a where r.judged && $1::text[] and a = any($1::text[])`,
    [list],
  );
  return new Set(rows.map((r) => r.a as string));
}

export async function eventsJob(db: Db, deps: EventsDeps): Promise<boolean> {
  const now = deps.nowMs ?? Date.now();
  const today = newYork(now).date;
  return withRun(db, "events", today, (run) => readEvents(db, run, today, now, deps), deps.log);
}

async function readEvents(db: Db, run: { id: number; counts: RunCounts }, today: string, now: number, deps: EventsDeps): Promise<void> {
  const { log } = deps;
  const { counts } = run;
  const filings = deps.filings ?? collectFilings;
  const judge = deps.events ?? collectEvents;
  const started = Date.now();
  const budget = deps.budgetMs ?? BUDGET_MS;
  const left = () => budget - (Date.now() - started);

  const before = (await db.query(`select state from falcon.runs where job = 'events' and state is not null order by id desc limit 1`))[0]?.state as EventsState | undefined;
  const since = before?.since ?? addDays(today, -FIRST_DAYS);
  const oldest = addDays(today, -CATCH_UP_DAYS);

  // Only what is new: nothing completed yet (limit 0), so the database can say what was judged before. Sending it
  // these few hundred numbers is far less transfer than reading the list of everything judged.
  const found = await filings({ cursor: before?.cursor, pending: before?.pending ?? [], since: since > oldest ? since : oldest, indexDays: CATCH_UP_DAYS, limit: 0, log });
  if (found.stoppedBy === "limit") throw new Error("SEC's rate limit was reached while looking for new filings");
  if (found.counts.feeds === 0) throw new Error("none of SEC's feeds answered");
  await dailyCompanies(db, found.ciks, today, log);

  const first = new Map((before?.pending ?? []).map((p) => [p.accession, p.seenAt]));
  const seenAt = new Date(now).toISOString();
  const old = await known(db, found.pending.map((p) => p.accession));
  let todo: Pending[] = found.pending.filter((p) => !old.has(p.accession)).map((p) => ({ ...p, seenAt: first.get(p.accession) ?? seenAt })).sort((a, b) => (a.publishedAt < b.publishedAt ? 1 : -1));
  counts.rowsIn = todo.length;
  const again: Pending[] = [];
  const cursor: FilingsCursor = { feed: found.next.feed, indexDays: found.next.indexDays.filter((d) => d >= oldest) };
  // Late-filing notices are looked for by `collect events` itself, once an hour: each time it reads all of the day's.
  let lateAt = before?.lateAt ?? null;
  const lateDue = !lateAt || now - Date.parse(lateAt) >= 55 * 60_000 || found.counts.indexDays > 0;
  const news = deps.finnhubKey ? finnhubNews(deps.finnhubKey) : undefined;

  const save = async (rows: readonly EventRow[], judged: readonly string[]) => {
    const state: EventsState = { cursor, pending: [...again, ...todo], since, lateAt };
    // Events and the place to go on from in one transaction: neither is ever ahead of the other.
    counts.rowsSaved += await db.tx(async (q) => {
      const n = await saveEvents(q, rows);
      await q(`update falcon.runs set state = $2, judged = coalesce(judged, '{}') || $3::text[] where id = $1`, [run.id, JSON.stringify(state), judged]);
      await q(`update falcon.runs set state = null where job = 'events' and id < $1 and state is not null`, [run.id]);
      return n;
    });
  };

  let limited = false;
  let withLate = lateDue;
  while (todo.length && left() > 0 && !limited) {
    const batch = todo.slice(0, BATCH);
    const done = await filings({ ciks: found.ciks, live: false, indexDays: 0, pending: batch, budgetMs: left(), log });
    limited = done.stoppedBy === "limit";
    const at = new Map(batch.map((p) => [p.accession, p.seenAt]));
    const rows = done.filings.map((f) => ({ ...f, seenAt: at.get(f.accession) }));
    const lateSeen = withLate && rows.length ? (await db.query(`select accession from falcon.events where form like 'NT %' and accepted_at > now() - interval '45 days'`)).map((r) => r.accession as string) : [];
    const got = rows.length ? await judge({ filings: rows, seen: lateSeen, ciks: withLate ? found.ciks : undefined, news, log }) : { events: [], dropped: [] };
    if (withLate && rows.length) {
      withLate = false;
      lateAt = seenAt;
    }
    todo = todo.slice(batch.length);
    const open = new Map(done.pending.map((p) => [p.accession, p]));
    for (const p of batch) if (open.has(p.accession)) again.push({ ...open.get(p.accession)!, seenAt: p.seenAt });
    // Everything of the batch that is neither an event nor still open is settled: dropped by the rules, given up, or
    // another company's.
    const events = new Set(got.events.map((e) => e.accession));
    await save(got.events, batch.map((p) => p.accession).filter((a) => !events.has(a) && !open.has(a)).concat(got.dropped.map((d) => d.accession).filter((a) => !at.has(a))));
  }
  if (!counts.rowsIn || todo.length === counts.rowsIn) await save([], []);
  const waiting = again.length + todo.length;
  counts.note = `${counts.rowsIn} new filings${waiting ? `, ${waiting} left for the next run` : ""}`;
  if (limited) throw new Error("SEC's rate limit was reached; what was read is saved");
}

/** The company list, once a day, from the list this run read anyway. */
async function dailyCompanies(db: Db, ciks: CikMap, today: string, log: (line: string) => void): Promise<void> {
  if (!(await openDays(db, "companies", [today])).length) return;
  await withRun(db, "companies", today, async ({ counts }) => {
    const rows = companyRows(ciks, facts());
    counts.rowsIn = rows.length;
    const { changed, gone } = await saveCompanies(db, rows, today);
    counts.rowsSaved = changed;
    counts.note = `${gone} no longer listed`;
  }, log);
}
