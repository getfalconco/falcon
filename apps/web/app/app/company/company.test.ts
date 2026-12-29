// Run: pnpm --filter web test
import assert from "node:assert/strict";
import { test } from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Query } from "@/lib/falcon/db";
import { guarded } from "../data/read";
import type { FilesPack } from "../workflows/pack-files";
import { closesOf, loadCompany, readShown, tickerIn } from "./load";

// Next compiles the components otherwise: here they look for React, and every style is called by its own name.
Object.assign(globalThis, { React });
require.extensions[".css"] = (module) => {
  module.exports = new Proxy({}, { get: (_, name) => (name === "__esModule" ? undefined : String(name)) });
};

const DAYS = ["2026-12-18", "2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24"];
const CLOSES = [111.25, 122.5, NaN, 133.75, 144.125];
const records = {
  insider: [
    { at: Date.parse("2026-12-24T03:00:00Z"), side: "sold", value: 1_234_567, role: "CEO", planned: true, url: "https://www.sec.gov/i" },
    { at: Date.parse("2026-12-20T03:00:00Z"), side: "bought", value: 900, role: "10% owner", planned: false, url: "https://evil.example/i" },
  ],
  buybacks: [{ at: Date.parse("2026-12-22T14:00:00Z"), kind: "new", amount: null, url: "https://www.sec.gov/b" }],
  sheet: { at: Date.parse("2026-11-03T03:00:00Z"), end: "2026-09-30", until: "2027-04-18", debt: null, cash: 5_000_000, currency: "EUR", url: null },
  through: { insider: "2026-12-26", buybacks: "2026-12-26", sheet: "2026-12-26" },
};
const RECORDED = [{ type: "earnings", company: 0, at: Date.parse("2025-12-01T21:00:00Z") }, { type: "buyback", company: 0, at: Date.parse("2026-02-02T21:00:00Z") }, { type: "late", company: 1, at: Date.parse("2026-12-01T21:00:00Z") }, { type: "insider", company: 0, at: Date.parse("2026-12-24T03:00:00Z"), about: { side: "sold" } }];
/** Without `prices` whoever touches one fails. */
const pack = (prices: boolean, more = {}) => {
  const files = { days: DAYS, closes: DAYS.map((d) => Date.parse(`${d}T21:00:00Z`)), recorded: RECORDED, first: Int32Array.of(0), length: Int32Array.of(5), start: Int32Array.of(0), breaks: [[3]], placeOf: (cik: string) => (cik === "1" ? 0 : -1), recordsOf: () => records, ...more };
  for (const name of ["open", "close", "volume", "typical", "index"]) Object.defineProperty(files, name, { get: () => (prices ? Float32Array.from(CLOSES) : assert.fail("a price was read")) });
  return async () => files as unknown as FilesPack;
};
const filing = (day: string, type: string) => ({ day, who: "1", accession: day + type, cik: "1", ticker: "A", company: "A Co", form: "8-K", items: [], type, strength: "medium", evidence: "x", url: "https://www.sec.gov/a", happened_on: null, accepted_at: new Date(`${day}T15:00:00Z`), seen_at: null });
const base = (sql: string): unknown[] =>
  sql.includes("falcon.companies") ? [{ cik: "1", ticker: "A", name: "A Co", sector: null }] : sql.includes("array_agg") ? [{ day: "2026-12-22", types: ["buyback"] }] : sql.includes("origin") ? [{ day: "2026-12-22" }] : [filing("2026-12-22", "buyback")];
const asked = (prices: boolean, answers = base, files: () => Promise<FilesPack | null> = pack(prices)) => ({ ticker: "a", page: 1, prices, query: (async (sql: string) => answers(sql)) as unknown as Query, pack: files, failed: () => () => null });
async function render(data: NonNullable<Awaited<ReturnType<typeof loadCompany>>>, today = "2026-12-28", all = false) {
  const { default: Company } = await import("./Company");
  return renderToStaticMarkup(createElement(Company, { data, shown: { page: 1, all }, today, held: [] }));
}

test("without the right to see prices nobody gets one: none is read, none is in the data or the page, and nothing says that one is missing", async () => {
  // Every price of this pack fails the test when it is read.
  const data = (await loadCompany(asked(false)))!;
  assert.ok(!("closes" in data) && !("after" in data));
  const html = await render(data);
  for (const text of [JSON.stringify(data), html]) assert.doesNotMatch(text, /111\.25|122\.5|133\.75|144\.1|closes|chart|price|owner only|events like these/i);

  const mine = (await loadCompany(asked(true)))!;
  assert.deepEqual(mine.closes!.closes, [111.25, 122.5, null, 133.75, 144.125]);
  const page = await render(mine);
  assert.match(page, /Daily closes/);
  assert.match(page, /Up to Dec 24, 2026, the last day with a price/);
  // Everything else is the same for both.
  assert.deepEqual(mine.after, { cik: "1", kinds: [{ kind: "sold", last: "Dec 23, 2026" }, { kind: "buyback", last: "Feb 2, 2026" }] }, "only its own of the last 12 months");
  assert.match(page, /After events like these/);
  const { closes: _, after: __, ...rest } = mine;
  assert.deepEqual(rest, data);
});

test("without an account nothing is read", async () => {
  const query = guarded(() => Promise.reject(new Error("no")), (async () => assert.fail("reached")) as unknown as Query);
  await assert.rejects(loadCompany({ ...asked(true), query, pack: async () => assert.fail("read") }), /^Error: no$/);
});

test("what is not known is said and is never a zero, and only SEC's own pages become links", async () => {
  const html = await render((await loadCompany(asked(false)))!);
  assert.match(html, /Not known/);
  assert.match(html, /Size not known/);
  assert.match(html, /EUR 5 million/);
  assert.match(html, /\$1\.2 million/);
  assert.match(html, /Sector not known/);
  assert.doesNotMatch(html, /\$0|evil\.example|null|undefined|NaN/);
  assert.doesNotMatch(html, /—|·/);
  assert.match(await render((await loadCompany(asked(false)))!, "2027-05-01"), /This report is old/);
});

test("nothing found is not the same as not covered", async () => {
  const none = { insider: [], buybacks: [], sheet: null };
  const quiet = await render((await loadCompany(asked(false, base, pack(false, { recordsOf: () => ({ ...none, through: records.through }) }))))!);
  assert.match(quiet, /None reported from Dec 18, 2026 to Dec 26, 2026/);
  assert.doesNotMatch(quiet, /does not have these filings/);
  const uncovered = await render((await loadCompany(asked(false, base, pack(false, { recordsOf: () => ({ ...none, through: { insider: null, buybacks: null, sheet: null } }) }))))!);
  assert.equal(uncovered.split("does not have these filings").length, 4);
  assert.doesNotMatch(uncovered, /None/);
  assert.match(await render((await loadCompany(asked(false, base, pack(false, { placeOf: () => -1 }))))!), /not in the files/);
  assert.match(await render((await loadCompany(asked(false, base, async () => null)))!), /Could not read these/);
});

test("a company without events says since when they are collected, and an unknown one is no error", async () => {
  const quiet = (await loadCompany(asked(false, (sql) => (sql.includes("e.accession") ? [] : base(sql)))))!;
  assert.match(await render(quiet), /No events\. Falcon collects them since Dec 22, 2026/);
  assert.equal(await loadCompany(asked(true, () => [])), null);
});

test("the database may fail for the events alone", async () => {
  const data = (await loadCompany(asked(false, (sql) => (sql.includes("falcon.companies") ? base(sql) : assert.fail("down")))))!;
  assert.equal(data.events, null);
  assert.match(await render(data), /Could not read the events/);
});

test("closes: marks on the day or the next one with trading, a break where prices cannot be compared", async () => {
  const files = (await pack(true)())!;
  const got = closesOf(files, 0, [{ day: "2026-12-01", types: ["earnings"] }, { day: "2026-12-19", types: ["buyback"] }, { day: "2026-12-21", types: ["buyback", "delist"] }, { day: "2026-12-27", types: ["late"] }])!;
  assert.deepEqual(got.marks, [{ at: 1, types: ["buyback", "delist"] }]);
  assert.deepEqual(got.cuts, [3]);
  assert.equal(closesOf({ ...files, close: new Float32Array(5).fill(NaN) }, 0, []), null);
});

test("an address: other symbols pass, nonsense does not", () => {
  assert.equal(tickerIn("brk.b"), "brk.b");
  assert.equal(tickerIn("BRK%2FB"), "BRK/B");
  for (const bad of ["%E0%A4%A", "%00", "%3Cscript%3E", "", "%20", "x".repeat(21)]) assert.equal(tickerIn(bad), null, bad);
  assert.deepEqual(readShown({ page: "-1", trades: "x" }), { page: 1, all: false });
  assert.deepEqual(readShown({ page: "3", trades: "all" }), { page: 3, all: true });
});
