import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_SPLIT, marketCategory, planRun, priorityTiers, readSplit, rotate, sp500, type Split } from "./schedule.ts";

const split = (over: Partial<Split> = {}): Split => ({ ...DEFAULT_SPLIT, ...over });

test("readSplit defaults to 16 hot and 14 warm calls with a market feed every third run", () => {
  assert.deepEqual(readSplit({}, 40), DEFAULT_SPLIT);
  assert.equal(DEFAULT_SPLIT.hot + DEFAULT_SPLIT.warm, 30);
});

test("readSplit takes the environment and always leaves room for the market feed and the tail", () => {
  const s = readSplit({ NEWS_SWEEP_HOT: "20", NEWS_SWEEP_WARM: "10", NEWS_SWEEP_MARKET_EVERY: "0", NEWS_SWEEP_HOT_MINUTES: "5" }, 40);
  assert.deepEqual([s.hot, s.warm, s.marketEvery, s.hotMinutes], [20, 10, 0, 5]);
  const tight = readSplit({ NEWS_SWEEP_HOT: "30", NEWS_SWEEP_WARM: "30" }, 40);
  assert.deepEqual([tight.hot, tight.warm], [30, 8]);
  const small = readSplit({}, 6);
  assert.deepEqual([small.hot, small.warm], [4, 0]);
  const junk = readSplit({ NEWS_SWEEP_HOT: "lots", NEWS_SWEEP_WARM: "" }, 40);
  assert.deepEqual([junk.hot, junk.warm], [16, 14]);
});

test("rotate walks the whole list in ceil(n / per) consecutive ticks, wrapping", () => {
  const list = Array.from({ length: 23 }, (_, i) => `S${i}`);
  for (const t0 of [0, 7, 29_400_123]) {
    const seen = new Set<string>();
    for (let t = t0; t < t0 + Math.ceil(23 / 5); t++) {
      const slice = rotate(list, t, 5);
      assert.equal(slice.length, 5);
      for (const s of slice) seen.add(s);
    }
    assert.equal(seen.size, 23);
  }
  assert.deepEqual(rotate(["A", "B"], 3, 5), ["B", "A"]);
  assert.deepEqual(rotate([], 3, 5), []);
  assert.deepEqual(rotate(["A"], 3, 0), []);
});

test("rotate hands consecutive ticks consecutive slices", () => {
  const list = Array.from({ length: 10 }, (_, i) => i);
  assert.deepEqual(rotate(list, 0, 4), [0, 1, 2, 3]);
  assert.deepEqual(rotate(list, 1, 4), [4, 5, 6, 7]);
  assert.deepEqual(rotate(list, 2, 4), [8, 9, 0, 1]);
});

test("marketCategory reads a feed every `every` ticks, general and merger in turn", () => {
  assert.deepEqual(
    Array.from({ length: 7 }, (_, t) => marketCategory(t, 3)),
    ["general", null, null, "merger", null, null, "general"],
  );
  assert.equal(marketCategory(5, 0), null);
  assert.equal(marketCategory(4, 1), "general");
  assert.equal(marketCategory(5, 1), "merger");
});

test("sp500 is today's list in Finnhub spelling", () => {
  const sp = sp500();
  assert.ok(sp.size > 490 && sp.size < 520);
  assert.ok(sp.has("AAPL") && sp.has("BRK.B") && !sp.has("BRK-B"));
});

const universe = ["AAA", "BBB", "BRK.B", "CCC", "DDD", "EEE", "FFF", "GGG", "HHH", "III"];
const spx = new Set(["CCC", "DDD", "BRK.B"]);

test("priorityTiers puts members, IPOs, earnings and the busiest names hot, the S&P 500 and later earnings warm", () => {
  const tiers = priorityTiers(
    universe,
    spx,
    {
      members: ["fff", "brk-b", "NOTLISTED"],
      ipos: ["GGG"],
      earnings: [
        { ticker: "HHH", day: 0 },
        { ticker: "EEE", day: 3 },
        { ticker: "III", day: 5 },
      ],
      busiest: ["AAA", "BBB"],
    },
    split({ busyHot: 1, busyWarm: 2 }),
  );
  assert.deepEqual(tiers.hot, ["AAA", "BRK.B", "FFF", "GGG", "HHH"]);
  assert.deepEqual(tiers.warm, ["BBB", "CCC", "DDD", "EEE"]);
});

test("priorityTiers caps hot at hot * hotMinutes in priority order and moves the rest to warm", () => {
  const tiers = priorityTiers(
    universe,
    new Set(),
    { members: ["III", "HHH"], ipos: ["GGG"], earnings: [{ ticker: "AAA", day: 0 }, { ticker: "BBB", day: -1 }], busiest: ["CCC"] },
    split({ hot: 1, hotMinutes: 3, busyHot: 5 }),
  );
  // Members, then IPOs, fill the three places; today's reporter, the busiest name and yesterday's reporter wait warm.
  assert.deepEqual(tiers.hot, ["GGG", "HHH", "III"]);
  assert.deepEqual(tiers.warm, ["AAA", "BBB", "CCC"]);
});

test("planRun spends exactly perRun calls: market, hot, warm, then the tail", () => {
  const tiers = { hot: Array.from({ length: 96 }, (_, i) => `H${i}`), warm: Array.from({ length: 540 }, (_, i) => `W${i}`) };
  const s = split();
  const withFeed = planRun(tiers, s, 303, 40);
  assert.equal(withFeed.market, "merger");
  assert.deepEqual([withFeed.hot.length, withFeed.warm.length, withFeed.tail], [16, 14, 9]);
  const without = planRun(tiers, s, 304, 40);
  assert.equal(without.market, null);
  assert.equal(without.tail, 10);
  assert.deepEqual(withFeed.sizes, { hot: 96, warm: 540, hotLap: 6, warmLap: 39 });
});

test("planRun's hot tier comes round within hotMinutes, and short tiers leave their calls to the tail", () => {
  const tiers = { hot: Array.from({ length: 96 }, (_, i) => `H${i}`), warm: ["W1", "W2"] };
  const s = split();
  const seen = new Set<string>();
  for (let t = 1000; t < 1000 + s.hotMinutes; t++) for (const x of planRun(tiers, s, t, 40).hot) seen.add(x);
  assert.equal(seen.size, 96);
  const plan = planRun(tiers, s, 1001, 40);
  assert.deepEqual([plan.warm.length, plan.tail], [2, 22]);
});
