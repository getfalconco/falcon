// Run: pnpm --filter web test
// What companies told SEC, as the page counts with it: periods, bars, debt and cash, and the price against them. By hand.
import assert from "node:assert/strict";
import { test } from "node:test";
import { barsOf, endName, stepOf } from "./bars";
import { figuresOf, isOld, lastOf, twelveMonths } from "./figures";
import { LAST, dayAt, market, reports, row, series } from "./invented";
import { countSectors } from "./sectors";
import { sheetOf } from "./sheet";
import { newerOf, upTo } from "./reach";
import { multiplesOn, pastOf, sectorsOf, valuationOf, whyNone, type Valuation } from "./valuation";

const Q = "2026-09-30";
const shown = (v: Valuation) => ("none" in v ? assert.fail(v.none) : v);
const near = (a: unknown, b: number) => assert.ok(typeof a === "number" && Math.abs(a - b) < 1e-3 * Math.abs(b), `${a} is not ${b}`);

test("a period nobody told is null and never a zero, and a worked out one is marked", () => {
  const f = reports([...series("revenue", 3, Q, [100, null, 300]), ...series("netIncome", 3, Q, [10, -20, 30]), row("revenue", "2026-03-31", 3, 100, { worked: true, at: Date.parse("2026-05-30") }), row("freeCash", Q, 3, 5, { worked: true }), row("freeCash", "2025-12-31", 12, 9, { worked: true })]);
  const { quarters, years, currency, note } = figuresOf(f)!;
  assert.deepEqual(quarters.map((q) => q.end), ["2026-03-31", "2026-06-30", Q]);
  assert.deepEqual(quarters.map((q) => q.sales?.value ?? null), [100, null, 300]);
  assert.deepEqual(quarters.map((q) => q.margin), [0.1, null, 0.1]);
  assert.deepEqual([quarters[0].sales!.worked, quarters[2].sales!.worked, quarters[2].free!.worked, years[0].free!.worked], [true, undefined, true, undefined]);
  assert.deepEqual([currency, note], ["USD", null]);
  assert.match(quarters[2].sales!.url, /^https:\/\/www\.sec\.gov/);
  assert.equal(figuresOf(reports([])), null);
});

test("sums of twelve months: the year when it was just told, else four quarters, and none when one is missing", () => {
  const four = series("revenue", 3, Q, [1, 2, 3, 4]);
  assert.deepEqual(twelveMonths(reports(four), "revenue"), { value: 10, end: Q, worked: true });
  assert.equal(twelveMonths(reports(series("revenue", 3, Q, [1, null, 3, 4])), "revenue"), null);
  assert.equal(twelveMonths(reports([...four, row("revenue", Q, 12, 11)]), "revenue")!.value, 11);
  // A newer report without the figure: the old sum is not today's.
  assert.equal(twelveMonths(reports(four, { ends: ["2026-12-31"] }), "revenue"), null);
  // Before the last report was accepted there were only three.
  assert.equal(twelveMonths(reports(four), "revenue", Date.parse(Q) + 35 * 86_400_000), null);
  assert.deepEqual(lastOf(reports(four), "revenue", 3, 2).map((r) => r?.value), [3, 4]);
});

test("another currency is another table, and lenders, funds and foreign companies say what is missing", () => {
  const f = reports([...series("revenue", 12, "2025-12-31", [1, 2, 3]), row("revenue", "2025-12-31", 12, 7, { currency: "EUR", at: Date.parse("2026-04-01") })], { foreign: true });
  const { currency, quarters, years, note } = figuresOf(f)!;
  assert.deepEqual([currency, quarters.length, years.map((y) => y.sales!.value)], ["EUR", 0, [7]]);
  assert.match(note!, /once a year/);
  assert.match(figuresOf(reports([row("netIncome", Q, 3, 1)], { kind: "lender" }))!.note!, /only its profit/);
  // What the note says holds for the table: free cash means something else at a bank, and sales are from before it was one.
  for (const kind of ["lender", "fund"] as const) {
    const { quarters, years } = figuresOf(reports([row("netIncome", Q, 3, 5), row("freeCash", Q, 3, 7), row("revenue", "2021-12-31", 12, 9), row("netIncome", "2021-12-31", 12, 5)], { kind }))!;
    assert.deepEqual([...quarters, ...years].map((p) => [p.sales, p.free, p.margin, p.profit!.value]), [[null, null, null, 5], [null, null, null, 5]]);
  }
  assert.equal(isOld(reports([row("revenue", "2025-12-31", 12, 1)]), "2026-12-24"), true);
  assert.equal(isOld(f, "2026-12-24"), false);
});

test("bars: up from zero, down below it, one line at zero alone, and a place for each period", () => {
  assert.deepEqual(barsOf([50, null, 100]), { zero: 100, levels: [{ at: 100, value: 0 }, { at: 50, value: 50 }, { at: 0, value: 100 }], bars: [{ top: 50, height: 50, below: false }, null, { top: 0, height: 100, below: false }] });
  const both = barsOf([-100, 200])!;
  assert.deepEqual(both.levels.map((l) => l.value), [-100, 0, 100, 200]);
  near(both.zero, 200 / 3);
  assert.deepEqual(both.bars.map((b) => b!.below), [true, false]);
  assert.equal(barsOf([-5, -3])!.zero, 0);
  assert.ok(barsOf([0])!.levels.length >= 2);
  assert.equal(barsOf([null, null]), null);
  assert.deepEqual([stepOf(10), stepOf(100), stepOf(0.7)], [2.5, 25, 0.2]);
  assert.equal(endName(Q), "Sep 2026");
});

test("debt and cash: one place for the whole page, the newest report alone, the older file only where the reports have neither or an older sheet", () => {
  const older = { at: 1, end: "2026-06-30", until: "2026-12-31", debt: 999, cash: 888, currency: "USD", url: null };
  const told = reports([row("debt", "2026-06-30", 0, 70), row("cash", "2026-06-30", 0, 7), row("debt", Q, 0, 50), row("cash", Q, 0, 5), row("revenue", Q, 3, 1)]);
  const { debt, cash, end, old } = sheetOf(told, older, "2026-12-24")!;
  assert.deepEqual([debt, cash, end, old], [50, 5, Q, false]);
  // The newest report leaves the debt open: then it is not known, not the one of the quarter before and not the older file's.
  assert.equal(sheetOf(reports([row("debt", "2026-06-30", 0, 70), row("cash", Q, 0, 5)]), older, "2026-12-24")!.debt, null);
  assert.equal(sheetOf(reports([row("revenue", Q, 3, 1)]), older, "2026-12-24")!.debt, 999);
  // The other file has a newer one: the workflows' debt rule goes by it, so the page does too. Some days apart is the same quarter.
  const newer = sheetOf(told, { ...older, end: "2026-12-05", until: "2027-06-01" }, "2026-12-24")!;
  assert.deepEqual([newer.debt, newer.cash, newer.end], [999, 888, "2026-12-05"]);
  assert.equal(sheetOf(told, { ...older, end: "2026-10-04" }, "2026-12-24")!.debt, 50);
  assert.equal(sheetOf(null, older, "2027-01-01")!.old, true);
  assert.equal(sheetOf(told, null, "2027-06-01")!.old, true);
  assert.equal(sheetOf(null, null, "2026-12-24"), null);
});

/** Ten quarters of a company with 100 shares that earns 10 each quarter. */
const TEN = [...series("netIncome", 3, Q, Array(14).fill(10)), ...series("revenue", 3, Q, Array(14).fill(50)), ...series("freeCash", 3, Q, Array(14).fill(-1)), ...Array.from({ length: 12 }, (_, i) => row("shares", new Date(Date.UTC(2024, 1 + 3 * i, 15)).toISOString().slice(0, 10), 0, 100))].filter((r) => r.at < Date.parse("2026-12-20"));

test("price against profit: all shares at the close over four quarters, a loss is no number, and the past is what was known then", () => {
  const pack = market([{ typical: 4, close: (d) => (d === LAST ? 8 : 4) }]);
  const f = reports(TEN);
  const now = multiplesOn(pack, 0, f, LAST)!;
  near(now.profit, 20);
  near(now.sales, 4);
  assert.equal(now.free, "loss");
  const past = pastOf(pack, 0, f);
  near(past.profit!.middle, 10);
  assert.deepEqual([past.profit!.count, past.profit!.since, past.free], [9, "2024-09-30", null]);
  const { rows } = shown(valuationOf(pack, 0, f, null));
  assert.deepEqual(rows.map((r) => r.by), ["profit", "sales", "free"]);
  assert.deepEqual(shown(valuationOf(pack, 0, { ...f, kind: "lender" }, null)).rows.map((r) => r.by), ["profit"]);
});

test("a figure that became known later changes nothing before", () => {
  const pack = market([{ close: () => 4 }]);
  const day = dayAt("2026-06-30");
  const wrong = [row("netIncome", "2026-03-31", 3, 1e9, { at: pack.closes[day] }), row("shares", "2026-05-15", 0, 1e9, { at: pack.closes[day] }), row("shares", "2026-12-15", 0, 1e9), row("netIncome", "2026-06-30", 3, -1e9)];
  assert.deepEqual(multiplesOn(pack, 0, reports([...TEN, ...wrong]), day), multiplesOn(pack, 0, reports(TEN), day));
  // One millisecond earlier it was known.
  assert.notDeepEqual(multiplesOn(pack, 0, reports([...TEN, { ...wrong[0], at: pack.closes[day] - 1 }]), day), multiplesOn(pack, 0, reports(TEN), day));
});

test("a split changes the price and the shares, not the valuation, and one that is not known leaves it out", () => {
  const split = dayAt("2026-12-01");
  // Two new shares for each old one after the last count: the pack's closes are all in new shares.
  near(multiplesOn(market([{ close: () => 4, typical: 100, splits: [[split, 2]] }]), 0, reports(TEN), LAST)!.profit, 20);
  const unclear = market([{ close: () => 4, breaks: [split] }]);
  assert.equal(multiplesOn(unclear, 0, reports(TEN), LAST), null);
  assert.match((valuationOf(unclear, 0, reports(TEN), null) as { none: string }).none, /split/);
  // $800 of shares after a 1-for-2, and more than that traded on a usual day: many were issued since, or nobody knows it.
  for (const [typical, why] of [[900, /number of shares is not sure/], [NaN, /too few days of prices/]] as const) {
    const more = market([{ close: () => 16, typical, splits: [[split, 0.5]] }]);
    assert.equal(multiplesOn(more, 0, reports(TEN), LAST), null);
    assert.match((valuationOf(more, 0, reports(TEN), null) as { none: string }).none, why);
  }
  // And after one with a usual trade too: more often than not many are issued then. Of a day in the past it stays.
  assert.equal(multiplesOn(market([{ close: () => 16, typical: 70, splits: [[split, 0.5]] }]), 0, reports(TEN), LAST), null);
  near(multiplesOn(market([{ close: () => 16, typical: 700, splits: [[split, 0.5]] }]), 0, reports(TEN), LAST - 1)!.profit, 20);
  near(multiplesOn(market([{ close: () => 4, typical: 40 }]), 0, reports(TEN), LAST)!.profit, 10);
});

test("a count from before a split in a report from after it goes by the count before it, on the page too", () => {
  const split = dayAt("2026-11-18");
  const told = (value: number) => reports([...TEN.filter((r) => r.figure !== "shares" || r.end < "2026-11-01"), row("shares", "2026-11-15", 0, value, { at: Date.parse("2026-11-20T21:00:00Z") })]);
  for (const value of [100, 200]) near(multiplesOn(market([{ close: () => 4, typical: 100, splits: [[split, 2]] }]), 0, told(value), LAST)!.profit, 20);
  assert.equal(multiplesOn(market([{ close: () => 4, typical: 100, splits: [[split, 2]] }]), 0, told(141), LAST), null);
});

test("the report that the figures end with is named", () => {
  assert.equal(upTo(reports([])), null);
  const f = reports([...TEN, row("netIncome", "2026-12-31", 12, 1, { at: Date.parse("2026-12-26T15:00:00Z") })]);
  assert.equal(upTo(f), "Dec 2026, filed Dec 26, 2026");
  const known = upTo(f, Date.parse("2026-12-25T00:00:00Z"));
  assert.equal(known, "Sep 2026, filed Nov 3, 2026");
  // A correction of the same report is not a newer one.
  assert.equal(upTo(reports([...TEN, row("netIncome", Q, 3, 2, { at: Date.parse("2026-12-20T15:00:00Z"), form: "10-Q/A" })])), known);
});

test("newer results than the figures have are said, and nothing is said when that is not sure", () => {
  const f = reports([row("revenue", "2026-07-31", 3, 1)]);
  const release = (day: string) => [{ at: Date.parse(`${day}T21:00:00Z`), url: "" }];
  const sheet = (end: string) => ({ at: Date.parse("2026-12-08T03:00:00Z"), end, until: "2027-06-30", debt: 1, cash: 1, currency: "USD", url: null });
  // Its next quarter ended with October: results from November on are of that one.
  assert.equal(newerOf(f, release("2026-11-19"), null), "without the results of Nov 19, 2026");
  // The report itself, by the evening of its day in New York.
  assert.equal(newerOf(f, release("2026-11-19"), sheet("2026-10-31")), "without the report of Dec 7, 2026");
  for (const day of ["2026-08-20", "2026-09-10", "2026-10-31"]) assert.equal(newerOf(f, release(day), sheet("2026-07-31")), null, day);
  assert.equal(newerOf(f, [], null), null);
  // The same quarter, whose end is told some days apart.
  assert.equal(newerOf(f, [], sheet("2026-08-02")), null);
  assert.equal(newerOf(null, release("2026-11-19"), sheet("2026-10-31")), null);
  assert.equal(newerOf({ ...f, foreign: true }, release("2026-11-19"), sheet("2026-10-31")), null);
});

test("why there is no valuation is said in a few words", () => {
  const why = (f: Parameters<typeof whyNone>[2]) => whyNone(market([{ close: () => 4, typical: 4 }]), 0, f);
  assert.match(why(null)!, /no reports/);
  assert.match(why(reports(TEN, { foreign: true }))!, /foreign company/);
  assert.match(why(reports(TEN, { kind: "fund" }))!, /a fund/);
  assert.match(why(reports(TEN.map((r) => ({ ...r, currency: "EUR" }))))!, /in EUR/);
  assert.match(why(reports(TEN.filter((r) => r.figure !== "shares")))!, /several kinds/);
  assert.match(why(reports(TEN.filter((r) => r.end < "2026-01-01")))!, /too old/);
  assert.equal(why(reports(TEN)), null);
});

test("the middle of a sector: over companies with a known number, and none of a sector with too few", async () => {
  const now = (profit: number | "loss" | null) => ({ profit, sales: 1, free: null });
  const all = [...Array.from({ length: 11 }, (_, i) => ({ place: i, now: now(i < 10 ? i + 1 : "loss") })), { place: 11, now: now(500) }];
  const got = sectorsOf({ sectors: [...Array(11).fill("Energy"), "Health"] }, all);
  assert.deepEqual(got.Energy, { profit: { middle: 5.5, count: 10 }, sales: { middle: 1, count: 11 }, free: null });
  assert.equal(got.Health.profit, null);
  const pack = market(Array.from({ length: 10 }, (_, i) => ({ close: () => i + 1, typical: 1 })));
  const counted = await countSectors(pack, (async function* () { for (let i = 1; i <= 11; i++) yield [String(i), reports(TEN)] as const; })());
  near(counted.Energy.profit!.middle, (5.5 * 100) / 40);
  assert.equal(counted.Energy.profit!.count, 10);
});
