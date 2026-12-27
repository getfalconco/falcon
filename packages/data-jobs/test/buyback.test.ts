import assert from "node:assert/strict";
import { test } from "node:test";
import { buybackIn, dated, linesAbout, outstandingOn, settle, sizeIn, type Buyback } from "../src/buyback.ts";

const DAY = "2024-10-29";
const read = (s: string, day = DAY) => {
  const t = buybackIn(linesAbout(`<p>${s}</p>`), day);
  return t && [t.kind, t.amount, t.part, t.shares];
};

test("new programs and increases are found with their size", () => {
  assert.deepEqual(read("On October 28, 2024, the Board of Directors of MSCI Inc. authorized a new share repurchase program with an aggregate value of up to $1.5 billion."), [0, 1.5e9, null, null]);
  assert.deepEqual(read("Ciena Announces $1 Billion Share Repurchase Authorization"), [0, 1e9, null, null]);
  assert.deepEqual(read("The Board authorized the Company to repurchase up to 1,000,000 shares of its common stock."), [0, null, null, 1_000_000]);
  assert.deepEqual(read("The Board of Directors has approved a new stock repurchase plan for up to 5% of the outstanding shares."), [0, null, 0.05, null]);
  assert.deepEqual(read("LKQ Corporation Announces $1 Billion Increase to its Stock Repurchase Program"), [1, 1e9, null, null]);
  assert.deepEqual(read("The Board increased its share repurchase program from $500 million to $800 million."), [1, 3e8, null, null]);
  assert.equal(sizeIn("increasing the previously available repurchase authorization by approximately $766 million", 1).amount, 766e6);
});

test("a program that gets longer and larger is an increase", () => {
  assert.equal(read("In October 2024, the Company's Board of Directors increased its share repurchase program to $100 million and extended its expiry to the end of 2028.")?.[0], 1);
});

test("a fresh date makes it news in spite of what is left of an older program, and a loan is not its size", () => {
  assert.deepEqual(read("On April 30, 2025, the Board of Directors approved a share repurchase program authorizing the Company to repurchase up to $20.0 million of its common stock inclusive of any amount that remains available.", "2025-05-01"), [0, 2e7, null, null]);
  assert.deepEqual(read("On January 16, 2025, the Board of Directors authorized the repurchase of up to 150,000 shares of common stock beginning January 17, 2025 and continuing for a year.", "2025-01-21"), [0, null, null, 150_000]);
  assert.deepEqual(read("With full availability on our $55 million credit facility, we have ample liquidity for a new share repurchase program."), [0, null, null, null]);
});

test("old news, shares bought, debt and plans are not", () => {
  for (const s of [
    "On November 22, 2021, the Board of Directors approved a share repurchase program of up to $200 million.",
    "In August 2024, the Board of Directors approved a new stock repurchase program of up to $10.0 million.",
    "As previously announced, the board of directors authorized a share repurchase program of up to $1.5 billion.",
    "The Company repurchased 1.6 million shares under the new share repurchase program for $60 million.",
    "The Board has authorized the repurchase of the remaining outstanding convertible senior notes due 2025.",
    "The board authorized the repurchase of up to $500 million of our outstanding convertible debt.",
    "The Company may announce a new share repurchase program next year.",
    "The Board approved the continuation of the share repurchase program.",
    "On October 28, 2024, Kulicke and Soffa issued a press release announcing that it has completed its $800 million share repurchase program, initiated in 2017.",
    "Flutter Entertainment plc announces launch of fifth tranche of share repurchase program",
    "Intuit's Board of Directors has authorized a series of common stock repurchase programs.",
    "PLUMAS BANCORP ANNOUNCES STOCK REPURCHASE PROGRAM EXTENSION",
    "Announces $90 million accelerated share repurchase to complete $150 million program",
    "Purchases are made pursuant to the company's share buyback program, authorizing the repurchase of up to 4,297,000 shares.",
  ]) assert.equal(read(s), null, s);
});

test("a date of these days beats an older one beside it", () => {
  assert.equal(dated("Following the authorization announced on September 9, 2024, we announced on October 29, 2024 a new program", DAY), false);
  assert.equal(dated("On September 9, 2024 the Board approved a new program", DAY), true);
  assert.equal(dated("a new program through December 31, 2026", DAY), false);
  assert.equal(dated("In October 2024 the Board approved", DAY), false);
  assert.equal(dated("On January 5 the Board approved", "2025-01-08"), false);
});

const row = (day: string, o: Partial<Buyback> = {}): Buyback => ({ cik: 7, day, at: `${day}T21:00:00.000Z`, accession: day, form: "8-K", kind: 0, amount: 1e8, part: null, shares: null, quote: "", worth: 1e9, outstanding: 1e7, ...o });
const kept = (rows: Buyback[]) => settle(rows).rows.map((r) => r.day);

test("a retelling is left out, and nothing later changes an earlier row", () => {
  assert.deepEqual(kept([row("2024-08-01"), row("2024-10-30")]), ["2024-08-01"]);
  assert.deepEqual(kept([row("2024-08-01"), row("2024-10-30", { amount: 2e8 })]), ["2024-08-01", "2024-10-30"]);
  assert.deepEqual(kept([row("2024-08-01"), row("2025-08-01")]), ["2024-08-01", "2025-08-01"]);
  assert.deepEqual(kept([row("2024-10-30"), row("2024-08-01")]), ["2024-08-01"]);
});

test("under 3% of the company's value is left out, an unknown size stays", () => {
  assert.deepEqual(settle([row("2024-08-01", { amount: 2.9e7 })]).out, { "under 3%": 1 });
  assert.equal(kept([row("2024-08-01", { amount: 3e7 })]).length, 1);
  assert.equal(kept([row("2024-08-01", { amount: 1e6, worth: null })]).length, 1);
  assert.equal(kept([row("2024-08-01", { amount: null, shares: 200_000 })]).length, 0);
  assert.equal(kept([row("2024-08-01", { amount: null, part: 0.05 })]).length, 1);
});

test("only a share count that was public on the day is used", () => {
  const shares = new Map([[7, [["2024-06-30", 100, 100], ["2024-07-26", 200, 30], ["2024-10-20", 900, 30]] as const]]);
  const none = () => 1;
  assert.equal(outstandingOn(shares, 7, "2024-08-10", none), null);
  assert.equal(outstandingOn(shares, 7, "2024-08-25", none), 200);
  assert.equal(outstandingOn(shares, 7, "2024-11-01", none), 200);
  assert.equal(outstandingOn(shares, 7, "2024-11-19", () => 0.1), 90);
  assert.equal(outstandingOn(shares, 7, "2026-01-01", none), null);
});
