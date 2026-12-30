/** What the page gets of a locked forecast, or the words for none. Numbers are invented. */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Query } from "@/lib/falcon/db";
import { priceText } from "./price-text";
import { forecastOf } from "./read";

const lock = {
  day: "2026-12-28", until: "2027-12-29", tested: 51,
  rows: { profit: ["Sales", "Profit margin", "Shares", "Profit per share", "Price to profit"], lender: ["Profit per share", "Price to profit"] },
  reasons: { takeover: "a signed takeover" },
};
const row = {
  cik: 1, close: 212, low: 178, mid: 238, high: 292, months3: 219, measured: "profit", one_time: true, reason: "",
  cells: "$99.4B|23.7%|1.90B|$12.40|17.1|$102.4B|22.5%|1.88B|$12.26|14.5|$107.5B|24.5%|1.85B|$14.24|16.7|$110.3B|25.5%|1.83B|$15.37|19.0",
};
const none = { ...row, cik: 2, low: null, mid: null, high: null, months3: null, measured: "", cells: "", one_time: false, reason: "takeover" };
const now = Date.parse("2026-12-30T12:00:00Z");
/** A database with one lock. `finished`: what the record has. */
const db = (locked: object | null, finished: object[] = []) => {
  const asked: string[] = [];
  const query = (async (sql: string) => (asked.push(sql), sql.includes("price_forecast_record") ? finished : locked ? [locked] : [])) as Query;
  return { query, asked };
};
const missing = (async () => Promise.reject(Object.assign(new Error("no table"), { code: "42P01" }))) as Query;

test("the locked table is given as it was locked, and the past only until the first forecasts are over", async () => {
  const { query, asked } = db({ lock, row });
  const got = await forecastOf(query, "1", { now });
  assert.ok(!("none" in got));
  const { rows, ...numbers } = got;
  assert.deepEqual(numbers, { day: "2026-12-28", close: 212, months3: 219, low: 178, mid: 238, high: 292, until: "2027-12-29", record: "Tested on the past: direction right in 51 of 100" });
  assert.deepEqual(rows[1], { name: "Profit margin", last: "23.7%", low: "22.5%", mid: "24.5%", high: "25.5%", note: "one-time losses left out" });
  assert.deepEqual(rows.filter((r) => r.note).length, 1);
  assert.deepEqual(rows.at(-1), { name: "Price to profit", last: "17.1", low: "14.5", mid: "16.7", high: "19.0" });
  await forecastOf(query, "1", { now: now + 60_000 });
  assert.equal(asked.filter((sql) => sql.includes("price_forecast_record")).length, 1, "counted once an hour");
  const later = await forecastOf(db({ lock, row }, [{ finished: 41200, right: 20900, error: 0.1345 }]).query, "1", { now: now + 2 * 3_600_000 });
  assert.equal("record" in later && later.record, "3 months: 41,200 finished, direction right in 51 of 100, middle error 13%");
});

test("why there is none, in a few words", async () => {
  const say = async (locked: object | null, at = now) => ((got) => ("none" in got ? got.none : null))(await forecastOf(db(locked).query, 2, { now: at }));
  assert.equal(await say({ lock, row: none }), "a signed takeover");
  assert.equal(await say({ lock, row: null }), "no prices of this company on December 28, 2026");
  assert.equal(await say(null), "none is made yet");
  assert.equal(await say({ lock, row }, now + 12 * 86_400_000), "none was made this week");
  assert.equal(await say({ lock: { day: "2026-12-28", missed: true }, row: null }), "none was made this week");
  await assert.rejects(forecastOf(db({ lock, row: { ...row, cells: "$1|2" } }).query, 1, { now }), /does not fit/);
});

test("without the tables only a development server reads its own file", async () => {
  const local = async () => JSON.stringify({ lock, stocks: [row, none] });
  const got = await forecastOf(missing, 1, { now: now + 10 * 3_600_000, env: { NODE_ENV: "development" }, local });
  assert.ok("mid" in got && got.mid === 238);
  assert.deepEqual(await forecastOf(missing, 1, { now, env: { NODE_ENV: "production" }, local: () => assert.fail("read on a live server") }), { none: "none is made yet" });
  assert.deepEqual(await forecastOf(missing, 1, { now, env: { NODE_ENV: "development" }, local: () => Promise.reject(new Error("no file")) }), { none: "none is made yet" });
  await assert.rejects(forecastOf((async () => Promise.reject(new Error("no connection"))) as Query, 1, { now }), /no connection/);
});

test("while the tables are missing no question goes to them, for it would cost the page a connection", async () => {
  // The module remembers that they are there, so this one is read anew.
  delete require.cache[require.resolve("./read")];
  const { forecastOf: anew } = require("./read") as { forecastOf: typeof forecastOf };
  let isThere = false;
  const asked: string[] = [];
  const query = (async (sql: string) => (asked.push(sql), sql.includes("to_regclass") ? [{ there: isThere }] : sql.includes("price_forecast_record") ? [] : [{ lock, row }])) as Query;
  const live = { now, env: { NODE_ENV: "production" }, local: () => assert.fail("read on a live server") };
  assert.deepEqual(await anew(query, 1, live), { none: "none is made yet" });
  assert.deepEqual(asked.filter((sql) => !sql.includes("to_regclass")), []);
  // The next page after the migration has them, and from then on nobody asks whether they are there.
  isThere = true;
  assert.ok("mid" in (await anew(query, 1, live)));
  asked.length = 0;
  assert.ok("mid" in (await anew(query, 1, live)));
  assert.ok(asked.length > 0 && !asked.some((sql) => sql.includes("to_regclass")));
});

test("prices are written in the digits in which the table adds up", () => {
  assert.deepEqual([priceText(1238, 1100), priceText(50, 49.99), priceText(3.1, 2.5)], ["$1,238", "$50.00", "$3.10"]);
});
