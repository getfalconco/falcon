// Run: pnpm --filter web test
// "What stands out": each rule just true and just not, what is not known, and which three are shown.
import assert from "node:assert/strict";
import { test } from "node:test";
import { insiderLine, insidersOf } from "./insiders";
import { NONE, reports, row, series } from "./invented";
import { MOST, RULES, standsOut, type Looked } from "./stands-out";

const Q = "2026-09-30";
const Y = "2025-12-31";
const TODAY = "2026-12-28";
const at = (day: string) => Date.parse(`${day}T15:00:00Z`);
const NO_PRICES = { year: null, moves: [], shares: null, now: null, past: null };
const with_ = (rows: ReturnType<typeof row>[], more: Partial<Looked> = {}): Looked => ({ today: TODAY, f: reports(rows, { ends: [Q] }), records: null, sheet: null, filed: [], ...more });
const priced = (prices: Partial<NonNullable<Looked["prices"]>>): Looked => with_([], { prices: { ...NO_PRICES, ...prices } });
const sales = (...values: (number | null)[]) => with_(series("revenue", 3, Q, values));
const profit = (before: number, now: number) => with_(series("netIncome", 3, Q, [before, 1, 1, 1, now]));
const yearly = (figure: "revenue" | "netIncome", ...values: number[]) => with_(series(figure, 12, Y, values));
const margin = (before: number, now: number) => with_([...series("revenue", 12, Y, [1000, 1000]), ...series("netIncome", 12, Y, [before, now])]);
const money = (debt: number, cash: number, free = 0) => with_([...series("freeCash", 3, Q, Array(4).fill(free / 4)), ...series("revenue", 3, Q, Array(4).fill(25))], { sheet: { end: Q, at: 0, url: null, debt, cash, currency: "USD", old: false } });
const traded = (side: "bought" | "sold", count: number, value: number, planned = false) => with_([], { records: { ...NONE, insider: Array.from({ length: count }, () => ({ at: at("2026-10-01"), side, value: value / count, role: "Officer" as const, planned, url: "" })) } });
const bought = (day: string, amount: number | null) => with_([], { records: { ...NONE, buybacks: [{ at: at(day), kind: "new", amount, url: "" }] } });
const valued = (profit: number, count = 6) => priced({ now: { profit, sales: null, free: null }, past: { count, since: "2025-01-01", low: 11, middle: 15, high: 20 } });
const eight = (first: number, ...rest: number[]) => [100, 100, 100, 100, ...rest, first];

/** For each rule: just true, the number that has to be in the sentence, and just not. */
const EDGES: Record<string, [is: Looked, says: RegExp, isNot: Looked]> = {
  "sales far up": [sales(100, 1, 1, 1, 150), /quarter to Sep 2026 were 50% higher/, sales(100, 1, 1, 1, 149)],
  "sales far down": [sales(100, 1, 1, 1, 85), /15% lower/, sales(100, 1, 1, 1, 86)],
  "sales up each quarter": [sales(...eight(120.1, 100, 130, 125)), /at least 20% .* last 3 quarters up to Sep 2026/, sales(...eight(120, 100, 119, 125))],
  "sales down each quarter": [sales(...eight(97, 100, 90, 96)), /at least 3% .* last 3 quarters/, sales(...eight(98, 100, 90, 96))],
  "sales up each year": [yearly("revenue", 1, 2, 3, 4, 5, 6, 7), /last 6 years/, yearly("revenue", 2, 2, 3, 4, 5, 6, 7)],
  "sales down each year": [yearly("revenue", 1, 5, 4, 3, 2), /last 3 years/, yearly("revenue", 1, 4, 4, 3, 2)],
  "from loss to profit": [profit(-4_000_000, 1_000_000), /profit of \$1 million.*loss of \$4 million/, profit(0, 1)],
  "from profit to loss": [profit(4_000_000, -1_000_000), /loss of \$1 million.*profit of \$4 million/, profit(4, 0)],
  "margin up": [margin(-50, 50), /profit of 5% of sales, the year before a loss of 5%/, margin(-49, 50)],
  "margin down": [margin(301, 200), /profit of 20% of sales, the year before a profit of 30%/, margin(299, 200)],
  "profit each year": [yearly("netIncome", 1, 1, 1, 1, 1, 1), /profit in each of the last 6/, yearly("netIncome", 0, 1, 1, 1, 1, 1)],
  "loss each year": [yearly("netIncome", -1, -1, -1, -1, -1), /loss in each of the last 5/, yearly("netIncome", 0, -1, -1, -1, -1)],
  "far more cash than debt": [money(5, 100), /\$100 is 20 times its debt of \$5/, money(5, 99)],
  "far more debt than cash": [money(100, 5), /\$100 is 20 times its cash of \$5/, money(99, 5)],
  "much free cash": [money(1, 1, 20), /^20% of the sales in the 12 months to Sep 2026 were left over/, money(1, 1, 19)],
  "cash for less than a year": [money(20, 19, -20), /12 months to Sep 2026, \$20 more went out .* \$19 of cash/, money(20, 20, -20)],
  "insiders bought": [traded("bought", 3, 250_000), /buying shares for \$250,000 .* 3 reports/, traded("bought", 2, 9_000_000)],
  "insiders sold": [traded("sold", 3, 8_000_000), /selling shares for \$8 million .* 3 reports/, traded("sold", 3, 7_900_000)],
  buyback: [bought("2026-09-29", 5_000_000), /\$5 million on Sep 29, 2026/, bought("2026-09-26", 5_000_000)],
  "bad notice": [with_([], { filed: [{ type: "restate", at: at("2026-09-29") }] }), /^On Sep 29, 2026 it told SEC .* no longer be relied on\.$/, with_([], { filed: [{ type: "restate", at: at("2026-09-26") }, { type: "earnings", at: at("2026-12-01") }] })],
  "fewer shares": [priced({ shares: { now: 96, before: 100 } }), /4% fewer/, priced({ shares: { now: 96.1, before: 100 } })],
  "more shares": [priced({ shares: { now: 130, before: 100 } }), /30% more/, priced({ shares: { now: 129, before: 100 } })],
  "price far up": [priced({ year: { change: 0.5, closes: [2, 4, 3] } }), /50% higher/, priced({ year: { change: 0.49, closes: [2, 4, 3] } })],
  "price far down": [priced({ year: { change: -0.7, closes: [10, 2, 3] } }), /70% lower/, priced({ year: { change: -0.69, closes: [10, 2, 3] } })],
  "highest close": [priced({ year: { change: 0.1, closes: [2, 1, 3] } }), /highest of the last 12 months/, priced({ year: { change: 0.1, closes: [2, 3.1, 3] } })],
  "lowest close": [priced({ year: { change: -0.1, closes: [3, 4, 2] } }), /lowest of the last 12 months/, priced({ year: { change: -0.1, closes: [3, 1.9, 2] } })],
  "up after results": [priced({ moves: [1, 1, 1, 1, 0.001, -1] }), /rose after each of the last 5/, priced({ moves: [1, 1, 1, 1, null, 1] })],
  "down after results": [priced({ moves: [-1, -1, -1, -1, -0.001] }), /fell after each of the last 5/, priced({ moves: [-1, -1, -1, -1, 0] })],
  "cheaper than before": [valued(9.9), /10 times .* 6 quarter ends .* between 11 and 20/, valued(10.1)],
  "dearer than before": [valued(20.1), /20 times/, valued(20)],
};
const ids = (k: Looked) => standsOut(k).map((r) => r.id);
const says = (id: string, k: Looked) => RULES.find((r) => r.id === id)!.say(k);

test("each rule is true at its limit and not beside it, and says its number", () => {
  assert.deepEqual(Object.keys(EDGES).sort(), RULES.map((r) => r.id).sort());
  for (const [id, [is, words, isNot]] of Object.entries(EDGES)) {
    assert.match(says(id, is) ?? "nothing", words, id);
    assert.equal(says(id, isNot), null, id);
  }
});

test("nothing known, nothing said: unknown is not zero", () => {
  const nothing: Looked = { today: TODAY, f: null, records: null, sheet: null, filed: [], prices: NO_PRICES };
  for (const k of [nothing, with_([]), { ...nothing, records: NONE }, money(null as never, 5), money(5, null as never)]) assert.deepEqual(ids(k), []);
  assert.deepEqual(ids(valued(5, 5)), [], "a past of five quarter ends is too short");
  assert.deepEqual(ids({ ...money(5, 100), sheet: { ...money(5, 100).sheet!, old: true } }), [], "an old balance sheet");
  assert.deepEqual(ids({ ...sales(100, 1, 1, 1, 150), today: "2027-06-01" }), [], "old reports");
});

test("a quarter that is not known or was worked out breaks a row of them", () => {
  assert.equal(says("sales up each quarter", sales(...eight(120, 100, null as never, 125))), null);
  const rows = series("revenue", 3, Q, eight(120, 100, 130, 125));
  assert.equal(says("sales up each quarter", with_(rows.map((r) => (r.end === "2026-06-30" ? { ...r, worked: true } : r)))), null);
  assert.equal(says("from loss to profit", with_(series("netIncome", 3, Q, [-4, 1, 1, 1, 1], { worked: true }))), null);
  assert.equal(says("sales up each year", with_(series("revenue", 12, Y, [1, 2, 3, null, 5, 6, 7]))), null);
});

test("three at most, the rarest first, one of a topic, and good news has no advantage", () => {
  const all: Looked = {
    ...with_([...series("revenue", 3, Q, eight(150, 100, 130, 125)), ...series("netIncome", 12, Y, [1, 1, 1, 1, 1, 1])]),
    filed: [{ type: "late", at: at("2026-12-01") }],
    records: traded("sold", 3, 9_000_000).records,
    prices: { ...NO_PRICES, year: { change: -0.8, closes: [10, 3, 2] }, moves: [-1, -1, -1, -1, -1] },
  };
  assert.deepEqual(ids(all), ["lowest close", "down after results", "insiders sold"]);
  const { prices: _, ...free } = all;
  assert.deepEqual(ids(free), ["insiders sold", "bad notice", "sales up each quarter"]);
  assert.equal(standsOut(all).length, MOST);
  // For each good rule a bad one of the same topic, and together they are about as common.
  const [good, bad] = (["good", "bad"] as const).map((side) => RULES.filter((r) => r.side === side));
  assert.deepEqual(good.map((r) => r.topic), bad.map((r) => r.topic));
  assert.deepEqual(good.map((r) => r.prices), bad.map((r) => r.prices));
  const sum = (rules: typeof RULES) => rules.reduce((n, r) => n + r.share, 0);
  assert.ok(Math.abs(sum(good) / sum(bad) - 1) < 0.1);
});

test("without the right to see prices no rule that needs one is asked", () => {
  for (const { id, prices } of RULES) if (prices) assert.deepEqual(ids({ ...EDGES[id][0], prices: undefined }), [], id);
  for (const { id, prices } of RULES) if (!prices) assert.doesNotMatch(EDGES[id][1].source, /price/i);
});

test("no sentence gives advice or promises anything", () => {
  for (const [id, [is]] of Object.entries(EDGES)) assert.doesNotMatch(says(id, is)!, /[Tt]arget|will reach|upside|should (buy|sell)|valued|cheap|strong|weak|[—·]|NaN|undefined|null/, id);
});

test("insiders in one line: six months, planned trades apart", () => {
  const row = (day: string, side: "bought" | "sold", value: number, planned = false) => ({ at: at(day), side, value, role: "CEO" as const, planned, url: "" });
  const line = (...rows: ReturnType<typeof row>[]) => insiderLine(insidersOf(rows, "2026-12-26"));
  assert.equal(line(row("2026-12-01", "bought", 1_000_000), row("2026-07-01", "sold", 2_000_000), row("2026-07-02", "sold", 3_000_000), row("2026-06-25", "sold", 9e9), row("2026-12-02", "sold", 4_000_000, true)), "In the last 6 months: 1 report of buying for $1 million and 2 reports of selling for $5 million. Counted apart, by a plan made long before: 1 report of selling for $4 million.");
  assert.equal(line(), "In the last 6 months insiders reported no trades.");
  assert.match(line(row("2026-12-01", "sold", 5, true)), /no trades but those by a plan/);
});
