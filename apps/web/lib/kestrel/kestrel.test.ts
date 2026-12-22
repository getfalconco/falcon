// Run: cd packages/engine && node --import tsx --test ../../apps/web/lib/kestrel/kestrel.test.ts
// Kestrel operations panel: access control (404 for everyone but an ADMIN_USER_IDS admin, on every page and action),
// pause and resume each write a deviation entry, nothing can modify the protected tables, a missed run is detected,
// the freeze check flags a changed prompt hash, budget thresholds, alerts (fetch always mocked), no model calls.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { NextRequest } from "next/server";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.resolve(HERE, "..", "..");
const PANEL = path.join(WEB, "app", "admin", "(panel)", "kestrel");
const SQL = path.join(WEB, "supabase", "migrations", "20261231_kestrel_ops.sql");

const env = process.env as Record<string, string | undefined>;
const saved = { ...env };
const ADMIN_UID = "11111111-2222-3333-4444-555555555555";
const OTHER_UID = "99999999-8888-7777-6666-555555555555";
let tmp = "";

before(() => {
  env.ADMIN_EMAILS = "admin@example.com,other@example.com";
  env.ADMIN_SESSION_SECRET = "test-secret-that-is-at-least-32-characters-long";
  env.ADMIN_USER_IDS = ADMIN_UID;
  env.NODE_ENV = "test";
  env.KESTREL_SOURCE = "seed";
  delete env.KESTREL_ALERT_WEBHOOK_URL;
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kestrel-test-"));
  env.KESTREL_SEED_STATE = path.join(tmp, "seed-state.json");
});

after(() => {
  for (const k of Object.keys(env)) if (!(k in saved)) delete env[k];
  Object.assign(env, saved);
  fs.rmSync(tmp, { recursive: true, force: true });
});

const isNotFound = (err: unknown) => (err as { digest?: string } | null)?.digest === "NEXT_NOT_FOUND";
const formOf = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};
const walk = (dir: string, out: string[] = []): string[] => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name === ".next") continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
};

// ------------------------------------------------------------------ access control

test("access: the guard answers 404 unless the signed session's user id is on ADMIN_USER_IDS", async () => {
  const { signAdminSession } = await import("../admin/session");
  const { requireKestrelAdmin, kestrelViewer } = await import("./access");
  const noUid = await signAdminSession("admin@example.com");
  const other = await signAdminSession("other@example.com", Date.now(), OTHER_UID);
  const admin = await signAdminSession("admin@example.com", Date.now(), ADMIN_UID);
  const expired = await signAdminSession("admin@example.com", Date.now() - 13 * 3_600_000, ADMIN_UID);
  for (const [label, token] of [["no cookie", null], ["garbage", "abc.def"], ["session without user id", noUid], ["user id not listed", other], ["expired", expired]] as const) {
    await assert.rejects(requireKestrelAdmin(token), isNotFound, label);
  }
  assert.deepEqual(await kestrelViewer(admin), { userId: ADMIN_UID, email: "admin@example.com" });
  // Taking the id off the list ends access at once.
  env.ADMIN_USER_IDS = "";
  await assert.rejects(requireKestrelAdmin(admin), isNotFound, "empty ADMIN_USER_IDS");
  env.ADMIN_USER_IDS = ADMIN_UID;
  // Outside a request (no cookies at all) the default read is "nobody".
  await assert.rejects(requireKestrelAdmin(), isNotFound, "no request");
});

test("access: every server action answers 404 to a non-admin and writes nothing", async () => {
  const actions = await import("../../app/admin/(panel)/kestrel/actions");
  const names = Object.keys(actions).filter((k) => typeof (actions as Record<string, unknown>)[k] === "function");
  assert.deepEqual(names.sort(), ["addDeviationNote", "setExperimentStatus"], "the panel has exactly two actions");
  const before = fs.existsSync(env.KESTREL_SEED_STATE!) ? fs.readFileSync(env.KESTREL_SEED_STATE!, "utf8") : null;
  await assert.rejects(actions.setExperimentStatus(formOf({ status: "paused", reason: "x" })), isNotFound);
  await assert.rejects(actions.addDeviationNote(formOf({ type: "other", description: "x" })), isNotFound);
  const afterText = fs.existsSync(env.KESTREL_SEED_STATE!) ? fs.readFileSync(env.KESTREL_SEED_STATE!, "utf8") : null;
  assert.equal(afterText, before);
});

test("access: every page, the layout and every action check the viewer first", () => {
  const files = walk(PANEL).filter((f) => /(page|layout)\.tsx$/.test(f));
  assert.equal(files.filter((f) => f.endsWith("page.tsx")).length, 7, "seven pages");
  for (const f of files) {
    const src = fs.readFileSync(f, "utf8");
    const body = src.slice(src.indexOf("export default async function"));
    assert.ok(body.length > 0, `${f}: default export is an async function`);
    const firstStatement = body.slice(body.indexOf("{", body.indexOf(")")) + 1).trim().split("\n")[0]!;
    assert.match(firstStatement, /^await requireKestrelAdmin\(\);/, `${path.relative(WEB, f)} starts with the guard`);
  }
  const actions = fs.readFileSync(path.join(PANEL, "actions.ts"), "utf8");
  const exported = [...actions.matchAll(/export async function (\w+)\([^)]*\)[^{]*\{\n\s*(.+)/g)];
  assert.equal(exported.length, 2);
  for (const m of exported) assert.match(m[2]!, /^const viewer = await requireKestrelAdmin\(\);/, `${m[1]} starts with the guard`);
});

test("access: middleware answers 404 for every Kestrel path without an admin session, on the admin host and localhost", async () => {
  const { middleware } = await import("../../middleware");
  const { ADMIN_COOKIE, signAdminSession } = await import("../admin/session");
  const cookie = await signAdminSession("admin@example.com", Date.now(), ADMIN_UID);
  const pages = ["", "/runs", "/costs", "/freshness", "/decisions?arm=falcon", "/freeze", "/deviations", "/anything/else"];
  const is404 = (res: Response) => res.headers.get("x-middleware-rewrite")?.endsWith("/404") === true;
  env.NODE_ENV = "development";
  try {
    for (const p of pages) {
      for (const method of ["GET", "POST"]) {
        const admin = await middleware(new NextRequest(`http://admin.localhost:3000/kestrel${p}`, { method, headers: { host: "admin.localhost:3000" } }));
        assert.ok(is404(admin), `admin host /kestrel${p} ${method} signed out`);
        const local = await middleware(new NextRequest(`http://localhost:3000/admin/kestrel${p}`, { method, headers: { host: "localhost:3000" } }));
        assert.ok(is404(local), `localhost /admin/kestrel${p} ${method} signed out`);
      }
      const signedIn = await middleware(new NextRequest(`http://localhost:3000/admin/kestrel${p}`, { headers: { host: "localhost:3000", cookie: `${ADMIN_COOKIE}=${cookie}` } }));
      assert.ok(!is404(signedIn), `localhost /admin/kestrel${p} signed in passes to the page (which checks the user id)`);
    }
    for (const host of ["getfalcon.co", "app.getfalcon.co"]) {
      const res = await middleware(new NextRequest(`http://${host}/admin/kestrel`, { headers: { host, cookie: `${ADMIN_COOKIE}=${cookie}` } }));
      assert.ok(is404(res), `${host}: the admin does not exist there`);
    }
    // The rest of the admin still sends signed-out visitors to its sign-in page.
    const other = await middleware(new NextRequest("http://localhost:3000/admin/health", { headers: { host: "localhost:3000" } }));
    assert.equal(other.status, 307);
  } finally {
    env.NODE_ENV = "test";
  }
});

// ------------------------------------------------------------------ the two actions

const viewer = { userId: ADMIN_UID, email: "admin@example.com" };

test("pause and resume each write a deviation entry, together with the status change", async () => {
  const { seedSource } = await import("./seed");
  const { setStatusCore } = await import("./actions-core");
  const file = path.join(tmp, "pause.json");
  const src = seedSource(file);
  const seeded = (await src.deviations()).length;

  assert.equal(await setStatusCore(src, viewer, formOf({ status: "paused", reason: "Data vendor outage" })), "paused");
  let devs = await src.deviations();
  let events = await src.statusEvents();
  assert.equal(devs.length, seeded + 1);
  assert.equal(events.length, 1);
  const pauseEntry = devs.at(-1)!;
  assert.equal(pauseEntry.type, "pause");
  assert.match(pauseEntry.description, /^Paused: Data vendor outage$/);
  assert.equal(pauseEntry.authorEmail, "admin@example.com");
  assert.equal(events[0]!.deviationId, pauseEntry.id);
  assert.equal(events[0]!.status, "paused");

  assert.equal(await setStatusCore(src, viewer, formOf({ status: "paused", reason: "again" })), "same");
  assert.equal(await setStatusCore(src, viewer, formOf({ status: "running", reason: "  " })), "reason");
  assert.equal(await setStatusCore(src, viewer, formOf({ status: "running", reason: "Vendor back", preview: "1" })), "preview");
  assert.equal((await src.deviations()).length, seeded + 1, "refused calls write nothing");

  assert.equal(await setStatusCore(src, viewer, formOf({ status: "running", reason: "Vendor back" })), "resumed");
  devs = await src.deviations();
  events = await src.statusEvents();
  assert.equal(devs.length, seeded + 2);
  assert.equal(events.length, 2);
  assert.equal(devs.at(-1)!.type, "pause");
  assert.match(devs.at(-1)!.description, /^Resumed: Vendor back$/);
  assert.equal(events[1]!.deviationId, devs.at(-1)!.id);

  // The file holds both records of each change (one write each).
  const disk = JSON.parse(fs.readFileSync(file, "utf8")) as { statusEvents: unknown[]; deviations: unknown[] };
  assert.equal(disk.statusEvents.length, 2);
  assert.equal(disk.deviations.length, 2);
});

test("a deviation note is appended; pause is reserved; preview refuses", async () => {
  const { seedSource } = await import("./seed");
  const { addNoteCore } = await import("./actions-core");
  const src = seedSource(path.join(tmp, "notes.json"));
  const n = (await src.deviations()).length;
  assert.equal(await addNoteCore(src, viewer, formOf({ type: "manual_action", description: "Reran the NAV job by hand" })), "noted");
  assert.equal(await addNoteCore(src, viewer, formOf({ type: "pause", description: "x" })), "type");
  assert.equal(await addNoteCore(src, viewer, formOf({ type: "other", description: "x", preview: "1" })), "preview");
  assert.equal(await addNoteCore(src, viewer, formOf({ type: "other", description: "" })), "reason");
  const devs = await src.deviations();
  assert.equal(devs.length, n + 1);
  assert.equal(devs.at(-1)!.type, "manual_action");
});

test("the proposed SQL writes the pause entry and the status event in one function, refusing a blank reason", () => {
  const sql = fs.readFileSync(SQL, "utf8");
  const fn = sql.slice(sql.indexOf("create or replace function public.kestrel_set_status"), sql.indexOf("create or replace function public.kestrel_add_deviation"));
  assert.match(fn, /insert into public\.kestrel_deviations[\s\S]*'pause'/);
  assert.match(fn, /insert into public\.kestrel_status_events[\s\S]*v_dev/);
  assert.match(fn, /a reason is required/);
  // migrate.ts reruns every file, so it must be idempotent.
  assert.doesNotMatch(sql, /^create table public\./m);
  assert.doesNotMatch(sql, /^create trigger /m);
});

// ------------------------------------------------------------------ protected tables

const PROTECTED = ["kestrel_experiment", "kestrel_portfolios", "kestrel_decisions", "kestrel_trades", "kestrel_nav", "kestrel_costs", "kestrel_freeze_checks", "kestrel_deviations", "kestrel_status_events", "kestrel_alerts"];

test("no route, action or library in apps/web writes to a Kestrel table directly", () => {
  const roots = ["app", "lib", "netlify", "scripts", "components"].map((d) => path.join(WEB, d)).filter((d) => fs.existsSync(d));
  const files = roots.flatMap((r) => walk(r)).filter((f) => /\.(ts|tsx|mts|js|mjs)$/.test(f) && !/\.test\.ts$/.test(f));
  const sqlWrite = /\b(insert\s+into|update|delete\s+from|truncate(\s+table)?|alter\s+table|drop\s+(table|trigger|function|policy)|create\s+(table|trigger|policy)|grant|revoke)\s+(only\s+)?("?public"?\.)?"?kestrel_/i;
  const clientWrite = /\.from\(\s*["'`]kestrel_\w+["'`]\s*\)\s*\.\s*(insert|update|upsert|delete)\b/;
  const offenders: string[] = [];
  const calls = new Set<string>();
  for (const f of files) {
    const text = fs.readFileSync(f, "utf8");
    if (sqlWrite.test(text) || clientWrite.test(text)) offenders.push(path.relative(WEB, f));
    for (const m of text.matchAll(/public\.(kestrel_\w+)\s*\(/g)) calls.add(m[1]!);
  }
  assert.deepEqual(offenders, []);
  // The only database writes are the three functions (each one transaction, each refusing anything else).
  assert.deepEqual([...calls].sort(), ["kestrel_add_deviation", "kestrel_claim_alert", "kestrel_set_status"]);
});

test("the proposed SQL refuses UPDATE, DELETE and TRUNCATE on every protected table and guards past runs", () => {
  const sql = fs.readFileSync(SQL, "utf8");
  const loop = sql.slice(sql.indexOf("foreach t in array array["), sql.indexOf("end loop;"));
  for (const t of PROTECTED) assert.ok(loop.includes(`'${t}'`), `${t} gets the no-change and no-truncate triggers`);
  assert.match(loop, /before update or delete on public\.%I for each row execute function public\.kestrel_reject_change\(\)/);
  assert.match(loop, /before truncate on public\.%I for each statement/);
  assert.match(sql, /create or replace trigger kestrel_runs_guard before update or delete on public\.kestrel_runs/);
  assert.match(sql, /if old\.status <> 'running' then/);
  assert.match(sql, /create or replace trigger kestrel_runs_no_truncate before truncate on public\.kestrel_runs/);
  // Grants: nothing but SELECT and the functions for the website; no DELETE for anyone; UPDATE only on run columns for the jobs.
  const grants = [...sql.matchAll(/^grant ([^;]+);/gm)].map((m) => m[1]!.replace(/\s+/g, " "));
  for (const g of grants) {
    assert.ok(!/\bdelete\b|\btruncate\b|\ball\b/i.test(g), `no broad grant: ${g}`);
    if (/\bupdate\b/i.test(g)) assert.match(g, /^update \(finished_at, status, portfolios_processed, retries, error\) on public\.kestrel_runs to kestrel_engine$/);
    if (/\binsert\b/i.test(g)) assert.match(g, /to kestrel_engine$/);
  }
  assert.ok(grants.some((g) => /^select on .* to kestrel_web, kestrel_engine, service_role$/.test(g)));
});

// ------------------------------------------------------------------ missed runs

test("a scheduled run with no record shows as its own flagged row; paused and not-yet-due slots do not", async () => {
  const { runRows, jobSlots } = await import("./schedule");
  const experiment = { startDate: "2027-01-04", durationDays: 182, arms: ["sp500", "falcon"] as ("sp500" | "falcon")[], portfoliosPerArm: 3 };
  const nowMs = Date.parse("2027-01-08T23:00:00Z"); // Friday evening, after Friday's 16:30 New York NAV slot plus grace
  const daily = jobSlots("daily_nav", "2027-01-04", "2027-01-08");
  const weekly = jobSlots("weekly_decision", "2027-01-04", "2027-01-08");
  assert.equal(daily.length, 5);
  assert.equal(weekly.length, 1);
  const rec = (job: "daily_nav" | "weekly_decision", arm: "sp500" | "falcon", at: string) => ({
    id: `${job}-${arm}-${at}`, job, arm, scheduledFor: at, startedAt: at, finishedAt: at, status: "ok" as const, portfoliosExpected: 3, portfoliosProcessed: 3, retries: 0, error: null,
  });
  const records = [...weekly, ...daily].flatMap((s) => (["sp500", "falcon"] as const).map((arm) => rec(s.job, arm, s.at)));
  const dropped = daily[2]!; // Wednesday, falcon
  const kept = records.filter((r) => !(r.job === "daily_nav" && r.arm === "falcon" && r.scheduledFor === dropped.at));
  const rows = runRows({ experiment, records: kept, statusEvents: [], nowMs });
  const missed = rows.filter((r) => r.status === "missed");
  assert.equal(missed.length, 1);
  assert.equal(missed[0]!.arm, "falcon");
  assert.equal(missed[0]!.job, "daily_nav");
  assert.equal(missed[0]!.scheduledFor, dropped.at);
  assert.equal(missed[0]!.runId, null);
  assert.equal(rows.length, kept.length + 1);

  // Not yet due (inside the grace period): not missed.
  const early = runRows({ experiment, records: kept.filter((r) => r.scheduledFor !== daily[4]!.at), statusEvents: [], nowMs: Date.parse(daily[4]!.at) + 10 * 60_000 });
  assert.equal(early.filter((r) => r.status === "missed").length, 1);
  // Paused over that slot: not missed.
  const paused = runRows({
    experiment, records: kept, nowMs,
    statusEvents: [
      { id: "1", at: new Date(Date.parse(dropped.at) - 3_600_000).toISOString(), status: "paused", reason: "x", authorEmail: null, deviationId: "a" },
      { id: "2", at: new Date(Date.parse(dropped.at) + 3_600_000).toISOString(), status: "running", reason: "y", authorEmail: null, deviationId: "b" },
    ],
  });
  assert.equal(paused.filter((r) => r.status === "missed").length, 0);
});

test("the seeded data shows every banner: failed, missed, freeze mismatch, budget past 80%, stale source", async () => {
  const { seedSource } = await import("./seed");
  const { loadSnapshot } = await import("./snapshot");
  const s = await loadSnapshot(seedSource(path.join(tmp, "snapshot.json")));
  const keys = s.banners.map((b) => b.key);
  for (const k of ["failed", "missed", "freeze", "budget", "stale", "partial", "webhook"]) assert.ok(keys.includes(k), `banner ${k}: ${keys.join(", ")}`);
  assert.ok(s.rows.some((r) => r.status === "missed"));
  assert.ok(s.budget && s.budget.share >= 0.8 && s.budget.share < 1);
  assert.ok(s.day > 30 && s.day < 60);
});

// ------------------------------------------------------------------ freeze check

test("the freeze check flags a changed prompt hash, and a prompt present on one side only", async () => {
  const { compareFreeze, sha256 } = await import("./freeze");
  const committed = { modelId: "model-x", promptHashes: { "prompts/a.md": sha256("a v1"), "prompts/b.md": sha256("b v1") }, configHash: sha256("config") };
  assert.equal(compareFreeze(committed, structuredClone(committed)).ok, true);
  const changed = { ...committed, promptHashes: { ...committed.promptHashes, "prompts/b.md": sha256("b v1 edited") } };
  const r = compareFreeze(committed, changed);
  assert.equal(r.ok, false);
  assert.deepEqual(r.mismatches.map((m) => m.key), ["prompt:prompts/b.md"]);
  assert.equal(r.mismatches[0]!.committed, committed.promptHashes["prompts/b.md"]);
  assert.equal(r.mismatches[0]!.running, changed.promptHashes["prompts/b.md"]);
  const extra = compareFreeze(committed, { ...committed, promptHashes: { ...committed.promptHashes, "prompts/c.md": sha256("c") } });
  assert.deepEqual(extra.mismatches.map((m) => m.key), ["prompt:prompts/c.md"]);
  assert.deepEqual(compareFreeze(committed, { ...committed, modelId: "model-y" }).mismatches.map((m) => m.key), ["model"]);
  assert.equal(compareFreeze(committed, null).ok, false);
});

test("the freeze mismatch raises a red banner and an alert", async () => {
  const { compareFreeze, sha256 } = await import("./freeze");
  const { banners } = await import("./health");
  const { collectAlerts } = await import("./alerts");
  const committed = { modelId: "m", promptHashes: { "p.md": sha256("1") }, configHash: sha256("c") };
  const freeze = compareFreeze(committed, { ...committed, promptHashes: { "p.md": sha256("2") } });
  const b = banners({ rows: [], freeze, budget: null, freshness: [], paused: null, webhookConfigured: true, nowMs: Date.now() });
  assert.deepEqual(b.map((x) => [x.key, x.level]), [["freeze", "red"]]);
  const a = collectAlerts({ rows: [], freeze, freezeDay: "2027-02-01", budget: null, freshness: [], today: "2027-02-01" });
  assert.deepEqual(a.map((x) => x.key), ["freeze:2027-02-01"]);
});

// ------------------------------------------------------------------ budget and alerts

test("budget thresholds at 50, 80 and 100 percent", async () => {
  const { budgetStatus } = await import("./health");
  assert.deepEqual(budgetStatus(49, 100).crossed, []);
  assert.equal(budgetStatus(49, 100).level, "ok");
  assert.deepEqual(budgetStatus(50, 100).crossed, [50]);
  assert.equal(budgetStatus(50, 100).level, "warn");
  assert.deepEqual(budgetStatus(84, 100).crossed, [50, 80]);
  assert.equal(budgetStatus(84, 100).level, "red");
  assert.deepEqual(budgetStatus(100, 100).crossed, [50, 80, 100]);
});

test("alerts: never sent for seeded data or in preview; missing webhook is reported, not thrown; sent once per key", async () => {
  const { dispatchAlerts } = await import("./alerts");
  const alerts = [
    { key: "a", kind: "job_failure" as const, text: "Kestrel: run failed." },
    { key: "b", kind: "budget" as const, text: "Kestrel: 80% of the budget used." },
  ];
  const calls: { url: string; body: string }[] = [];
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    calls.push({ url, body: String(init?.body) });
    return new Response(null, { status: 204 });
  }) as unknown as typeof fetch;
  const claimed = new Set<string>();
  const claim = async (key: string) => (claimed.has(key) ? false : (claimed.add(key), true));
  const hook = { KESTREL_ALERT_WEBHOOK_URL: "https://hooks.example/kestrel" };

  assert.deepEqual(await dispatchAlerts(alerts, { mode: "seed", preview: false, claim, env: hook, fetchImpl }), { status: "skipped", reason: "seeded", pending: 2 });
  assert.deepEqual(await dispatchAlerts(alerts, { mode: "db", preview: true, claim, env: hook, fetchImpl }), { status: "skipped", reason: "preview", pending: 2 });
  assert.deepEqual(await dispatchAlerts(alerts, { mode: "db", preview: false, claim, env: {}, fetchImpl }), { status: "no_webhook", pending: 2 });
  assert.equal(calls.length, 0);
  assert.equal(claimed.size, 0);

  assert.deepEqual(await dispatchAlerts(alerts, { mode: "db", preview: false, claim, env: hook, fetchImpl }), { status: "sent", sent: 2 });
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.url, hook.KESTREL_ALERT_WEBHOOK_URL);
  assert.match(calls[0]!.body, /run failed/);
  assert.deepEqual(await dispatchAlerts(alerts, { mode: "db", preview: false, claim, env: hook, fetchImpl }), { status: "skipped", reason: "nothing_new", pending: 0 });
  assert.equal(calls.length, 1);
});

test("the webhook URL comes only from the env var: no URL literal or other source in the alert code", () => {
  const text = fs.readFileSync(path.join(HERE, "alerts.ts"), "utf8");
  assert.ok(!/https?:\/\//.test(text), "no URL in alerts.ts");
  assert.match(text, /KESTREL_ALERT_WEBHOOK_URL/);
});

// ------------------------------------------------------------------ no model, no jobs

test("the panel never calls a model or starts a job: no LLM client, no job queue, no outbound call besides the alert webhook", () => {
  const files = [...walk(HERE), ...walk(PANEL)].filter((f) => /\.(ts|tsx)$/.test(f) && !f.endsWith(".test.ts"));
  for (const f of files) {
    const text = fs.readFileSync(f, "utf8");
    assert.ok(!/@anthropic-ai\/sdk|api\.anthropic\.com|openai/i.test(text), `${path.relative(WEB, f)} imports no model client`);
    assert.ok(!/office\/queue|pg-boss|workflow_dispatch|\/dispatches/i.test(text), `${path.relative(WEB, f)} starts no job`);
    if (!f.endsWith("alerts.ts")) assert.ok(!/\bfetch\(/.test(text), `${path.relative(WEB, f)} makes no outbound call`);
  }
});

test("Kestrel is self-contained: no file in lib/kestrel or the panel imports the Falcon Fund code (engine/src/fund)", () => {
  const files = [...walk(HERE), ...walk(PANEL)].filter((f) => /\.(ts|tsx)$/.test(f));
  assert.ok(files.length > 10);
  for (const f of files) {
    const text = fs.readFileSync(f, "utf8");
    assert.ok(!/(from\s+|import\(\s*)["'][^"']*engine\/src\/fund\//.test(text), `${path.relative(WEB, f)} imports engine/src/fund`);
    assert.ok(!/["'][^"']*lib\/fund\//.test(text), `${path.relative(WEB, f)} imports lib/fund`);
  }
});

test("UI copy in the panel has no em dashes, middle dots or emojis", () => {
  const files = [...walk(HERE), ...walk(PANEL)].filter((f) => /\.(ts|tsx)$/.test(f));
  for (const f of files) {
    const text = fs.readFileSync(f, "utf8");
    assert.ok(!/[\u2014\u00b7\u2728]|\p{Extended_Pictographic}/u.test(text), path.relative(WEB, f));
  }
});
