import { test } from "node:test";
import assert from "node:assert/strict";
import { flagDrops, renamedTo, similarity, type FlagMetric, type FlagRelease } from "../src/lib/flag.ts";
import { tokens } from "../src/lib/metrics.ts";
import { parseHtml } from "../src/lib/html.ts";
import { metricsOf } from "../src/lib/metrics.ts";

const periods = ["2018-03-31", "2018-06-30", "2018-09-30", "2018-12-31", "2019-03-31", "2019-06-30", "2019-09-30", "2019-12-31", "2020-03-31", "2020-06-30"];
const metric = (name: string, v: number): FlagMetric => ({ key: tokens(name), name, values: [v] });
function release(i: number, names: string[], over: Partial<FlagRelease> = {}): FlagRelease {
  const ms = names.map((n, k) => metric(n, 1000 + 37 * i + k));
  return { accession: `a${i}`, period: periods[i]!, unreadable: "", metrics: ms, bags: ms.map((m) => new Set(m.key)), rows: ms.map((m) => ({ label: m.name, nums: m.values })), exits: [], mentions: [], pointers: [], item201: false, saleNews: false, discontinued: false, reshaped: false, ...over };
}
const series = (has: number[], n = 9, name = "Total backlog") => Array.from({ length: n }, (_, i) => release(i, has.includes(i) ? [name, "Active customers"] : ["Active customers"]));

test("missing now, in 8 of 8 before: a drop", () => {
  const r = flagDrops(series([0, 1, 2, 3, 4, 5, 6, 7]), 8);
  assert.equal(r.status, "ok");
  assert.deepEqual(r.flags.map((f) => [f.metric.name, f.seen]), [["Total backlog", 8]]);
});
test("6 of 8 is enough, 5 of 8 is not", () => {
  assert.equal(flagDrops(series([2, 3, 4, 5, 6, 7]), 8).flags.length, 1);
  assert.equal(flagDrops(series([3, 4, 5, 6, 7]), 8).flags.length, 0);
});
test("fewer than 8 earlier releases: no judgement", () => {
  assert.equal(flagDrops(series([0, 1, 2, 3, 4, 5, 6], 8), 7).status, "short history");
});
test("still in the release: no flag", () => assert.equal(flagDrops(series([0, 1, 2, 3, 4, 5, 6, 7, 8]), 8).flags.length, 0));
test("still in a sentence with a figure: no flag", () => {
  const s = series([0, 1, 2, 3, 4, 5, 6, 7]);
  s[8]!.bags.push(new Set(tokens("Backlog at quarter end stood at a level of")));
  assert.equal(flagDrops(s, 8).flags.length, 0);
});
test("an unreadable exhibit now: unknown, not a drop", () => {
  const s = series([0, 1, 2, 3, 4, 5, 6, 7]);
  s[8]!.unreadable = "EX-99.2 unreadable";
  assert.equal(flagDrops(s, 8).status, "unreadable");
});
test("a skipped quarter: no judgement", () => {
  const s = series([0, 1, 2, 3, 4, 5, 6, 7], 10);
  assert.equal(flagDrops([...s.slice(0, 8), s[9]!], 8).status, "gap in releases");
});
test("later releases never change the answer", () => {
  const s = series([0, 1, 2, 3, 4, 5, 6, 7, 9], 10);
  assert.deepEqual(flagDrops(s, 8), flagDrops(s.slice(0, 9), 8));
  assert.equal(flagDrops(s, 8).flags.length, 1);
});
test("a line absent in the same quarter a year earlier: seasonal", () => {
  const r = flagDrops(series([0, 1, 2, 3, 5, 6, 7]), 8);
  assert.equal(r.flags.length, 0);
  assert.equal(r.seasonal.length, 1);
});
test("renamed: the earlier value stands in a new row", () => {
  const s = series([0, 1, 2, 3, 4, 5, 6, 7]);
  s[8]!.rows.push({ label: "Committed projects", nums: [2222, s[4]!.metrics[0]!.values[0]!] });
  const r = flagDrops(s, 8);
  assert.equal(r.flags.length, 0);
  assert.equal(r.renamed[0]!.to, "Committed projects");
  assert.equal(renamedTo(s[7]!.metrics[0]!, [{ value: 12 }], s[8]!, s[7]!), null);
});
test("the metric of a business that was sold: no flag", () => {
  const s = series([0, 1, 2, 3, 4, 5, 6, 7], 9, "Soda ash tons sold");
  s[8]!.exits.push(new Set(tokens("We completed the sale of our soda ash business")));
  const r = flagDrops(s, 8);
  assert.equal(r.flags.length, 0);
  assert.equal(r.sold.length, 1);
});
test("discontinued operations or realigned segments that are new now: no flag", () => {
  for (const key of ["discontinued", "reshaped", "saleNews"] as const) {
    const s = series([0, 1, 2, 3, 4, 5, 6, 7]);
    s[8]![key] = true;
    assert.equal(flagDrops(s, 8).flags.length, 0, key);
  }
});
test("a short-form release: no judgement", () => {
  const s = series([0, 1, 2, 3, 4, 5, 6, 7]);
  for (const r of s) r.rows = Array.from({ length: 100 }, (_, i) => ({ label: `x${i}`, nums: [1] }));
  s[8]!.rows = s[8]!.rows.slice(0, 30);
  assert.equal(flagDrops(s, 8).status, "abbreviated");
});
test("the release points to the 10-Q for the metric: moved, no flag", () => {
  const s = series([0, 1, 2, 3, 4, 5, 6, 7]);
  s[8]!.pointers.push(new Set(tokens("Backlog will be given in our quarterly report")));
  const r = flagDrops(s, 8);
  assert.equal(r.flags.length, 0);
  assert.equal(r.moved.length, 1);
});
test("names: spelling, synonyms and footnotes", () => {
  assert.equal(similarity(tokens("Same-store sales growth (1)"), tokens("Comparable store sales growth")), 1);
  assert.deepEqual(tokens("Backlog (in millions)"), ["backlog"]);
});
test("tables and bullets give metrics, accounting lines do not", () => {
  const p = parseHtml(`<table><tr><td>Backlog</td><td>$</td><td>1,234</td><td>1,100</td></tr><tr><td>Net income</td><td>5</td><td>4</td></tr><tr><td>Restricted stock units</td><td>50</td><td>40</td></tr></table><ul><li>Net revenue retention rate of 112%, up from 110%</li></ul>`);
  assert.deepEqual(metricsOf(p).map((m) => m.name), ["Backlog", "Net revenue retention rate"]);
});
