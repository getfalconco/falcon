// Run: pnpm --filter web test
// Workflows in the account: what the server stores, and that the page loses nothing. The table's own rules (who reads
// what, the limits, the clock) are tested as SQL in packages/data-jobs/test/workflows-table.test.ts.
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { createClient } from "@supabase/supabase-js";
import { EXAMPLES } from "./fixtures/examples";
import { arrange, markOf, setBody } from "./flow";
import { Keeper, NotSaved, type Ask, type View } from "./keeper";
import { newWorkflow, type Results, type TradeBox, type Workflow } from "./model";
import { act, loadTimes, loadWorkflows } from "./saved";
import { confirmed, workText, type Reply, type Saved } from "./saving";
import { draftsOf, keyOf, leftHere, noteAsked, noteMoved, put, type Storage } from "./store";
import { turnOff, turnOn, withFlow } from "./versions";

const NOW = "2026-12-29T12:00:00.000Z";
const START: Workflow = { ...EXAMPLES[0], id: "w-1" };
const RESULTS: Results = { trades: 40, result: -0.01, against: 0.002, through: "2026-12-24" };
const hold = (w: Workflow, days: number) => withFlow(w, setBody(w.flow, "action-1", { ...(w.flow.boxes[2] as TradeBox), days } as TradeBox), NOW);

/** The two tables as the data API answers for them, with a clock of their own. */
function database(clock = Date.parse(NOW)) {
  type Row = Record<string, any>;
  const db = { workflows: [] as Row[], times: [] as Row[], clock, down: false, before: undefined as (() => void) | undefined };
  const rules = (flow: Workflow["flow"]) => markOf(flow);
  const follow = (row: Row, deleted = false) => {
    const { on, ran, flow, name, version } = row.data;
    const running = db.times.find((t) => t.user_id === row.user_id && t.workflow_id === row.id && t.until === null);
    const wanted = !deleted && on === true && ran !== null;
    if (running && wanted && running.version === version && rules(running.flow) === rules(flow)) return;
    if (running) running.until = new Date(db.clock).toISOString();
    if (wanted) db.times.push({ user_id: row.user_id, workflow_id: row.id, version, name, flow, since: new Date(db.clock).toISOString().replace("Z", "+00:00"), until: null, shown: null });
  };
  const refuse = (code: string, status = 400) => Response.json({ code, message: "no" }, { status });
  const client = createClient("https://test.invalid", "test", {
    auth: { persistSession: false },
    global: {
      fetch: async (input, init) => {
        const url = new URL(String(input));
        if (db.down) return refuse("XX000", 500);
        const all = url.pathname.endsWith("demo_workflows") ? db.workflows : db.times;
        const found = all.filter((row) => [...url.searchParams].every(([column, is]) => !is.startsWith("eq.") || (column === "since" ? Date.parse(row.since) === Date.parse(is.slice(3)) : String(row[column]) === is.slice(3))));
        const method = init?.method ?? "GET";
        if (method === "GET") return Response.json(found.slice(Number(url.searchParams.get("offset") ?? 0)).slice(0, Number(url.searchParams.get("limit") ?? 1000)));
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        if (method === "POST") {
          if (all.some((r) => r.user_id === body.user_id && r.id === body.id)) return refuse("23505", 409);
          if (all.filter((r) => r.user_id === body.user_id).length >= 50) return refuse("FAL01");
          if (JSON.stringify(body.data).length > 200_000) return refuse("23514");
          const row = { ...body, revision: 1 };
          all.push(row);
          follow(row);
          return Response.json([row], { status: 201 });
        }
        if (method === "DELETE") {
          for (const row of found) follow(row, true);
          db.workflows = db.workflows.filter((r) => !found.includes(r));
          return new Response(null, { status: 204 });
        }
        if (body.data && JSON.stringify(body.data).length > 200_000) return refuse("23514");
        // Somebody else, between this request's reading and its writing.
        db.before?.();
        db.before = undefined;
        const still = found.filter((row) => !url.searchParams.get("revision") || `eq.${row.revision}` === url.searchParams.get("revision"));
        for (const row of still) {
          Object.assign(row, body);
          if ("revision" in row) follow(Object.assign(row, { revision: row.revision + 1 }));
        }
        return Response.json(still);
      },
    },
  });
  const ask = (request: object, user = "u1", now = NOW) => act(client, user, JSON.parse(JSON.stringify(request)), now);
  return Object.assign(db, { client, ask });
}
const savedOf = (reply: Reply | null): Saved => (reply && "saved" in reply ? reply.saved : assert.fail(JSON.stringify(reply)));

/* The server */

test("a workflow is stored as it is saved today, without the moments a browser says", async () => {
  const db = database();
  const on = { ...turnOn(START, RESULTS, "2020-01-02T15:00:00.000Z"), tested: ["a"] };
  assert.equal(on.followed![0].since, "2020-01-02T15:00:00.000Z");
  const { workflow, revision } = savedOf(await db.ask({ do: "create", workflow: on }));
  assert.equal(revision, 1);
  assert.deepEqual(workflow, { ...on, followed: [{ since: NOW }] });
  const { followed: _, ...stored } = on;
  assert.deepEqual(db.workflows[0].data, stored);
  // Read again it is the same.
  assert.deepEqual(await loadWorkflows(db.client, "u1"), [{ id: "w-1", workflow, revision }]);
  assert.deepEqual(await loadWorkflows(db.client, "u2"), []);
});

test("whatever is no workflow is not stored, and unknown fields are left out", async () => {
  const db = database();
  for (const workflow of [null, "x", {}, { ...START, flow: null }, { ...START, id: "a b" }, { ...START, id: "x".repeat(65) }, { ...START, schema: 99 }, { ...START, name: "" }]) assert.deepEqual(await db.ask({ do: "create", workflow }), { problem: "wrong" }, JSON.stringify(workflow)?.slice(0, 60));
  for (const request of [null, [], { do: "drop" }, { do: "delete" }, { do: "delete", id: "a b" }, { do: "save", workflow: START }, { do: "shown", id: "w-1", since: "yesterday", run: {} }]) assert.equal(await db.ask(request as object), null, JSON.stringify(request));
  assert.equal(db.workflows.length, 0);
  await db.ask({ do: "create", workflow: { ...START, price: 12, user_id: "u2" } });
  assert.deepEqual(Object.keys(db.workflows[0].data).sort(), ["flow", "history", "id", "name", "on", "ran", "schema", "tested", "version"]);
  assert.equal(db.workflows[0].user_id, "u1");
  // One that is on without being complete is stored as off.
  const { workflow } = savedOf(await db.ask({ do: "create", workflow: { ...newWorkflow("w-2"), on: true, ran: RESULTS } }));
  assert.equal(workflow.on, false);
});

test("a row that somebody wrote without the app is read as strictly, and hides no other", async () => {
  const db = database();
  await db.ask({ do: "create", workflow: START });
  const row = (id: string, data: unknown) => db.workflows.push({ user_id: "u1", id, revision: 1, data });
  row("w-2", { id: "w-2", version: 1, flow: "no" });
  row("w-3", { ...START, id: "other" });
  row("w-4", { schema: 99, id: "w-4", version: 1 });
  row("w-5", { ...newWorkflow("w-5"), on: true, ran: RESULTS });
  // What was shown can be written by its user as well: then the moments are still right.
  row("w-6", { ...turnOn(START, RESULTS, NOW), id: "w-6" });
  db.times.push({ user_id: "u1", workflow_id: "w-6", version: 1, flow: START.flow, name: "x", since: "2026-12-28T10:00:00+00:00", until: null, shown: { since: "2020-01-01T00:00:00.000Z", until: "2020-01-02T00:00:00.000Z", seen: "many" } });
  const [first, ...rest] = await loadWorkflows(db.client, "u1");
  assert.ok("workflow" in first);
  assert.deepEqual(rest.map((e) => ("problem" in e ? (e.newer ? "newer" : "problem") : e.workflow.on)), ["problem", "problem", "newer", false, true]);
  assert.deepEqual((rest[4] as unknown as Saved).workflow.followed, [{ since: "2026-12-28T10:00:00.000Z" }]);
});

test("a save on an older revision is refused and gets the newer one; the same work twice is no conflict", async () => {
  const db = database();
  await db.ask({ do: "create", workflow: START });
  const [phone, desk] = [{ ...START, name: "Phone" }, { ...START, name: "Desk" }];
  assert.equal(savedOf(await db.ask({ do: "save", workflow: phone, base: 1 })).revision, 2);
  const reply = await db.ask({ do: "save", workflow: desk, base: 1 });
  assert.deepEqual(reply, { newer: { workflow: phone, revision: 2 } });
  assert.equal(db.workflows[0].data.name, "Phone");
  // Its answer was lost, so it is sent again.
  assert.equal(savedOf(await db.ask({ do: "save", workflow: phone, base: 1 })).revision, 2);
  assert.equal(savedOf(await db.ask({ do: "create", workflow: phone })).revision, 2);
  // Somebody saves between the reading and the writing of the same request.
  db.before = () => Object.assign(db.workflows[0], { data: { ...START, name: "Faster" }, revision: 3 });
  const late = await db.ask({ do: "save", workflow: desk, base: 2 });
  assert.equal(late && "newer" in late && late.newer?.workflow.name, "Faster");
  await db.ask({ do: "delete", id: "w-1" });
  assert.deepEqual(await db.ask({ do: "save", workflow: desk, base: 3 }), { newer: null });
});

test("earlier versions stay as they were saved, and new ones end by the server's clock", async () => {
  const db = database();
  await db.ask({ do: "create", workflow: turnOn(START, RESULTS, NOW) });
  const later = "2026-12-30T12:00:00.000Z";
  db.clock = Date.parse(later);
  const second = hold(turnOn(START, RESULTS, NOW), 25);
  const { workflow } = savedOf(await db.ask({ do: "save", workflow: { ...second, history: second.history.map((h) => ({ ...h, until: "2020-01-01T00:00:00.000Z" })) }, base: 1 }, "u1", later));
  assert.deepEqual([workflow.version, workflow.history[0].until, workflow.history[0].followed], [2, later, [{ since: NOW, until: later }]]);
  const forged = { ...workflow, history: [{ ...workflow.history[0], results: { ...RESULTS, trades: 999 }, until: NOW }] };
  assert.deepEqual(savedOf(await db.ask({ do: "save", workflow: { ...forged, name: "New name" }, base: 2 })).workflow.history, workflow.history);
  assert.deepEqual(await db.ask({ do: "save", workflow: { ...workflow, history: [] }, base: 3 }), { problem: "wrong" });
  assert.deepEqual(await db.ask({ do: "save", workflow: { ...workflow, version: 1 }, base: 3 }), { problem: "wrong" });
});

test("what the portfolio counts from: every time on with its boxes, also of deleted ones, the first one first", async () => {
  const db = database();
  const at = (moment: string) => (db.clock = Date.parse(moment));
  const save = async (workflow: Workflow, base: number) => savedOf(await db.ask(base ? { do: "save", workflow, base } : { do: "create", workflow })).workflow;
  let w = await save(turnOn(START, RESULTS, NOW), 0);
  at("2026-12-30T16:00:00.000Z");
  await save({ ...turnOn(START, RESULTS, NOW), id: "w-0", name: "Second" }, 0);
  w = await save({ ...hold(w, 25), ran: RESULTS }, 1);
  at("2026-12-31T16:00:00.000Z");
  w = await save({ ...turnOff(w, NOW), name: "Renamed" }, 2);
  await db.ask({ do: "delete", id: "w-0" });
  // On and off again on an evening, when no market opens.
  await save(turnOn(w, RESULTS, NOW), 3);
  at("2026-12-31T17:00:00.000Z");
  await save(w, 4);
  // One that nobody could count, written without the app.
  db.times.push({ ...db.times[0], workflow_id: "w-9", flow: { boxes: "none" } });
  const times = await loadTimes(db.client, "u1");
  assert.deepEqual(
    times.map((t) => [t.workflow, t.deleted, t.version, t.since, t.until ?? null, (t.flow.boxes[2] as TradeBox).days]),
    [
      ["w-1", false, 1, NOW, "2026-12-30T16:00:00.000Z", 20],
      ["w-0", true, 1, "2026-12-30T16:00:00.000Z", "2026-12-31T16:00:00.000Z", 20],
      ["w-1", false, 2, "2026-12-30T16:00:00.000Z", "2026-12-31T16:00:00.000Z", 25],
    ],
  );
  assert.deepEqual(await loadTimes(db.client, "u2"), []);
  db.down = true;
  await assert.rejects(loadTimes(db.client, "u1"), /Could not read/);
  await assert.rejects(loadWorkflows(db.client, "u1"), /Could not read/);
});

test("what was shown is noted once, and a later difference is a correction", async () => {
  const db = database();
  const [{ since }] = savedOf(await db.ask({ do: "create", workflow: turnOn(START, RESULTS, NOW) })).workflow.followed!;
  const seen = { through: "2026-12-30", signals: 1, coming: 0, closed: 0, open: 1, result: null, against: null, trades: [["AAA", "2026-12-30", null, 0.01]] as any };
  const shown = (asked: string | undefined, run: object) => db.ask({ do: "shown", id: "w-1", since, asked, run }, "u1", "2027-01-02T00:00:00.000Z");
  const period = async () => ((await loadWorkflows(db.client, "u1"))[0] as unknown as Saved).workflow.followed![0];
  await shown(undefined, { seen });
  assert.deepEqual(await period(), { since, seen });
  // From a page that had not seen that yet: it cannot tell a correction.
  await shown(undefined, { seen: { ...seen, open: 5 } });
  assert.deepEqual((await period()).seen, seen);
  const next = { ...seen, through: "2026-12-31" };
  await shown("2026-12-30", { seen: next, then: { ...seen, trades: [["AAA", "2026-12-30", null, 0.02]] } });
  const { corrected, seen: now } = await period();
  assert.deepEqual([now, corrected?.length, corrected?.[0].trades], [next, 1, [[["AAA", "2026-12-30", null, 0.01], ["AAA", "2026-12-30", null, 0.02]]]]);
  await shown("2026-12-31", { seen: { through: "x" } });
  assert.deepEqual((await period()).seen, next);
  assert.equal(db.workflows[0].revision, 1, "no save");
});

/* The browser */

function memory(items: Record<string, string> = {}): Storage & { items: Map<string, string> } {
  const map = new Map(Object.entries(items));
  return { items: map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k), key: (i) => [...map.keys()][i] ?? null, get length() { return map.size; } };
}
const quiet = async () => {
  for (let i = 0; i < 60; i++) await new Promise((resolve) => setImmediate(resolve));
};

/** A page on the account of `db`: `net` cuts its connection. `sent` is what it asked for. */
async function page(t: TestContext, db: ReturnType<typeof database>, storage: Storage = memory()) {
  if (!mocked.has(t)) {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    mocked.add(t);
  }
  const net = { up: true, loseAnswers: false, signedIn: true };
  const sent: string[] = [];
  const ask: Ask = async (request, user) => {
    sent.push(request.do === "save" || request.do === "create" ? `${request.do} ${request.workflow.name}` : request.do);
    if (!net.up) throw new NotSaved("offline");
    if (!net.signedIn) throw new NotSaved("signed-out");
    const reply = await db.ask(request, user).catch(() => null);
    if (!reply || net.loseAnswers) throw new NotSaved("offline");
    return { ...reply, at: ++now };
  };
  const keeper = new Keeper("u1", ask);
  const load = async () => keeper.take({ user: "u1", at: ++now, entries: await loadWorkflows(db.client, "u1") });
  await load();
  keeper.start(storage);
  const wait = async (ms = 500) => {
    t.mock.timers.tick(ms);
    await quiet();
  };
  await wait(0);
  const view = (id = "w-1") => keeper.of(id) as View;
  return { keeper, net, sent, wait, view, load, storage };
}
const mocked = new WeakSet<TestContext>();
let now = 0;

test("a change is saved a moment after the last key, in order, and one that is under way is followed by the latest only", async (t) => {
  const db = database();
  const p = await page(t, db);
  p.keeper.change(START);
  await p.wait(0);
  assert.deepEqual([db.workflows[0].data.name, p.view().why, draftsOf(p.storage, "u1")], [START.name, null, []]);
  for (const name of ["A", "Ab", "Abc"]) p.keeper.change({ ...START, name });
  assert.equal(draftsOf(p.storage, "u1")[0].workflow.name, "Abc", "in the browser at once");
  await p.wait();
  t.mock.timers.tick(0);
  p.keeper.change({ ...START, name: "One" });
  t.mock.timers.tick(500);
  p.keeper.change({ ...START, name: "Two" });
  t.mock.timers.tick(500);
  p.keeper.change({ ...START, name: "Three" });
  await quiet();
  await p.wait(0);
  assert.deepEqual(p.sent, [`create ${START.name}`, "save Abc", "save One", "save Three"]);
  assert.deepEqual([db.workflows[0].data.name, db.workflows[0].revision, draftsOf(p.storage, "u1")], ["Three", 4, []]);
  // Nothing new: nothing is asked.
  p.keeper.change({ ...START, name: "Three" });
  await p.wait();
  assert.equal(p.sent.length, 4);
});

test("turned on: the page shows the account's moment, and none before it has one", async (t) => {
  const db = database();
  await db.ask({ do: "create", workflow: START });
  const p = await page(t, db);
  p.net.up = false;
  p.keeper.change(turnOn(START, RESULTS, "2020-01-02T15:00:00.000Z"));
  await p.wait(0);
  assert.deepEqual([p.view().workflow.on, p.view().workflow.followed, p.view().why], [true, undefined, "offline"]);
  assert.equal(db.times.length, 0);
  db.clock += 3_600_000;
  p.net.up = true;
  await p.wait(3_000);
  assert.deepEqual([p.view().workflow.followed, p.view().why], [[{ since: "2026-12-29T13:00:00.000Z" }], null]);
});

test("no connection: the work stays in the browser, also over a new visit, and is saved when it works again", async (t) => {
  const db = database();
  const storage = memory();
  const p = await page(t, db, storage);
  p.net.up = false;
  p.keeper.change({ ...START, name: "Offline" });
  await p.wait(0);
  assert.equal(p.view().why, "offline");
  p.keeper.change({ ...START, name: "Still offline" });
  await p.wait();
  assert.equal(p.view().why, "offline");
  assert.equal(db.workflows.length, 0);
  // The page is closed and opened again. Another person on this browser sees and saves nothing of it.
  assert.deepEqual(draftsOf(storage, "u2"), []);
  const again = await page(t, db, storage);
  assert.equal(db.workflows[0].data.name, "Still offline");
  assert.deepEqual([again.view().why, draftsOf(storage, "u1")], [null, []]);
  // The first page comes back to life: it was the same work.
  p.net.up = true;
  p.keeper.retry();
  await p.wait(0);
  assert.deepEqual([p.view().why, db.workflows[0].revision], [null, 1]);
});

test("signed out or the database down: said, kept, and tried again", async (t) => {
  const db = database();
  const p = await page(t, db);
  p.net.signedIn = false;
  p.keeper.change(START);
  await p.wait(0);
  assert.equal(p.view().why, "signed-out");
  p.net.signedIn = true;
  db.down = true;
  p.keeper.retry();
  await p.wait(0);
  assert.equal(p.view().why, "offline");
  db.down = false;
  await p.wait(3_000);
  assert.equal(p.view().why, null);
  assert.equal(db.workflows.length, 1);
});

test("a second device: the later save does not win unseen, and both choices keep what they say", async (t) => {
  const db = database();
  await db.ask({ do: "create", workflow: START });
  for (const choice of ["newer", "copy"] as const) {
    const [phone, desk] = [await page(t, db), await page(t, db)];
    phone.keeper.change({ ...phone.view().workflow, name: `Phone ${choice}` });
    await phone.wait();
    desk.keeper.change({ ...hold(desk.view().workflow, 33), name: "Desk" });
    await desk.wait();
    assert.equal(desk.view().why, "newer");
    // Whatever is typed on is kept and not sent.
    const asked = desk.sent.length;
    desk.keeper.change({ ...desk.view().workflow, name: "Desk 2" });
    await desk.wait();
    assert.deepEqual([desk.view().why, desk.sent.length, draftsOf(desk.storage, "u1")[0].workflow.name], ["newer", asked, "Desk 2"]);
    assert.equal(db.workflows[0].data.name, `Phone ${choice}`);
    const outside = desk.view().outside;
    if (choice === "newer") desk.keeper.openNewer("w-1");
    else {
      const id = desk.keeper.keepCopy("w-1");
      await desk.wait(0);
      const copy = db.workflows.find((r) => r.id === id)!.data;
      assert.deepEqual([copy.name, copy.on, (copy.flow.boxes[2] as TradeBox).days], ["Copy of Desk 2", false, 33]);
    }
    assert.deepEqual([desk.view().workflow.name, desk.view().why, desk.view().outside], [`Phone ${choice}`, null, outside + 1]);
    assert.deepEqual(draftsOf(desk.storage, "u1"), []);
  }
});

test("what another device saved is taken over when nothing is being changed here", async (t) => {
  const db = database();
  await db.ask({ do: "create", workflow: START });
  const [phone, desk] = [await page(t, db), await page(t, db)];
  const change = async (name: string) => {
    phone.keeper.change({ ...phone.view().workflow, name });
    await phone.wait();
    await desk.load();
  };
  await change("First");
  assert.deepEqual([desk.view().workflow.name, desk.view().outside], ["First", 1]);
  // In the middle of a change it is not: that would become an overwriting.
  desk.keeper.hold("w-1", true);
  await change("Second");
  assert.equal(desk.view().outside, 1);
  desk.keeper.change({ ...desk.view().workflow, name: "Desk" });
  await desk.wait();
  assert.equal(desk.view().why, "newer");
  // An answer from before is no news.
  phone.keeper.take({ user: "u1", at: 1, entries: [] });
  phone.keeper.take({ user: "u2", at: 1e9, entries: [] });
  assert.equal(phone.view().workflow.name, "Second");
  await phone.keeper.remove("w-1");
  const third = await page(t, db);
  assert.equal(third.keeper.all().length, 0);
});

test("an answer that was lost is no conflict, and neither is a flow that was only looked at elsewhere", async (t) => {
  const db = database();
  const p = await page(t, db);
  p.net.loseAnswers = true;
  p.keeper.change({ ...START, name: "Sent" });
  await p.wait(0);
  assert.deepEqual([db.workflows[0].data.name, p.view().why], ["Sent", "offline"]);
  p.net.loseAnswers = false;
  p.keeper.change({ ...START, name: "Next" });
  await p.wait();
  await p.wait(0);
  assert.deepEqual([p.view().why, db.workflows[0].data.name, db.workflows[0].revision], [null, "Next", 2]);
  const other = await page(t, db);
  other.keeper.change({ ...other.view().workflow, tested: ["seen"] });
  await other.wait();
  p.keeper.change({ ...p.view().workflow, name: "Mine", tested: ["mine"] });
  await p.wait();
  await p.wait(0);
  assert.deepEqual([p.view().why, db.workflows[0].data.name, db.workflows[0].data.tested], [null, "Mine", ["seen", "mine"]]);
});

test("deleted elsewhere while it is changed here: the change can still become a copy", async (t) => {
  const db = database();
  await db.ask({ do: "create", workflow: START });
  const [phone, desk] = [await page(t, db), await page(t, db)];
  await phone.keeper.remove("w-1");
  desk.keeper.change({ ...START, name: "Desk" });
  await desk.wait();
  assert.equal(desk.view().why, "gone");
  const id = desk.keeper.keepCopy("w-1");
  await desk.wait(0);
  assert.deepEqual(db.workflows.map((r) => [r.id, r.data.name]), [[id, "Copy of Desk"]]);
  assert.equal(desk.keeper.of("w-1"), undefined);
  // Without a connection nothing is deleted.
  desk.net.up = false;
  await assert.rejects(desk.keeper.remove(id), NotSaved);
  assert.ok(desk.keeper.of(id));
});

test("no room and too large: kept here and said, and there is room again after a deletion", async (t) => {
  const db = database();
  for (let i = 0; i < 50; i++) await db.ask({ do: "create", workflow: { ...START, id: `w-${i + 10}` } });
  const p = await page(t, db);
  p.keeper.change(START);
  await p.wait(0);
  assert.equal(p.view().why, "many");
  await p.keeper.remove("w-10");
  await p.wait(0);
  assert.equal(p.view().why, null);
  p.keeper.change({ ...START, tested: Array.from({ length: 20_000 }, (_, i) => `mark-${i}`) });
  await p.wait();
  assert.equal(p.view().why, "long");
  assert.equal(draftsOf(p.storage, "u1").length, 1);
});

/* From before there were accounts */

test("moving: the browser's copy stays, is noted once the account has it, and one that was on starts anew", async (t) => {
  const db = database();
  const old = { ...turnOn({ ...START, id: "w-old" }, RESULTS, "2026-12-01T12:00:00.000Z"), name: "Real one" };
  const texts = { [keyOf("w-old")]: JSON.stringify(old), [keyOf("w-off")]: JSON.stringify({ ...START, id: "w-off" }), [keyOf("w-bad")]: "{oops" };
  const storage = memory({ "falcon.workflows.started": "3", ...texts });
  const p = await page(t, db, storage);
  const here = () => leftHere(storage).entries.map((e) => e.key.replace("falcon.workflow.", ""));
  assert.deepEqual([here(), leftHere(storage).asked], [["w-bad", "w-off", "w-old"], false]);
  noteAsked(storage);
  assert.equal(leftHere(storage).asked, true);
  p.net.up = false;
  await assert.rejects(p.keeper.move(old), NotSaved);
  assert.deepEqual([here().length, db.workflows.length], [3, 0]);
  p.net.up = true;
  // The account has it and the answer is lost: moved again it is still one.
  p.net.loseAnswers = true;
  await assert.rejects(p.keeper.move(old), NotSaved);
  p.net.loseAnswers = false;
  const saved = (await p.keeper.move(old)) as Saved;
  noteMoved(storage, "w-old");
  assert.equal(db.workflows.length, 1);
  assert.deepEqual([saved.workflow.id, saved.workflow.name, saved.workflow.on, saved.workflow.followed], ["w-old", "Real one", true, [{ since: NOW }]]);
  assert.deepEqual([here(), leftHere(storage).asked], [["w-bad", "w-off"], true]);
  for (const [key, text] of Object.entries(texts)) assert.equal(storage.items.get(key), text, "down to the character");
  // Another device had one with the same id: both stay.
  const other = (await p.keeper.move({ ...old, name: "Of another browser" })) as Saved;
  assert.notEqual(other.workflow.id, "w-old");
  assert.deepEqual(db.workflows.map((r) => r.data.name), ["Real one", "Of another browser"]);
});

test("moving without room moves nothing and says so", async (t) => {
  const db = database();
  for (let i = 0; i < 50; i++) await db.ask({ do: "create", workflow: { ...START, id: `w-${i + 10}` } });
  const p = await page(t, db);
  assert.equal(await p.keeper.move(START), "many");
});

test("a browser that keeps nothing is told apart", async (t) => {
  const db = database();
  const p = await page(t, db, { ...memory(), setItem: () => { throw Object.assign(new Error(), { name: "QuotaExceededError" }); } });
  p.net.up = false;
  p.keeper.change(START);
  await p.wait(0);
  assert.deepEqual([p.view().why, p.view().lost], ["offline", "full"]);
  assert.equal(put(null, "x", 1), "blocked");
});

test("two tabs of one browser see each other's changes at once", async (t) => {
  const db = database();
  await db.ask({ do: "create", workflow: START });
  const [a, b] = [await page(t, db), await page(t, db)];
  // Two ends of one channel, without the waiting.
  const ends = [a, b].map(() => ({ onmessage: null as ((e: { data: unknown }) => void) | null, postMessage(data: unknown) { for (const end of ends) if (end !== this) end.onmessage?.({ data: structuredClone(data) }); } }));
  [a, b].forEach((p, i) => ((p.keeper as any).started = false, p.keeper.start(memory(), ends[i] as unknown as BroadcastChannel)));
  a.keeper.change({ ...START, name: "From a" });
  assert.equal(b.view().workflow.name, "From a");
  await a.wait();
  assert.deepEqual([b.view().why, db.workflows[0].revision], [null, 2]);
  b.keeper.change({ ...b.view().workflow, name: "From b" });
  await b.wait();
  assert.deepEqual([a.view().workflow.name, b.view().why, db.workflows[0].revision], ["From b", null, 3]);
});

test("the same work: places, names and boxes count, moments do not", () => {
  const on = turnOn(START, RESULTS, NOW);
  assert.equal(workText(on), workText({ ...on, followed: [{ since: "2020-01-01T00:00:00.000Z" }] }));
  assert.notEqual(workText(on), workText({ ...on, flow: arrange(on.flow) }));
  assert.notEqual(workText(on), workText({ ...on, name: "x" }));
  // After a change here the times of the version before are shown with it.
  const next = hold(on, 25);
  assert.deepEqual(confirmed(next, { ...on, followed: [{ since: "2026-12-28T00:00:00.000Z" }] }).history[0].followed, [{ since: "2026-12-28T00:00:00.000Z" }]);
  assert.equal(confirmed(on, null).followed, undefined);
});
