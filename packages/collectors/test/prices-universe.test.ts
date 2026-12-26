import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BENCHMARK_ETFS, pricesUniverse } from "../src/sources/prices/collect.ts";
import { graphTickers, loadPitEdges, mergeUniverse, priceTicker } from "../src/sources/prices/universe.ts";
import { loadGraph } from "../src/shared/graph.ts";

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

  it("the committed graphs alone already reach past the graph's named companies", () => {
    const g = loadGraph();
    const all = mergeUniverse(graphTickers(g, loadPitEdges()));
    assert.ok(all.length >= Object.keys(g.names).length);
  });
});
