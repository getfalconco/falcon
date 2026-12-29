// Run: pnpm --filter web test
// What the Portfolio page showed last: kept in the user's row, never trusted, and two tabs do not undo each other.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createClient } from "@supabase/supabase-js";
import { correctionsOf, loadShown, saveShown, withShown } from "./shown-store";
import type { Seen, SeenTrade } from "./workflows/model";

const SINCE = "2026-06-01T14:30:00.123Z";
const NOW = "2026-06-11T12:00:00.000Z";
const seen = (through: string, ...trades: SeenTrade[]): Seen => {
  const ended = trades.flatMap((t) => (t[2] !== null && t[3] !== null ? [t[3]] : []));
  return { through, signals: 0, coming: 0, closed: ended.length, open: trades.filter((t) => t[2] === null).length, result: ended.length > 0 ? ended.reduce((a, b) => a + b, 0) / ended.length : null, against: null, trades };
};
const AAA: SeenTrade = ["AAA", "2026-06-02", "2026-06-05", 0.012];

/** The table as the data API answers for it, without its policies: those are tested as SQL. */
function table({ broken = false } = {}) {
  const rows = new Map<string, Record<string, unknown>>();
  let writes = 0;
  const db = createClient("https://test.invalid", "test", {
    auth: { persistSession: false },
    global: {
      fetch: async (input, init) => {
        const url = new URL(String(input));
        if (broken) return Response.json({ code: "42703", message: "column does not exist" }, { status: 400 });
        const { prefer } = Object.fromEntries(new Headers(init?.headers));
        if (init?.method === "POST") {
          const row = JSON.parse(String(init.body));
          assert.match(prefer, /ignore-duplicates/);
          if (!rows.has(row.user_id)) rows.set(row.user_id, { ...row, updated_at: "2026-06-05T10:00:00+00:00" });
          writes++;
          return new Response(null, { status: 201 });
        }
        if (init?.method === "PATCH") {
          const change = JSON.parse(String(init.body));
          assert.deepEqual(Object.keys(change), ["shown"], "nothing older is written");
          for (const [id, row] of rows) {
            if (![...url.searchParams].every(([column, is]) => is === `eq.${row[column]}`)) continue;
            rows.set(id, { ...row, ...change, updated_at: `${row.updated_at}x` });
            writes++;
          }
          return new Response(null, { status: 204 });
        }
        const row = rows.get(url.searchParams.get("user_id")!.replace("eq.", ""));
        return Response.json(row ? [row] : []);
      },
    },
  });
  return { db, rows, writes: () => writes };
}
type Table = ReturnType<typeof table>;
/** One look at the page. */
async function look({ db }: Table, count: { seen?: Seen; then?: Seen }) {
  const was = await loadShown(db, "u1", SINCE);
  const kept = withShown(was, count, NOW);
  if (kept !== was) await saveShown(db, "u1", kept);
  return { asked: was.period.seen?.through, said: correctionsOf(kept.period) };
}

test("the first look makes the row, the next one compares with it, and the same again writes nothing", async () => {
  const t = table();
  assert.deepEqual(await look(t, { seen: seen("2026-06-05", AAA) }), { asked: undefined, said: [] });
  assert.deepEqual(t.rows.get("u1")!.data, { startingCash: 0, startDate: "2026-06-22", signals: [] }, "what an older version of the page can read");
  assert.deepEqual(await look(t, { seen: seen("2026-06-05", AAA), then: seen("2026-06-05", AAA) }), { asked: "2026-06-05", said: [] });
  assert.equal(t.writes(), 1);
  // Days before there was a day: nothing to keep.
  assert.deepEqual(await look(table(), {}), { asked: undefined, said: [] });
});

test("an older row stays as it is, whatever is in it", async () => {
  const t = table();
  const data = { startingCash: 0, startDate: "2026-06-22", signals: ["anything"] };
  t.rows.set("u1", { user_id: "u1", schema_version: 1, data, shown: null, updated_at: "2026-05-01T10:00:00+00:00" });
  await look(t, { seen: seen("2026-06-05", AAA) });
  const { shown, ...rest } = t.rows.get("u1")!;
  assert.deepEqual(rest, { user_id: "u1", schema_version: 1, data, updated_at: "2026-05-01T10:00:00+00:00x" });
  assert.deepEqual(shown, { seen: seen("2026-06-05", AAA) });
});

test("a trade that came out differently is said, and still said on the next look", async () => {
  const t = table();
  await look(t, { seen: seen("2026-06-05", AAA) });
  const is: SeenTrade = ["AAA", "2026-06-02", "2026-06-05", -0.03];
  const { said } = await look(t, { seen: seen("2026-06-10", is), then: seen("2026-06-05", is) });
  assert.deepEqual(said, ["The data was corrected, noticed on Jun 11, 2026. AAA opened on Jun 2, 2026: +1.20%, now -3.00%."]);
  assert.deepEqual((await look(t, { seen: seen("2026-06-10", is), then: seen("2026-06-10", is) })).said, said);
});

test("two tabs: the slower one does not write over what the faster one kept", async () => {
  const t = table();
  await look(t, { seen: seen("2026-06-05", AAA) });
  const [a, b] = [await loadShown(t.db, "u1", SINCE), await loadShown(t.db, "u1", SINCE)];
  await saveShown(t.db, "u1", withShown(a, { seen: seen("2026-06-10", AAA), then: seen("2026-06-05", AAA) }, NOW));
  await saveShown(t.db, "u1", withShown(b, { seen: seen("2026-06-09", AAA), then: seen("2026-06-05", AAA) }, NOW));
  assert.equal((t.rows.get("u1")!.shown as { seen: Seen }).seen.through, "2026-06-10");
});

test("what a user wrote there himself is no reason to fail, and moves no moment", async () => {
  const wrong = [null, "x", [1], { seen: { through: "yesterday" } }, { seen: seen("2026-06-05", AAA), since: "2020-01-01T00:00:00.000Z", until: "2020-02-01T00:00:00.000Z" }];
  for (const shown of wrong) {
    const t = table();
    t.rows.set("u1", { user_id: "u1", schema_version: 2, data: {}, shown, updated_at: "x" });
    const { period } = await loadShown(t.db, "u1", SINCE);
    assert.deepEqual([period.since, period.until], [SINCE, undefined], JSON.stringify(shown));
  }
  const sums = { signals: 0, closed: 1, open: 0, result: 0.1, against: null };
  assert.deepEqual(correctionsOf({ since: SINCE, corrected: [{ at: NOW, through: "2026-99-99", was: sums, is: { ...sums, closed: 2 }, trades: [] }] }), []);
});

test("another user's row and a database that does not answer are errors", async () => {
  const t = table();
  t.rows.set("u1", { user_id: "u2", schema_version: 2, data: {}, shown: null, updated_at: "x" });
  await assert.rejects(loadShown(t.db, "u1", SINCE), /another user/);
  await assert.rejects(loadShown(table({ broken: true }).db, "u1", SINCE), /Could not read/);
});

test("a long history fits into the row: the oldest corrections go first", async () => {
  const t = table();
  const trades = (day: number) => Array.from({ length: 300 }, (_, i): SeenTrade => [`TICKER${i}`, i === 0 ? "2026-06-01" : "2026-06-02", "2026-06-03", (i + day) / 1000]);
  let now = seen("2026-06-05", ...trades(0));
  await look(t, { seen: now });
  for (let i = 1; i <= 8; i++) {
    now = seen("2026-06-05", ...trades(i));
    await look(t, { seen: now, then: now });
  }
  const { shown } = t.rows.get("u1") as { shown: { seen: Seen; corrected: unknown[] } };
  assert.ok(JSON.stringify(shown).length < 170_001 && shown.corrected.length > 0 && shown.corrected.length < 8);
  assert.deepEqual(shown.seen, now);
});
