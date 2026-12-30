import assert from "node:assert/strict";
import { test } from "node:test";
import type { Query } from "@/lib/falcon/db";
import { AT_ONCE, WAITING } from "@/lib/falcon/turns";
import { address, readFilters } from "./filters";
import { against, dueDays, isFilingDay, isSession, missingDays, statusOf, type Job, type Runs } from "./health";
import { browse, eventTypes, firstWithData, guarded, readChain, readHealth } from "./read";

/** A New York winter time. */
const ny = (day: string, time: string) => new Date(`${day}T${time}:00-05:00`);
const runs = (change: Partial<Runs> = {}): Runs => ({ lastOk: null, firstDay: null, days: [], failed: 0, error: null, ...change });

test("an address becomes filters, and what makes no sense is left out", () => {
  const none = { table: "events", q: "", from: "", to: "", type: "", page: 1 };
  assert.deepEqual(readFilters({}), none);
  assert.deepEqual(readFilters({ table: "users", from: "2026-02-30", to: "tomorrow", page: "-1", q: ["a", "b"] }), none);
  assert.deepEqual(readFilters({ page: "201" }).page, 1);
  assert.deepEqual(readFilters({ table: "prices", type: "earnings" }).type, "", "a type of another table");
  assert.deepEqual(readFilters({ table: "prices", type: "constructor" }).type, "");
  const all = { table: "prices", q: "a&b", from: "2026-01-02", to: "2026-02-03", type: "split", page: 3 } as const;
  assert.deepEqual(readFilters(Object.fromEntries(new URL(address(all), "https://x").searchParams)), all);
  assert.equal(address({ ...all, table: "events", q: "", from: "", to: "", type: "", page: 1 }), "/data?table=events");
  assert.equal(readFilters({ q: "GE" }, "prices").table, "prices", "the table that opens first");
  assert.equal(readFilters({ table: "events" }, "prices").table, "events");
});

test("each source has the jobs' own deadline, also over a weekend with a holiday", () => {
  // Christmas 2026 is a Friday: the sessions are Wed 23, Thu 24, Mon 28.
  const newest = (job: Job, day: string, time: string) => dueDays(job, ny(day, time)).at(-1);
  assert.equal(newest("prices", "2026-12-24", "11:59"), "2026-12-22");
  assert.equal(newest("prices", "2026-12-24", "12:00"), "2026-12-23");
  assert.equal(newest("prices", "2026-12-27", "09:00"), "2026-12-24");
  assert.equal(newest("options", "2026-12-28", "19:59"), "2026-12-23");
  assert.equal(newest("options", "2026-12-28", "20:00"), "2026-12-24");
  assert.equal(newest("events", "2026-12-22", "22:59"), "2026-12-21");
  assert.equal(newest("events", "2026-12-22", "23:00"), "2026-12-22");
  assert.deepEqual(dueDays("results", ny("2026-12-24", "12:00")), ["2026-12-23"], "only the newest session is measured");
});

test("the exchanges and SEC close on different days", () => {
  for (const day of ["2026-10-12", "2026-11-11"]) assert.deepEqual([isSession(day), isFilingDay(day)], [true, false], day);
  assert.deepEqual([isSession("2027-03-26"), isFilingDay("2027-03-26")], [false, true], "Good Friday");
  assert.deepEqual([isSession("2027-12-31"), isFilingDay("2027-12-31")], [true, false], "New Year's Day is a Saturday");
  for (const day of ["2026-12-25", "2027-01-18", "2027-05-31", "2028-02-21", "2028-11-23", "2027-01-02"]) assert.ok(!isSession(day) && !isFilingDay(day), day);
});

test("a source's status: not running, on time, late, broken", () => {
  const now = ny("2026-12-22", "13:00");
  const ok = { lastOk: ny("2026-12-22", "02:00"), firstDay: "2026-12-17" };
  assert.equal(statusOf("prices", runs(), now), "Not running yet");
  assert.equal(statusOf("prices", runs({ failed: 1 }), now), "Broken", "it never worked");
  assert.equal(statusOf("prices", runs({ ...ok, days: ["2026-12-17", "2026-12-18", "2026-12-21"] }), now), "OK", "the days before the first run do not count");
  assert.equal(statusOf("prices", runs({ ...ok, days: ["2026-12-17", "2026-12-18"] }), now), "Late");
  assert.deepEqual(missingDays("prices", runs({ ...ok, days: ["2026-12-17", "2026-12-21"] }), now), ["2026-12-18"], "a hole in the middle");
  const all = { ...ok, days: ["2026-12-17", "2026-12-18", "2026-12-21"] };
  assert.equal(statusOf("prices", runs({ ...all, failed: 1 }), now), "OK", "one failure is tried again");
  assert.equal(statusOf("prices", runs({ ...all, failed: 2 }), now), "Broken");
});

test("the newest day stands against the middle of the days before it", () => {
  const days = [3, 10, 12, 100].map((rows, i) => ({ day: `2026-12-${20 - i}`, rows }));
  assert.deepEqual(against(days), { latest: { day: "2026-12-20", rows: 3 }, normal: 12 });
  assert.deepEqual(against(days.slice(0, 3)).normal, 11);
  assert.deepEqual(against(days.slice(0, 1)).normal, null);
  assert.deepEqual(against([]), { latest: null, normal: null });
});

/** A database with some of the tables. Asking for one that is not there fails, as the real one does. */
const database = (tables: string[], asked: { sql: string; params: unknown[] }[] = []): Query =>
  (async (sql: string, params: unknown[] = []) => {
    asked.push({ sql, params });
    if (sql.includes("to_regclass")) return (params[0] as string[]).map((name) => ({ name, there: tables.includes(name) }));
    for (const name of ["events", "option_snapshots", "lock_results"]) if (new RegExp(`falcon\\.${name}\\b`).test(sql) && !tables.includes(name)) throw new Error(`no table ${name}`);
    if (sql.includes("databento_month")) return [{ spent: 0.5, cap: 15 }];
    if (sql.includes("'import'")) return [{ day: "2026-12-27" }];
    if (sql.includes("from falcon.prices where")) return [{ day: "2026-12-24", rows: 5148 }];
    return [];
  }) as Query;

test("tables that are not there yet hold nothing, and are not asked", async () => {
  const health = await readHealth(database(["companies", "prices"]), ny("2026-12-27", "12:00"));
  const nothing = "Nothing is stored yet";
  assert.deepEqual(
    health.sources.map((s) => [s.name, s.status, s.note]),
    [["Events", "Not running yet", nothing], ["Prices", "Not running yet", "Copied on Dec 27, 2026"], ["Options", "Not running yet", nothing], ["Results", "Not running yet", nothing]],
  );
  assert.equal(health.sources[1].latest?.rows, 5148);
  assert.equal(firstWithData(health), "prices");
  assert.equal(firstWithData({ ...health, sources: health.sources.map((s) => ({ ...s, latest: { day: "2026-12-28", rows: 1 } })) }), "events");
  assert.equal(firstWithData({ ...health, sources: [] }), "events");
  await assert.rejects(readHealth(database([]), new Date()), /not there/);
});

test("nobody but the owner gets an answer: every function asks first, and the database is not reached", async () => {
  let asked = 0;
  const never = (async () => (asked++, [])) as Query;
  const refused = guarded(() => Promise.reject(new Error("no")), never);
  for (const table of ["events", "prices", "locks"] as const) await assert.rejects(browse(refused, readFilters({ table, q: "AAPL" })), /^Error: no$/);
  await assert.rejects(readHealth(refused, new Date()), /^Error: no$/);
  await assert.rejects(eventTypes(refused), /^Error: no$/);
  await assert.rejects(readChain(refused), /^Error: no$/);
  assert.equal(asked, 0);

  let checks = 0;
  await browse(guarded(async () => void checks++, never), readFilters({ table: "prices", q: "AAPL" }));
  assert.equal(checks, 3, "asked again for each of the three questions");
  assert.equal(asked, 3);
});

test("one person has two questions at the database at a time, and the others do not wait for them", async () => {
  const ends: (() => void)[] = [];
  const slow = (() => new Promise((done) => ends.push(() => done([])))) as Query;
  const as = (id: string) => guarded(async () => ({ id }), slow);
  const settle = () => new Promise((r) => setImmediate(r));
  const many = Array.from({ length: AT_ONCE + WAITING }, () => as("a")("select"));
  await settle();
  assert.equal(ends.length, AT_ONCE);
  await assert.rejects(as("a")("select"), { code: "TOO_MANY_AT_ONCE" });
  const other = as("b")("select");
  await settle();
  assert.equal(ends.length, AT_ONCE + 1);
  ends[AT_ONCE]();
  await other;
  for (let i = 0; i < ends.length; i++) {
    ends[i]();
    await settle();
  }
  assert.equal((await Promise.all(many)).length, AT_ONCE + WAITING);
  // A question that fails makes room as well.
  const broken = guarded(async () => ({ id: "a" }), (async () => Promise.reject(new Error("broken"))) as Query);
  for (let i = 0; i <= AT_ONCE; i++) await assert.rejects(broken("select"), /^Error: broken$/);
});

test("a ticker also finds the companies whose name begins with it, other words are looked for anywhere", async () => {
  const pattern = async (q: string, exact: boolean) => {
    const seen: unknown[] = [];
    const query = (async (sql: string, params: unknown[]) => {
      if (sql.includes("ilike")) seen.push(params[0]);
      return exact && sql.includes("ticker = $1") ? [{ cik: "1" }] : [];
    }) as Query;
    await browse(query, readFilters({ table: "prices", q }));
    return seen;
  };
  assert.deepEqual(await pattern("ge", true), ["ge %"]);
  assert.deepEqual(await pattern("50%_a", false), ["%50\\%\\_a%"]);
});

test("what somebody types never becomes a part of the question", async () => {
  const asked: { sql: string; params: unknown[] }[] = [];
  const evil = "x'; drop table falcon.locks; --";
  for (const table of ["events", "prices", "locks"] as const) await browse(database(["events", "lock_results"], asked), { table, q: evil, from: "2026-01-02", to: "2026-01-03", type: evil, page: 2 });
  assert.ok(asked.length >= 6);
  for (const { sql, params } of asked) {
    assert.ok(!sql.includes("drop"));
    assert.equal(new Set(sql.match(/\$\d+/g)).size, params.length);
  }
});

test("one row more than a page says that there is a next one, but not after the last page", async () => {
  const query = (async () => Array.from({ length: 51 }, () => ({}))) as unknown as Query;
  const f = readFilters({ table: "locks" });
  const first = await browse(query, f);
  assert.deepEqual([first.rows.length, first.more], [50, true]);
  assert.equal((await browse(query, { ...f, page: 200 })).more, false);
});
