// Run: pnpm --filter web test
// The Portfolio card. All companies and amounts here are made up.
import assert from "node:assert/strict";
import { test } from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { emptyOverview, type By, type Closed, type Held, type Overview } from "../overview";
import { entriesOf, sorted, whenOf } from "./entries";
import { CASH, COLORS, OTHER, RING, arcsOf, rowsOf, sliceAt, slicesOf } from "./parts";

// Next compiles the components otherwise: here they look for React, and every style is called by its own name.
Object.assign(globalThis, { React });
require.extensions[".css"] = (module) => {
  module.exports = new Proxy({}, { get: (_, name) => (name === "__esModule" ? undefined : String(name)) });
};

const FLOW: By = { id: "f", name: "After results", version: 2 };
const YOU: By = { id: "h", name: "By hand", version: 1, hand: true };
const of = (ticker: string, short = false, by = FLOW) => ({ id: ticker, ticker, name: `${ticker} Works`, short, by, reason: { text: "Results filed on June 1" } });
const held = (ticker: string, part: number, more: Partial<Held> = {}): Held => ({ ...of(ticker, more.short, more.by), invested: 1000, value: part, part, profit: part - 1000, share: 0.1, opened: "2026-12-01", ends: "2027-01-08", day: 3, days: 20, ...more });
const closed = (ticker: string, day: string, profit: number | null, more: Partial<Closed> = {}): Closed => ({ ...of(ticker, more.short, more.by), opened: "2026-11-02", closed: day, invested: 1000, profit, share: 0.1, costs: 4, note: "Its horizon of 20 trading days ended", ...more });
const view = (positions: Held[], cash: number, more: Partial<Overview> = {}): Overview => ({ ...emptyOverview("2026-12-29T18:00:00Z"), value: positions.reduce((sum, p) => sum + p.part, cash) + 0.21, cash, positions, ...more });
const render = async (portfolio: Overview) => {
  const { default: Card } = await import("./Card");
  return renderToStaticMarkup(createElement(Card, { portfolio }));
};
const textOf = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const letters = (n: number) => Array.from({ length: n }, (_, i) => held(String.fromCharCode(65 + i).repeat(3), 9000 - 100 * i));

test("the ring: the largest have their own colors, the rest is one slice, and together they are everything", () => {
  const p = view(letters(12), 20_000);
  const slices = slicesOf(p);
  assert.deepEqual(slices.map((s) => s.id), [CASH, "AAA", "BBB", "CCC", "DDD", "EEE", OTHER]);
  assert.equal(new Set(slices.map((s) => s.color)).size, 7);
  assert.equal(slices.at(-1)!.name, "7 others");
  assert.equal(slices.reduce((sum, s) => sum + s.amount, 0), Math.round(p.value));
  // One more than there are colors is named, it is no "other".
  assert.equal(slicesOf(view(letters(COLORS.length + 1), 0)).at(-1)!.id, "FFF");
  // Every row has the color of its slice, in every order.
  for (const sort of ["value", "name", "profit"] as const) {
    const rows = rowsOf(p, slices, sort);
    assert.equal(rows.reduce((sum, r) => sum + r.amount, 0), Math.round(p.value));
    for (const r of rows) assert.equal(r.color, slices.find((s) => s.ids.includes(r.id))!.color);
  }
});

test("the ring never has a piece below nothing, and the row says what the short lost", () => {
  const p = view([held("AAA", 5000), held("BBB", -300, { short: true })], 95_300);
  const slices = slicesOf(p);
  assert.deepEqual(slices.map((s) => [s.id, s.amount]), [[CASH, 95_300], ["AAA", 5000]]);
  const row = rowsOf(p, slices, "value").at(-1)!;
  assert.deepEqual([row.id, row.amount, row.color], ["BBB", -300, undefined]);
});

test("the ring goes all the way round, a tiny piece can be seen, and each is found under the pointer", () => {
  const arcs = arcsOf(slicesOf(view([held("AAA", 60_000), held("BBB", 12)], 39_988)));
  assert.deepEqual([arcs[0].from, Math.round(arcs.at(-1)!.to * 1000) / 1000], [0, 360]);
  arcs.forEach((a, i) => assert.ok(i === 0 || a.from === arcs[i - 1].to));
  assert.ok(arcs.at(-1)!.to - arcs.at(-1)!.from >= 3.5);
  for (const a of arcs) {
    assert.doesNotMatch(a.path!, /NaN|undefined/);
    const [middle, r] = [(((a.from + a.to) / 2) * Math.PI) / 180, (RING.inner + RING.outer) / 2];
    assert.equal(sliceAt(arcs, r * Math.cos(middle), -r * Math.sin(middle))!.id, a.id);
  }
  assert.equal(sliceAt(arcs, 0, 0), undefined);
  const [whole] = arcsOf(slicesOf(emptyOverview()));
  assert.deepEqual([whole.id, whole.from, whole.to, whole.path], [CASH, 0, 360, undefined]);
});

test("rows: by value the cash has its place, by name and by profit it is the last", () => {
  const p = view([held("CCC", 3000, { profit: -50 }), held("AAA", 1000, { profit: 10 }), held("BBB", 500, { profit: 400 })], 2000);
  const ids = (sort: Parameters<typeof rowsOf>[2]) => rowsOf(p, slicesOf(p), sort).map((r) => r.id);
  assert.deepEqual([ids("value"), ids("name"), ids("profit")], [["CCC", CASH, "AAA", "BBB"], ["AAA", "BBB", "CCC", CASH], ["BBB", "AAA", "CCC", CASH]]);
});

const busy = view([held("AAA", 1100, { by: YOU }), held("SSS", 900, { short: true, value: 1100, opened: "2026-12-10" })], 98_000, {
  closed: [closed("EEE", "2026-12-10", 250), closed("TTT", "2026-12-04", -40, { short: true }), closed("LLL", "2026-11-20", null)],
  closedCount: 3,
  coming: { day: "2026-12-30", signals: [of("WWW")] },
});

test("transactions: what waits, then the newest, and every closed trade twice", () => {
  const entries = entriesOf(busy);
  assert.deepEqual(entries.slice(0, 5).map((e) => [e.what, e.ticker, e.day, e.amount, e.profit]), [
    ["Buy", "WWW", "2026-12-30", undefined, undefined],
    ["Sell", "EEE", "2026-12-10", 1250, 250],
    ["Short", "SSS", "2026-12-10", 1000, undefined],
    ["Close short", "TTT", "2026-12-04", 960, -40],
    ["Buy", "AAA", "2026-12-01", 1000, undefined],
  ]);
  assert.equal(entries.length, 1 + 2 + 2 * 3);
  assert.equal(new Set(entries.map((e) => e.id)).size, entries.length);
  assert.deepEqual(sorted(entries, "profit").slice(0, 2).map((e) => e.profit), [250, -40]);
  assert.equal(sorted(entries, "amount")[0].amount, 1250);
  assert.equal(entries.find((e) => e.ticker === "LLL" && e.what === "Sell")!.amount, null);
});

test("how long ago, and when what waits is opened", () => {
  const today = "2026-12-29";
  const ago = (day: string) => whenOf({ day }, today);
  assert.deepEqual(["2026-12-29", "2026-12-28", "2026-12-16", "2026-12-15", "2026-10-30", "2026-10-20", "2025-12-20"].map(ago), ["Today", "1d ago", "13d ago", "2w ago", "8w ago", "2mo ago", "1y ago"]);
  const next = (day: string | null, now = today) => whenOf({ day, waits: true }, now);
  assert.deepEqual([next("2026-12-29"), next("2026-12-30"), next("2026-12-31"), next("2027-01-11"), next(null), next("2026-12-28")], ["Today at the open", "Tomorrow at the open", "Thursday at the open", "Jan 11 at the open", "At the next open", "At the next open"]);
});

test("the card: the total, tabs that belong to their panels, no check mark on what waits, and the correction", async () => {
  const html = await render({ ...busy, corrected: "EEE was sold a day later." });
  const text = textOf(html);
  assert.match(text, /^Holdings Transactions \$100,000 \.21 /);
  assert.match(text, /Cash \$98,000 AAA Works AAA \$1,100 SSS Works SSS Short \$900/);
  assert.match(text, /Buy After results Tomorrow at the open WWW Works WWW Sell After results 2w ago EEE Works EEE \+\$250 \$1,250/);
  assert.match(text, /EEE was sold a day later\. Page 1 of 2$/);
  // The first page has room for seven: one waits, the others are done.
  assert.equal(html.match(/aria-label="Done"/g)!.length, 6);
  assert.match(html, /role="img" aria-label="Cash 98.0%, AAA 1.1%, SSS 0.9%"/);
  for (const [, tab, panel] of html.matchAll(/role="tab" id="([^"]+)" aria-controls="([^"]+)"/g)) assert.ok(html.includes(`role="tabpanel" id="${panel}" aria-labelledby="${tab}"`));
  assert.equal(html.match(/role="tab" /g)!.length, 2);
  assert.doesNotMatch(text, /[—–·]|undefined|NaN|share/);
});

test("the card of a new account: everything is cash", async () => {
  const text = textOf(await render(emptyOverview()));
  assert.equal(text, "Holdings Transactions $100,000 .00 Cash $100,000 No transactions yet");
});
