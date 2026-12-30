import assert from "node:assert/strict";
import { test } from "node:test";
import { outside, eventsOf, insiderFile, layOut, nextDay, typesOf, typicalDollars, BOXES, type PriceRow } from "../src/pack.ts";
import { filersIn, filingsIn, knownUntil } from "../src/sec-list.ts";

const co = (cik: number, ticker: string) => ({ cik, ticker, name: ticker, sector: null, benchmark: false });
const NONE = new Set<string>();
const row = (cik: number, date: string, close: number, volume: number, split: number | null = null): PriceRow => ({ cik, date, open: close, close, volume, split });
const days = Array.from({ length: 30 }, (_, i) => `2026-01-${String(i + 1).padStart(2, "0")}`);

test("a split changes earlier prices and volumes, never the dollars; a missing day stays missing", () => {
  const { companies, blocks } = layOut([row(1, days[3]!, 51, 200, 2), row(1, days[0]!, 100, 100), row(1, days[1]!, 102, 100), row(2, days[2]!, 5, 10)], NONE, [co(1, "A"), co(3, "NONE"), co(2, "B")], days);
  assert.deepEqual(companies.map((c) => [c.ticker, c.first, c.start, c.length]), [["A", 0, 0, 4], ["B", 2, 4, 1]]);
  assert.deepEqual([...blocks.close], [50, 51, NaN, 51, 5]);
  assert.deepEqual([...blocks.volume], [200, 200, NaN, 200, 10]);
  assert.deepEqual([companies[0]!.splits, companies[0]!.breaks], [[[3, 2]], []]);
  assert.throws(() => layOut([row(1, "2026-02-01", 1, 1)], NONE, [co(1, "A")], days), /not a session/);
});

test("a break is on its day and changes no price", () => {
  const { companies, blocks } = layOut([row(1, days[0]!, 1, 100), row(1, days[1]!, 48, 100)], new Set([`1 ${days[1]}`]), [co(1, "A")], days);
  assert.deepEqual([[...blocks.close], companies[0]!.breaks], [[1, 48], [1]]);
});

test("the usual dollars need 60 sessions and use none after the day", () => {
  const dollars = Array.from({ length: 80 }, (_, i) => (i * 37) % 83);
  const got = typicalDollars(dollars);
  assert.ok(Number.isNaN(got[58]!));
  for (const i of [59, 60, 79]) {
    const w = dollars.slice(i - 59, i + 1).sort((a, b) => a - b);
    assert.equal(got[i], (w[29]! + w[30]!) / 2);
  }
  assert.equal(typicalDollars([...dollars.slice(0, 70), ...Array(10).fill(1e9)])[69], got[69]);
});

test("what a filing proves", () => {
  assert.deepEqual(typesOf({ form: "8-K", items: ["2.02", "5.02", "9.01"] }), ["earnings", "officer"]);
  assert.deepEqual(typesOf({ form: "8-K/A", items: ["4.02"] }), []);
  assert.deepEqual(typesOf({ form: "NT 10-Q", items: [] }), ["late"]);
  assert.deepEqual(typesOf({ form: "424B3", items: [] }), []);
});

test("events are by time, inside the covered days, and without a company's own listing", () => {
  const { companies } = layOut([row(1, days[0]!, 1, 1), row(1, days[29]!, 1, 1), row(2, days[5]!, 1, 1), row(2, days[29]!, 1, 1)], NONE, [co(1, "A"), co(2, "B")], days);
  const opens = days.map((d) => Date.parse(`${d}T14:30:00Z`) / 1000);
  const f = (accession: string, at: string, form: string, items: string[] = []) => ({ accession, at, form, items });
  const { events, early, listing } = eventsOf(
    new Map([
      [1, [f("late", "2026-01-31T12:00:00.000Z", "NT 10-K"), f("evening", "2026-01-30T22:31:00.000Z", "8-K", ["2.02"]), f("a", "2026-01-20T21:00:00.000Z", "8-K", ["2.02"])]],
      [2, [f("before", "2026-01-02T12:00:00.000Z", "8-K", ["5.02"]), f("own", "2026-01-07T12:00:00.000Z", "424B4"), f("b", "2026-01-18T12:00:00.000Z", "424B5")]],
    ]),
    companies, opens, "2026-01-30", { a: "early results" },
  );
  assert.deepEqual(events.accession, ["b", "a"]);
  assert.deepEqual([early, listing], [1, 1]);
  assert.deepEqual(events.kind, { 1: "early results" });
});

test("known until 17:30 on the last day SEC took filings: what came later is in the next day's list", () => {
  const at = Date.parse("2026-12-23T22:30:00Z") / 1000;
  for (const day of ["2026-12-23", "2026-12-24", "2026-12-27"]) assert.equal(knownUntil(day), at, day);
  assert.equal(knownUntil("2026-12-28"), Date.parse("2026-12-28T22:30:00Z") / 1000);
});

test("the next session and the night its prices are expected in", () => {
  assert.deepEqual(nextDay("2026-12-24"), { day: "2026-12-28", by: Date.parse("2026-12-29T08:00:00Z") / 1000 });
  assert.deepEqual(nextDay("2026-12-31"), { day: "2027-01-04", by: Date.parse("2027-01-05T08:00:00Z") / 1000 });
});

test("SEC's lists: only the forms asked for, with the item numbers", () => {
  const c = { accessionNumber: ["1", "2", "3"], acceptanceDateTime: ["2026-11-09T21:30:40.000Z", "2026-11-08T21:30:40.000Z", "2020-01-01T00:00:00.000Z"], form: ["8-K", "10-Q", "8-K"], items: ["8.01,9.01", "", "2.02"] };
  assert.deepEqual(filingsIn(c), [{ accession: "1", at: "2026-11-09T21:30:40.000Z", form: "8-K", items: ["8.01", "9.01"] }]);
  assert.deepEqual(filersIn("Form Type   Company Name\n8-K              ACME 12 CORP      320193      20261223    edgar/data/320193/0001.txt   \n10-D             X      5     20261223    edgar/data/5/2.txt"), [320193]);
});

test("the words for the page have no long dashes", () => {
  for (const b of Object.values(BOXES)) assert.doesNotMatch(b.why, /[\u2013\u2014]/);
});

test("prices from outside the table fill only the days it does not have, and only for companies in the pack", () => {
  const row = (cik: number, date: string, close = 1, more = {}) => ({ cik, date, open: close, close, volume: 1, split: null, ...more });
  const stored = [row(1, "2026-11-09", 50), row(2, "2026-11-09", 7)];
  const got = outside([row(1, "2026-11-06", 49), row(1, "2026-11-09", 999), row(3, "2025-01-10", 5, { break: true }), row(4, "2025-01-10"), row(3, "2026-12-28"), row(3, "2024-01-02")], stored, new Set([1, 2, 3]), "2026-12-24");
  assert.deepEqual(got.map((r) => [r.cik, r.date, r.close, r.break ?? false]), [[1, "2026-11-06", 49, false], [3, "2025-01-10", 5, true]]);
  // BNY Mellon's days from before it took its ticker: the table's rows of the fund that had it are out by then.
  assert.equal(outside([row(1390777, "2026-05-20", 130)], [row(1390777, "2026-05-21", 131)], new Set([1390777]), "2026-12-24").length, 1);
});

test("insider trades name nobody: people are numbered, and a company nobody reported for has no beginning", () => {
  const row = (cik: number, day: string, person: string, value = 10.4) => ({ cik, day, side: 1 as const, value, role: "CFO" as const, planned: false, accession: `${cik}${day}${person}`, person });
  const companies = [5, 6, 7].map((cik) => ({ cik, first: 0 })) as unknown as Parameters<typeof insiderFile>[1];
  const file = insiderFile([row(6, "2026-08-06", "9001"), row(5, "2026-08-05", "9002"), row(5, "2026-08-07", "9001"), row(5, "2026-08-07", "9003", 0.2)], companies, [0], "2026-08-07", new Map([[5, "2026-08-04"], [6, "2026-08-06"]]));
  assert.deepEqual([file.company, file.person], [[0, 1, 0], [0, 1, 1]]);
  assert.deepEqual(file.since, [Date.parse("2026-08-05T02:00:00Z") / 1000, Date.parse("2026-08-07T02:00:00Z") / 1000, null]);
  assert.doesNotMatch(JSON.stringify({ ...file, accession: [] }), /900/);
});
