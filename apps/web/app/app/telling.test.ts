// Run: pnpm --filter web test
// All companies and numbers here are made up.
import assert from "node:assert/strict";
import { test } from "node:test";
import { companyName, shortName } from "./names";
import { sentencesOf, type Told } from "./telling";

const long = (name: string, profit: number): Told => ({ name, short: false, profit });
const short = (name: string, profit: number): Told => ({ name, short: true, profit });
const NONE = { count: 0, profit: 0 };
const say = (open: Told[], closed = NONE) => sentencesOf(open, closed).map((s) => s.map((x) => x.text).join(""));

test("sentences: no trade yet, and everything closed", () => {
  assert.deepEqual(say([]), []);
  assert.deepEqual(say([], { count: 1, profit: -320 }), ["Your only trade is closed.", "It lost $320."]);
  assert.deepEqual(say([], { count: 2, profit: 1320 }), ["Both trades are closed.", "Together they made $1,320."]);
  assert.deepEqual(say([], { count: 14, profit: 90 }), ["All 14 trades are closed.", "Together they made $90."]);
  assert.deepEqual(say([], { count: 3, profit: 12 }), []);
});

test("sentences: one position", () => {
  assert.deepEqual(say([long("Alpha", 240)]), ["Your only position, Alpha, is up $240."]);
  assert.deepEqual(say([short("Alpha", -240)], { count: 1, profit: 75 }), ["Your only position, a short on Alpha, is down $240.", "The one closed trade made $75."]);
});

test("sentences: only gains, only losses", () => {
  assert.deepEqual(say([long("Alpha", 240), short("Beta", 60)]), ["Both positions are up, $300 together.", "Alpha made the most, $240."]);
  assert.deepEqual(say([long("Alpha", -40), long("Beta", -300), long("Gamma", -10)]), ["All three positions are down, $350 together.", "Beta lost the most, $300."]);
});

test("sentences: gains and losses, one side dominating, and a loss made by a few of many", () => {
  assert.deepEqual(say([short("Rocket", 960), short("Wal", -43), long("United", -720), long("Bank", -598), long("River", 395), long("Lin", -75), long("Lil", 244), long("Con", 583)]), [
    "Your two shorts made $917.",
    "The six stocks you bought are down $171 together.",
    "United and Bank alone lost $1,318.",
  ]);
  assert.deepEqual(say([short("Alpha", 500), long("Beta", -200)]), ["Your short on Alpha made $500.", "Beta, the one stock you bought, is down $200."]);
  // Only bought, most of it up: one group, and who made it.
  assert.deepEqual(say([long("Alpha", 900), long("Beta", 40), long("Gamma", 30), long("Delta", -60)]), ["The four stocks you bought are up $910 together.", "Alpha alone made $900."]);
  // The few are the group that was just named: not twice.
  assert.deepEqual(say([short("Alpha", -900), long("Beta", 100), long("Gamma", 100), long("Delta", 100)]), ["The three stocks you bought are up $300 together.", "Your short on Alpha lost $900."]);
});

test("sentences: tiny amounts are not worth one, unless they hide two large ones", () => {
  assert.deepEqual(say([long("Alpha", -5)]), []);
  assert.deepEqual(say([long("Alpha", -5), long("Beta", 8), short("Gamma", 0)]), []);
  assert.deepEqual(say([long("Alpha", -20), long("Beta", -10)]), []);
  assert.deepEqual(say([long("Alpha", -410), long("Beta", 400)]), ["Beta made $400, and Alpha lost $410."]);
});

test("sentences: the color of an amount is also in the words beside it", () => {
  const cases = [[long("A", 240), short("B", -900), long("C", -80)], [long("A", -400), long("B", 420)], [short("A", 70)], [long("A", -90), long("B", -100)]];
  for (const open of cases)
    for (const sentence of sentencesOf(open, { count: 2, profit: -70 }))
      sentence.forEach(({ tone }, i) => {
        if (!tone) return;
        const before = [...sentence.slice(0, i).map((x) => x.text).join("").matchAll(/\b(up|made|down|lost)\b/g)].at(-1)![1];
        assert.equal(tone, before === "up" || before === "made" ? "gain" : "loss");
      });
});

test("names as one says them", () => {
  const cases: [string, string, string][] = [
    ["ALPHA GROUP INC", "ALP", "Alpha Group"],
    ["BETA MATERIALS INC /DE", "BMAT", "Beta Materials"],
    ["JPMORGAN CHASE & CO", "JPM", "JPMorgan Chase"],
    ["UNITEDHEALTH GROUP INC", "UNH", "UnitedHealth Group"],
    ["KLA CORP", "KLAC", "KLA"],
    ["Gamma Motors, Inc.", "GAM", "Gamma Motors"],
    ["FIVE BELOW, INC", "FIVE", "Five Below"],
    ["INC", "INC", "INC"],
  ];
  for (const [filed, ticker, name] of cases) assert.equal(companyName(filed, ticker), name);
  assert.deepEqual(["UnitedHealth Group", "Lucid Holdings", "Group"].map(shortName), ["UnitedHealth", "Lucid", "Group"]);
});
