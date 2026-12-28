// Run: pnpm --filter web test
import assert from "node:assert/strict";
import { test } from "node:test";
import { createClient } from "@supabase/supabase-js";
import { SCHEMA_VERSION, readDemoPortfolio, type DemoPortfolio } from "./demo-portfolio";
import { loadDemoPortfolio } from "./demo-store";
import { SAMPLE } from "./invented.fixture";
import { firstDemoPortfolio } from "./sample-trades";

const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value));

/** A row as the first version of this page saved it. */
const firstSample = () => copy({ startingCash: 100_000, startDate: SAMPLE.days[0], signals: SAMPLE.signals });

test("what a new user gets survives being saved", async () => {
  const first = await firstDemoPortfolio();
  const saved = readDemoPortfolio(SCHEMA_VERSION, copy(first));
  assert.deepEqual(saved, first);
  assert.equal(saved.startingCash, 100_000);
  assert.deepEqual(Object.keys(first), ["startingCash", "startDate", "signals"], "inputs only");
});

test("version 1 is still read, and needs its source; in version 2 a signal may have one", async () => {
  assert.deepEqual(readDemoPortfolio(1, firstSample()), firstSample());
  assert.deepEqual(readDemoPortfolio(2, firstSample()), firstSample());
  const second = copy(await firstDemoPortfolio());
  assert.throws(() => readDemoPortfolio(1, second), /signal 1 has no sourceUrl/);
  for (const sourceUrl of ["", "javascript:alert(1)", null]) assert.throws(() => readDemoPortfolio(2, { ...second, signals: [{ ...second.signals[0], sourceUrl }] }), /sourceUrl/);
});

test("a row that is not exactly right is refused, never repaired", async () => {
  const good = copy(await firstDemoPortfolio());
  const refused = (change: (p: Record<string, any>) => void, version: unknown = SCHEMA_VERSION) => {
    const bad = copy(good) as Record<string, any>;
    change(bad);
    assert.throws(() => readDemoPortfolio(version, bad), /^Error: Saved demo portfolio: /, change.toString());
  };
  for (const version of [0, 3, "2", null]) refused(() => {}, version);
  for (const data of [null, [], "x", 5]) assert.throws(() => readDemoPortfolio(SCHEMA_VERSION, data));
  refused((p) => delete p.signals);
  refused((p) => (p.value = 1));
  refused((p) => (p.startingCash = "100000"));
  refused((p) => (p.startingCash = 0));
  refused((p) => (p.startingCash = null));
  refused((p) => (p.startDate = "2026-02-30"));
  refused((p) => (p.startDate = "yesterday"));
  refused((p) => (p.signals = {}));
  refused((p) => (p.signals = Array.from({ length: 501 }, (_, i) => ({ ...good.signals[0], id: `s${i}` }))));
  refused((p) => (p.signals[1].id = p.signals[0].id));
  refused((p) => (p.signals[0].direction = "up"));
  refused((p) => (p.signals[0].horizonDays = 1.5));
  refused((p) => (p.signals[0].horizonDays = 0));
  refused((p) => (p.signals[0].lockedAt = "2026-06-24"));
  refused((p) => (p.signals[0].lockedAt = "2026-06-24T25:00:00Z"));
  refused((p) => (p.signals[0].reason = " "));
  refused((p) => (p.signals[0].result = 12));
  refused((p) => (p.signals[0] = null));
});

/** The table as the data API answers for it, without its policies: those are tested as SQL. */
function table({ broken = false } = {}) {
  const rows = new Map<string, Record<string, unknown>>();
  let [inserts, updates] = [0, 0];
  const db = createClient("https://test.invalid", "test", {
    auth: { persistSession: false },
    global: {
      fetch: async (input, init) => {
        const url = new URL(String(input));
        await new Promise((resolve) => setTimeout(resolve, 5));
        if (broken) return Response.json({ code: "XX000", message: "down" }, { status: 500 });
        if (init?.method === "POST") {
          const row = JSON.parse(String(init.body));
          assert.match(new Headers(init.headers).get("prefer") ?? "", /ignore-duplicates/);
          inserts++;
          if (!rows.has(row.user_id)) rows.set(row.user_id, { ...row, updated_at: "2026-12-27T10:00:00.123456+00:00" });
          return new Response(null, { status: 201 });
        }
        if (init?.method === "PATCH") {
          const change = JSON.parse(String(init.body));
          assert.deepEqual(Object.keys(change).sort(), ["data", "schema_version"], "the columns a user may change");
          for (const [id, row] of rows) {
            if (![...url.searchParams].every(([column, is]) => is === `eq.${row[column]}`)) continue;
            rows.set(id, { ...row, ...change, updated_at: `${row.updated_at}x` });
            updates++;
          }
          return new Response(null, { status: 204 });
        }
        const row = rows.get(url.searchParams.get("user_id")!.replace("eq.", ""));
        return Response.json(row ? [row] : []);
      },
    },
  });
  return { db, rows, inserts: () => inserts, updates: () => updates };
}

test("two tabs on the first visit make one row, and both show it", async () => {
  const { db, rows, inserts } = table();
  let cash = 100_000;
  // Were each to keep its own, the two would differ.
  const first = async (): Promise<DemoPortfolio> => ({ ...(await firstDemoPortfolio()), startingCash: cash++ });
  const [a, b] = await Promise.all([loadDemoPortfolio(db, "u1", first), loadDemoPortfolio(db, "u1", first)]);
  assert.equal(inserts(), 2);
  assert.equal(rows.size, 1);
  assert.deepEqual(a, b);
  await loadDemoPortfolio(db, "u1", () => assert.fail("a row that exists is not made again"));
  assert.equal(inserts(), 2);
});

test("a row of another user, a broken one or none at all is an error, not a sample", async () => {
  const { db, rows } = table();
  const data = copy(await firstDemoPortfolio());
  rows.set("u1", { user_id: "u2", schema_version: 1, data });
  await assert.rejects(loadDemoPortfolio(db, "u1", firstDemoPortfolio), /another user/);
  rows.set("u1", { user_id: "u1", schema_version: 1, data: { ...data, signals: "none" } });
  await assert.rejects(loadDemoPortfolio(db, "u1", firstDemoPortfolio), /Saved demo portfolio/);
  await assert.rejects(loadDemoPortfolio(table({ broken: true }).db, "u1", firstDemoPortfolio), /Could not read/);
});

const saved = (data: unknown, version = 1) => ({ user_id: "u1", schema_version: version, data, updated_at: "2026-12-26T21:00:00.654321+00:00" });

test("the untouched first sample becomes the new one, once, also with two tabs", async () => {
  const { db, rows, inserts, updates } = table();
  const other = { ...saved(firstSample()), user_id: "u2" };
  rows.set("u1", saved(firstSample())).set("u2", other);
  const first = await firstDemoPortfolio();
  assert.deepEqual(await Promise.all([loadDemoPortfolio(db, "u1", firstDemoPortfolio), loadDemoPortfolio(db, "u1", firstDemoPortfolio)]), [first, first]);
  assert.deepEqual([rows.get("u1")!.schema_version, rows.get("u1")!.data], [2, copy(first)]);
  await loadDemoPortfolio(db, "u1", () => assert.fail("replaced twice"));
  assert.deepEqual([inserts(), updates()], [0, 1]);
  assert.equal(rows.get("u2"), other, "nobody else's row");
});

test("a first sample with any change in it is kept as it is", async () => {
  const changes: ((p: ReturnType<typeof firstSample>) => void)[] = [
    (p) => (p.startingCash = 100_001),
    (p) => (p.startDate = "2026-06-23"),
    (p) => p.signals.pop(),
    (p) => p.signals.reverse(),
    (p) => (p.signals[3].horizonDays = 46),
    (p) => (p.signals[15].reason += " "),
  ];
  for (const change of changes) {
    const { db, rows, updates } = table();
    const data = firstSample();
    change(data);
    rows.set("u1", saved(data));
    assert.deepEqual(await loadDemoPortfolio(db, "u1", () => assert.fail("replaced")), data);
    assert.equal(updates(), 0, change.toString());
  }
  // The same signals written by this version were somebody's choice.
  const { db, rows, updates } = table();
  rows.set("u1", saved(firstSample(), 2));
  await loadDemoPortfolio(db, "u1", () => assert.fail("replaced"));
  assert.equal(updates(), 0);
});

test("a row changed between reading and replacing is kept", async () => {
  const { db, rows } = table();
  rows.set("u1", saved(firstSample()));
  const changed = { ...firstSample(), startingCash: 5_000 };
  const first = async () => {
    rows.set("u1", { ...saved(changed), updated_at: "2026-12-27T11:00:00+00:00" });
    return firstDemoPortfolio();
  };
  assert.deepEqual(await loadDemoPortfolio(db, "u1", first), changed);
});
