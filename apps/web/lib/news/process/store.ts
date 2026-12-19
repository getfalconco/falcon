/**
 * News processing: where attempts and claims live, and the lock that makes
 * a story processed once.
 *
 *   PgProcessStore    public.news_processing and news_claims (migration
 *                     20261209_news_processing.sql); scores are read from
 *                     news_claim_scores_current (20261212). The claim is one
 *                     INSERT ... ON CONFLICT DO NOTHING against the partial
 *                     unique index on story_id (pending, running, done), so
 *                     two clicks from any accounts get one row; start() is an
 *                     atomic pending -> running update, so two workers never
 *                     both run it.
 *   FileProcessStore  development only, when the tables are missing (the
 *                     migration is applied on deploy and the dev server reads
 *                     the production database): one JSON file per story under
 *                     packages/engine/.cache/news-process (git-ignored); the
 *                     live attempt is locked with an exclusive create
 *                     (open "wx") of <story>.live.
 *
 * A failed attempt is never changed; a retry inserts attempt + 1. An admin
 * reprocess (PgProcessStore.reprocess, migration 20261223) inserts attempt + 1
 * superseding the done one, which stays; readers take the newest done attempt.
 */

import fs from "node:fs";
import path from "node:path";
import type pg from "pg";
import type { Claim, ClaimOutcome, ProcessResult, ProcessStatus, Usage } from "./types.ts";
import { repeatsOf, type ClaimRepeat } from "./repeats.ts";
import { NEWEST_DONE } from "./current.ts";

export type ProcessRow = {
  id: string;
  storyId: string;
  sourceKey: string;
  attempt: number;
  status: ProcessStatus;
  /** manual: a click; auto: the news-classify job (auto.ts). */
  trigger: "manual" | "auto";
  result: ProcessResult | null;
  error: string | null;
  costUsd: number;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
};

export type ClaimInput = { storyId: string; sourceKey: string; userId: string | null; model: string; promptVersion: string; trigger?: "manual" | "auto" };

export type Finish = { result: ProcessResult; usage: Usage; timings: Record<string, number>; claims: Claim[] };

/** Who asked for a manual attempt: the admin (no requested_by) or a member opening a story (requested_by is the member's id). */
export type Requester = "admin" | "member";

/** A member's opens and the members' spend, over the trailing 24 hours (server.ts openForMember). */
export type MemberUsage = {
  /** Attempts this member's opens started. */
  opens: number;
  /** Model dollars of every member-started attempt (finished ones; a running one costs 0 until it ends). */
  spentUsd: number;
  /** Member-started attempts still pending or running. */
  inFlight: number;
};
export type MemberLimits = { perUser: number; capUsd: number; reserveUsd: number };
export type MemberRefusal = "user_limit" | "cap";
export type MemberClaim = { row: ProcessRow; created: boolean } | { refused: MemberRefusal; usage: MemberUsage };

/** Why a member's open may not start a run, or null when it may. In-flight runs count at `reserveUsd` each. Pure. */
export function memberRefusal(u: MemberUsage, l: MemberLimits): MemberRefusal | null {
  if (u.opens >= l.perUser) return "user_limit";
  if (u.spentUsd + u.inFlight * l.reserveUsd >= l.capUsd) return "cap";
  return null;
}

export interface ProcessStore {
  readonly kind: "db" | "file";
  /** The live attempt (pending, running or done) of the story or of the clicked row; else the latest failed one; else null. */
  find(storyId: string, sourceKey: string): Promise<ProcessRow | null>;
  /** Claims the story: the new pending row (created) or the live one that already holds it. */
  claim(input: ClaimInput): Promise<{ row: ProcessRow; created: boolean }>;
  /** pending -> running, atomically; null when the row is not pending (another worker has it, or it is finished). */
  start(id: string): Promise<ProcessRow | null>;
  finish(id: string, f: Finish): Promise<void>;
  fail(id: string, error: string, usage: Usage | null, timings: Record<string, number>): Promise<void>;
  /** Status per source key for a page of rows (live attempts only, else failed). */
  statuses(sourceKeys: string[], storyIds: string[]): Promise<Map<string, ProcessStatus>>;
  /** Model dollars of attempts created in the last 24 hours (of one trigger, and of the admin's or members' manual attempts, when given). */
  spentLast24h(trigger?: "manual" | "auto", requester?: Requester): Promise<number>;
  /**
   * A member's open: under one lock, the live attempt when there is one
   * (free, not counted), else the member's 24-hour opens and the members'
   * 24-hour spend are checked against `limits` and a new attempt is claimed
   * with requested_by = the member. Throws when the store cannot count (the
   * caller then refuses).
   */
  claimForMember(input: ClaimInput & { userId: string }, limits: MemberLimits): Promise<MemberClaim>;
  /** Scored outcomes of a done attempt's claims, by ticker. */
  outcomes(processingId: string): Promise<Map<string, ClaimOutcome>>;
  /** How many stories made each of a done attempt's claims for the same link and event (repeats.ts), by ticker. */
  repeats(processingId: string): Promise<Map<string, ClaimRepeat>>;
}

// ---------------------------------------------------------------- Postgres

type DbRow = {
  id: string;
  story_id: string;
  source_key: string;
  attempt: number;
  status: ProcessStatus;
  trigger: "manual" | "auto" | null;
  result: ProcessResult | null;
  error: string | null;
  cost_usd: number;
  created_at: Date;
  started_at: Date | null;
  finished_at: Date | null;
};

const COLS = "id::text as id, story_id, source_key, attempt, status, trigger, result, error, cost_usd, created_at, started_at, finished_at";
const iso = (d: Date | null) => (d ? d.toISOString() : null);
const toRow = (r: DbRow): ProcessRow => ({
  id: r.id,
  storyId: r.story_id,
  sourceKey: r.source_key,
  attempt: Number(r.attempt),
  status: r.status,
  trigger: r.trigger === "auto" ? "auto" : "manual",
  result: r.result,
  error: r.error,
  costUsd: Number(r.cost_usd),
  createdAt: r.created_at.toISOString(),
  startedAt: iso(r.started_at),
  finishedAt: iso(r.finished_at),
});

/** Whether the processing tables exist (the migration is applied). */
export async function processTablesExist(pool: Pick<pg.Pool, "query">): Promise<boolean> {
  const { rows } = await pool.query<{ t: string | null }>(`select to_regclass('public.news_processing')::text as t`);
  return !!rows[0]?.t;
}

/** The claim: a new attempt unless a live one exists. Exported for the lock test. */
export const CLAIM_SQL = `insert into public.news_processing (story_id, source_key, attempt, requested_by, model, prompt_version, trigger)
  select $1, $2, coalesce(max(attempt), 0) + 1, $3::uuid, $4, $5, $6 from public.news_processing where story_id = $1
  on conflict do nothing
  returning ${COLS}`;

/** A member's opens (attempts they started) and every member's spend and runs in flight, over the trailing 24 hours. */
export const MEMBER_USAGE_SQL = `select count(*) filter (where requested_by = $1::uuid)::int as opens,
         coalesce(sum(cost_usd), 0)::float8 as spent,
         count(*) filter (where status in ('pending', 'running'))::int as in_flight
    from public.news_processing
   where trigger = 'manual' and requested_by is not null and created_at > now() - interval '24 hours'`;

/**
 * A reprocess (admin only, migration 20261223): a new attempt that supersedes the story's newest done attempt,
 * which stays as history. Nothing is inserted when the story has no done attempt or a reprocess of it is live.
 */
export const REPROCESS_SQL = `insert into public.news_processing (story_id, source_key, attempt, requested_by, model, prompt_version, trigger, supersedes)
  select cur.story_id, cur.source_key, (select max(attempt) + 1 from public.news_processing where story_id = $1), null, $2, $3, 'manual', cur.id
    from (select id, story_id, source_key from public.news_processing where story_id = $1 and status = 'done' order by attempt desc limit 1) cur
  on conflict do nothing
  returning ${COLS}`;

/** run.ts processAttempt as the reprocess CLI calls it: manual, the same-event reuse off (a reprocess analyzes again). */
export type ReprocessAttempt = (store: ProcessStore, id: string, deps: { pool: pg.Pool; trigger: "manual"; log: (l: string) => void; sameEvent: null }) => Promise<"done" | "failed" | "skipped">;

export const FIND_SQL = `select ${COLS} from public.news_processing
  where story_id = $1 or source_key = $2
  order by (status <> 'failed') desc, attempt desc, id desc limit 1`;

export class PgProcessStore implements ProcessStore {
  readonly kind = "db" as const;
  constructor(private readonly pool: pg.Pool) {}

  async find(storyId: string, sourceKey: string): Promise<ProcessRow | null> {
    const { rows } = await this.pool.query<DbRow>(FIND_SQL, [storyId, sourceKey]);
    return rows[0] ? toRow(rows[0]) : null;
  }

  async claim(input: ClaimInput): Promise<{ row: ProcessRow; created: boolean }> {
    for (let i = 0; i < 3; i++) {
      const { rows } = await this.pool.query<DbRow>(CLAIM_SQL, [input.storyId, input.sourceKey, input.userId, input.model, input.promptVersion, input.trigger ?? "manual"]);
      if (rows[0]) return { row: toRow(rows[0]), created: true };
      // Lost the race (or a live attempt exists): read the winner.
      const live = await this.find(input.storyId, input.sourceKey);
      if (live && live.status !== "failed") return { row: live, created: false };
    }
    throw new Error("could not claim the story");
  }

  /** Claims a reprocess of a story already done (REPROCESS_SQL): the new pending row, or null when there is nothing to supersede or a reprocess is live. */
  async reprocess(input: { storyId: string; model: string; promptVersion: string }): Promise<ProcessRow | null> {
    const { rows } = await this.pool.query<DbRow>(REPROCESS_SQL, [input.storyId, input.model, input.promptVersion]);
    return rows[0] ? toRow(rows[0]) : null;
  }

  async start(id: string): Promise<ProcessRow | null> {
    const { rows } = await this.pool.query<DbRow>(`update public.news_processing set status = 'running', started_at = now() where id = $1 and status = 'pending' returning ${COLS}`, [id]);
    return rows[0] ? toRow(rows[0]) : null;
  }

  async finish(id: string, f: Finish): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query("begin");
      const { rows } = await client.query<{ story_id: string; created_at: Date }>(
        `update public.news_processing set status = 'done', result = $2::jsonb, cost_usd = $3, input_tokens = $4, output_tokens = $5, timings = $6::jsonb, finished_at = now()
          where id = $1 and status = 'running' returning story_id, created_at`,
        [id, JSON.stringify(f.result), f.usage.costUsd, f.usage.inputTokens + f.usage.cacheReadTokens + f.usage.cacheWriteTokens, f.usage.outputTokens, JSON.stringify(f.timings)],
      );
      if (!rows[0]) throw new Error("attempt is no longer running");
      for (const c of f.claims) {
        await client.query(
          `insert into public.news_claims (processing_id, story_id, ticker, kind, link, role, direction, window_sessions, starts_after, etf, link_n, link_hits, link_method, statement)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9::timestamptz, $10, $11, $12, $13, $14) on conflict do nothing`,
          [id, rows[0].story_id, c.ticker, c.kind, c.link, c.role, c.direction, c.windowSessions, c.startsAfter, c.etf, c.linkN, c.linkHits, c.linkMethod ?? (c.kind === "claim" ? "historical_events pit v1" : null), c.statement],
        );
      }
      await client.query("commit");
    } catch (err) {
      await client.query("rollback").catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  async fail(id: string, error: string, usage: Usage | null, timings: Record<string, number>): Promise<void> {
    await this.pool.query(
      `update public.news_processing set status = 'failed', error = $2, cost_usd = $3, input_tokens = $4, output_tokens = $5, timings = $6::jsonb, finished_at = now()
        where id = $1 and status in ('pending', 'running')`,
      [id, error.slice(0, 2000), usage?.costUsd ?? 0, usage ? usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens : 0, usage?.outputTokens ?? 0, JSON.stringify(timings)],
    );
  }

  async statuses(sourceKeys: string[], storyIds: string[]): Promise<Map<string, ProcessStatus>> {
    const out = new Map<string, ProcessStatus>();
    if (!sourceKeys.length) return out;
    const { rows } = await this.pool.query<{ source_key: string; story_id: string; status: ProcessStatus }>(
      `select distinct on (story_id) source_key, story_id, status from public.news_processing
        where source_key = any($1::text[]) or story_id = any($2::text[])
        order by story_id, (status <> 'failed') desc, attempt desc`,
      [sourceKeys, storyIds],
    );
    for (let i = 0; i < sourceKeys.length; i++) {
      const hit = rows.find((r) => r.story_id === storyIds[i]) ?? rows.find((r) => r.source_key === sourceKeys[i]);
      if (hit) out.set(sourceKeys[i]!, hit.status);
    }
    return out;
  }

  async spentLast24h(trigger?: "manual" | "auto", requester?: Requester): Promise<number> {
    const { rows } = await this.pool.query<{ s: number | null }>(
      `select coalesce(sum(cost_usd), 0)::float8 as s from public.news_processing where created_at > now() - interval '24 hours' and ($1::text is null or trigger = $1)
          and ($2::text is null or ($2 = 'admin') = (requested_by is null))`,
      [trigger ?? null, requester ?? null],
    );
    return Number(rows[0]?.s ?? 0);
  }

  async claimForMember(input: ClaimInput & { userId: string }, limits: MemberLimits): Promise<MemberClaim> {
    const client = await this.pool.connect();
    try {
      await client.query("begin");
      // One member claim at a time, so parallel opens cannot pass the limits together.
      await client.query(`select pg_advisory_xact_lock(hashtext('news-process-member-open'))`);
      const live = (await client.query<DbRow>(FIND_SQL, [input.storyId, input.sourceKey])).rows[0];
      if (live && live.status !== "failed") {
        await client.query("commit");
        return { row: toRow(live), created: false };
      }
      const u = (await client.query<{ opens: number; spent: number; in_flight: number }>(MEMBER_USAGE_SQL, [input.userId])).rows[0];
      const usage: MemberUsage = { opens: Number(u?.opens ?? 0), spentUsd: Number(u?.spent ?? 0), inFlight: Number(u?.in_flight ?? 0) };
      const refused = memberRefusal(usage, limits);
      if (refused) {
        await client.query("commit");
        return { refused, usage };
      }
      const { rows } = await client.query<DbRow>(CLAIM_SQL, [input.storyId, input.sourceKey, input.userId, input.model, input.promptVersion, "manual"]);
      await client.query("commit");
      if (rows[0]) return { row: toRow(rows[0]), created: true };
      // A claim from outside the lock (the admin, the auto job) won: read it.
      const winner = await this.find(input.storyId, input.sourceKey);
      if (winner && winner.status !== "failed") return { row: winner, created: false };
      throw new Error("could not claim the story");
    } catch (err) {
      await client.query("rollback").catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  async outcomes(processingId: string): Promise<Map<string, ClaimOutcome>> {
    const { rows } = await this.pool.query<{ ticker: string; entry_date: string | null; exit_date: string | null; stock_return: number | null; etf_return: number | null; abnormal_return: number | null; hit: boolean | null; status: string }>(
      `select c.ticker, o.window_start::text as entry_date, o.window_end::text as exit_date, o.stock_return, o.etf_return, o.abnormal_return, o.hit, o.status
         from public.news_claims c join public.news_claim_scores_current o on o.claim_id = c.id where c.processing_id = $1`,
      [processingId],
    );
    return new Map(rows.map((r) => [r.ticker, { entryDate: r.entry_date, exitDate: r.exit_date, stockReturn: r.stock_return, etfReturn: r.etf_return, abnormalReturn: r.abnormal_return, hit: r.hit, status: r.status }]));
  }

  async repeats(processingId: string): Promise<Map<string, ClaimRepeat>> {
    const { rows } = await this.pool.query<{ claim_id: string; story_id: string; ticker: string; direction: "positive" | "negative"; window_sessions: number; starts_after: Date; prim: string | null; headline: string | null; processed_at: string | null; measured_from: string | null; event_at: string | null; follow_up_at: string | null }>(REPEATS_SQL, [processingId]);
    const mine = await this.pool.query<{ story_id: string }>(`select story_id from public.news_processing where id = $1`, [processingId]);
    const storyId = mine.rows[0]?.story_id;
    if (!storyId) return new Map();
    return repeatsOf(
      storyId,
      rows.map((r) => ({ claimId: r.claim_id, storyId: r.story_id, primary: r.prim, ticker: r.ticker, direction: r.direction, windowSessions: Number(r.window_sessions), headline: r.headline, startsAfter: new Date(r.starts_after).toISOString(), processedAt: r.processed_at, measuredFrom: r.measured_from, eventAt: r.event_at, followUpAt: r.follow_up_at })),
    );
  }
}

// Every stored claim on the links of one attempt (same primary and ticker), with the scorer's time facts.
const REPEATS_SQL = `
  with mine as (
    select c.ticker, n.result->'story'->>'primary' as prim
      from public.news_claims c join public.news_processing n on n.id = c.processing_id where c.processing_id = $1)
  select c.id::text as claim_id, c.story_id, c.ticker, c.direction, c.window_sessions, c.starts_after,
         n.result->'story'->>'primary' as prim, n.result->'story'->>'headline' as headline,
         n.result->>'processedAt' as processed_at, n.result->'market'->>'measuredFrom' as measured_from, n.result->'story'->>'eventAt' as event_at,
         case when jsonb_typeof(n.result->'followUp') = 'object' then n.result->'followUp'->>'at' end as follow_up_at
    from public.news_claims c join public.news_processing n on n.id = c.processing_id
    join mine m on m.ticker = c.ticker and m.prim = n.result->'story'->>'primary'
   where n.status = 'done' and ${NEWEST_DONE("n")}`;

// ---------------------------------------------------------------- files (development)

type FileStory = { rows: (ProcessRow & { usage?: Usage; timings?: Record<string, number>; claims?: Claim[]; requestedBy?: string | null })[] };

const safe = (key: string) => key.replace(/[^A-Za-z0-9_-]+/g, "_");

/**
 * The development stand-in: same contract, files instead of tables. The
 * exclusive create of <story>.live is the lock; a failed attempt removes it
 * so a retry can claim again (the failed row stays in the story's file).
 */
export class FileProcessStore implements ProcessStore {
  readonly kind = "file" as const;
  constructor(readonly dir: string) {
    fs.mkdirSync(dir, { recursive: true });
  }

  private file(storyId: string) {
    return path.join(this.dir, `${safe(storyId)}.json`);
  }
  private read(storyId: string): FileStory {
    try {
      return JSON.parse(fs.readFileSync(this.file(storyId), "utf8")) as FileStory;
    } catch {
      return { rows: [] };
    }
  }
  private write(storyId: string, s: FileStory) {
    const tmp = `${this.file(storyId)}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(s));
    fs.renameSync(tmp, this.file(storyId));
  }
  private sourceIndex(): Record<string, string> {
    try {
      return JSON.parse(fs.readFileSync(path.join(this.dir, "_sources.json"), "utf8")) as Record<string, string>;
    } catch {
      return {};
    }
  }
  private byId(id: string): { storyId: string; story: FileStory; row: FileStory["rows"][number] } | null {
    const storyId = id.slice(0, id.lastIndexOf("#"));
    const story = this.read(storyId);
    const row = story.rows.find((r) => r.id === id);
    return row ? { storyId, story, row } : null;
  }

  async find(storyId: string, sourceKey: string): Promise<ProcessRow | null> {
    const pick = (s: FileStory) => [...s.rows].sort((a, b) => Number(b.status !== "failed") - Number(a.status !== "failed") || b.attempt - a.attempt)[0] ?? null;
    const own = pick(this.read(storyId));
    if (own) return strip(own);
    const other = this.sourceIndex()[sourceKey];
    if (other && other !== storyId) {
      const r = pick(this.read(other));
      if (r) return strip(r);
    }
    return null;
  }

  async claim(input: ClaimInput): Promise<{ row: ProcessRow; created: boolean }> {
    const lock = path.join(this.dir, `${safe(input.storyId)}.live`);
    try {
      fs.closeSync(fs.openSync(lock, "wx"));
    } catch {
      const live = await this.find(input.storyId, input.sourceKey);
      if (live && live.status !== "failed") return { row: live, created: false };
      throw new Error("the story is locked but has no live attempt");
    }
    const story = this.read(input.storyId);
    const attempt = story.rows.reduce((m, r) => Math.max(m, r.attempt), 0) + 1;
    const row: ProcessRow = {
      id: `${input.storyId}#${attempt}`,
      storyId: input.storyId,
      sourceKey: input.sourceKey,
      attempt,
      status: "pending",
      trigger: input.trigger ?? "manual",
      result: null,
      error: null,
      costUsd: 0,
      createdAt: new Date().toISOString(),
      startedAt: null,
      finishedAt: null,
    };
    story.rows.push({ ...row, requestedBy: input.userId });
    this.write(input.storyId, story);
    const index = this.sourceIndex();
    index[input.sourceKey] = input.storyId;
    fs.writeFileSync(path.join(this.dir, "_sources.json"), JSON.stringify(index));
    return { row: { ...row }, created: true };
  }

  async start(id: string): Promise<ProcessRow | null> {
    const hit = this.byId(id);
    if (!hit || hit.row.status !== "pending") return null;
    hit.row.status = "running";
    hit.row.startedAt = new Date().toISOString();
    this.write(hit.storyId, hit.story);
    return strip(hit.row);
  }

  async finish(id: string, f: Finish): Promise<void> {
    const hit = this.byId(id);
    if (!hit || hit.row.status !== "running") throw new Error("attempt is no longer running");
    Object.assign(hit.row, { status: "done", result: f.result, costUsd: f.usage.costUsd, usage: f.usage, timings: f.timings, claims: f.claims, finishedAt: new Date().toISOString() });
    this.write(hit.storyId, hit.story);
  }

  async fail(id: string, error: string, usage: Usage | null, timings: Record<string, number>): Promise<void> {
    const hit = this.byId(id);
    if (!hit || (hit.row.status !== "pending" && hit.row.status !== "running")) return;
    Object.assign(hit.row, { status: "failed", error: error.slice(0, 2000), costUsd: usage?.costUsd ?? 0, timings, finishedAt: new Date().toISOString() });
    this.write(hit.storyId, hit.story);
    fs.rmSync(path.join(this.dir, `${safe(hit.storyId)}.live`), { force: true });
  }

  async statuses(sourceKeys: string[], storyIds: string[]): Promise<Map<string, ProcessStatus>> {
    const out = new Map<string, ProcessStatus>();
    for (let i = 0; i < sourceKeys.length; i++) {
      const r = await this.find(storyIds[i]!, sourceKeys[i]!);
      if (r) out.set(sourceKeys[i]!, r.status);
    }
    return out;
  }

  /** Every stored attempt of the last 24 hours. */
  private recent(): FileStory["rows"] {
    const since = Date.now() - 86_400_000;
    const out: FileStory["rows"] = [];
    for (const f of fs.readdirSync(this.dir)) {
      if (!f.endsWith(".json") || f.startsWith("_")) continue;
      try {
        const s = JSON.parse(fs.readFileSync(path.join(this.dir, f), "utf8")) as FileStory;
        for (const r of s.rows) if (Date.parse(r.createdAt) > since) out.push(r);
      } catch {
        // a file being written
      }
    }
    return out;
  }

  async spentLast24h(trigger?: "manual" | "auto", requester?: Requester): Promise<number> {
    let sum = 0;
    for (const r of this.recent()) {
      if (trigger && (r.trigger ?? "manual") !== trigger) continue;
      if (requester && (requester === "admin") !== !r.requestedBy) continue;
      sum += r.costUsd;
    }
    return sum;
  }

  async claimForMember(input: ClaimInput & { userId: string }, limits: MemberLimits): Promise<MemberClaim> {
    const live = await this.find(input.storyId, input.sourceKey);
    if (live && live.status !== "failed") return { row: live, created: false };
    const members = this.recent().filter((r) => (r.trigger ?? "manual") === "manual" && r.requestedBy);
    const usage: MemberUsage = {
      opens: members.filter((r) => r.requestedBy === input.userId).length,
      spentUsd: members.reduce((a, r) => a + r.costUsd, 0),
      inFlight: members.filter((r) => r.status === "pending" || r.status === "running").length,
    };
    const refused = memberRefusal(usage, limits);
    if (refused) return { refused, usage };
    return this.claim({ ...input, trigger: "manual" });
  }

  async outcomes(): Promise<Map<string, ClaimOutcome>> {
    return new Map();
  }

  async repeats(): Promise<Map<string, ClaimRepeat>> {
    return new Map();
  }
}

function strip(r: FileStory["rows"][number]): ProcessRow {
  return { id: r.id, storyId: r.storyId, sourceKey: r.sourceKey, attempt: r.attempt, status: r.status, trigger: r.trigger ?? "manual", result: r.result, error: r.error, costUsd: r.costUsd, createdAt: r.createdAt, startedAt: r.startedAt, finishedAt: r.finishedAt };
}

/** The development file store's directory (packages/engine/.cache is git-ignored). */
export function defaultFileDir(): string {
  if (process.env.NEWS_PROCESS_DIR) return process.env.NEWS_PROCESS_DIR;
  const candidates = [path.resolve(process.cwd(), "../../packages/engine/.cache/news-process"), path.resolve(process.cwd(), "packages/engine/.cache/news-process")];
  return candidates.find((d) => fs.existsSync(path.dirname(path.dirname(d)))) ?? candidates[0]!;
}

/**
 * The store for this server: the tables when they exist; in development
 * only, the file store when they do not. Null in production without the
 * tables (the API then answers 503).
 */
export async function openProcessStore(pool: pg.Pool): Promise<ProcessStore | null> {
  if (await processTablesExist(pool)) return new PgProcessStore(pool);
  if (process.env.NODE_ENV === "development") return new FileProcessStore(defaultFileDir());
  return null;
}

/**
 * Development only: sets a story's attempts aside in the file store so it
 * can be processed again (scripts/news-process-reset.ts). Nothing is
 * deleted: the story's file is renamed to <story>.reset-<time>.json (which
 * the store no longer reads) and its lock and source-index entries are
 * dropped. The Postgres store has no such path: done attempts there never
 * change.
 */
export function resetFileStory(dir: string, storyId: string): boolean {
  const file = path.join(dir, `${safe(storyId)}.json`);
  if (!fs.existsSync(file)) return false;
  fs.renameSync(file, path.join(dir, `${safe(storyId)}.reset-${new Date().toISOString().replace(/[:.]/g, "-")}.json`));
  fs.rmSync(path.join(dir, `${safe(storyId)}.live`), { force: true });
  const indexFile = path.join(dir, "_sources.json");
  try {
    const index = JSON.parse(fs.readFileSync(indexFile, "utf8")) as Record<string, string>;
    for (const [k, v] of Object.entries(index)) if (v === storyId) delete index[k];
    fs.writeFileSync(indexFile, JSON.stringify(index));
  } catch {
    // no index yet
  }
  return true;
}
