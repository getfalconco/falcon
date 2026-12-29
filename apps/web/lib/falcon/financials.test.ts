import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { deflateRawSync } from "node:zlib";

import { FILE, allFinancials, financialsOf, inSharesOf, known, newShares, readFinancials, type Row, type Splits } from "./financials";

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
  assert.equal(inSharesOf(row({ figure: "shares", end: "2025-04-25", value: 100 }), LAST, company()), 400);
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
