import assert from "node:assert/strict";
import test from "node:test";
import { BENZINGA_DATETIME_LAG_S, collectArticles, collectFeed, publishedSeconds, collectNews } from "../src/sources/news/collect.ts";
import { feedIndex } from "../src/sources/news/market.ts";
import { DEFAULT_SPLIT } from "../src/sources/news/schedule.ts";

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

test("collectArticles keeps clickbait too (the classification labels it, withoutClickbait drops it)", () => {
  const into = new Map();
  collectArticles(into, "MRVL", [{ id: 1, headline: "Buy, Sell Or Hold Marvell Stock At $141?", url: "https://x.test/1", datetime: at(1) }], keepAfter, new Map());
  assert.deepEqual(into.get(1).symbols, ["MRVL"]);
});

test("Benzinga times are moved 4 hours later (Finnhub stores them 4 hours early, in summer and winter alike); other sources are kept", () => {
  assert.equal(BENZINGA_DATETIME_LAG_S, 14_400);
  // Broadcom's results, 2026-12-09 21:15 UTC: Finnhub's Benzinga item says 17:15 UTC, Yahoo's 21:15 UTC.
  const fetched = Date.parse("2026-12-09T21:20:00Z");
  const bz = Date.parse("2026-12-09T17:15:00Z") / 1000;
  assert.equal(publishedSeconds({ source: "Benzinga", datetime: bz }, fetched), Date.parse("2026-12-09T21:15:00Z") / 1000);
  assert.equal(publishedSeconds({ source: "Yahoo", datetime: bz }, fetched), bz);
  assert.equal(publishedSeconds({ source: "benzinga", datetime: bz }, fetched), bz); // only Finnhub's exact label
  // Summer (daylight time) too: a fixed offset, not a New York time read without its zone.
  const jul = Date.parse("2026-07-15T16:00:00Z") / 1000;
  assert.equal(publishedSeconds({ source: "Benzinga", datetime: jul }, Date.parse("2026-07-16T00:00:00Z")), jul + 14_400);
  // Never in the future: were Finnhub to fix its times, a new article is stored at the fetch time.
  assert.equal(publishedSeconds({ source: "Benzinga", datetime: Date.parse("2026-12-09T21:18:00Z") / 1000 }, fetched), fetched / 1000);
});

test("collectArticles and collectFeed store the corrected time and apply retention to it", () => {
  const into = new Map();
  const edge = Math.floor(keepAfter / 1000) - 3600; // an hour past retention as Finnhub says, three hours inside once corrected
  collectArticles(
    into,
    "AAA",
    [
      { id: 1, headline: "Benzinga item", url: "https://x.test/1", datetime: at(1), source: "Benzinga" },
      { id: 2, headline: "Yahoo item", url: "https://x.test/2", datetime: at(1), source: "Yahoo" },
      { id: 3, headline: "Benzinga at the edge", url: "https://x.test/3", datetime: edge, source: "Benzinga" },
      { id: 4, headline: "Yahoo at the edge", url: "https://x.test/4", datetime: edge, source: "Yahoo" },
    ],
    keepAfter,
    new Map(),
    now,
  );
  assert.equal(into.get(1).a.datetime, at(1) + 14_400);
  assert.equal(into.get(2).a.datetime, at(1));
  assert.equal(into.get(3).a.datetime, edge + 14_400);
  assert.equal(into.has(4), false);
  const feed = new Map();
  const index = feedIndex(["AAPL"], new Map([["AAPL", "Apple Inc."]]), new Set(["AAPL"]));
  collectFeed(feed, [{ id: 9, headline: "Apple raises prices", url: "https://x.test/9", datetime: at(1), source: "Benzinga" }], keepAfter, index, new Set(["AAPL"]), new Map([["AAPL", "Apple Inc."]]), now);
  assert.equal(feed.get(9)?.a.datetime, at(1) + 14_400);
});

/** Finnhub answered from `answer(path)`; every call's path is kept. */
function fakeFinnhub(t: { after: (fn: () => void) => void }, answer: (path: string) => { status?: number; body: unknown; remaining?: number }) {
  const real = globalThis.fetch;
  const calls: string[] = [];
  globalThis.fetch = (async (url: string) => {
    const path = String(url).replace("https://finnhub.io/api/v1", "");
    calls.push(path);
    const r = answer(path);
    const headers = { "x-ratelimit-remaining": String(r.remaining ?? 50), "x-ratelimit-reset": String(Math.floor(Date.now() / 1000) + 40) };
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200, headers });
  }) as typeof fetch;
  t.after(() => void (globalThis.fetch = real));
  return calls;
}
const recent = (id: number, headline: string) => ({ id, headline, url: `https://x.test/${id}`, datetime: Math.floor(Date.now() / 1000) - 3600, source: "Yahoo" });
const symbolOf = (path: string) => /symbol=([^&]+)/.exec(path)?.[1];

test("collectNews walks the tail from the cursor, returns the next one and leaves out seen ids", async (t) => {
  const universe = ["AAA", "BBB", "CCC", "DDD"];
  const calls = fakeFinnhub(t, (path) => ({ body: [recent(universe.indexOf(symbolOf(path)!) + 1, `${symbolOf(path)} news`)] }));
  const split = { ...DEFAULT_SPLIT, hot: 0, warm: 0, marketEvery: 0 };
  const opts = { key: "k", names: new Map<string, string>(), split, maxCalls: 3, intervalMs: 0 };
  const a = await collectNews({ ...opts, cursor: { universe, lastSymbol: "BBB", tick: 7 }, seen: [4] });
  assert.deepEqual(calls.map(symbolOf), ["CCC", "DDD", "AAA"]);
  assert.deepEqual(a.articles.map((r) => r.id).sort(), [1, 3]);
  assert.deepEqual(a.next, { universe, lastSymbol: "AAA", tick: 8 });
  assert.equal(a.stoppedBy, "calls");
});

test("collectNews stops short of Finnhub's minute, and a 429 leaves its symbol for the next batch", async (t) => {
  const universe = ["AAA", "BBB", "CCC"];
  const split = { ...DEFAULT_SPLIT, hot: 0, warm: 0, marketEvery: 0 };
  const opts = { key: "k", names: new Map<string, string>(), split, maxCalls: 3, intervalMs: 0, waitOnLimit: false, cursor: { universe } };
  let left = 11;
  const calls = fakeFinnhub(t, () => ({ body: [], remaining: --left }));
  const a = await collectNews(opts);
  assert.equal(a.stoppedBy, "limit");
  assert.equal(calls.length, 2); // 10 left is still allowed, 9 is not
  assert.equal(a.next.lastSymbol, "BBB");
  fakeFinnhub(t, (path) => (symbolOf(path) === "BBB" ? { status: 429, body: {}, remaining: 0 } : { body: [] }));
  const b = await collectNews(opts);
  assert.equal(b.counts.rateLimited, 1);
  assert.equal(b.next.lastSymbol, "AAA");
});

test("collectNews with symbols asks for those alone and keeps the cursor", async (t) => {
  const calls = fakeFinnhub(t, (path) => ({ body: [recent(1, `${symbolOf(path)} news`)] }));
  const r = await collectNews({ key: "k", symbols: ["MSFT"], names: new Map(), intervalMs: 0, days: 2 });
  assert.deepEqual(calls.map(symbolOf), ["MSFT"]);
  assert.equal(r.articles[0]!.symbols[0], "MSFT");
  assert.equal(r.next.lastSymbol, null);
});
