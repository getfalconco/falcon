/**
 * The integration pass: what sets follow-up work off and the switches it
 * waits for (handlers/triggers.ts), the code-only compliance hook for the
 * cheap member documents, the serverless pooler URL and the estimates.
 * Pure or on a recording fake database; no network, no model.
 *
 *   cd packages/engine && node --import tsx --test test/office-triggers.test.ts
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import { estimateJobUsd, officeConfig, type OfficeConfig } from "../src/office/budget.ts";
import { serverlessDbUrl, type Db } from "../src/office/db.ts";
import { officeCodeCompliance } from "../src/office/handlers/compliance.ts";
import { afterDocCleared, followUpsAllowed, morningDue, queueStoryAlerts, enqueueDueMorningNotes, enqueueTwinSchedule } from "../src/office/handlers/triggers.ts";
import type { OfficeDoc } from "../src/office/types.ts";

const cfg = (env: Record<string, string>): OfficeConfig => officeConfig(env);

/** A database that records every statement and answers with no rows (enqueue answers "queued"). Reads of Falcon Duo's settings (office_config: no row, the defaults) are answered but not recorded. */
function recorder(): Db & { sql: string[] } {
  const sql: string[] = [];
  return {
    sql,
    async query<R>(text: string, values?: unknown[]) {
      if (text.includes("public.office_config")) return { rows: [] as R[] };
      sql.push(text);
      if (text.includes("office_job_enqueue")) {
        const p = JSON.parse(String(values?.[0])) as Record<string, unknown>;
        return { rows: [{ r: { outcome: "queued", reason: null, used: null, spent_usd: null, job: { id: "00000000-0000-4000-8000-0000000000aa", ...p, state: "queued", step: 0, attempts: 0, payload: {}, steps: [], doc_ids: [], created_at: "2026-12-19T12:00:00Z", updated_at: "2026-12-19T12:00:00Z", run_after: "2026-12-19T12:00:00Z" } } }] as unknown as R[] };
      }
      if (text.includes("from public.user_theses")) return { rows: [{ user_id: "00000000-0000-4000-8000-000000000001", ticker: "MP" }] as unknown as R[] };
      if (text.includes("from public.twin_books")) return { rows: [{ user_id: "00000000-0000-4000-8000-000000000002" }] as unknown as R[] };
      return { rows: [] as R[] };
    },
  };
}

const note = (kind: OfficeDoc["kind"]): Pick<OfficeDoc, "id" | "kind" | "scope" | "status" | "tickers"> => ({ id: "od_1", kind, scope: "shared", status: "cleared", tickers: ["MP"] });

test("follow-ups of a document: always with schedules on; with them off only for a member-asked job", () => {
  assert.equal(followUpsAllowed({ layer: "requested" }, { schedulesOn: false }), true);
  assert.equal(followUpsAllowed({ layer: "company" }, { schedulesOn: false }), false);
  assert.equal(followUpsAllowed(null, { schedulesOn: false }), false);
  assert.equal(followUpsAllowed({ layer: "company" }, { schedulesOn: true }), true);
});

test("a cleared note queues thesis checks (user layer) with schedules off for a member's job; a company job's note queues nothing", async () => {
  const db = recorder();
  const r = await afterDocCleared(db, note("event_note"), { layer: "requested" }, cfg({}));
  assert.equal(r.thesis.queued, 1);
  assert.equal(r.twin.queued, 0);
  assert.ok(db.sql.some((s) => s.includes("office_job_enqueue")));
  const quiet = recorder();
  const q = await afterDocCleared(quiet, note("event_note"), { layer: "company" }, cfg({}));
  assert.equal(q.thesis.queued, 0);
  assert.equal(quiet.sql.length, 0, "no query at all");
});

test("the Twin round waits for OFFICE_TWIN and a test report", async () => {
  const off = recorder();
  assert.equal((await afterDocCleared(off, note("test_report"), { layer: "requested" }, cfg({}))).twin.queued, 0);
  assert.ok(!off.sql.some((s) => s.includes("twin_books")));
  const onNote = recorder();
  assert.equal((await afterDocCleared(onNote, note("event_note"), { layer: "requested" }, cfg({ OFFICE_TWIN: "1" }))).twin.queued, 0);
  const on = recorder();
  assert.equal((await afterDocCleared(on, note("test_report"), { layer: "requested" }, cfg({ OFFICE_TWIN: "1" }))).twin.queued, 1);
});

test("documents that are not shared, cleared notes or tests set nothing off", async () => {
  const db = recorder();
  await afterDocCleared(db, { ...note("event_note"), scope: "user" }, { layer: "requested" }, cfg({ OFFICE_SCHEDULES: "1" }));
  await afterDocCleared(db, { ...note("event_note"), status: "blocked" }, { layer: "requested" }, cfg({ OFFICE_SCHEDULES: "1" }));
  await afterDocCleared(db, note("macro_view"), { layer: "requested" }, cfg({ OFFICE_SCHEDULES: "1" }));
  assert.equal(db.sql.length, 0);
});

test("story alerts and morning notes do nothing while OFFICE_SCHEDULES is off", async () => {
  const db = recorder();
  const a = await queueStoryAlerts(db, [{ storyId: "news:1", tickers: ["MP"] }], cfg({}));
  const m = await enqueueDueMorningNotes(db, cfg({}));
  assert.deepEqual(a, { queued: 0, existing: 0, refused: 0, skipped: 0 });
  assert.equal(m.due, 0);
  assert.equal(db.sql.length, 0);
});

test("a high impact story nobody holds queues no alert", async () => {
  const db = recorder();
  const a = await queueStoryAlerts(db, [{ storyId: "news:1", tickers: ["MP"] }], cfg({ OFFICE_SCHEDULES: "1" }));
  assert.equal(a.skipped, 1);
  assert.ok(!db.sql.some((s) => s.includes("office_job_enqueue")));
});

test("morningDue: from 30 minutes before the member's time until 3 hours after, in their zone", () => {
  const ny = { morningNote: "08:30", timeZone: "America/New_York" };
  assert.equal(morningDue(Date.parse("2026-12-19T13:05:00Z"), ny), true); // 08:05 New York
  assert.equal(morningDue(Date.parse("2026-12-19T12:55:00Z"), ny), false); // 07:55
  assert.equal(morningDue(Date.parse("2026-12-19T16:20:00Z"), ny), true); // 11:20
  assert.equal(morningDue(Date.parse("2026-12-19T16:40:00Z"), ny), false); // 11:40
  const late = { morningNote: "23:00", timeZone: "Europe/Istanbul" };
  assert.equal(morningDue(Date.parse("2026-12-19T21:30:00Z"), late), true); // 00:30 the next day in Istanbul, 90 minutes late
});

test("the code-only hook blocks advice wording and clears plain analysis", async () => {
  const hook = officeCodeCompliance();
  const base = { id: "od_m", scope: "user", title: "Your morning note", summary: "", body: {} } as unknown as OfficeDoc;
  const bad = await hook({ ...base, summary: "MP fell. You should sell some of it." }, []);
  assert.equal(bad.status, "blocked");
  assert.match(bad.reason ?? "", /advice/);
  const ok = await hook({ ...base, summary: "MP fell after the company cut its outlook." }, []);
  assert.equal(ok.status, "cleared");
  const halted = await hook({ ...base, summary: "Plain." }, [{ rule: "unsourced_number", severity: "halt", subject: "od_m", detail: "figures" }]);
  assert.equal(halted.status, "blocked");
});

test("estimates: the code-reviewed queues carry no Sonnet review; the Twin and research do", () => {
  assert.ok(estimateJobUsd("thesis") < 0.01);
  assert.ok(estimateJobUsd("alert") < 0.01);
  assert.ok(estimateJobUsd("twin") > estimateJobUsd("thesis"));
});

test("serverlessDbUrl: the session pooler becomes the transaction pooler; anything else is kept", () => {
  assert.equal(serverlessDbUrl("postgresql://u:p@aws-0-eu-west-1.pooler.supabase.com:5432/postgres", {}), "postgresql://u:p@aws-0-eu-west-1.pooler.supabase.com:6543/postgres");
  assert.equal(serverlessDbUrl("postgresql://u:p@aws-0-eu-west-1.pooler.supabase.com:6543/postgres", {}), "postgresql://u:p@aws-0-eu-west-1.pooler.supabase.com:6543/postgres");
  assert.equal(serverlessDbUrl("postgresql://u:p@db.abc.supabase.co:5432/postgres", {}), "postgresql://u:p@db.abc.supabase.co:5432/postgres");
  assert.equal(serverlessDbUrl("postgresql://u:p@localhost:5432/x", {}), "postgresql://u:p@localhost:5432/x");
  assert.equal(serverlessDbUrl("postgresql://u:p@aws-0-eu-west-1.pooler.supabase.com:5432/postgres", { OFFICE_DB_SESSION: "1" }), "postgresql://u:p@aws-0-eu-west-1.pooler.supabase.com:5432/postgres");
});

test("the Twin's schedule queues a build for a book not built and nothing while a switch is off or the market is shut", async () => {
  const wed = Date.parse("2026-12-16T16:30:00Z"); // Wednesday 11:30 New York
  const off = recorder();
  assert.equal((await enqueueTwinSchedule(off, cfg({ OFFICE_TWIN: "1" }), wed)).queued, 0);
  assert.equal((await enqueueTwinSchedule(off, cfg({ OFFICE_SCHEDULES: "1" }), wed)).queued, 0);
  assert.equal(off.sql.length, 0, "no query at all");
  const sat = recorder();
  assert.equal((await enqueueTwinSchedule(sat, cfg({ OFFICE_SCHEDULES: "1", OFFICE_TWIN: "1" }), Date.parse("2026-12-19T16:30:00Z"))).queued, 0);
  assert.equal(sat.sql.length, 0);
  const on = recorder();
  const r = await enqueueTwinSchedule(on, cfg({ OFFICE_SCHEDULES: "1", OFFICE_TWIN: "1" }), wed);
  assert.equal(r.builds, 1);
  const enq = on.sql.filter((x) => x.includes("office_job_enqueue"));
  assert.equal(enq.length, 1);
});

test("the Twin's schedule and event rounds pick only books whose member started Duo and did not pause it", async () => {
  const wed = Date.parse("2026-12-16T16:30:00Z"); // Wednesday 11:30 New York
  const books = [
    { user_id: "00000000-0000-4000-8000-0000000000b1", status: "active", enabled_at: null, built: false },
    { user_id: "00000000-0000-4000-8000-0000000000b2", status: "paused", enabled_at: "2026-12-10T00:00:00Z", built: false },
    { user_id: "00000000-0000-4000-8000-0000000000b3", status: "active", enabled_at: "2026-12-10T00:00:00Z", built: false },
    { user_id: "00000000-0000-4000-8000-0000000000b4", status: "archived", enabled_at: "2026-12-01T00:00:00Z", built: true },
  ];
  // Answers the book queries the way Postgres would, from the statement's own conditions.
  const db = recorder();
  const base = db.query.bind(db);
  db.query = async <R extends Record<string, unknown>>(text: string, values?: unknown[]) => {
    if (!text.includes("from public.twin_books")) return base<R>(text, values);
    db.sql.push(text);
    const on = books.filter((b) => (!text.includes("b.status = 'active'") || b.status === "active") && (!text.includes("b.enabled_at is not null") || b.enabled_at !== null));
    return { rows: on.map((b) => ({ user_id: b.user_id, built: b.built })) as unknown as R[] };
  };
  const r = await enqueueTwinSchedule(db, cfg({ OFFICE_SCHEDULES: "1", OFFICE_TWIN: "1" }), wed);
  assert.equal(r.builds, 1, "only the book that is on gets its first round");
  const enq = db.sql.filter((x) => x.includes("office_job_enqueue"));
  assert.equal(enq.length, 1);
  const ev = await afterDocCleared(db, note("test_report"), { layer: "requested" }, cfg({ OFFICE_TWIN: "1" }));
  assert.equal(ev.twin.queued, 1, "an event round only for the book that is on");
});
