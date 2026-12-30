// Run: pnpm --filter web test
// The questions themselves are tried on a database in packages/data-jobs/test/projection-locks.test.ts. All numbers are invented.
import assert from "node:assert/strict";
import { test } from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Query } from "@/lib/falcon/db";
import { projectionOf, readRecord, type Outcome } from "./read";

Object.assign(globalThis, { React });
require.extensions[".css"] = (module) => {
  module.exports = new Proxy({}, { get: (_, name) => (name === "__esModule" ? undefined : String(name)) });
};

const LOCK = { models: [{ version: "1" }, { version: "2" }], shown: "2", day: "2026-12-28", late: false, reasons: { fund: "It is a fund." }, results_from: { 63: "2027-04-09", 252: "2028-01-07" } };
const numbers = (from: number) => [from, from + 1, from + 2, from + 3, from + 4, 0.56];
const ROW = { cik: 1, close: 111.25, points: [...numbers(100), ...numbers(200), ...numbers(300), ...numbers(400)], reason: "" };
const answers = (...rows: unknown[]) => (async () => rows) as unknown as Query;
const never = (async () => assert.fail("the database was asked")) as unknown as Query;
const noFile = async () => assert.fail("the file was read");
const gone = (async () => Promise.reject(Object.assign(new Error("no table"), { code: "42P01" }))) as unknown as Query;
const now = Date.parse("2026-12-30T12:00:00Z");
const production = { NODE_ENV: "production" };
const file = async () => JSON.stringify({ lock: { ...LOCK, day: "2026-12-21" }, stocks: [ROW] });

test("the version that the lock names, without the chance to be above the close", async () => {
  const got = await projectionOf(1, { prices: true, query: answers({ lock: LOCK, row: ROW }), env: production, now, local: noFile });
  const points = (from: number) => ({ p10: from, p25: from + 1, p50: from + 2, p75: from + 3, p90: from + 4 });
  assert.deepEqual(got, { version: "2", day: "2026-12-28", close: 111.25, late: false, months3: points(300), months12: points(400) });
  const first = await projectionOf(1, { prices: true, query: answers({ lock: { ...LOCK, models: LOCK.models.slice(0, 1), shown: "1" }, row: ROW }), env: production, now });
  assert.ok(first && "version" in first && first.version === "1" && first.months3.p10 === 100);
});

test("without the right to see prices nothing is asked and nothing is said", async () => {
  assert.equal(await projectionOf(1, { prices: false, query: never, env: { NODE_ENV: "development" }, local: noFile }), null);
  assert.equal(await readRecord({ prices: false, query: never }), null);
});

test("no projection: one sentence with the reason, and no number", async () => {
  const none = async (row: unknown, more = {}) => projectionOf(1, { prices: true, query: answers({ lock: { ...LOCK, ...more }, row }), env: production, now });
  assert.deepEqual(await none({ ...ROW, points: null, reason: "fund" }), { none: "It is a fund." });
  assert.deepEqual(await none(null), { none: "Falcon had no prices of this company on December 28, 2026." });
  for (const more of [{ missed: true }, { day: "2026-12-14" }]) assert.match(((await none(ROW, more)) as { none: string }).none, /^There is no projection for this week/);
  assert.deepEqual(await projectionOf(1, { prices: true, query: never, shown: false }), { none: "The projection did not pass its test, so it is not shown." });
});

test("the local file is read by a development server only, and only while nothing is locked", async () => {
  for (const env of [production, { NODE_ENV: "test" }, {}]) assert.deepEqual(await projectionOf(1, { prices: true, query: gone, env, now, local: noFile }), { none: "No projections are locked yet." });
  const env = { NODE_ENV: "development" };
  const got = await projectionOf("1", { prices: true, query: gone, env, now, local: file });
  assert.ok(got && "day" in got && got.day === "2026-12-21");
  assert.deepEqual(await projectionOf(1, { prices: true, query: gone, env, now, local: () => Promise.reject(new Error("no file")) }), { none: "No projections are locked yet." });
  const locked = await projectionOf(1, { prices: true, query: answers({ lock: LOCK, row: ROW }), env, now, local: noFile });
  assert.ok(locked && "day" in locked && locked.day === LOCK.day);
  await assert.rejects(projectionOf(1, { prices: true, query: (async () => Promise.reject(new Error("down"))) as unknown as Query, env, local: noFile }), /down/, "a database that does not answer is not the same as one without tables");
});

test("the record: only the day of the first results until there are some, then each version next to the simple method", async () => {
  const { default: Results } = await import("./Results");
  const html = (outcomes: Outcome[], more = {}) => renderToStaticMarkup(createElement(Results, { data: { weeks: 14, missed: 0, since: "2026-12-28", first: LOCK.results_from, outcomes, ...more } }));
  assert.match(html([], { weeks: 0, first: null, since: null }), /No projections are locked yet/);
  const empty = html([]);
  assert.match(empty, /The first results come on Apr 9, 2027\./);
  assert.doesNotMatch(empty, /<table|%|>0</);
  const one = { version: "1", sessions: 63, weeks: 1, finished: 4000, in50: 1900, in80: 3140, simple50: 1880, simple80: 3100, early: 31, unknown: 2 };
  const some = html([one, { ...one, version: "2", in50: 2000 }], { missed: 1 });
  for (const text of ["Version 1", "Version 2", "Last close, usual moves", "47.5%", "50.0%", "47.0%", "78.5%", "4,000", "The first results come on Jan 7, 2028.", "14 weeks since Dec 28, 2026, 1 more missed, overlapping"]) assert.ok(some.includes(text), text);
  assert.doesNotMatch(some, /target|will reach|upside|buy|—|·/i);
});
