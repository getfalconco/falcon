import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BENCHMARK_ETFS, pricesUniverse } from "../src/prices/daily.ts";
import { STORY_TICKER_SOURCES, graphTickers, loadPitEdges, mergeUniverse, priceTicker } from "../src/prices/universe.ts";
import { loadGraph } from "../src/graph.ts";

describe("price universe", () => {
  it("tickers as prices_daily spells them; non-US shapes left out", () => {
    assert.equal(priceTicker("brk.b"), "BRK-B");
    assert.equal(priceTicker(" PHM "), "PHM");
    assert.equal(priceTicker("7203.T"), null);
    assert.equal(priceTicker("TOOLONGX"), null);
    assert.equal(priceTicker(null), null);
  });

  it("graph names and both ends of every edge, plus story and calendar tickers and the ETFs", () => {
    const graph = { names: { NVDA: "NVIDIA" }, edges: [{ from: "NVDA", to: "TSM" }, { from: "AMD", to: null }] };
    const pit = { edges: [{ from: "SNPS", to: "CDNS" }] };
    const u = pricesUniverse(mergeUniverse(graphTickers(graph, pit, null), ["PHM", "NVR", "URI", "brk.b", "PHM", "005930.KS"]));
    for (const t of ["NVDA", "TSM", "AMD", "SNPS", "CDNS", "PHM", "NVR", "URI", "BRK-B", ...BENCHMARK_ETFS]) assert.ok(u.includes(t), t);
    assert.equal(u.filter((t) => t === "PHM").length, 1);
    assert.ok(!u.includes("005930.KS"));
  });

  it("reads every story and calendar source, each on its own", () => {
    assert.deepEqual(
      STORY_TICKER_SOURCES.map((s) => s.name),
      ["news_items", "news_filings", "news_classifications", "news_claims", "calendar_events", "earnings_calendar"],
    );
    for (const s of STORY_TICKER_SOURCES) assert.match(s.sql, /^select distinct .* as t from public\./);
  });

  it("the committed graphs alone already reach past the graph's named companies", () => {
    const g = loadGraph();
    const all = mergeUniverse(graphTickers(g, loadPitEdges()));
    assert.ok(all.length >= Object.keys(g.names).length);
  });
});
