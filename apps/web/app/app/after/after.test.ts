// Run: pnpm --filter web test
// What came after events of one kind: by hand on an invented market, by the same count as the Workflows page.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { titleOf } from "../events/plain-words";
import type { FiledEvent } from "../events/types";
import { openAt, tradingDays } from "../market";
import { evaluate, middleOf, type Counted, type Middle } from "../workflows/evidence";
import { EXAMPLES } from "../workflows/fixtures/examples";
import { packOf, sampleData } from "../workflows/fixtures/invented";
import { at, flow, small } from "../workflows/fixtures/small";
import { MOST } from "../workflows/limits";
import type { EventType } from "../workflows/model";
import type { Pack } from "../workflows/pack";
import type { FilesPack } from "../workflows/pack-files";
import { sent } from "../workflows/run/answer";
import { countAfter, flowOf } from "./count";
import { KINDS, LIKE, PARTS, likeOf, type After, type Kind } from "./kinds";
import { factsOf, verdictOf } from "./say";

// Next compiles the components otherwise: here they look for React, and every style is called by its own name.
Object.assign(globalThis, { React });
require.extensions[".css"] = (module) => {
  module.exports = new Proxy({}, { get: (_, name) => (name === "__esModule" ? undefined : String(name)) });
};

const middle = (counted: Counted, pack: Pack): Middle | null => {
  const work = middleOf(counted, pack);
  for (;;) {
    const { done, value } = work.next();
    if (done) return value;
  }
};
const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, `${a} is not ${b}`);

test("the numbers of the Workflows page are what they were before it could tell the middle one", () => {
  const pack = packOf(sampleData());
  // Written down with the code from before.
  assert.deepEqual(EXAMPLES.map((e) => createHash("sha1").update(JSON.stringify(sent(evaluate(e.flow, pack, MOST).run))).digest("hex").slice(0, 12)), ["55a856e3ae74", "f909bac22a72", "5599ae4aaff8"]);
});

test("one trade by hand: after costs, against the middle one of the similar companies and not their average", () => {
  const steady = (from: number, to: number) => Array.from({ length: 10 }, (_, d): [number, number] => (d < 3 ? [from, from] : [to, to]));
  const pack = small([["AAA", at(0, 10)]], { prices: { AAA: steady(100, 110), BBB: steady(50, 58), CCC: steady(20, 20.2) }, more: ["DDD", "EEE"] });
  const bought = flow({ e: { kind: "event", event: "impairment" }, a: { kind: "action", do: "buy", size: 5, days: 2, lossLimit: null } }, "ea");
  const counted = evaluate(bought, pack);
  const { cases, middle: found, low, high, costs, clear } = middle(counted, pack)!;
  // 50 shares: in 5,000 and out 5,500, less 0.5% of each. The others moved 16%, 1%, 0% and 0%.
  close(counted.run.total.result!, 0.0895);
  close(counted.run.total.against!, 0.0895 - 0.17 / 4);
  close(found, 0.0895 - 0.005);
  close(costs, 0.0105);
  assert.deepEqual([cases, low === found, high === found, clear], [1, true, true, null], "one trade is never clear");
  // Who is similar is asked as of the day before it was opened: one that is large later stays in.
  const later = { ...pack, typical: pack.typical.slice() } as Pack;
  (later.typical as Float32Array).fill(900e6, pack.start[1] + 1, pack.start[1] + 10);
  close(middle(evaluate(bought, later), later)!.middle, 0.0895 - 0.005);
});

/**
 * 250 companies at 10. After a buyback a price rises by 5% once and stays there, after a late filing nothing happens.
 * One of each every day. Write-downs, with the same rise, all come in two weeks.
 */
const DAYS = tradingDays("2026-01-02", "2026-12-24");
const COMPANIES = Array.from({ length: 250 }, (_, i) => `C${i}`);
const evening = (d: number) => openAt(DAYS[d]) + 10 * 3_600_000;
function market(change: (pack: Pack) => void = () => {}): FilesPack {
  const events: [string, number, EventType][] = [];
  const rises = new Map<number, number>();
  const add = (type: EventType, d: number, company: number) => {
    events.push([COMPANIES[company], evening(d), type]);
    if (type !== "late") rises.set(company, d + 1);
  };
  for (let d = 2; d < 132; d++) add("buyback", d, d);
  for (let d = 2; d < 92; d++) add("late", d, 130 + d);
  for (let i = 0; i < 20; i++) add("impairment", 100, 225 + i);
  for (let i = 0; i < 20; i++) events.push([COMPANIES[225 + i], evening(120), "impairment"]);
  const prices = Object.fromEntries([...rises].map(([c, from]) => [COMPANIES[c], DAYS.map((_, d): [number, number] => (d < from ? [10, 10] : d === from ? [10, 10.5] : [10.5, 10.5]))]));
  const pack = { ...small(events, { prices, more: COMPANIES }, DAYS), sessions: DAYS, offer: { boxes: Object.fromEntries(["event:buyback", "event:late", "event:impairment", "rule:size"].map((k) => [k, "real" as const])), sectors: ["Energy"], details: false } };
  change(pack);
  return { ...pack, built: String(Math.random()), placeOf: () => -1, cikOf: () => assert.fail("not asked"), recordsOf: () => assert.fail("not asked") };
}
const place = (pack: Pack, ticker: string) => pack.tickers.indexOf(ticker);
const last = evening(DAYS.length - 1);

test("a rise after an event is found, nothing is no clear difference, and one busy time proves nothing", async () => {
  const pack = market();
  const [rise, nothing, busy] = await Promise.all((["buyback", "late", "impairment"] as Kind[]).map((kind) => countAfter(kind, 0, last, pack)));
  assert.deepEqual([rise.size, rise.wider, rise.times, rise.from, rise.through], ["small", undefined, 130, DAYS[0], DAYS.at(-1)]);
  // 5% less the costs of 1.025%, on every trade.
  assert.deepEqual(rise.rows.map((r) => [r.days, r.shown?.middle, r.shown?.low, r.shown?.high, r.shown?.costs, r.shown?.clear]), [5, 20, 60].map((d) => [d, 0.04, 0.04, 0.04, 0.01, "ahead"]));
  assert.deepEqual(nothing.rows.map((r) => [r.shown?.middle, r.shown?.clear]), Array(3).fill([-0.01, null]), "the costs alone are no difference");
  assert.deepEqual([rise, nothing].map((data) => verdictOf(data.rows[1].shown)), ["Ahead", "No clear difference"]);
  assert.equal(busy.rows[0].cases, 38, "two times 19: the costs leave no money for the 20th");
  assert.equal(busy.rows[0].shown!.clear, null);
});

test("the trades are those of the workflow that anybody can build, and the cases are counted from them", async () => {
  const pack = market();
  const { rows } = await countAfter("buyback", 0, last, pack);
  for (const { days, cases } of rows) {
    const { run } = evaluate(flowOf("buyback", "small", days), pack);
    assert.equal(run.total.trades, cases);
  }
});

test("too few of its size: all sizes, and it says so; still too few: only their number", async () => {
  const pack = market((p) => (p.typical as Float32Array).fill(30e6, p.start[place(p, "C2")], p.start[place(p, "C2")] + DAYS.length));
  const wide = await countAfter("buyback", place(pack, "C2"), last, pack);
  assert.deepEqual([wide.size, wide.wider, wide.times], [null, "few", 130]);
  const facts = (data: After) => Object.fromEntries(factsOf(data));
  assert.equal(facts(wide).Companies, "All sizes, too few of a similar size");
  assert.equal(facts(wide)["Past events"], "Buyback, 130 times since Jan 2, 2026");
  const unknown = await countAfter("buyback", -1, last, pack);
  assert.deepEqual([unknown.size, unknown.wider, facts(unknown).Companies], [null, "unknown", "All sizes, its own not known"]);
  const few = await countAfter("bought", 0, last, pack);
  assert.deepEqual(few.rows, [5, 20, 60].map((days) => ({ days, cases: 0 })));
  assert.equal(facts({ ...few, rows: [{ days: 20, cases: 12 }] }).Cases, "12, too few");
  assert.equal(verdictOf(undefined), "Too few cases");
});

test("nothing from later counts: not for the size of a company, and not for a trade that has ended", async () => {
  const was = market();
  const day = 100;
  const c = place(was, "C75");
  const wrong = market((p) => {
    // Its size is another one from the next day on, and in the end every price is nonsense.
    (p.typical as Float32Array).fill(900e6, p.start[c] + day + 1, p.start[c] + DAYS.length);
    for (let i = 0; i < p.tickers.length; i++) for (const numbers of [p.open, p.close]) numbers.fill(12_345, p.start[i] + 200, p.start[i] + DAYS.length);
  });
  const [a, b] = await Promise.all([was, wrong].map((p) => countAfter("buyback", c, evening(day), p)));
  assert.equal(b.size, "small");
  assert.deepEqual(b.rows.slice(0, 2), a.rows.slice(0, 2));
  assert.equal((await countAfter("buyback", c, evening(day + 1), wrong)).wider, "few");
});

test("each group is counted once for the same data, and a failed one again", async () => {
  const pack = market();
  let read = 0;
  const { days } = pack;
  Object.defineProperty(pack, "days", { get: () => (read++, days) });
  const first = await countAfter("late", 0, last, pack);
  const [reads] = [read];
  assert.equal(await countAfter("late", 1, last, pack), first);
  assert.equal(read, reads);
  const broken = { ...market(), get recorded(): never { throw new Error("no"); } };
  await assert.rejects(countAfter("late", 0, last, broken as unknown as FilesPack));
});

const filing = (type: string, form: string, items: string[] = []) => ({ type, form, items });
test("which past filings are like one: by its form and item, else one sentence why there are none", () => {
  const like = (type: string, form: string, ...items: string[]) => {
    const found = likeOf(filing(type, form, items));
    return "kind" in found ? found.kind : found.not;
  };
  assert.deepEqual(
    [like("earnings", "8-K", "2.02", "9.01"), like("buyback", "8-K", "8.01"), like("CEO or CFO change", "8-K", "5.02"), like("share offering", "424B5"), like("agreement terminated", "8-K", "1.02"), like("price under $1 notice", "8-K", "3.01"), like("listing notice", "8-K", "3.01"), like("impairment", "8-K", "2.06"), like("debt accelerated", "8-K", "2.04"), like("restatement", "8-K", "4.02"), like("late filing", "NT 10-Q")],
    ["earnings", "buyback", "officer", "offering", "contract", "delist", "delist", "impairment", "debt", "restate", "late"],
  );
  assert.match(like("takeover or merger", "8-K", "8.01"), /only since December 2026/);
  // A type that is renamed on the events pages has to be renamed here: these pages have a title of their own for each.
  for (const type of [...Object.keys(LIKE), ...PARTS]) assert.notEqual(titleOf({ ...filing(type, "8-K"), evidence: null }), titleOf({ ...filing("no such type", "8-K"), evidence: null }), type);
  assert.match(like("toString", "8-K"), /only since December 2026/);
  assert.match(like("early results", "8-K", "2.02"), /cannot be told apart/);
  assert.match(like("earnings", "8-K/A", "2.02"), /Not counted, corrects an earlier filing/);
  assert.match(like("earnings", "6-K"), /foreign form only since December 2026/);
  assert.match(like("late filing", "NT 20-F"), /by words/);
  assert.match(like("share offering", "8-K", "8.01"), /by words/);
  assert.match(like("restatement", "8-K", "8.01"), /by words/);
});

const DATA: After = { kind: "sold", size: "mid", times: 1234, from: "2024-07-01", through: "2026-12-28", rows: [{ days: 5, cases: 40, shown: { middle: -0.021, low: -0.05, high: 0.012, costs: 0.005, clear: "behind" } }, { days: 20, cases: 35, shown: { middle: -0.03, low: -0.09, high: 0.04, costs: 0.012, clear: "behind" } }, { days: 60, cases: 9 }] };

test("the words: what was counted, after costs, against whom, and no promise", async () => {
  const { AfterText } = await import("./After");
  for (const kind of Object.keys(KINDS) as Kind[])
    for (const size of ["small", null] as const) {
      const data: After = { ...DATA, kind, size, ...(size ? {} : { wider: "few" as const }) };
      const text = renderToStaticMarkup(createElement(AfterText, { data }));
      assert.doesNotMatch(text, /NaN/, kind);
      assert.doesNotMatch(text, /—|–|·|undefined|null|\b(?:will|target|upside|buy signal|should|advice)\b/i, kind);
      assert.match(text, /1,234 times since Jul 1, 2024/);
      assert.match(text, /Against similar companies, after costs/);
      assert.match(text, /20<span>Behind<\/span><\/th><td>-3\.0%<\/td>/);
      assert.match(text, /Dividends, most companies that failed/);
      assert.match(text, /This is the past\. It does not tell what happens next\./);
      assert.match(text, /Too few cases/);
      assert.match(text, /0\.5% to 1\.2%/);
    }
  assert.equal(factsOf(DATA)[0][1], "Insiders sold, 1,234 times since Jul 1, 2024");
  assert.match(factsOf(DATA)[1][1], /^Similar size, /);
  // The day up to which the filings of this kind are there. The prices can go on after it.
  assert.deepEqual(factsOf(DATA).at(-1), ["Newest filings", "Dec 28, 2026"]);
});

test("with too few cases there is only their number, and no table", async () => {
  const { AfterText } = await import("./After");
  const html = renderToStaticMarkup(createElement(AfterText, { data: { ...DATA, rows: DATA.rows.map(({ days }) => ({ days, cases: 12 })) } }));
  assert.match(html, /12, too few/);
  assert.doesNotMatch(html, /<table|Against similar|%/);
});

test("an event's panel has it for those who may see what comes from prices, and says nothing of it to others", async () => {
  const { default: EventPanel } = await import("../events/EventPanel");
  const { AccountProvider } = await import("../SignOut");
  const event = { accession: "1", cik: "1", ticker: "A", company: "A Co", form: "8-K", items: ["2.06"], type: "impairment", strength: "strong", evidence: "x", url: "https://www.sec.gov/a", happenedOn: null, acceptedAt: "2026-12-22T15:00:00Z", seenAt: null } as FiledEvent;
  const show = (prices: boolean, events = [event]) => {
    const panel = createElement(EventPanel, { group: { key: "k", day: "2026-12-22", events }, held: false, known: null, companyLink: false, onClose: () => {} });
    return renderToStaticMarkup(createElement(AccountProvider, { email: "", owner: false, prices, isNew: false } as Parameters<typeof AccountProvider>[0], panel));
  };
  assert.match(show(true), /After events like this one.*Counting/);
  assert.match(show(true, [{ ...event, type: "permit" }]), /only since December 2026/);
  assert.match(show(true, [{ ...event, form: "8-K/A" }, event]), /Counting</, "the first that can be counted");
  assert.doesNotMatch(show(false), /After events|Counting|price/i);
});
