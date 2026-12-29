// Run: pnpm --filter web test
// All companies and numbers here are made up.
import assert from "node:assert/strict";
import { test } from "node:test";
import { companyName, shortName } from "./names";
import { stepsOf } from "./steps";
import { cardsOf, partsOf, sentencesOf, withoutOf, type Facts, type Source, type Told } from "./telling";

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

const DAY = (n: number) => new Date(Date.UTC(2027, 0, n)).toISOString().slice(0, 10);
/** Days are their own places here: today is January 1. */
const fact = (id: string, more: Partial<Facts> & { end?: number; result?: number } = {}): Facts => {
  const { end = 60, result, ...rest } = more;
  return { id, name: id, short: false, profit: 10, share: 0.002, ends: DAY(end), endsAt: end, results: result ? DAY(result) : null, resultsAt: result ?? Infinity, sales: [], ...rest };
};
const cards = (...facts: Facts[]) => cardsOf(facts, 1).map((c) => [c.id, c.title, c.text]);
const sale = (amount: number, day: number, before = false) => ({ who: "An officer", amount, day: DAY(day), before });

test("cards: no reason, no card", () => {
  assert.deepEqual(cards(), []);
  assert.deepEqual(cards(fact("A"), fact("B", { profit: -49 }), fact("C", { result: 17 }), fact("D", { end: 10, result: 14 })), []);
});

test("cards: the rules in their order, one card for each position, three at most", () => {
  assert.deepEqual(cards(fact("Loss", { profit: -400, share: -0.081 })), [["Loss", "It is your biggest loss", "It is down $400, or 8.1% of what it was opened with. The trade runs until March 1."]]);
  const all = [fact("Loss", { profit: -400 }), fact("Sold", { sales: [sale(300_000, 1)] }), fact("Soon", { result: 16 }), fact("Missed", { end: 10, result: 13, short: true, profit: -50 })];
  assert.deepEqual(cards(...all).map(([id]) => id), ["Missed", "Soon", "Sold"]);
  assert.deepEqual(cards(all[3])[0], ["Missed", "It closes three days before its expected results", "The short ends at the open on January 10. Results of Missed are expected around January 13. It is also your biggest loss."]);
  assert.equal(cards(fact("A", { end: 10, result: 11 }))[0][1], "It closes a day before its expected results");
  assert.equal(cards(fact("A", { end: 10, result: 10 }))[0][1], "It closes on the day its results are expected");
  assert.deepEqual(cards(fact("A", { result: 14, short: true }))[0].slice(1), ["Its results are expected while you are short", "A is expected to publish around January 14. The short runs until March 1."]);
  assert.equal(cards(fact("A", { result: 14, ends: null, endsAt: Infinity }))[0][2], "A is expected to publish around January 14.");
});

test("cards: officers' sales, the newest first and the largest of the others", () => {
  const sales = [sale(45.3e6, 2, true), sale(1e6, 3), sale(522_960, 4)];
  assert.deepEqual(cards(fact("A", { sales }))[0].slice(1), ["An officer sold, and the filing does not call it planned", "It was $522,960, filed on January 4. Another sale of $45.3 million was filed on January 2, just before you bought."]);
  assert.match(cards(fact("A", { short: true, sales: sales.slice(0, 1) }))[0][2], /^It was \$45\.3 million, filed on January 2, just before the short was opened\.$/);
});

test("no sentence and no card tells anybody to do something or calls an expected day fixed", () => {
  const texts = [
    ...cards(fact("A", { end: 10, result: 12 }), fact("B", { result: 5 }), fact("C", { sales: [sale(1e6, 2)] })),
    ...cards(fact("A", { profit: -900 })),
  ].flatMap(([, title, text]) => [title, text]);
  for (const text of texts) {
    assert.doesNotMatch(text, /\b(should|must|consider|now is|sell|buy|close it|watch|recommend|will)\b|[—–·]/i);
    for (const one of text.split(". ")) if (/results|publish/i.test(one)) assert.match(one, /expected/);
  }
});

const source = (id: string, profit: number): Source => ({ id, ticker: id, name: `${id} Inc`, profit });
const bars = (parts: ReturnType<typeof partsOf>) => parts.map((p) => `${p.label} ${p.amount}`);

test("where the profit came from: the bars are the total, also when there are too many of them", () => {
  assert.deepEqual(bars(partsOf(250, [source("A", 300), source("B", -80)], [source("C", 29)], 1)), ["A 300", "Closed 30", "B -80"]);
  assert.deepEqual(bars(partsOf(-20, [], [source("A", 60), source("B", -80)], 2)), ["A 60", "B -80"]);
  const many = Array.from({ length: 20 }, (_, i) => source(`S${i}`, (i % 2 ? -1 : 1) * (i + 1) * 10));
  const parts = partsOf(400, many, [source("C", 500)], 12);
  assert.equal(parts.length, 9);
  assert.equal(parts.reduce((sum, p) => sum + p.amount, 0), 400);
  assert.deepEqual(parts.filter((p) => ["others", "closed"].includes(p.id)).map((p) => p.name), ["12 closed trades", "13 others"]);
});

test("without the one that did the most", () => {
  assert.equal(withoutOf(1210, [long("Rocket", 960), long("B", -40)], 0), "Without Rocket you would be up $250.");
  assert.equal(withoutOf(100, [long("Rocket", 960), long("B", -860)], 0), "Without Rocket you would be down $860.");
  assert.equal(withoutOf(-500, [long("A", -800), long("B", 300)], 0), "Without A you would be up $300.");
  assert.equal(withoutOf(-800, [long("A", -800)], 1), "Without A you would be where you started.");
  // It is the only trade, there is nothing to explain, or the result was made by what is closed.
  for (const said of [withoutOf(500, [long("A", 500)], 0), withoutOf(20, [long("A", 500), long("B", -480)], 0), withoutOf(500, [], 3), withoutOf(500, [long("A", -10)], 3)]) assert.equal(said, null);
});

test("the bars begin where the one before ended, also below the start", () => {
  const round = (n: number) => Math.round(n * 100) / 100;
  const shape = (amounts: number[], total: number) => {
    const { steps, zero } = stepsOf(amounts, total);
    return { bars: steps.map((s) => [round(s.top), round(s.size)]), zero: round(zero) };
  };
  assert.deepEqual(shape([100, -50], 50), { bars: [[0, 1], [0, 0.5], [0.5, 0.5]], zero: 1 });
  assert.deepEqual(shape([50, -100], -50), { bars: [[0, 0.5], [0, 1], [0.5, 0.5]], zero: 0.5 });
  assert.deepEqual(shape([0], 0), { bars: [[0, 0], [0, 0]], zero: 0 });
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
