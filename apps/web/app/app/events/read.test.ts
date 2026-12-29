import assert from "node:assert/strict";
import { test } from "node:test";
import type { Query } from "@/lib/falcon/db";
import { guarded, companyOf } from "../data/read";
import { readList } from "../search/list";
import { NO_FILTERS, address, readFilters, strengthsOf } from "./filters";
import { collectedSince, countNew, isMark, readCompanyEvents, readEvents, readMark } from "./read";

const at = (time: string) => new Date(`2026-12-28T${time}Z`);
const row = (accession: string, more = {}) => ({ day: "2026-12-28", who: "1", accession, cik: "1", ticker: "A", company: "A Co", form: "8-K", items: [], type: "buyback", strength: "medium", evidence: "x", url: "https://www.sec.gov/a", happened_on: null, accepted_at: at("14:00:00"), seen_at: null, ...more });

test("an address becomes filters and back, and what makes no sense is left out", () => {
  assert.deepEqual(readFilters({}), NO_FILTERS);
  assert.deepEqual(readFilters({ from: "2026-02-30", page: "0", strength: "loud", mine: "yes", q: ["a"] }), NO_FILTERS);
  const f = { q: "a&b", from: "2026-01-02", to: "2026-02-03", type: "buyback", mine: true, strengths: ["strong" as const, "earnings" as const], page: 3 };
  assert.deepEqual(readFilters(Object.fromEntries(new URL(address(f), "https://x").searchParams)), f);
  assert.equal(address(NO_FILTERS), "/events");
});

test("strong and medium unless somebody chooses, and all of a type that was asked for", () => {
  assert.deepEqual(strengthsOf(NO_FILTERS), ["strong", "medium"]);
  assert.equal(strengthsOf({ ...NO_FILTERS, type: "earnings" }).length, 4);
  assert.deepEqual(strengthsOf({ ...NO_FILTERS, type: "earnings", strengths: ["unsorted"] }), ["unsorted"]);
});

test("filings of one company, day and type are one group", async () => {
  const query = (async () => [row("1"), row("2"), row("3", { type: "earnings" }), row("4", { who: "2" })]) as unknown as Query;
  const { groups, more } = await readEvents(query, NO_FILTERS);
  assert.deepEqual(groups.map((g) => g.events.map((e) => e.accession)), [["1", "2"], ["3"], ["4"]]);
  assert.equal(groups[0].events[0].acceptedAt, "2026-12-28T14:00:00.000Z");
  assert.equal(more, false);
});

test("one group more than a page says that there is a next one", async () => {
  const query = (async () => Array.from({ length: 51 }, (_, i) => row(String(i), { who: String(i) }))) as unknown as Query;
  const { groups, more } = await readEvents(query, NO_FILTERS);
  assert.deepEqual([groups.length, more], [50, true]);
  assert.equal((await readEvents(query, { ...NO_FILTERS, page: 200 })).more, false);
});

test("\"Mine\" is the companies it is given and nothing else, also when there is none", async () => {
  const asked: { sql: string; params: unknown[] }[] = [];
  const query = (async (sql: string, params: unknown[] = []) => (asked.push({ sql, params }), sql.includes("count(*)") ? [{ n: 0 }] : [])) as unknown as Query;
  const mine = { ...NO_FILTERS, mine: true };
  await readEvents(query, mine, ["1", "2"]);
  await readEvents(query, mine);
  await countNew(query, mine, "2026-12-28 13:45:14+00", ["1"]);
  assert.deepEqual(asked.map(({ sql, params }) => params[Number(/t\.cik = any\(\$(\d+)::bigint\[\]\)/.exec(sql)![1]) - 1]), [["1", "2"], [], ["1"]]);
  await readEvents(query, NO_FILTERS, ["1"]);
  assert.doesNotMatch(asked.at(-1)!.sql, /any\(\$\d+::bigint/);
});

/** Every question of this module and of the company lookup, with something nasty wherever a reader can type. */
const EVIL = "x'; drop table falcon.locks; --";
const all = (query: Query) => [
  () => readEvents(query, { q: EVIL, from: "2026-01-02", to: "2026-01-03", type: EVIL, mine: true, strengths: null, page: 2 }, [EVIL]),
  () => countNew(query, { ...NO_FILTERS, q: EVIL, mine: true }, "2026-12-28 13:45:14.580123+00", ["1"]),
  () => readCompanyEvents(query, "1", 1),
  () => readMark(query),
  () => collectedSince(query),
  () => companyOf(query, EVIL),
  () => readList(query),
];

test("what is not for anybody's eyes is never asked for, and what somebody types is never a part of the question", async () => {
  const asked: { sql: string; params: unknown[] }[] = [];
  const query = (async (sql: string, params: unknown[] = []) => (asked.push({ sql, params }), [{ name: "" }].slice(sql.includes("e.accession") ? 1 : 0))) as unknown as Query;
  for (const ask of all(query)) await ask();
  assert.ok(asked.length >= 9);
  for (const { sql, params } of asked) {
    assert.doesNotMatch(sql, /drop|\*(?!\))|\b(fresh|news|price|price_source|rule|rules|judged_as_of|also|reason)\b/);
    assert.equal(new Set(sql.match(/\$\d+/g) ?? []).size, params.length);
  }
});

test("nobody gets an answer without an account: every question asks first, and the database is not reached", async () => {
  const refused = guarded(() => Promise.reject(new Error("no")), (async () => assert.fail("reached")) as unknown as Query);
  for (const ask of all(refused)) await assert.rejects(ask, /^Error: no$/);
});

test("a mark is a moment of the database and nothing else", () => {
  for (const mark of ["2026-12-28 13:45:14.580123+00", "2026-12-28 13:45:14+05:30"]) assert.ok(isMark(mark), mark);
  for (const mark of ["", "now()", "2026-12-28T13:45:14Z", "2026-12-28 13:45:14+00; x"]) assert.ok(!isMark(mark), mark);
});
