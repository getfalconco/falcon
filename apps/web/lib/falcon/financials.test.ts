import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { deflateRawSync } from "node:zlib";

import { FILE, allFinancials, canBeAll, comparableCounts, financialsOf, inSharesOf, known, mayBeOld, newShares, readFinancials, splitsOfPriceAlone, type Row, type Splits } from "./financials";

const FIGURES = ["revenue", "eps", "shares"];
/** The file as packages/data-jobs writes it (PACK.md): invented figures of two companies. */
function file(more: Record<string, unknown> = {}): string {
  const at = Date.UTC(2026, 1, 20, 22) / 1000;
  const block = (value: number) =>
    deflateRawSync(JSON.stringify({
      kind: "company", foreign: false,
      filings: { accession: ["0000000001-25-000001", "0000000001-26-000002"], form: [0, 1], at: [at - 9_000_000, at], end: [2025 * 12 + 8, 2025 * 12 + 11], currency: [0, 0] },
      rows: { figure: [0, 0, 1, 2], end: [2025 * 12 + 11, 2025 * 12 + 11, 2025 * 12 + 11, 20_500], months: [12, 3, 12, 0], value: [value, 170, 5, 1000], filing: [1, 1, 1, 1], tag: [0, 0, 1, 2], worked: [0, 1, 0, 0], other: [-1, 0, -1, -1] },
    }));
  const blocks = [block(500), block(900)];
  const companies = { 7: [0, blocks[0]!.length], 8: [blocks[0]!.length, blocks[1]!.length] };
  const head = Buffer.from(JSON.stringify({ format: 1, built: "2026-12-29T00:00:00.000Z", through: "2026-12-28", hidden: [], figures: FIGURES, tags: ["Revenues", "EarningsPerShareDiluted", ""], forms: ["10-Q", "10-K"], currencies: ["USD"], companies, ...more }));
  const length = Buffer.alloc(4);
  length.writeUInt32LE(head.length);
  const name = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "financials-")), "financials.bin");
  fs.writeFileSync(name, Buffer.concat([length, head, ...blocks]));
  return name;
}

test("one company out of the file, each figure with its filing", async () => {
  const name = file();
  const all = (await readFinancials(name, 8))!;
  assert.deepEqual([all.kind, all.through, all.rows.length, all.reports.length], ["company", "2026-12-28", 4, 2]);
  const [year, quarter, , shares] = all.rows;
  assert.deepEqual(year, { figure: "revenue", end: "2025-12-31", months: 12, value: 900, currency: "USD", at: Date.UTC(2026, 1, 20, 22), form: "10-K", url: "https://www.sec.gov/Archives/edgar/data/8/000000000126000002/0000000001-26-000002-index.htm", worked: false, also: null, tag: "Revenues" });
  assert.deepEqual([quarter!.worked, quarter!.also?.slice(-30)], [true, "0000000001-25-000001-index.htm"]);
  assert.equal(shares!.end, "2026-02-16", "shares are of a day, not of a month");
  assert.equal(await readFinancials(name, 9), null);
  assert.equal((await readFinancials(name, 7))!.rows[0]!.value, 500);
});

test("a figure that is right too seldom is not given out", async () => {
  assert.deepEqual((await readFinancials(file({ hidden: ["revenue"] }), 7))!.rows.map((r) => r.figure), ["eps", "shares"]);
});

test("a newer file at the same place is read anew, and one that is cut off is refused", async () => {
  const name = file();
  await readFinancials(name, 7);
  fs.writeFileSync(name, fs.readFileSync(file({ through: "2026-12-29.." })));
  assert.equal((await readFinancials(name, 7))!.through, "2026-12-29..");
  fs.writeFileSync(name, fs.readFileSync(name).subarray(0, -40));
  await assert.rejects(readFinancials(name, 8), /not whole/);
  await assert.rejects(readFinancials(file({ format: 2 }), 8), /another format/);
});

test("the newest file is found beside the pack; none, an old one or a broken one is no error", async (t) => {
  t.mock.method(console, "error", () => undefined);
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "pack-"));
  process.env.FALCON_WORKFLOW_DATA = folder;
  delete process.env.FALCON_READER_DATABASE_URL;
  const now = Date.parse("2026-12-29T12:00:00Z");
  assert.equal(await financialsOf(8, now), null);
  fs.copyFileSync(file(), path.join(folder, FILE));
  assert.equal((await financialsOf("8", now))!.rows.length, 4);
  assert.equal(await financialsOf(9, now), null);
  assert.equal(await financialsOf(8, now + 60 * 86_400_000), null, "a season of reports can be missing");
  fs.writeFileSync(path.join(folder, FILE), "not the file");
  assert.equal(await financialsOf(8, now), null);
});

const row = (more: Partial<Row>): Row => ({ figure: "revenue", end: "2025-12-31", months: 12, value: 1, currency: "USD", at: Date.UTC(2026, 1, 20), form: "10-K", url: "", worked: false, also: null, tag: "", ...more });

test("what was known on a day: the newest version before it, and a later wrong value changes nothing", () => {
  const rows = [row({ end: "2024-12-31", value: 400, at: 100 }), row({ value: 500, at: 200 }), row({ value: 480, at: 300 }), row({ months: 3, value: 170, at: 200 })];
  const before = known(rows, "revenue", 12, 300);
  assert.deepEqual(before.map((r) => r.value), [400, 500], "what comes at that moment is not known before it");
  assert.deepEqual(known([...rows, row({ value: 9e9, at: 400 }), row({ end: "2024-12-31", value: 9e9, at: 400 })], "revenue", 12, 300), before);
  assert.deepEqual(known(rows, "revenue", 12).map((r) => r.value), [400, 480]);
  assert.deepEqual(known(rows, "revenue", 3).map((r) => r.value), [170]);
});

const days = Array.from({ length: 400 }, (_, i) => new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10));
const company = (more: Partial<Splits> = {}): Splits => ({ days, splits: [[days.indexOf("2025-06-10"), 4]], breaks: [], ...more });
const LAST = days.at(-1)!;

test("figures for one share in the shares of another day", () => {
  assert.equal(newShares(company(), "2025-06-09", LAST), 4);
  assert.equal(newShares(company(), "2025-06-10", LAST), 1, "the day of the split already has the new shares");
  assert.equal(newShares(company({ breaks: [days.indexOf("2025-09-01")] }), "2025-06-09", LAST), null, "a jump that nobody could explain");
  const eps = row({ figure: "eps", value: 8, at: Date.parse("2025-05-01T21:00:00Z") });
  assert.equal(inSharesOf(eps, LAST, company()), 2);
  assert.equal(inSharesOf({ ...eps, at: Date.parse("2025-07-01T21:00:00Z") }, LAST, company()), 8, "filed after the split: already in new shares");
  assert.equal(inSharesOf(row({ figure: "shares", end: "2025-04-25", value: 100, at: Date.parse("2025-05-01T21:00:00Z") }), LAST, company()), 400);
  assert.equal(inSharesOf(row({ value: 77 }), LAST, company()), 77, "money stays");
});

test("before the first day of the prices a split is only known from the number of shares", () => {
  const eps = row({ figure: "eps", value: 8, at: Date.parse("2024-05-01T21:00:00Z") });
  const count = (end: string, value: number) => row({ figure: "shares", months: 0, end, value });
  assert.equal(inSharesOf(eps, LAST, company()), null);
  assert.equal(inSharesOf(eps, LAST, company(), [count("2024-04-20", 100), count("2025-01-20", 103)]), 2);
  assert.equal(inSharesOf(eps, LAST, company(), [count("2024-04-20", 100), count("2025-07-20", 412)]), 2, "the split that is known is taken off the later count");
  assert.equal(inSharesOf(eps, LAST, company(), [count("2024-04-20", 100), count("2025-01-20", 1000)]), null);
});

const counted = (end: string, filed: string, value: number) => row({ figure: "shares", months: 0, end, value, at: Date.parse(`${filed}T21:00:00Z`) });
const earned = (end: string, filed: string, value: number) => row({ figure: "eps", months: 3, end, value, at: Date.parse(`${filed}T21:00:00Z`) });
const by = (ratio: number, day = "2025-06-10", more: Partial<Splits> = {}) => company({ splits: [[days.indexOf(day), ratio]], ...more });

test("a count from before a split in a report from after it: in old shares or in new ones, by the count before it", () => {
  const first = counted("2025-04-25", "2025-05-01", 1000);
  for (const [ratio, old, anew] of [[0.1, 1050, 105], [4, 1050, 4200], [0.5, 990, 520]] as const) {
    for (const value of [old, anew]) {
      const last = counted("2025-06-05", "2025-06-12", value);
      const is = inSharesOf(last, LAST, by(ratio), [first, last])!;
      assert.ok(Math.abs(is - (value === old ? old * ratio : anew)) < 1e-6, `${ratio}: ${value} is ${is}`);
    }
  }
  // Told before the split: always the old shares, however far from the count before.
  const early = counted("2025-06-05", "2025-06-06", 105);
  assert.equal(inSharesOf(early, LAST, by(0.1), [first, early]), 10.5);
  // Counted after it: the new ones.
  const late = counted("2025-06-10", "2025-06-12", 300);
  assert.equal(inSharesOf(late, LAST, by(0.1), [first, late]), 300);
});

test("a count that nothing settles is not known, never a guess", () => {
  const first = counted("2025-04-25", "2025-05-01", 1000);
  const open = (value: number, rows: Row[], ratio = 0.1) => ((last) => inSharesOf(last, LAST, by(ratio), [...rows, last]))(counted("2025-06-05", "2025-06-12", value));
  assert.equal(open(400, [first]), null, "between the two");
  assert.equal(open(710, [first], 0.5), null);
  assert.equal(open(5000, [first]), null, "five times as many, or fifty");
  assert.equal(open(100, []), null, "nothing before it");
  // What a later report says does not help a day before it.
  assert.equal(open(100, [counted("2025-08-01", "2025-08-05", 100)]), null);
});

test("two splits in a short time are each taken once", () => {
  const two = company({ splits: [[days.indexOf("2025-06-10"), 0.1], [days.indexOf("2025-08-20"), 0.2]] });
  const [first, last, next] = [counted("2025-04-25", "2025-05-01", 1000), counted("2025-06-05", "2025-06-12", 110), counted("2025-08-15", "2025-08-22", 23)];
  assert.ok(Math.abs(inSharesOf(last, LAST, two, [first, last, next])! - 22) < 1e-9);
  assert.equal(inSharesOf(next, LAST, two, [first, last, next]), 23);
});

test("a split of the traded paper alone: the reports count on as before, so nobody knows how many papers there are", () => {
  const paper = [counted("2025-04-25", "2025-05-01", 1000), earned("2025-03-31", "2025-05-01", -0.4), counted("2025-07-25", "2025-08-01", 1010)];
  const last = paper[2]!;
  assert.deepEqual(splitsOfPriceAlone(by(0.05), paper).length, 1);
  assert.equal(inSharesOf(last, LAST, by(0.05), paper), null);
  assert.equal(inSharesOf(paper[1]!, LAST, by(0.05), paper), null);
  assert.equal(comparableCounts(paper[0]!, last, by(0.05), paper), false);
  // As many shares again soon after a real one: the earnings of the time before are told anew in the new shares.
  const real = [...paper, earned("2025-03-31", "2025-08-01", -8)];
  assert.deepEqual(splitsOfPriceAlone(by(0.05), real), []);
  assert.equal(inSharesOf(last, LAST, by(0.05), real), 1010);
  assert.equal(comparableCounts(paper[0]!, last, by(0.05), real), true);
  // A part of the company handed out: the price falls and every share is still one, but the counts before must not be multiplied.
  const part = [counted("2025-04-25", "2025-05-01", 1000), last];
  assert.equal(inSharesOf(last, LAST, by(1.5), part), 1010);
  assert.equal(comparableCounts(part[0]!, last, by(1.5), part), false);
  // A split that the counts went along with is none of these.
  assert.deepEqual(splitsOfPriceAlone(by(4), [counted("2025-04-25", "2025-05-01", 1000), counted("2025-07-25", "2025-08-01", 4020)]), []);
});

test("a number brought over a split has to be more than what is traded on a usual day", () => {
  assert.deepEqual([canBeAll(100, 1000, 40), canBeAll(100, 1000, 400), canBeAll(100, 1000, NaN), canBeAll(100, 100, 400), canBeAll(100, 100, NaN)], [true, false, false, true, true]);
});

test("all companies one after another, each as it is alone", async (t) => {
  t.mock.method(console, "error", () => undefined);
  // The folder of the test before: it is found once. The file in it is broken.
  const folder = process.env.FALCON_WORKFLOW_DATA!;
  const now = Date.parse("2026-12-29T12:00:00Z");
  assert.equal(await allFinancials(now), null);
  const name = file();
  fs.copyFileSync(name, path.join(folder, FILE));
  const got = new Map<string, unknown>();
  for await (const [cik, f] of (await allFinancials(now))!) got.set(String(cik), f);
  assert.deepEqual([...got.keys()], ["7", "8"]);
  assert.deepEqual(got.get("8"), await readFinancials(name, 8));
});

test("a number of shares may be out of date: by what the reports say and by what is traded, one rule at a time", () => {
  const day = "2026-12-01";
  const moment = Date.parse("2026-12-01T21:00:00Z");
  const days = ["2024-07-01", "2026-11-20", day];
  const none = { days, splits: [], breaks: [] };
  const told = (figure: Row["figure"], end: string, value: number, months: Row["months"] = 0, at = `${end}T21:00:00Z`): Row => ({ figure, end, months, value, currency: "USD", at: Date.parse(at), form: "10-Q", url: "", worked: false, also: null, tag: "" });
  const counts = (before: number, now: number, end = "2026-11-02") => [told("shares", "2026-08-03", before), told("shares", end, now)];
  const old = (rows: Row[], traded: number, company: Splits = none, worked = false) => mayBeOld(rows, day, moment, company, traded, worked);

  assert.equal(old(counts(1e6, 1.1e6), 5e3), false);
  assert.deepEqual([old([], 5e3), old(counts(1e6, 1e6), NaN)], [true, true], "no count, or nobody knows the usual trade");
  assert.deepEqual([old(counts(1e6, 1e6), 1.9e5), old(counts(1e6, 1e6), 2.1e5)], [false, true], "a fifth of all shares on a usual day");
  assert.deepEqual([old(counts(1e6, 1e6), 5e3, { ...none, splits: [[1, 2]] }), old(counts(1e6, 1e6), 5e3, { ...none, splits: [[1, 0.5]] })], [false, true], "only after a reverse split");
  // Issued many since the count before: known when it was once, and it goes on when it is much traded.
  assert.deepEqual([old(counts(1e6, 1.4e6), 5e3), old(counts(1e6, 1.4e6), 5e4)], [false, true]);
  assert.equal(old(counts(1e6, 7e5), 5e3), true, "nobody buys back that many: one of the two counts something else");
  // A later count changes nothing before it was told.
  assert.equal(old([...counts(1e6, 1e6), told("shares", "2026-11-30", 9e6, 0, "2026-12-02T21:00:00Z")], 5e3), false);

  // Over five months old: a report since then tells it only with the average of its quarter.
  const quarter = (end: string, average: number) => [told("netIncome", end, 2 * average, 3), told("eps", end, 2, 3)];
  const aged = [told("shares", "2026-03-30", 1e6), told("shares", "2026-06-15", 1e6)];
  assert.deepEqual([old(aged, 5e3), old([...aged, ...quarter("2026-09-30", 1.05e6)], 5e3), old([...aged, ...quarter("2026-09-30", 2e6)], 5e3)], [true, false, true]);

  // No single count in its reports: the averages of two quarters stand for it.
  const averages = (before: number, now: number) => [...quarter("2026-06-30", before), ...quarter("2026-09-30", now)];
  assert.deepEqual([old(averages(1e6, 1.1e6), 5e3, none, true), old(averages(1e6, 1.4e6), 5e3, none, true), old(averages(1e6, 6e5), 5e3, none, true)], [false, true, true]);
});
