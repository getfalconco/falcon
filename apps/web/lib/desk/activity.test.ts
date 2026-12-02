import assert from "node:assert/strict";
import test from "node:test";
import { activityKind, articleResult, hostOf, newsResults } from "./activity";

test("activityKind: code and sandbox loads are coding, news only is search, the rest steps", () => {
  assert.equal(activityKind(["/quote NVDA", "/history NVDA 1y", "/filings NVDA 8-K"]), "steps");
  assert.equal(activityKind(["/load_prices SPY 2015-2025"]), "coding");
  assert.equal(activityKind(["/audit_run"]), "coding");
  assert.equal(activityKind(["/quote SPY"], 1), "coding");
  assert.equal(activityKind(["/news AAPL", "/article 144023649"]), "search");
  assert.equal(activityKind(["/news", "/quote AAPL"]), "steps");
  assert.equal(activityKind([]), "steps");
});

const list = JSON.stringify({
  source: "Falcon news store",
  sources: [
    { covers: ["articles"], label: "Reuters, 2026-11-20", when: { id: "11" } },
    { covers: ["articles"], label: "SEC EDGAR, 8-K, 2026-11-19", when: { id: "12" }, url: "https://www.sec.gov/Archives/edgar/data/1/0001-index.htm" },
  ],
  symbol: "NVDA",
  count: 2,
  articles: [
    { id: 11, kind: "news", published: "2026-11-20 10:00 ET", source: "Reuters, 2026-11-20", publisher: "Reuters", headline: 'Nvidia "beats" estimates', tickers: ["NVDA"], summary: "..." },
    { id: 12, kind: "filing", published: "2026-11-19 16:05 ET", source: "SEC EDGAR, 8-K, 2026-11-19", publisher: "SEC EDGAR", form: "8-K", items: ["2.02"], headline: "NVIDIA 8-K", tickers: ["NVDA"], summary: "..." },
  ],
  next_before: null,
});

test("newsResults reads headlines, publishers and filing links", () => {
  const r = newsResults(list);
  assert.equal(r.count, 2);
  assert.deepEqual(r.items, [
    { id: "11", kind: "news", publisher: "Reuters", headline: 'Nvidia "beats" estimates' },
    { id: "12", kind: "filing", publisher: "SEC EDGAR", headline: "NVIDIA 8-K", url: "https://www.sec.gov/Archives/edgar/data/1/0001-index.htm" },
  ]);
});

test("newsResults keeps the whole rows of a stored result cut short", () => {
  const cut = list.slice(0, list.indexOf("NVIDIA 8-K") + 3);
  const r = newsResults(cut);
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0]!.headline, 'Nvidia "beats" estimates');
});

test("articleResult and hostOf", () => {
  const a = articleResult(JSON.stringify({ id: 11, kind: "news", source: "Reuters", headline: "Nvidia beats", publisher: "Reuters", url: "https://www.reuters.com/x", content: "full_text", text: "..." }));
  assert.deepEqual(a, { headline: "Nvidia beats", publisher: "Reuters", url: "https://www.reuters.com/x" });
  assert.equal(articleResult('{"error":"No article"}'), null);
  assert.equal(hostOf("https://www.reuters.com/x"), "reuters.com");
  assert.equal(hostOf("nope"), null);
});
