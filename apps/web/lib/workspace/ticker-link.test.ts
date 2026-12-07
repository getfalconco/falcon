// Run: cd packages/engine && node --import tsx --test ../../apps/web/lib/workspace/ticker-link.test.ts
// The admin's ticker links into the member app (lib/workspace/ticker-link.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { appTickerUrl, cleanTicker } from "./ticker-link";

test("tickers are uppercased; anything else is refused", () => {
  assert.equal(cleanTicker(" aapl "), "AAPL");
  assert.equal(cleanTicker("BRK.B"), "BRK.B");
  assert.equal(cleanTicker("BF-B"), "BF-B");
  for (const bad of [null, "", "1ABC", "TOOLONGTICKER", "A B", "<script>", "AAPL&x=1"]) assert.equal(cleanTicker(bad), null, String(bad));
});

test("production links go to app.getfalcon.co, development to localhost on the same port", () => {
  assert.equal(appTickerUrl("AAPL", "https://admin.getfalcon.co", false), "https://app.getfalcon.co/app?ticker=AAPL");
  assert.equal(appTickerUrl("BRK.B", "http://admin.localhost:3000", true), "http://localhost:3000/app?ticker=BRK.B");
  assert.equal(appTickerUrl("A&B", "http://localhost:3000", true), "http://localhost:3000/app?ticker=A%26B");
});
