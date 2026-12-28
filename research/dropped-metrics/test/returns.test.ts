import { test } from "node:test";
import assert from "node:assert/strict";
import { abnormal, entryIndex, hold, rawBefore, sharesAsOf, type Px } from "../src/lib/returns.ts";
import { clusteredOls, tQ } from "../src/lib/stats.ts";

// Ten trading days, 2024-07-04 (holiday) and the weekend missing.
const cal = ["2024-07-01", "2024-07-02", "2024-07-03", "2024-07-05", "2024-07-08", "2024-07-09", "2024-07-10", "2024-07-11", "2024-07-12", "2024-07-15"];
const px = (vals: (number | null)[], adj = (v: number) => v): Px[] => vals.flatMap((v, i) => (v === null ? [] : [{ date: cal[i]!, raw: v, adj: adj(v) }]));
const near = (a: number | null, b: number) => assert.ok(a !== null && Math.abs(a - b) < 1e-12, `${a} vs ${b}`);

test("entry: before the open is that day, during or after the session the next", () => {
  assert.equal(cal[entryIndex(cal, "2024-07-02T07:00:00")], "2024-07-02");
  assert.equal(cal[entryIndex(cal, "2024-07-02T09:29:59")], "2024-07-02");
  assert.equal(cal[entryIndex(cal, "2024-07-02T09:30:00")], "2024-07-03");
  assert.equal(cal[entryIndex(cal, "2024-07-02T16:05:00")], "2024-07-03");
});
test("entry: holiday and weekend releases wait for the next session", () => {
  assert.equal(cal[entryIndex(cal, "2024-07-03T16:05:00")], "2024-07-05");
  assert.equal(cal[entryIndex(cal, "2024-07-04T08:00:00")], "2024-07-05");
  assert.equal(cal[entryIndex(cal, "2024-07-06T12:00:00")], "2024-07-08");
});
test("return from entry close to exit close", () => {
  const h = hold(px([10, 11, 12, 13, 14, 15, 16, 17, 18, 19]), cal, 1, 6);
  assert.equal(h.status, "ok");
  near(h.ret, 16 / 11 - 1);
});
test("a 2-for-1 split in the window does not change the return", () => {
  const raw = [10, 10, 10, 5, 5, 5, 5, 5, 5, 5];
  const series = raw.map((v, i) => ({ date: cal[i]!, raw: v, adj: i < 3 ? v / 2 : v }));
  near(hold(series, cal, 1, 8).ret, 0);
});
test("no entry price: never an earlier one, at most three days later", () => {
  assert.equal(hold(px([10, null, null, null, null, null, 9, 9, 9, 9]), cal, 1, 8).status, "no entry price");
  assert.equal(hold(px([10, null, 12, 12, 12, 12, 12, 12, 12, 12]), cal, 1, 8).entryDate, "2024-07-03");
});
test("trading stops in the window: last price, then cash", () => {
  const h = hold(px([10, 10, 11, 12, null, null, null, null, null, null]), cal, 1, 9);
  assert.equal(h.status, "ended early");
  near(h.ret, 0.2);
});
test("only one price: no return is made up", () => assert.equal(hold(px([null, 10, null, null, null, null, null, null, null, null]), cal, 1, 9).ret, null));
test("later prices never change a return", () => {
  const a = px([10, 11, 12, 13, 14, 15, 16, 17, 18, 19]), b = px([10, 11, 12, 13, 14, 15, 16, 99, 98, 97]);
  assert.deepEqual(hold(a, cal, 1, 6), hold(b, cal, 1, 6));
});
test("market value uses a price from before entry and shares filed by then, split-adjusted", () => {
  assert.equal(rawBefore(px([10, 11, 12, 13, 14, 15, 16, 17, 18, 19]), cal, 3)!.raw, 12);
  const counts = [{ end: "2024-04-30", filed: "2024-05-05", val: 100 }, { end: "2024-07-02", filed: "2024-08-05", val: 500 }];
  assert.equal(sharesAsOf(counts, [], "2024-07-05")!.shares, 100);
  assert.equal(sharesAsOf(counts, [{ date: "2024-06-10", ratio: 2 }], "2024-07-05")!.shares, 200);
  assert.equal(sharesAsOf(counts, [{ date: "2024-07-09", ratio: 2 }], "2024-07-05")!.shares, 100);
  assert.equal(sharesAsOf(counts, [], "2024-05-01"), null);
});
test("abnormal return is own minus the peers' plain average", () => near(abnormal(0.1, [0.02, 0.04]), 0.07));
test("clustered error of a mean, checked by hand", () => {
  // Residuals 1,1,-1,-1 in clusters a,a,b,b: cluster sums 2,-2; V = (G/(G-1)) * 8/16.
  const f = clusteredOls([[1], [1], [1], [1]], [3, 3, 1, 1], ["a", "a", "b", "b"]);
  near(f.beta[0]!, 2);
  near(f.se[0]!, 1);
  assert.ok(Math.abs(tQ(0.05, 10) - 2.2281388) < 1e-5);
});
