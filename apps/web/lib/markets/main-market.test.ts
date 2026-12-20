// Run: cd packages/engine && node --import tsx --test ../../apps/web/lib/markets/main-market.test.ts
// The Markets page's main market: the pick, else the portfolio's, else the S&P 500, never the default while loading.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { chooseMainMarket, mainMarketState, resetMainMarketForTests, resolveMain, setDetectedMarkets } from "./main-market";

// A small in-memory localStorage, as in a browser.
const store = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};

beforeEach(() => {
  store.clear();
  resetMainMarketForTests();
});

test("order: the member's pick, then the portfolio's largest market, then the S&P 500", () => {
  assert.deepEqual(resolveMain({ choice: "XU100", detected: ["IXIC"] }), { main: "XU100", source: "choice", settled: true });
  assert.deepEqual(resolveMain({ choice: null, detected: ["IXIC", "SPX"] }), { main: "IXIC", source: "portfolio", settled: true });
  assert.deepEqual(resolveMain({ choice: null, detected: [] }), { main: "SPX", source: "default", settled: true });
});

test("while the portfolio's markets load, the main market is not settled (no S&P 500 meanwhile)", () => {
  assert.equal(resolveMain({ choice: null, detected: null }).settled, false);
  assert.equal(resolveMain(mainMarketState()).settled, false);
});

test("a page coming back writes 'loading' (null): the known market stays", () => {
  setDetectedMarkets(["IXIC"]);
  setDetectedMarkets(null);
  assert.equal(resolveMain(mainMarketState()).main, "IXIC");
});

test("the found markets survive a reload of the page", () => {
  setDetectedMarkets(["XU100", "SPX"]);
  resetMainMarketForTests();
  assert.deepEqual(resolveMain(mainMarketState()), { main: "XU100", source: "portfolio", settled: true });
});

test("a pick wins and 'Automatic' goes back to the portfolio's market", () => {
  setDetectedMarkets(["IXIC"]);
  chooseMainMarket("GDAXI");
  assert.equal(resolveMain(mainMarketState()).main, "GDAXI");
  chooseMainMarket(null);
  assert.equal(resolveMain(mainMarketState()).main, "IXIC");
});
