// Run: pnpm --filter web test
// "Is it growing?": the line and the bars. No number here is a real one.
import assert from "node:assert/strict";
import { test } from "node:test";
import { figuresOf } from "./figures";
import { legible } from "./bars";
import { columnsOf, growthLine, inUnit, nameOf } from "./growing";
import { reports, row, series } from "./invented";

const Q = "2026-09-30";
const TODAY = "2026-12-28";
const line = (rows: ReturnType<typeof row>[], today = TODAY) => growthLine(figuresOf(reports(rows)), today);
const sales = (...all: (number | null)[]) => series("revenue", 3, Q, all);
const profit = (...all: (number | null)[]) => series("netIncome", 3, Q, all);

test("the line: twelve months against the twelve before, a loss in dollars, and nothing for what is not known", () => {
  assert.equal(line([...sales(25, 25, 25, 25, 27, 27, 27, 28), ...profit(1, 1, 1, 1, 6, 6, 6, 8)]), "Sales +9%, profit margin 24%");
  assert.equal(line([...sales(25e6, 25e6, 25e6, 25e6, 20e6, 20e6, 20e6, 20e6), ...profit(1, 1, 1, 1, -3e6, 1e6, 0, 0)]), "Sales -20%, loss $2 million");
  assert.equal(line(sales(1e6, 1e6, 1e6, 1e6)), "Sales $4 million");
  assert.equal(line(profit(1e6, 1e6, 1e6, 1e6, 2e6, 1e6, 1e6, 1e6)), "Profit $5 million, +25%");
  assert.equal(line([...sales(1, 1, 1, 1, 1, null, 1, 1)]), "Not known, a figure is missing in its last reports");
  assert.equal(growthLine(null, TODAY), "Not known, no reports with figures");
  // Figures of long ago say when.
  assert.match(line(sales(1e6, 1e6, 1e6, 1e6), "2027-08-01"), /, to Sep 2026$/);
});

test("the bars: one unit for all, a year where it changes, and a loss below the line", () => {
  const drawn = columnsOf(figuresOf(reports([...sales(20e9, 21e9, 22e9), ...profit(2e9, -4e9, null)]))!)!;
  assert.deepEqual(drawn.all.map((c) => [c.name, c.sales, c.profit]), [["Mar '26", 20e9, 2e9], ["Jun", 21e9, -4e9], ["Sep", 22e9, null]]);
  assert.deepEqual([drawn.unit, drawn.loss, inUnit(20e9, drawn.by, drawn.digits)], ["billion dollars", true, "20.0"]);
  assert.equal(drawn.up.toFixed(4), (22 / 26).toFixed(4));
  // Small ones need more places to tell them apart.
  const small = columnsOf(figuresOf(reports(sales(1.21e9, 1.18e9)))!)!;
  assert.equal(inUnit(1.18e9, small.by, small.digits), "1.18");
  assert.equal(columnsOf(figuresOf(reports(profit(5, 6)))!)!.sales, false);
  assert.deepEqual([nameOf("2026-01-31"), nameOf("2026-01-31", "2025-10-31"), nameOf("2026-04-30", "2026-01-31")], ["Jan '26", "Jan '26", "Apr"]);
});

test("a number that is not zero never reads as zero, zero has no minus, and the unit stays that of the chart", () => {
  const drawn = columnsOf(figuresOf(reports([...sales(20e9, 3e6, 0, 40e3), ...profit(1, 1, 1, -60e6)]))!)!;
  assert.deepEqual([drawn.unit, drawn.all.map((c) => inUnit(c.sales!, drawn.by, drawn.digits))], ["billion dollars", ["20.0", "0.003", "0.0", "<0.001"]]);
  assert.deepEqual([-60e6, -4e6, -40e3, -0, -20e9].map((n) => inUnit(n, 1e9, 1)), ["-0.1", "-0.004", ">-0.001", "0.0", "-20.0"]);
  assert.deepEqual([legible(0.04, 0, { after: "%", plus: true }), legible(-0.3, 0, { after: "%", plus: true }), legible(0, 0, { after: "%", plus: true }), legible(9, 0, { plus: true })], ["+0.04%", "-0.3%", "0%", "+9"]);
  for (let power = -9; power < 4; power += 0.25) for (const n of [10 ** power, -(10 ** power)]) for (const digits of [0, 1, 2]) assert.match(legible(n, digits), /^>?<?-?[\d,.]*[1-9]/);
  // In the line too: a thin margin and a small change are not none.
  assert.equal(line([...sales(1e9, 1e9, 1e9, 1e9, 1e9, 1e9, 1e9, 1.012e9), ...profit(1e6, 1e6, 1e6, 1e6, 3e6, 3e6, 3e6, 3e6)]), "Sales +0.3%, profit margin 0.3%");
});
