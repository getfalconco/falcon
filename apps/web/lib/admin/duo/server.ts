/**
 * Live numbers for the admin's Falcon Duo page, read only: books by state,
 * twin jobs, the last rounds, spend and the last paper trades. Each read is
 * on its own, so a missing table or a slow query leaves that part null and
 * the rest still shows. No member ids or emails leave here: a round or trade
 * carries at most the first 8 hex of sha256(user id). Server only.
 */

import { createHash } from "node:crypto";
import type { Db } from "../../../../../packages/engine/src/office/db.ts";
import type { DuoRun, DuoStatus, DuoTrade } from "./shared";

const memberHash = (id: string | null) => (id ? createHash("sha256").update(id).digest("hex").slice(0, 8) : null);
const num = (v: unknown) => (v == null ? 0 : Number(v) || 0);
const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : v == null ? null : String(v));
const day = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? "").slice(0, 10));

export const scrub = (message: string) => message.replace(/postgres(ql)?:\/\/\S+/g, "postgres://***").slice(0, 200);

export async function loadDuoStatus(db: Db): Promise<DuoStatus> {
  const status: DuoStatus = { books: null, jobs7d: null, jobsLive: null, spend: null, runs: null, trades: null, errors: [] };
  const read = async (section: string, fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (err) {
      const code = (err as { code?: string }).code;
      status.errors.push({ section, message: code === "42P01" || code === "42703" ? "Table or column not there yet (migration not applied)" : scrub(err instanceof Error ? err.message : String(err)) });
    }
  };

  await Promise.all([
    read("books", async () => {
      const r = await db.query<Record<string, unknown>>(
        `select count(*) filter (where status = 'active' and enabled_at is not null) as on_,
                count(*) filter (where status = 'paused' and enabled_at is not null) as paused,
                count(*) filter (where status <> 'archived' and enabled_at is null) as off_,
                count(*) filter (where status = 'archived') as archived,
                count(*) filter (where status <> 'archived' and built_at is not null) as built,
                count(*) filter (where status = 'active' and enabled_at is not null and built_at is null) as waiting
           from public.twin_books`,
      );
      const x = r.rows[0] ?? {};
      status.books = { on: num(x.on_), paused: num(x.paused), off: num(x.off_), archived: num(x.archived), built: num(x.built), waitingBuild: num(x.waiting) };
    }),
    read("jobs", async () => {
      const r = await db.query<{ state: string; n: unknown }>(
        `select state, count(*) as n from public.office_jobs where queue = 'twin' and created_at > now() - interval '7 days' group by state`,
      );
      status.jobs7d = Object.fromEntries(r.rows.map((x) => [x.state, num(x.n)]));
      const l = await db.query<{ queued: unknown; running: unknown }>(
        `select count(*) filter (where state = 'queued') as queued, count(*) filter (where state = 'running') as running
           from public.office_jobs where queue = 'twin' and state in ('queued', 'running')`,
      );
      status.jobsLive = { queued: num(l.rows[0]?.queued), running: num(l.rows[0]?.running) };
    }),
    read("spend", async () => {
      const r = await db.query<Record<string, unknown>>(
        `select coalesce(sum(cost_usd) filter (where agent = 'twin' and day = public.office_ny_day()), 0) as twin_today,
                coalesce(sum(cost_usd) filter (where agent = 'twin'), 0) as twin_week,
                coalesce(sum(cost_usd) filter (where agent = 'compliance' and day = public.office_ny_day()), 0) as comp_today,
                coalesce(sum(cost_usd) filter (where agent = 'compliance'), 0) as comp_week
           from public.office_runs
          where day > public.office_ny_day() - 7
            and (agent = 'twin' or (agent = 'compliance' and job_id in (select id from public.office_jobs where queue = 'twin' and created_at > now() - interval '8 days')))`,
      );
      const x = r.rows[0] ?? {};
      status.spend = { todayUsd: num(x.twin_today), weekUsd: num(x.twin_week), complianceTodayUsd: num(x.comp_today), complianceWeekUsd: num(x.comp_week) };
    }),
    read("runs", async () => {
      const r = await db.query<Record<string, unknown>>(
        `select r.id, r.started_at, r.finished_at, r.status, r.model, r.cost_usd, r."trigger" as trig, r.notes, r.error,
                r.user_id::text as user_id, r.input_tokens, r.output_tokens, j.payload->>'mode' as mode, j.event_ref
           from public.office_runs r left join public.office_jobs j on j.id = r.job_id
          where r.agent = 'twin' order by r.started_at desc limit 25`,
      );
      status.runs = r.rows.map(
        (x): DuoRun => ({
          id: String(x.id),
          startedAt: iso(x.started_at) ?? "",
          finishedAt: iso(x.finished_at),
          status: String(x.status ?? ""),
          model: (x.model as string | null) ?? null,
          costUsd: num(x.cost_usd),
          trigger: String(x.trig ?? ""),
          mode: (x.mode as string | null) ?? (x.event_ref === "twin:build" ? "build" : x.event_ref === "twin:weekly" ? "review" : x.event_ref ? "event" : null),
          member: memberHash((x.user_id as string | null) ?? null),
          inputTokens: num(x.input_tokens),
          outputTokens: num(x.output_tokens),
          notes: Array.isArray(x.notes) ? (x.notes as unknown[]).map((n) => (typeof n === "string" ? n : JSON.stringify(n))).slice(0, 60) : [],
          error: x.error ? scrub(String(x.error)) : null,
        }),
      );
    }),
    read("trades", async () => {
      const r = await db.query<Record<string, unknown>>(
        `select day, at, ticker, side, notional, build, user_id::text as user_id from public.twin_trades order by at desc limit 20`,
      );
      status.trades = r.rows.map(
        (x): DuoTrade => ({ day: day(x.day), at: iso(x.at) ?? "", ticker: String(x.ticker), side: String(x.side), notional: num(x.notional), build: x.build === true, member: memberHash((x.user_id as string | null) ?? null) }),
      );
    }),
  ]);
  return status;
}
