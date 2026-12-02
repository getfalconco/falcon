import assert from "node:assert/strict";
import test from "node:test";
import { collectArticles } from "./store.ts";

const now = Date.UTC(2026, 10, 29, 12);
const at = (daysAgo: number) => Math.floor((now - daysAgo * 86_400_000) / 1000);
const keepAfter = now - 14 * 86_400_000;

test("collectArticles merges an article found under two swept symbols into one row", () => {
  const into = new Map();
  const shared = { id: 1, headline: "Deal news", url: "https://x.test/1", datetime: at(1), related: "" };
  collectArticles(into, "AAA", [shared, { id: 2, headline: "Only AAA", url: "https://x.test/2", datetime: at(1) }], keepAfter, new Map());
  collectArticles(into, "BBB", [shared], keepAfter, new Map());
  assert.equal(into.size, 2);
  assert.deepEqual(into.get(1).symbols, ["AAA", "BBB"]);
  assert.deepEqual(into.get(2).symbols, ["AAA"]);
});

test("collectArticles skips articles past retention or missing a url, headline or time", () => {
  const into = new Map();
  collectArticles(
    into,
    "AAA",
    [
      { id: 1, headline: "Old", url: "https://x.test/1", datetime: at(20) },
      { id: 2, headline: "No url", datetime: at(1) },
      { id: 3, url: "https://x.test/3", datetime: at(1) },
      { headline: "No id", url: "https://x.test/4", datetime: at(1) },
      { id: 5, headline: "Kept", url: "https://x.test/5", datetime: at(2) },
    ],
    keepAfter,
    new Map(),
  );
  assert.deepEqual([...into.keys()], [5]);
});

test("collectArticles stores clickbait too (readers hide it; the news classification labels it impact none)", () => {
  const into = new Map();
  collectArticles(into, "MRVL", [{ id: 1, headline: "Buy, Sell Or Hold Marvell Stock At $141?", url: "https://x.test/1", datetime: at(1) }], keepAfter, new Map());
  assert.deepEqual(into.get(1).symbols, ["MRVL"]);
});
