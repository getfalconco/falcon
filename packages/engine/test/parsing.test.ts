import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseEnv } from "../src/env.ts";
import { linksOf, relationFrom, walk, type Graph, type GraphEdge } from "../src/graph.ts";
import { filingsFromSubmissions, parseFilingIndex } from "../src/sec.ts";
import { htmlToText, quoteInDocument, sentences } from "../src/text.ts";
import { parseEarnings, quarterReportedOn, surprisePct } from "../src/yahoo.ts";

describe("text", () => {
  it("turns filing HTML into lines, dropping inline XBRL headers and entities", () => {
    const html = `<html><body><ix:header><ix:hidden>dei:Foo</ix:hidden></ix:header><p>Net sales of $1.622&#160;billion</p><table><tr><td>A</td><td>B</td></tr></table><p>Microchip&#8217;s results</p></body></html>`;
    const text = htmlToText(html);
    assert.ok(!text.includes("dei:Foo"));
    assert.ok(text.includes("Net sales of $1.622 billion"));
    assert.ok(text.includes("Microchip’s results"));
  });

  it("matches a quote across line breaks, curly quotes and table pipes", () => {
    const doc = "We compete mainly with Onto Innovation Inc., and KLA Corp., which manufacture and sell CD,\nthin films";
    assert.ok(quoteInDocument("We compete mainly with Onto Innovation Inc., and KLA Corp., which manufacture and sell CD, thin films", doc));
    assert.ok(!quoteInDocument("We compete mainly with Applied Materials", doc));
  });

  it("matches an elided quote only when the parts sit close together", () => {
    const doc = "the following customers each accounted for more than 10% of total revenues:\nYear Ended June 30, |\n2026 | 2025 |\nTaiwan Semiconductor Manufacturing Company Limited |";
    assert.ok(quoteInDocument("the following customers each accounted for more than 10% of total revenues: ... Taiwan Semiconductor Manufacturing Company Limited", doc));
    const far = `the following customers each accounted for more than 10% of total revenues: ${"x ".repeat(400)} Taiwan Semiconductor Manufacturing Company Limited`;
    assert.ok(!quoteInDocument("the following customers each accounted for more than 10% of total revenues: ... Taiwan Semiconductor Manufacturing Company Limited", far));
  });

  it("does not split sentences after Inc. or Co.", () => {
    assert.deepEqual(sentences("We use Amkor Technology, Inc. and ASE Co. for assembly. Next one."), [
      "We use Amkor Technology, Inc. and ASE Co. for assembly.",
      "Next one.",
    ]);
  });
});

describe("EDGAR", () => {
  it("reads a filing index's documents with their types", () => {
    const html = `<table class="tableFile" summary="Document Format Files"><tr><th>Seq</th></tr>
      <tr><td>1</td><td>8-K</td><td><a href="/ix?doc=/Archives/edgar/data/1/0001/a8k.htm">a8k.htm</a></td><td>8-K</td><td>1</td></tr>
      <tr><td>2</td><td>PRESS RELEASE</td><td><a href="/Archives/edgar/data/1/0001/ex991.htm">ex991.htm</a></td><td>EX-99.1</td><td>2</td></tr></table>`;
    const docs = parseFilingIndex(html);
    assert.equal(docs.length, 2);
    assert.equal(docs[0]!.url, "https://www.sec.gov/Archives/edgar/data/1/0001/a8k.htm");
    assert.equal(docs[1]!.type, "EX-99.1");
  });

  it("reads acceptance stamps as true UTC, older entries included", () => {
    // MCHP's file as read on 2026-11-16 (each stamp checked against its -index.htm "Accepted" line).
    const sub = {
      cik: "827054",
      name: "MICROCHIP TECHNOLOGY INC",
      filings: {
        recent: {
          accessionNumber: ["a-3", "a-2", "a-1", "a-0"],
          filingDate: ["2026-11-12", "2026-11-05", "2026-10-20", "2026-10-08"],
          // All true UTC: 16:05 EST, 16:18:06 EST (0000827054-26-000061), 16:10 EDT, 16:30 EDT.
          acceptanceDateTime: ["2026-11-12T21:05:00.000Z", "2026-11-05T21:18:06.000Z", "2026-10-20T20:10:00.000Z", "2026-10-08T20:30:00.000Z"],
          form: ["8-K", "8-K", "8-K", "8-K"],
          items: ["8.01", "2.02,9.01", "8.01", "8.01"],
          primaryDocument: ["d3.htm", "d2.htm", "d1.htm", "d0.htm"],
        },
      },
    };
    const fetchedAtMs = Date.parse("2026-11-12T22:00:00Z");
    const f = filingsFromSubmissions(sub, fetchedAtMs);
    assert.equal(f[0]!.acceptedAt, "2026-11-12T21:05:00.000Z");
    // 2026-11-05 16:18:06 EST is 21:18:06 UTC: an after-close release, not 11:18 during the session.
    assert.equal(f[1]!.acceptedAt, "2026-11-05T21:18:06.000Z");
    assert.equal(f[2]!.acceptedAt, "2026-10-20T20:10:00.000Z");
    assert.equal(f[3]!.acceptedAt, "2026-10-08T20:30:00.000Z");
    assert.deepEqual(f[1]!.items, ["2.02", "9.01"]);
    assert.equal(f[1]!.url, "https://www.sec.gov/Archives/edgar/data/827054/a2/d2.htm");
  });
});

describe("Yahoo earnings", () => {
  const json = {
    quoteSummary: {
      result: [
        {
          earnings: {
            earningsChart: {
              quarterly: [
                { fiscalQuarter: "2Q2026", actual: { raw: 1.66 }, estimate: { raw: 1.60841 }, periodEndDate: { fmt: "2026-06-30" }, reportedDate: { fmt: "2026-08-04" } },
                { fiscalQuarter: "3Q2026", actual: { raw: 2.09 }, estimate: { raw: 1.94529 }, periodEndDate: { fmt: "2026-09-30" }, reportedDate: { fmt: "2026-11-03" } },
              ],
            },
          },
        },
      ],
    },
  };

  it("parses quarters and computes the surprise from actual and estimate", () => {
    const q = parseEarnings(json);
    assert.equal(q.length, 2);
    assert.equal(q[1]!.surprisePct, 7.4);
    assert.equal(surprisePct(-2.03, -1.985), -2.3);
    assert.equal(surprisePct(1, 0), null);
  });

  it("finds the quarter reported on a filing date, a day either side allowed", () => {
    const q = parseEarnings(json);
    assert.equal(quarterReportedOn(q, "2026-11-04")?.fiscalQuarter, "3Q2026");
    assert.equal(quarterReportedOn(q, "2026-11-10"), null);
  });

  it("returns nothing for an error answer", () => {
    assert.deepEqual(parseEarnings({ quoteSummary: { result: null, error: { code: "Not Found" } } }), []);
  });
});

describe("graph", () => {
  const edge = (from: string, to: string, category: GraphEdge["category"], tier: GraphEdge["tier"] = "important"): GraphEdge => ({
    id: `${from}:${category}:${to}`,
    from,
    to,
    toName: to,
    category,
    tier,
    disclosedSharePct: null,
    quote: `${from} names ${to} as ${category} in its annual report.`,
    form: "10-K",
    filedAt: "2026-02-01",
    url: "https://www.sec.gov/Archives/x.htm",
    origin: "test",
  });
  const graph: Graph = {
    generatedAt: "2026-11-12T00:00:00Z",
    names: {},
    edges: [
      edge("NVDA", "TSM", "supplier", "critical"),
      edge("KLAC", "TSM", "customer", "critical"),
      edge("NVDA", "AMD", "competitor", "marginal"),
      edge("ANET", "NVDA", "competitor", "marginal"),
      edge("AMD", "TSM", "supplier", "critical"),
      edge("HPE", "AMD", "supplier", "critical"),
    ],
  };

  it("reads an edge from either side", () => {
    // NVIDIA's 10-K names TSMC a supplier: TSMC is NVIDIA's supplier, NVIDIA is TSMC's customer.
    assert.equal(relationFrom({ from: "NVDA", category: "supplier" }, "NVDA"), "supplier");
    assert.equal(relationFrom({ from: "NVDA", category: "supplier" }, "TSM"), "customer");
    assert.equal(relationFrom({ from: "KLAC", category: "customer" }, "TSM"), "supplier");
    assert.equal(relationFrom({ from: "INTC", category: "partner" }, "NVDA"), "peer");
  });

  it("lists TSMC's direct links", () => {
    const l = linksOf(graph, "TSM").map((x) => `${x.other}:${x.relation}`).sort();
    assert.deepEqual(l, ["AMD:customer", "KLAC:supplier", "NVDA:customer"]);
  });

  it("walks two links only through supply-chain companies, never back or twice", () => {
    const paths = walk(graph, "TSM", 2);
    const d2 = paths.filter((p) => p.degree === 2).map((p) => `${p.ticker} via ${p.via}`).sort();
    // HPE buys AMD processors (AMD is a TSMC customer); ANET is NVIDIA's competitor.
    assert.deepEqual(d2, ["ANET via NVDA", "HPE via AMD"]);
    // AMD is already direct, so NVDA -> AMD does not add it again at degree 2.
    assert.equal(paths.filter((p) => p.ticker === "AMD").length, 1);
    assert.ok(paths.every((p) => p.ticker !== "TSM"));
    assert.equal(paths.find((p) => p.ticker === "HPE")?.edges.length, 2);
  });
});

describe("env", () => {
  it("parses KEY=value lines with quotes and comments", () => {
    const e = parseEnv('A=1\nexport B="two words"\nC=three # note\n# D=4\nE=\'x y\'');
    assert.deepEqual(e, { A: "1", B: "two words", C: "three", E: "x y" });
  });
});
