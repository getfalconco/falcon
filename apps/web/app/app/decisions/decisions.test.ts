// Run: pnpm --filter web test
// Trades by hand: that they are counted by the rules of the workflows, what Falcon checks of them, and what the pages say.
// Who may change what in the database is tested as SQL (packages/data-jobs/test/decisions-table.test.ts), and the whole
// way from the click to the answer in save/route.test.ts. All companies and prices here are made up.
import assert from "node:assert/strict";
import { test } from "node:test";
import React, { createElement } from "react";
import { AppRouterContext, type AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import type { Financials, Row } from "@/lib/falcon/financials";
import { overviewOf } from "../overview";
import { countAll, pageOf } from "../skipped/count";
import { PROVED } from "../telling";
import { packAfter } from "../workflows/fixtures/cut";
import { DAYS, HOUR, at, flow, small } from "../workflows/fixtures/small";
import type { Body, TradeBox } from "../workflows/model";
import type { Pack } from "../workflows/pack";
import type { RealPack } from "../workflows/pack-files";
import type { Time } from "../workflows/saved";
import { together, type Together } from "../workflows/together";
import { PROBLEMS, REASON, isOver, lastChance, lengthOf, mayClose, mayTakeBack, problemOf, readWish, tidy, wrongIn, type Decision } from "./decision";
import { refusalNow } from "./refusal";
import { withDecisions, type Filed } from "./store";
import { ENOUGH, summaryOf, type Shown } from "./summary";
import { fateOf, shownOf } from "./view";
import { checkWrong } from "./wrong";

// Next compiles the components otherwise: here they look for React, and every style is called by its own name.
Object.assign(globalThis, { React });
require.extensions[".css"] = (module) => {
  module.exports = new Proxy({}, { get: (_, name) => (name === "__esModule" ? undefined : String(name)) });
};

const E: Body = { kind: "event", event: "impairment" };
const BUY: TradeBox = { kind: "action", do: "buy", size: 5, days: 3, lossLimit: null };
const iso = (moment: number) => new Date(moment).toISOString();
const NOW = Date.parse("2026-06-13T12:00:00Z");
const WHY = "The market forgets how good its next results will be.";

/** SEC's number of a company here is its place and one. */
const placeOf = (cik: string) => (cik === "99" ? -1 : Number(cik) - 1);
let made = 0;
const hand = (company: number, since: number, more: Partial<Decision> = {}): Decision => ({ id: `d${++made}`, cik: String(company + 1), side: "buy", size: 5, days: 3, reason: WHY, wrong: null, accession: null, decidedAt: iso(since), takenBackAt: null, closedAt: null, answer: null, answeredAt: null, notes: [], ...more });
const workflow = (name: string, since: number, box: Partial<TradeBox> = {}, more: Partial<Time> = {}): Time => ({ workflow: name, name, deleted: false, version: 1, flow: flow({ e: E, a: { ...BUY, ...box } }, "ea"), since: iso(since), ...more });

function countOf(times: Time[], pack: Pack): Together {
  const work = together(times, pack);
  for (;;) {
    const { done, value } = work.next();
    if (done) return value;
  }
}
const run = (pack: Pack, workflows: Time[], decisions: Decision[]) => {
  const times = withDecisions(workflows, decisions, placeOf);
  return { times, count: countOf(times, pack) };
};
const names = (pack: Pack) => new Map(pack.tickers.map((ticker, i) => [String(i + 1), { name: `${ticker} Corp`, ticker }]));
const show = (pack: Pack, workflows: Time[], decisions: Decision[], { now = NOW, financials = new Map<string, Financials | null>(), filings = new Map<string, Filed>() } = {}): Shown[] => {
  const { times, count } = run(pack, workflows, decisions);
  return shownOf({ decisions, times, count: times.length > 0 ? count : null, pack, names: names(pack), filings, financials, now });
};
/** The trades themselves, without whose they are. */
const plain = ({ count }: ReturnType<typeof run>) => count.placed.map(({ position: { by: _, box, ...rest } }) => ({ ...rest, box: { ...box, id: "" } }));
/** Whose, the stock, and the days it was opened and closed on. */
const trades = ({ times, count }: ReturnType<typeof run>, pack: Pack) => count.placed.map(({ time, position: p }) => [times[time].hand ? "hand" : times[time].name, pack.tickers[p.company], p.opened, p.closed]);

/* Counted by the same rules */

test("a trade by hand is opened at the next open, pays the same as a workflow's and ends after its days", () => {
  const pack = small([["AAA", at(0, 8)]], { prices: { AAA: DAYS.map((_, d): [number, number] => [100 + d, 100 + d]) } });
  const byHand = run(pack, [], [hand(0, at(0, 8))]);
  const byWorkflow = run(pack, [workflow("W", at(0, 1))], []);
  assert.deepEqual(trades(byHand, pack), [["hand", "AAA", 1, 4]]);
  assert.deepEqual(plain(byHand), plain(byWorkflow), "the same trade to the last digit");
  assert.deepEqual(byHand.count.values, byWorkflow.count.values);
  // While the market is open it is the open of the next day too.
  assert.deepEqual(trades(run(pack, [], [hand(0, at(0, 2))]), pack), [["hand", "AAA", 1, 4]]);
});

test("one stock: a workflow that holds it comes first, and the reason names it", async () => {
  const pack = small([["AAA", at(0, 8)]]);
  const holds = [workflow("Bad news", at(0, 1))];
  const late = hand(0, at(1, 8));
  const r = run(pack, holds, [late]);
  assert.deepEqual(trades(r, pack), [["Bad news", "AAA", 1, 4]]);
  assert.deepEqual([r.count.refused.length, r.count.refused[0].code, r.count.refused[0].day], [1, "held", 2]);
  assert.deepEqual(fateOf(late, r.times, r.count), { refused: "Already long this stock: Bad news opened it" });
  // The other way round the workflow is told that it was the user.
  const first = run(small([["AAA", at(1, 8)]]), holds, [hand(0, at(0, 8))]);
  assert.deepEqual(trades(first, pack), [["hand", "AAA", 1, 4]]);
  const market = small([["AAA", at(1, 8)]]);
  const { signals, trades: made, rows } = pageOf(await countAll("me", first.times, market as RealPack), market, {}, false);
  assert.deepEqual([signals, made, rows.map((r) => r.text)], [1, 0, ["Already long this stock: you opened it"]]);
});

test("at the same open the moment decides: of the decision against that of the event, also at one stock", () => {
  // The workflow has been on longer than there was a decision, but its event came later.
  const pack = small([["AAA", at(0, 9)]]);
  const on = [workflow("W", at(0, 1))];
  assert.deepEqual(trades(run(pack, on, [hand(0, at(0, 8))]), pack), [["hand", "AAA", 1, 4]]);
  assert.deepEqual(trades(run(pack, on, [hand(0, at(0, 10))]), pack), [["W", "AAA", 1, 4]]);
});

test("two decisions at the same moment for one stock: one is opened, the other one says why not", () => {
  const pack = small([]);
  const [a, b] = [hand(0, at(0, 8)), hand(0, at(0, 8), { side: "short" })];
  const r = run(pack, [], [a, b]);
  assert.deepEqual(trades(r, pack), [["hand", "AAA", 1, 4]]);
  assert.ok("position" in fateOf(a, r.times, r.count));
  assert.deepEqual(fateOf(b, r.times, r.count), { refused: "Already long this stock: you opened it" });
  assert.deepEqual(run(pack, [], [a, b]).count.placed, r.count.placed, "and it is the same every time");
});

test("20 positions: the next one is refused with that reason, whoever has them", () => {
  const more = Array.from({ length: 19 }, (_, i) => `M${i}`);
  const pack = small([["AAA", at(0, 7)]], { more });
  const mine = more.map((_, i) => hand(3 + i, at(0, 8) + i, { size: 1, days: 9 }));
  const late = hand(1, at(0, 20), { size: 1 });
  const r = run(pack, [workflow("W", at(0, 1), { size: 1, days: 9 })], [...mine, late]);
  assert.equal(r.count.placed.length, 20);
  assert.deepEqual(r.count.refused.map((s) => [s.code, s.note]), [["places", "No room: 20 positions are already open"]]);
  // The 20th decision still had room without the workflow.
  assert.equal(run(pack, [], [...mine, late]).count.placed.length, 20);
});

test("everything that was not carried out has one code, and signals are trades, skipped ones and those that wait", () => {
  const pack = small([["AAA", at(0, 8)], ["AAA", at(1, 8)], ["BBB", at(2, 8)], ["CCC", at(9, 7)]], { prices: { BBB: DAYS.map((): [number, number] => [9000, 9000]) } });
  const { count } = run(pack, [workflow("W", at(0, 1))], [hand(0, at(2, 8)), hand(2, at(9, 8)), hand(1, at(3, 8)), hand(2, at(4, 8), { closedAt: iso(at(4, 9)) })]);
  assert.equal(count.placed.length + count.skippedCount + count.coming.length, 8);
  assert.deepEqual(count.skipped.map((s) => s.code).sort(), ["held", "held", "off", "share", "share"]);
  assert.ok(count.skipped.every((s) => s.note !== ""));
  assert.equal(count.refused.at(-1)!.note, "You closed it before it was opened");
});

test("a split and the end of a company while it is held are counted as for a workflow", () => {
  // Two for one before the open of day 3: the closes before are in today's shares already.
  const market = { splits: { AAA: [[3, 2]] as [number, number][] }, prices: { BBB: DAYS.map((_, d): [number, number] => (d < 4 ? [50, 50] : [NaN, NaN])) }, ended: { BBB: { day: 3, why: "cash" as const, value: 61.37 } } };
  const pack = small([["AAA", at(0, 8)], ["BBB", at(0, 8)]], market as never);
  const [split, bought] = [hand(0, at(0, 8), { days: 5 }), hand(1, at(0, 8), { days: 5 })];
  const mine = run(pack, [], [split, bought]);
  assert.deepEqual(plain(mine), plain(run(pack, [workflow("W", at(0, 1), { days: 5 })], [])));
  const [b, a] = show(pack, [], [split, bought]);
  assert.deepEqual([a.state, a.profit! < 0 && a.profit! >= -50], ["closed", true], "only the costs");
  assert.deepEqual([b.state, b.note], ["closed", "It was bought for cash, last traded on Jun 4, 2026"]);
  assert.ok(b.profit! > 1000);
  assert.doesNotMatch(JSON.stringify([a, b]), /61\.37|a share/);
});

test("closed early: at the next open after the click, and what came before stays", () => {
  const pack = small([]);
  const d = hand(0, at(0, 8), { days: 8, closedAt: iso(at(3, 2)) });
  const r = run(pack, [], [d]);
  assert.deepEqual(trades(r, pack), [["hand", "AAA", 1, 4]]);
  assert.equal(r.count.placed[0].position.note, "You closed it early");
  // One that had ended by itself is not ended again.
  assert.equal(run(pack, [], [{ ...d, days: 2 }]).count.placed[0].position.closed, 3);
});

test("taken back is no trade, and a company without prices is said and not counted", () => {
  const pack = small([]);
  const [back, unknown] = [hand(0, at(0, 8), { takenBackAt: iso(at(0, 9)) }), hand(98, at(0, 8))];
  const r = show(pack, [], [back, unknown]);
  assert.deepEqual(r.map((s) => s.state), ["unpriced", "back"]);
  assert.deepEqual(r.flatMap((s) => s.can), []);
  assert.equal(withDecisions([], [back, unknown], placeOf).length, 0);
});

/* The past */

test("a wrong price of later days and a later decision change nothing that was already decided", () => {
  const events = [["AAA", at(0, 8)], ["BBB", at(2, 8)]] as [string, number][];
  const prices = { AAA: DAYS.map((_, d): [number, number] => [100 + d, 101 + d]) };
  const wrong = { AAA: prices.AAA.map((p, d): [number, number] => (d > 5 ? [1e5, 1] : p)), CCC: DAYS.map((_, d): [number, number] => (d > 5 ? [NaN, NaN] : [20, 20])) };
  const mine = [hand(0, at(0, 9), { days: 9, wrong: { kind: "price", percent: 10 } }), hand(2, at(1, 9), { days: 2 })];
  const on = [workflow("W", at(0, 1))];
  const then = (pack: Pack, decisions = mine) => ({ shown: show(packAfter(pack, 5), on, decisions, { now: at(5, 7) }), count: run(packAfter(pack, 5), on, decisions).count });
  assert.deepEqual(then(small(events, { prices: wrong })), then(small(events, { prices })));

  // Days later somebody decides on one more: every day before stands as it was.
  const pack = small(events, { prices });
  const [before, after] = [run(pack, on, mine), run(pack, on, [...mine, hand(2, at(5, 8), { side: "short" })])];
  assert.deepEqual(after.count.values.slice(0, 6), before.count.values.slice(0, 6));
  const early = ({ count }: typeof before) => count.placed.filter((p) => p.position.opened <= 5).map(({ position: { company, opened, invested, entry } }) => [company, opened, invested, entry]);
  assert.deepEqual(early(after), early(before));
  assert.equal(after.count.placed.length, before.count.placed.length + 1);
});

/* What would prove it wrong */

test("the price: a close that far from the open, against the position and while it was held", () => {
  const fall = DAYS.map((_, d): [number, number] => (d < 3 ? [100, 100] : [90, 90]));
  const pack = small([], { prices: { AAA: fall } });
  const check = (more: Partial<Decision>) => {
    const d = hand(0, at(0, 8), { wrong: { kind: "price", percent: 10 }, ...more });
    const { count } = run(pack, [], [d]);
    return checkWrong(d, count.placed[0].position, pack, count.end, null, NOW);
  };
  assert.deepEqual(check({ days: 9 }), { proof: { text: "On June 4 the price closed 10% or more below where it was opened." } });
  assert.deepEqual(check({ days: 9, wrong: { kind: "price", percent: 10.1 } }), {});
  assert.deepEqual(check({ days: 2 }), {}, "it was closed before that day's end");
  assert.deepEqual(check({ days: 9, side: "short" }), {}, "a fall does not speak against a short");
  // It is told, and nothing is closed.
  const { positions, cards } = (() => {
    const d = hand(0, at(0, 8), { days: 30, wrong: { kind: "price", percent: 10 } });
    const r = run(pack, [], [d]);
    return overviewOf({ ...r, pack, rates: new Map(), corrected: [], owner: false, now: iso(NOW), proofs: new Map([[d.id, check({ days: 30 }).proof!]]) });
  })();
  assert.equal(positions.length, 1);
  assert.equal(cards[0].title, PROVED);
  assert.match(cards[0].text, /^On June 4 the price closed 10% or more below where it was opened\. .*still runs until /);
});

const FILED = "https://www.sec.gov/Archives/edgar/data/1/000000000126000001/0000000001-26-000001-index.htm";
const quarter = (end: string, value: number, at: number, more: Partial<Row> = {}): Row => ({ figure: "revenue", end, months: 3, value, currency: "USD", at, form: "10-Q", url: FILED, worked: false, also: null, tag: "Revenues", ...more });
test("sales: the first quarter reported after the decision against the same one a year before, as it was known then", () => {
  const pack = small([]);
  const old = [quarter("2025-03-31", 100, Date.parse("2025-05-01")), quarter("2025-06-30", 200, Date.parse("2025-08-01")), quarter("2026-03-31", 90, Date.parse("2026-05-01"))];
  const check = (rows: Row[], more: Partial<Decision> = {}, of: Partial<Financials> | null = {}, days = 9) => {
    const d = hand(0, at(0, 8), { days, wrong: { kind: "sales" }, ...more });
    const { count } = run(pack, [], [d]);
    return checkWrong(d, count.placed[0].position, pack, count.end, of && { kind: "company", foreign: false, through: "2026-06-12", rows, reports: [], ...of }, NOW);
  };
  assert.deepEqual(check(old), { note: "Its next results are not out yet." }, "what fell before the decision is no news");
  const fell = quarter("2026-06-30", 150, at(3, 8));
  assert.deepEqual(check([...old, fell]), { proof: { text: "Its results of June 4 were out: sales were lower than in the same quarter a year before.", url: FILED } });
  assert.deepEqual(check([...old, quarter("2026-06-30", 201, at(3, 8))]), { note: "Its results of June 4 were out: sales were higher than in the same quarter a year before." });
  assert.ok("proof" in check([...old, quarter("2026-06-30", 201, at(3, 8))], { side: "short" }));
  // Corrected later, or out after it was closed: neither counts.
  assert.deepEqual(check([...old, fell, quarter("2026-06-30", 900, at(5, 8)), quarter("2025-06-30", 1, at(5, 8))]), check([...old, fell]));
  assert.deepEqual(check([...old, fell], {}, {}, 2), { note: "Its next results are not out yet." });
  assert.match(check([...old.filter((r) => r.end !== "2025-06-30"), fell]).note!, /does not have the same quarter/);
  for (const of of [null, { foreign: true }, { kind: "lender" as const }, { rows: [] }]) assert.match(check([...old, fell], {}, of).note!, /cannot check this/);
});

test("an officer: one who trades by an own decision, filed after it and while it was held", () => {
  const market = small([["AAA", at(0, 7), "insider"], ["AAA", at(1, 8), "insider"], ["AAA", at(2, 8), "insider"], ["AAA", at(3, 8), "insider"], ["BBB", at(4, 8), "insider"]] as never);
  const sold = { side: "sold" as const, role: "CFO" as const, value: 2_400_000, planned: false };
  const as = (all: (object | undefined)[]) => ({ ...market, recorded: market.recorded.map((r, i) => ({ ...r, about: all[i] })) }) as Pack;
  const check = (pack: Pack, more: Partial<Decision> = {}) => {
    const d = hand(0, at(0, 8), { days: 9, wrong: { kind: "officer" }, ...more });
    const { count } = run(pack, [], [d]);
    return checkWrong(d, count.placed[0].position, pack, count.end, null, NOW).proof;
  };
  // Known before, planned, a director, the one that counts, and another company's.
  const all = as([sold, { ...sold, planned: true }, { ...sold, role: "Director" }, sold, sold]);
  assert.deepEqual(check(all)!.text.replace(/\$[\d.]+ ?\w+/, "MONEY"), "The CFO sold shares for MONEY, filed on June 4, and the filing does not call it planned.");
  assert.ok(check(all)!.url);
  assert.equal(check(all, { days: 2 }), undefined, "it was closed by then");
  assert.equal(check(all, { side: "short" }), undefined);
  assert.equal(check(as([undefined, { ...sold, planned: undefined }, undefined, undefined, undefined])), undefined, "not known whether it was planned");
});

/* What is checked at the click */

test("the form: no reason of 15 letters, no decision, and nothing beside the choices", () => {
  const wish = { cik: "320193", side: "buy", size: 3, days: 20, reason: WHY, wrong: null };
  assert.deepEqual(readWish(wish), { ...wish, accession: null });
  assert.equal(problemOf({ ...wish, reason: "   Too   short  " }), PROBLEMS.reason);
  assert.equal(problemOf({ ...wish, reason: "x".repeat(REASON.max + 1) }), PROBLEMS.long);
  for (const [more, problem] of [[{ size: 5.1 }, "size"], [{ size: 0.25 }, "size"], [{ size: NaN }, "size"], [{ days: 0 }, "days"], [{ days: 2.5 }, "days"], [{ days: 121 }, "days"], [{ wrong: { kind: "price", percent: 0 } }, "percent"]] as const) assert.equal(problemOf({ ...wish, ...more }), PROBLEMS[problem], JSON.stringify(more));
  for (const more of [{ reason: "short" }, { reason: 1 }, { side: "sell" }, { cik: 320193 }, { cik: "0" }, { size: "3" }, { wrong: { kind: "luck" } }, { wrong: "sales" }, { accession: "1 or 1=1" }]) assert.equal(readWish({ ...wish, ...more }), null, JSON.stringify(more));
  assert.deepEqual([tidy("  a \n\t b\u0000c "), lengthOf(" \u{1F985} ab ")], ["a b c", 4]);
  assert.deepEqual([wrongIn({ kind: "price", percent: 7.5 }, false), wrongIn({ kind: "price", percent: 7.5 }, true), wrongIn({ kind: "officer" }, false)], ["The price falls by 7.5%", "The price rises by 7.5%", "An officer sells"]);
});

test("a stock that is held, waits already, has left or cannot be traded is refused with that reason", () => {
  const pack = small([["AAA", at(8, 8)]], { prices: { CCC: DAYS.map((): [number, number] => [0.5, 0.5]) }, ended: { M1: { day: 3, why: "cash", value: 1 } } as never, more: ["M1"] });
  const { times, count } = run(pack, [workflow("Bad news", at(0, 1))], [hand(1, at(9, 8))]);
  assert.match(refusalNow(pack, 0, times, count)!, /^Bad news already holds this stock, and there can be one view/);
  assert.match(refusalNow(pack, 1, times, count)!, /^You have already decided on this stock/);
  assert.match(refusalNow(pack, 2, times, count)!, /^Falcon does not trade this stock now\. The reason on the last day with prices: a share cost less than \$/);
  assert.match(refusalNow(pack, 3, times, count)!, /no longer trade/);
  assert.match(refusalNow(pack, -1, times, count)!, /no prices/);
  const mine = run(pack, [], [hand(0, at(8, 8))]);
  assert.match(refusalNow(pack, 0, mine.times, mine.count)!, /^Your own trade already holds/);
  assert.equal(refusalNow(pack, 0, [], null), null);
});

test("taking back ends with the next open on a weekday, and closing early begins there", () => {
  // Friday, June 5, after the close.
  const d = hand(0, at(4, 8), { days: 2 });
  assert.equal(lastChance(d.decidedAt), "2026-06-08");
  assert.deepEqual([mayTakeBack(d, at(5, 0) - 1), mayTakeBack(d, at(5, 0)), mayClose(d, at(5, 0) - 1), mayClose(d, at(5, 0))], [true, false, false, true]);
  assert.deepEqual([isOver(d, at(6, 1)), isOver(d, at(7, 0))], [false, true]);
  assert.deepEqual([isOver({ ...d, days: 60, closedAt: iso(at(6, 1)) }, at(6, 2)), isOver({ ...d, days: 60, closedAt: iso(at(6, 1)) }, at(7, 0))], [false, true]);
  const back = { ...d, takenBackAt: iso(at(4, 9)) };
  assert.deepEqual([mayTakeBack(back, at(4, 10)), mayClose(back, at(6, 0))], [false, false]);
});

/* The page */

const render = async (shown: Shown[]) => {
  const { default: Decisions } = await import("./Decisions");
  const router = { refresh: () => {} } as unknown as AppRouterInstance;
  return renderToStaticMarkup(createElement(AppRouterContext.Provider, { value: router }, createElement(Decisions, { shown, summary: summaryOf(shown) })));
};
const textOf = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ");

test("the page: every decision with its reason, event, result against similar companies, and the question at the end", async () => {
  const pack = small([["CCC", at(0, 7)]], { prices: { AAA: DAYS.map((_, d): [number, number] => [100 + 2.13 * d, 101 + 2.13 * d]), BBB: DAYS.map((_, d): [number, number] => [50 + 0.57 * d, 50 + 0.57 * d]) } });
  const accession = "0000000001-26-000007";
  const filings = new Map([[accession, { cik: "1", title: "It wrote off part of its value", day: "2026-06-01", url: FILED }]]);
  const mine = [
    hand(0, at(0, 8), { accession, wrong: { kind: "price", percent: 5 } }),
    hand(1, at(3, 8), { days: 30, notes: [{ text: "Still think so.", at: iso(at(5, 1)) }], accession }),
    hand(2, at(1, 8), { side: "short", days: 2, answer: "no", answeredAt: iso(at(5, 1)), wrong: { kind: "self" } }),
    hand(0, at(9, 8)),
  ];
  const shown = show(pack, [workflow("W", at(0, 1), {}, { until: iso(at(0, 2)) })], mine, { now: at(9, 9), filings });
  assert.deepEqual(shown.map((s) => [s.ticker, s.state, s.can]), [["AAA", "waiting", ["back"]], ["CCC", "closed", []], ["BBB", "open", ["close"]], ["AAA", "closed", ["answer"]]]);
  const first = shown[3];
  assert.equal(first.event?.title, "It wrote off part of its value");
  assert.equal(shown[2].event, null, "a filing of another company is never shown as the reason");
  // Its own result less the average of the two others, up from open to open.
  const [opened, closed] = [1, 4];
  const similar = ((50 + 0.57 * closed) / (50 + 0.57 * opened) - 1 + 0) / 2;
  assert.ok(Math.abs(first.against! - (first.share! - similar)) < 0.0011, `${first.against} ${first.share} ${similar}`);

  const page = await render(shown);
  const text = textOf(page);
  for (const part of ["Did your reason hold?", "Against similar companies", "It wrote off part of its value, Jun 1, 2026", "Still think so.", "Waiting for your answer", "Take it back", "Close it early", "The summary comes with 20 finished decisions. You have 1.", WHY]) assert.ok(text.includes(part), part);
  assert.doesNotMatch(text, /[\u2014\u00b7]|undefined|NaN|null|target|upside/i);
  // Whole dollars and tenths of a percent: no price and no number of shares.
  const sent = JSON.stringify(shown) + page;
  assert.doesNotMatch(sent, /"(price|close|shares|entry|last|quantity)":/);
  for (let row = 0; row < 2 * DAYS.length; row++) for (const n of [pack.open[row], pack.close[row]]) if (!Number.isInteger(Math.round(n * 100) / 10)) assert.ok(!sent.includes(n.toFixed(2)), n.toFixed(2));
  for (const s of shown) for (const n of [s.value, s.profit]) assert.ok(n == null || Number.isInteger(n));
  assert.deepEqual([...new Set(shown.flatMap((s) => Object.keys(s)))].sort(), ["against", "answer", "answeredAt", "can", "closed", "closedAt", "day", "days", "decidedAt", "ends", "event", "id", "name", "note", "notes", "opened", "opens", "profit", "proof", "proofNote", "reason", "share", "short", "size", "state", "takenBackAt", "ticker", "until", "value", "wrong"]);
  assert.match(textOf(await render([])), /No decision yet/);
});

test("on the Portfolio page trades by hand and by workflows are told apart, and what has ended asks", async () => {
  const pack = small([["AAA", at(0, 8)]]);
  const d = hand(1, at(0, 9), { days: 30 });
  const r = run(pack, [workflow("Bad news", at(0, 1), { days: 30 })], [d]);
  const p = overviewOf({ ...r, pack, rates: new Map(), corrected: [], owner: false, now: iso(NOW), unanswered: 1 });
  assert.deepEqual(p.positions.map((x) => [x.ticker, x.by.hand ?? false, x.reason.text === WHY]).sort(), [["AAA", false, false], ["BBB", true, true]]);
  assert.equal(p.waiting.length, 1, "only a workflow waits for events");
  const { default: PortfolioOverview } = await import("../PortfolioOverview");
  const text = textOf(renderToStaticMarkup(createElement(PortfolioOverview, { portfolio: p, analyst: false })));
  assert.equal(text.match(/By you/g)?.length, 1);
  assert.match(text, /1 trade that you decided on yourself has ended\. Did your reason hold\?/);
});

test("the summary comes with the 20th finished decision, and says how it was when the reason held and otherwise", async () => {
  const [base] = show(small([]), [], [hand(0, at(0, 8))]);
  const one = (i: number, more: Partial<Shown>): Shown => ({ ...base, id: `s${i}`, ...more });
  const all = Array.from({ length: ENOUGH }, (_, i) => one(i, i < 12 ? { answer: "yes", answeredAt: iso(NOW), share: 0.03, against: 0.01 } : i < 15 ? { answer: "partly", answeredAt: iso(NOW), share: 0, against: null } : { answer: "no", answeredAt: iso(NOW), share: i % 2 ? 0.05 : -0.05, against: -0.02 }));
  // Neither an open one, nor one without an answer, nor one whose result nobody knows.
  const others = [one(90, { state: "open", answer: null }), one(91, { answer: null }), one(92, { answer: "yes", answeredAt: iso(NOW), share: null, profit: null })];
  assert.deepEqual(summaryOf([...all.slice(1), ...others]), { finished: 19, groups: null });
  const summary = summaryOf([...all, ...others]);
  assert.deepEqual(summary, { finished: 20, groups: [{ answer: "yes", count: 12, share: 0.03, against: 0.01 }, { answer: "partly", count: 3, share: 0, against: null }, { answer: "no", count: 5, share: 0.01, against: -0.02 }] });
  const text = textOf(await render([...all, ...others]));
  assert.match(text, /Your reason held in 12 of 20 finished decisions/);
  assert.match(text, /Partly 3 0\.0% Not known/);
  assert.doesNotMatch(textOf(await render(all.slice(1))), /Your reason held in/);
});
