// Run: pnpm --filter web test
// The counts at every box, against samples counted by hand, and nothing from after an event.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { RULES, simulate } from "../engine";
import { openAt, tradingDays } from "../market";
import type { Signal } from "../portfolio";
import { Account, type Ask } from "./account";
import * as evidence from "./evidence";
import type { Run } from "./evidence";
import { packOf, sampleData, type Data, type SampleEvent } from "./fixtures/invented";
import { EXAMPLES } from "./fixtures/examples";
import { markOf, newEvent } from "./flow";
import * as knowledge from "./known";
import { ENOUGH, judged } from "./limits";
import { EVENTS, type Body, type EventType, type Flow, type PositionKind, type Rule, type TradeBox } from "./model";
import { lastClose, nextOpen, type Pack } from "./pack";
import { coveredOpens } from "./pack";
import { PACK_FOLDER, lot, readPack, readState } from "./pack-files";
import { Stopped, count } from "./run/answer";

const packs = new WeakMap<Data, Pack>();
const pack = (data: Data) => packs.get(data) ?? packs.set(data, packOf(data)).get(data)!;
const evaluate = (flow: Flow, data: Data) => evidence.evaluate(flow, pack(data));
/** One rule at the moment of one event. */
function checkRule(rule: Rule, e: SampleEvent, data: Data, holds: PositionKind | null = null) {
  const only = packOf({ ...data, events: [e] });
  const [{ type, company, at }] = only.recorded;
  const { ok, say } = knowledge.checkRule(rule, { type, company, at, day: nextOpen(only, at), n: 0, value: 0, lot: 0 }, at, only, holds);
  return { ok, text: say() };
}
/** The three examples of the page from the time of the invented companies. */
const FORMER_FLOWS: Flow[] = [
  flow({ e: { kind: "event", event: "metric" }, c: when("and", { rule: "news" }, { rule: "held", is: false }), a: { kind: "action", do: "short", size: 5, days: 20, lossLimit: 10 } }, "ec", "ca"),
  flow({ e: { kind: "event", event: "insider", side: "bought" }, c: when("and", { rule: "move", way: "fell", percent: 10, days: 20 }), a: { kind: "action", do: "buy", size: 5, days: 40, lossLimit: null }, n: { kind: "action", do: "notify" } }, "ec", "ca", "en"),
  flow({ e: { kind: "event", event: "earnings" }, f: { kind: "event", event: "late" }, g: { kind: "event", event: "officer" }, c: when("and", { rule: "size", is: "mid" }, { rule: "held", is: false }), d: when("or", { rule: "news" }, { rule: "move", way: "fell", percent: 5, days: 10 }), a: { kind: "action", do: "buy", size: 4, days: 30, lossLimit: 15 }, x: { kind: "action", do: "close" }, n: { kind: "action", do: "notify" } }, "ec", "ca", "fd", "gd", "dx", "fn"),
];

const DAYS = tradingDays("2026-06-01", "2026-06-12");
const HOUR = 3_600_000;
/** 20:00 in New York on that day: after its close, before the next open. */
const evening = (day: number) => new Date(openAt(DAYS[day]) + 10.5 * HOUR).toISOString();

/** [open, close] for each day, or null without trading. */
const quotes = (prices: ([number, number] | null)[]) => Object.fromEntries(prices.flatMap((p, i) => (p ? [[DAYS[i], { open: p[0], close: p[1] }]] : [])));
const flat = (price: number) => DAYS.map((): [number, number] => [price, price]);

/**
 * Four small software companies and a mid-size retailer.
 * AAA is bought at 100 on day 1 and sold at 110 on day 3; the others move 4% and 0% over those days, 2% on average.
 */
const DATA: Data = {
  days: DAYS,
  names: { AAA: "Alpha", BBB: "Beta", CCC: "Gamma", DDD: "Delta", RRR: "Rho" },
  stocks: {
    AAA: { market: "US", size: "small", sector: "Software", prices: quotes([[90, 90], [100, 104], [105, 108], [110, 120], [120, 90], [80, 80], [80, 80], [80, 80], [80, 80], [80, 80]]) },
    BBB: { market: "US", size: "small", sector: "Software", prices: quotes([[50, 50], [50, 51], [51, 51], [52, 52], ...flat(52).slice(4)]) },
    CCC: { market: "US", size: "small", sector: "Software", prices: quotes(flat(20)) },
    DDD: { market: "US", size: "small", sector: "Biotechnology", prices: quotes(flat(10)) },
    RRR: { market: "US", size: "mid", sector: "Retail", prices: quotes([...flat(40).slice(0, 4), null, ...flat(40).slice(5)]) },
  },
  events: [],
  volumes: {},
  index: [],
  reports: {},
  announced: [],
};
const event = (ticker: string, day: number, more: Partial<SampleEvent> = {}): SampleEvent => ({
  id: `${ticker}${day}${more.type ?? ""}`,
  type: "impairment",
  ticker,
  lockedAt: evening(day),
  size: DATA.stocks[ticker].size,
  sector: DATA.stocks[ticker].sector,
  newsAt: null,
  text: "It happened.",
  ...more,
});
const withEvents = (...events: SampleEvent[]): Data => ({ ...DATA, events });

const BUY: TradeBox = { kind: "action", do: "buy", size: 5, days: 2, lossLimit: null };
/** Lines like "ab", or "aby" and "abn" for the two ways out of a split. */
function flow(boxes: Record<string, Body>, ...lines: string[]): Flow {
  return {
  boxes: Object.entries(boxes).map(([id, body]) => ({ id, ...body })),
  lines: lines.map((l) => ({ from: l[0], to: l[1], ...(l[2] && { output: l[2] === "y" ? ("yes" as const) : ("no" as const) }) })),
  };
}
function when(join: "and" | "or", ...rules: Rule[]): Body {
  return { kind: "condition", join, rules };
}
const E: Body = { kind: "event", event: "impairment" };
const counts = (run: Run, id: string) => {
  const { arrived, passed, trades, open, skipped, waiting, done } = run.boxes[id];
  return { arrived, passed, trades, open, skipped, waiting, done };
};
const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);

test("the counts at every box, by hand", () => {
  // Six impairments and one late filing. Of the six, four are at small companies, and two of those were in the news before.
  const data = withEvents(
    event("AAA", 0),
    event("RRR", 0),
    event("BBB", 1, { newsAt: evening(0) }),
    event("CCC", 1, { type: "late" }),
    event("CCC", 2, { newsAt: evening(1) }),
    event("RRR", 3),
    event("DDD", 9),
  );
  const { run } = evaluate(flow({ e: E, c: when("and", { rule: "size", is: "small" }), d: when("and", { rule: "news" }), a: BUY, r: BUY }, "ec", "cd", "da", "er"), data);
  assert.equal(run.boxes.e.arrived, 6);
  assert.deepEqual([run.boxes.c.arrived, run.boxes.c.passed], [6, 4]);
  assert.deepEqual([run.boxes.d.arrived, run.boxes.d.passed], [4, 2]);
  // AAA is taken by the last action instead; DDD's open is still to come.
  assert.deepEqual(counts(run, "a"), { arrived: 2, passed: 2, trades: 0, open: 0, skipped: 1, waiting: 1, done: 0 });
  // AAA, RRR, BBB and CCC trade. RRR has no open on day 4, DDD's is to come.
  assert.deepEqual(counts(run, "r"), { arrived: 6, passed: 6, trades: 4, open: 0, skipped: 1, waiting: 1, done: 0 });
  assert.deepEqual(run.entries.filter((e) => e.status === "skipped").map((e) => `${e.event.ticker}: ${e.note}`), ["AAA: Another action took the same event", "RRR: No opening price that day"]);
  assert.deepEqual([run.total.trades, run.skipped], [4, 2]);
});

test("one trade by hand: result after costs, and against similar companies", () => {
  const { run } = evaluate(flow({ e: E, a: BUY }, "ea"), withEvents(event("AAA", 0)));
  const [{ trade, status, note }] = run.entries;
  assert.equal(status, "closed");
  assert.equal(note, "Its horizon of 2 trading days ended");
  // 5% of 100,000 at 100 is 50 shares. In 5,000 and out 5,500, less 0.5% of each: 25 and 27.50.
  assert.deepEqual([trade!.shares, trade!.entry, trade!.last, trade!.opened, trade!.closed], [50, 100, 110, DAYS[1], DAYS[3]]);
  close(trade!.profit, 500 - 25 - 27.5);
  close(trade!.result, 0.0895);
  // BBB from 50 to 52 and CCC from 20 to 20. DDD is of another sector, RRR of another size.
  close(trade!.similar!, 0.02);
  close(run.total.against!, 0.0695);
});

test("a short is compared with a short of similar companies", () => {
  const { run } = evaluate(flow({ e: E, a: { ...BUY, do: "short" } }, "ea"), withEvents(event("AAA", 0)));
  const { trade } = run.entries[0];
  close(trade!.similar!, -0.02);
  assert.ok(trade!.result < -0.1);
});

test("an event that comes by two ways counts once", () => {
  const both = flow({ e: E, c: when("and", { rule: "size", is: "small" }), d: when("and", { rule: "news" }), a: BUY }, "ec", "ed", "ca", "da");
  const { run } = evaluate(both, withEvents(event("AAA", 0)));
  assert.deepEqual(counts(run, "a"), { arrived: 1, passed: 1, trades: 1, open: 0, skipped: 0, waiting: 0, done: 0 });
  assert.equal(run.entries.length, 1);
  // Nor twice when two event boxes both have it.
  assert.equal(evaluate(flow({ e: E, f: E, a: BUY }, "ea", "fa"), withEvents(event("AAA", 0))).run.entries.length, 1);
});

test("and needs every rule, or needs one, and no rules let nothing through", () => {
  const events = [event("AAA", 0), event("BBB", 0, { newsAt: evening(0) }), event("RRR", 0), event("RRR", 1, { newsAt: evening(0) })];
  const [small, quiet]: Rule[] = [{ rule: "size", is: "small" }, { rule: "news" }];
  const passed = (c: Body) => evaluate(flow({ e: E, c, a: BUY }, "ec", "ca"), withEvents(...events)).run.boxes.c.passed;
  assert.equal(passed(when("and", small, quiet)), 1);
  assert.equal(passed(when("or", small, quiet)), 3);
  assert.equal(passed(when("and")), 0);
  assert.equal(passed(when("or")), 0);
});

test("price moves: only closes up to the event count", () => {
  const rule: Rule = { rule: "move", way: "rose", percent: 20, days: 2 };
  // From 90 on day 0 to 108 on day 2 is exactly 20%.
  assert.deepEqual(checkRule(rule, event("AAA", 2), DATA), { ok: true, text: "Its price rose 20% in 2 trading days" });
  // During day 3 its close of 120 is not known yet, one minute after it is.
  const at = (hours: number) => event("AAA", 3, { lockedAt: new Date(openAt(DAYS[3]) + hours * HOUR).toISOString() });
  assert.match(checkRule(rule, at(6.4), DATA).text, /rose 20% in/);
  assert.match(checkRule(rule, at(6.5), DATA).text, /rose 15.4% in 2 trading days, and had to rise at least 20%/);
  assert.deepEqual(checkRule(rule, event("AAA", 1), DATA), { ok: false, text: "There is no price from 2 trading days before to compare with" });
  assert.equal(checkRule({ ...rule, days: 1 }, event("RRR", 4), DATA).ok, false);
});

test("news from after the event does not count", () => {
  const found = (newsAt: string | null) => !checkRule({ rule: "news" }, event("AAA", 3, { newsAt }), DATA).ok;
  assert.deepEqual([found(null), found(evening(2)), found(evening(3)), found(evening(4))], [false, true, true, false]);
});

/** One flow with every kind of event, rule and logic box, so that none is forgotten here. */
const EVERYTHING: Flow[] = [
  flow({ e: { kind: "event", event: "insider" }, w: { kind: "logic", do: "wait", days: 7 }, c: when("or", { rule: "volume", millions: 5 }, { rule: "move", way: "fell", percent: 5, days: 10 }), a: { ...BUY, lossLimit: 5, profitTarget: 6, days: 15 } }, "ew", "wc", "ca"),
  flow({ e: { kind: "event", event: "earnings" }, f: { kind: "event", event: "insider" }, b: { kind: "logic", do: "both", days: 10 }, t: when("and", { rule: "trend", is: "above" }), a: { ...BUY, profitTarget: 4, days: 10 } }, "eb", "fb", "bt", "ta"),
  flow({ e: newEvent("jump"), f: newEvent("volume"), s: { kind: "logic", do: "split", rule: { rule: "debt", is: "more", times: 1 } }, a: BUY, x: { ...BUY, do: "short" }, c: { kind: "action", do: "close" }, l: { kind: "event", event: "debt" } }, "es", "fs", "say", "sxn", "lc"),
  flow({ e: newEvent("month"), f: newEvent("upcoming"), t: { kind: "logic", do: "top", keep: 2, by: "move", days: 20 }, o: { kind: "logic", do: "once", days: 30 }, a: { ...BUY, days: 12 } }, "et", "ft", "to", "oa"),
];

test("nothing from after a moment changes what a box did then, or an earlier trade", () => {
  const data = sampleData();
  const cut = 120;
  const until = openAt(data.days[cut]);
  const later = (iso: string) => Date.parse(iso) >= until;
  // All later prices, volumes, closes of the market, reports, announcements, events and news are different.
  const other: Data = {
    ...data,
    events: data.events.filter((e, i) => !later(e.lockedAt) || i % 3 === 0).map((e) => (e.newsAt && later(e.newsAt) ? { ...e, newsAt: null } : e)),
    stocks: Object.fromEntries(Object.entries(data.stocks).map(([t, s], n) => [t, { ...s, prices: Object.fromEntries(Object.entries(s.prices).map(([d, q]) => [d, d < data.days[cut] ? q : { open: q.open! * (1 + (n % 5) / 4), close: q.close! * (n % 2 ? 0.5 : 2) }])) }])),
    volumes: Object.fromEntries(Object.entries(data.volumes).map(([t, of]) => [t, Object.fromEntries(Object.entries(of).map(([d, v], i) => [d, d < data.days[cut] ? v : v * (1 + (i % 7))]))])),
    index: data.index.map((close, i) => (i < data.index.length - data.days.length + cut ? close : close / 2)),
    reports: Object.fromEntries(Object.entries(data.reports).map(([t, all]) => [t, all.map((r) => (later(r.at) ? { ...r, debt: r.cash, cash: r.debt } : r))])),
    announced: data.announced.filter((a, i) => !later(a.at) || i % 2 === 0),
  };
  const flows = [...FORMER_FLOWS, ...EVERYTHING];
  for (const [n, flow] of flows.entries()) {
    const [a, b] = [data, other].map((d) => evaluate(flow, d).run);
    const did = (run: Run, before: boolean) => run.ways.flatMap((w) => w.steps.filter((s) => s.at < until === before).map((s) => `${w.event.id} ${s.box} ${s.passed} ${s.output} ${s.checks.map((c) => c.text)}`)).sort();
    assert.ok(did(a, true).length > 50, `flow ${n}`);
    assert.deepEqual(did(a, true), did(b, true), `flow ${n}`);
    // What came later did matter later, or this would prove nothing.
    assert.notDeepEqual(did(a, false), did(b, false), `flow ${n}`);
    const ended = (run: Run) => run.entries.filter((e) => e.trade?.closed && e.trade.closed < data.days[cut]).map((e) => [e.id, e.trade!.opened, e.trade!.closed, e.trade!.last, e.note]);
    assert.ok(ended(a).length > 0 || n === 1, `flow ${n}`);
    assert.deepEqual(ended(a), ended(b), `flow ${n}`);
  }
});

test("already in portfolio follows the workflow's own earlier trades, at that moment", () => {
  // Bought at the open of day 1, sold at the open of day 3. The event of day 3 itself comes after that sale.
  const events = [0, 1, 2, 3].map((day) => event("AAA", day));
  const { run } = evaluate(flow({ e: E, c: when("and", { rule: "held", is: false }), a: BUY }, "ec", "ca"), withEvents(...events));
  assert.deepEqual(run.ways.map((w) => w.steps[1].passed), [true, false, false, true]);
  assert.deepEqual(run.ways[1].steps[1].checks, [{ ok: false, text: "It was already in the portfolio" }]);
  assert.deepEqual(run.entries.map((e) => [e.event.id, e.trade!.opened, e.trade!.closed]), [["AAA0", DAYS[1], DAYS[3]], ["AAA3", DAYS[4], DAYS[6]]]);
});

test("a loss limit is found at a close and sells at the next open", () => {
  // Bought at 120 on day 4, which closes at 90: 25% down. Out at 80 on day 5, a third down.
  const go = (lossLimit: number | null) => evaluate(flow({ e: E, a: { ...BUY, days: 4, lossLimit } }, "ea"), withEvents(event("AAA", 3))).run.entries[0];
  const limited = go(25);
  assert.deepEqual([limited.trade!.closed, limited.trade!.last], [DAYS[5], 80]);
  assert.equal(limited.note, "Reached its loss limit of 25% on Jun 5, 2026");
  // A little further away it takes one close more, and without one the position runs to its horizon.
  assert.deepEqual([go(26).trade!.closed, go(null).trade!.closed], [DAYS[6], DAYS[8]]);
});

test("close ends the position at the next open, and says when there is none", () => {
  const two = flow({ e: E, l: { kind: "event", event: "late" }, a: { ...BUY, days: 5 }, x: { kind: "action", do: "close" }, n: { kind: "action", do: "notify" } }, "ea", "lx", "ln");
  const { run } = evaluate(two, withEvents(event("CCC", 0, { type: "late" }), event("AAA", 0), event("AAA", 1, { type: "late" }), event("AAA", 1, { type: "late", id: "again" })));
  assert.deepEqual(counts(run, "x"), { arrived: 3, passed: 3, trades: 0, open: 0, skipped: 2, waiting: 0, done: 1 });
  const trade = run.entries.find((e) => e.box === "a")!;
  assert.deepEqual([trade.trade!.closed, trade.note], [DAYS[2], "Closed after a later event: late filing"]);
  assert.deepEqual(run.entries.filter((e) => e.box === "x").map((e) => e.note), ["It was not in the portfolio", "", "Another event was already closing it"]);
  // Counted once in the total, and as the result of the close as well.
  assert.deepEqual([run.total.trades, run.boxes.x.results], [1, run.total]);
  assert.equal(run.boxes.n.done, 3);
});

test("boxes and trade list agree, and the engine of the Portfolio page makes the same trades", () => {
  const data = sampleData();
  for (const [n, flow] of [...FORMER_FLOWS, ...EVERYTHING].entries()) {
    const { run, positions } = evaluate(flow, data);
    for (const { id, kind } of flow.boxes) {
      const c = run.boxes[id];
      const listed = run.entries.filter((e) => e.box === id);
      if (kind === "action") assert.deepEqual([c.arrived, c.trades + c.open + c.skipped + c.waiting + c.done], [listed.length, listed.length], `flow ${n} ${id}`);
      if (kind === "action" && c.trades > 0) assert.equal(c.trades + c.open, listed.filter((e) => e.trade).length);
      assert.ok(c.passed <= c.arrived);
    }
    // The engine gets every trade that was asked for, each with the days it was held in the end.
    const asked = run.ways.flatMap((w) => w.steps.flatMap((s) => (s.entry && (s.entry.act === "buy" || s.entry.act === "short") ? [{ ...s.entry, at: s.at }] : []))).filter((e) => e.status !== "waiting");
    const boxOf = (id: string) => flow.boxes.find((b) => b.id === id) as TradeBox;
    const held = (e: (typeof asked)[number]) => (e.trade?.closed ? data.days.indexOf(e.trade.closed) - data.days.indexOf(e.trade.opened) : boxOf(e.box).days);
    const signals = asked.map((e): Signal => ({ id: e.id, ticker: e.event.ticker, company: e.company, direction: e.act === "buy" ? "long" : "short", horizonDays: held(e), lockedAt: new Date(e.at).toISOString(), reason: "", sourceUrl: "" }));
    // At one moment by the alphabet and then as recorded, as the lot of the sample has it.
    const rank = new Map(run.ways.map((w, i) => [w.event.id, i]));
    signals.sort((a, b) => a.lockedAt.localeCompare(b.lockedAt) || rank.get(a.id.slice(0, a.id.lastIndexOf(":")))! - rank.get(b.id.slice(0, b.id.lastIndexOf(":")))!);
    const portfolio = simulate({ signals, stocks: data.stocks, days: data.days, rules: { ...RULES, positionShare: boxOf(asked[0].box).size / 100 } });
    const made = asked.filter((e) => e.trade);
    assert.ok(made.length > 8, `flow ${n}: ${made.length}`);
    const theirs = portfolio.holdings.map((h) => [h.signal.id, h.opened, h.closed, h.invested.toFixed(4), h.profits.at(-1)!.toFixed(4), (h.costs + h.fees).toFixed(4)]).sort();
    assert.deepEqual(made.map(({ id, trade: t }) => [id, t!.opened, t!.closed, t!.invested.toFixed(4), t!.profit.toFixed(4), t!.costs.toFixed(4)]).sort(), theirs, `flow ${n}`);
    const [mine, value] = [(run.portfolioReturn + 1) * RULES.startCash, portfolio.value];
    assert.ok(Math.abs(mine - value) < 1e-6 && Math.abs(run.maxDrawdown - portfolio.maxDrawdown) < 1e-9, `flow ${n}: ${mine} ${value}`);
    assert.equal(asked.filter((e) => e.status === "skipped").length, portfolio.trades.filter((t) => t.action === "Skipped").length);
    // Every dollar the portfolio made is in the list.
    assert.ok(Math.abs(positions.reduce((sum, p) => sum + p.profit, 0) - (value - RULES.startCash)) < 1e-6);
  }
});

test("the sample is the same every time, and no price knows an event", () => {
  const data = sampleData();
  const [first] = FORMER_FLOWS;
  assert.equal(Object.keys(data.stocks).length, 120);
  assert.equal(new Set(Object.values(data.names)).size, 120);
  assert.ok(data.events.every((e) => Date.parse(e.lockedAt) > openAt(data.days[0]) && data.days.includes(e.lockedAt.slice(0, 10))));
  assert.deepEqual(evaluate(first, data).run, evidence.evaluate(first, packOf(data)).run);
  assert.equal(markOf(first), markOf(structuredClone(first)));
});

/* Logic boxes, each counted by hand */

const L: Body = { kind: "event", event: "late" };
const late = (ticker: string, day: number, more: Partial<SampleEvent> = {}) => event(ticker, day, { type: "late", ...more });
const went = (run: Run, id: string) => run.ways.filter((w) => w.steps.some((s) => s.box === id && s.passed)).map((w) => w.event.id);
const why = (run: Run, event: string, id: string) => run.ways.find((w) => w.event.id === event)!.steps.find((s) => s.box === id)!.checks[0].text;

test("wait: the trade uses the price after it, and the end of the sample decides nothing", () => {
  const go = (days: number, ...events: SampleEvent[]) => evaluate(flow({ e: E, w: { kind: "logic", do: "wait", days }, a: BUY }, "ew", "wa"), withEvents(...events)).run;
  // Without a wait AAA would trade on day 1 at 100. Two days later its open is 110, and it is sold on day 5 at 80.
  // DDD of day 8 would trade on day 11, and the sample ends with day 9.
  const run = go(2, event("AAA", 0), event("BBB", 1), event("DDD", 8));
  assert.deepEqual([run.boxes.w.arrived, run.boxes.w.passed, run.boxes.w.waiting, run.boxes.a.arrived], [3, 2, 1, 2]);
  const { trade } = run.entries[0];
  assert.deepEqual([trade!.opened, trade!.entry, trade!.closed, trade!.last], [DAYS[3], 110, DAYS[5], 80]);
  assert.equal(why(run, "AAA0", "w"), "Waited 2 trading days, until the open on Jun 4, 2026");
  assert.equal(why(run, "DDD8", "w"), "The prices end before this is decided");
  // Days the market is closed are not counted: from Friday evening, one day after Monday's open is Tuesday's.
  assert.equal(go(1, event("CCC", 4)).entries[0].trade!.opened, DAYS[6]);
});

test("after a wait a condition knows the closes of the days waited, and not the one of the day it trades", () => {
  const go = (percent: number) => evaluate(flow({ e: E, w: { kind: "logic", do: "wait", days: 2 }, c: when("and", { rule: "move", way: "rose", percent, days: 2 }), a: BUY }, "ew", "wc", "ca"), withEvents(event("AAA", 0))).run;
  // It trades on day 3. From day 0 to day 2 the close went from 90 to 108; day 3 closes at 120.
  assert.equal(why(go(20), "AAA0", "c"), "Its price rose 20% in 2 trading days");
  assert.deepEqual([go(20).boxes.c.passed, go(21).boxes.c.passed], [1, 0]);
});

test("both happen: the later of the two goes on, and each input says how many matched", () => {
  const events = [event("AAA", 0), late("AAA", 2), late("BBB", 1), event("BBB", 4), event("CCC", 3), late("CCC", 3), event("DDD", 5), late("RRR", 5)];
  const go = (days: number) => evaluate(flow({ e: E, l: L, b: { kind: "logic", do: "both", days }, a: BUY }, "eb", "lb", "ba"), withEvents(...events)).run;
  const counted = (run: Run) => [run.boxes.b.arrived, run.boxes.b.passed, ...run.boxes.b.inputs!.map((i) => [i.from, i.arrived, i.matched])];
  // AAA is two days apart, BBB three, CCC none, and DDD and RRR are not the same company.
  assert.deepEqual(counted(go(1)), [8, 1, ["e", 4, 1], ["l", 4, 1]]);
  assert.deepEqual(counted(go(2)), [8, 2, ["e", 4, 2], ["l", 4, 2]]);
  assert.deepEqual(counted(go(3)), [8, 3, ["e", 4, 3], ["l", 4, 3]]);
  // Known from open 1 to open 10. Without a partner: one day around AAA at open 1 begins at 0, and so do two around BBB
  // at open 2. Five around DDD and RRR at open 6 end at 11.
  assert.deepEqual([1, 2, 3, 5].map((days) => go(days).boxes.b.inputs!.map((i) => i.unknown)), [[1, 0], [0, 1], [0, 0], [1, 1]]);
  // At CCC both have the same moment, so the one listed later counts as the later one.
  assert.deepEqual(went(go(3), "b"), ["AAA2late", "CCC3late", "BBB4"]);
  // AAA is bought after its second event, at the open of day 3, not after the first.
  const [first] = go(2).entries;
  assert.deepEqual([first.event.id, first.trade!.opened, first.trade!.entry], ["AAA2late", DAYS[3], 110]);
  // The earlier one is told only what was known then.
  assert.equal(why(go(2), "AAA0", "b"), "The other input had nothing at this company in the 2 trading days before, but there is no data for all of them");
  assert.equal(why(go(2), "BBB4", "b"), "The other input had nothing at this company in the 2 trading days before");
  assert.equal(why(go(2), "AAA2late", "b"), "The other input had one here on Jun 1, 2026: it happened");
});

test("both happen: one event that comes from both inputs is both", () => {
  const two = flow({ e: E, c: when("and", { rule: "size", is: "small" }), d: when("and", { rule: "news" }), b: { kind: "logic", do: "both", days: 1 }, a: BUY }, "ec", "ed", "cb", "db", "ba");
  const { boxes } = evaluate(two, withEvents(event("AAA", 0), event("RRR", 0), event("BBB", 1, { newsAt: evening(0) }))).run;
  assert.deepEqual([boxes.b.arrived, boxes.b.passed, boxes.b.inputs!.map((i) => [i.arrived, i.matched])], [3, 1, [[2, 1], [2, 1]]]);
});

test("split: every event goes one of two ways", () => {
  const events = [event("AAA", 0), event("BBB", 0), event("RRR", 0), event("CCC", 2), event("RRR", 5)];
  const { run } = evaluate(flow({ e: E, s: { kind: "logic", do: "split", rule: { rule: "size", is: "small" } }, y: BUY, n: { ...BUY, do: "short" } }, "es", "syy", "snn"), withEvents(...events));
  assert.deepEqual([run.boxes.s.arrived, run.boxes.s.passed, run.boxes.s.went], [5, 5, { yes: 3, no: 2 }]);
  assert.deepEqual(went(run, "y"), ["AAA0", "BBB0", "CCC2"]);
  assert.deepEqual(went(run, "n"), ["RRR0", "RRR5"]);
  assert.deepEqual(run.ways.map((w) => w.steps[1].output), ["yes", "yes", "no", "yes", "no"]);
});

test("top signals: the best of a day, the earlier one among equals, and quiet days let all through", () => {
  const top = (keep: number, by: "move" | "fell" | "rose") => flow({ e: E, t: { kind: "logic", do: "top", keep, by, days: 1 }, a: BUY }, "et", "ta");
  // Before the open of day 3: AAA rose 3.8% on day 2, BBB, CCC and DDD did not move. DDD came first, an hour before the close.
  const hour = new Date(openAt(DAYS[2]) + 5.5 * HOUR).toISOString();
  // Before that of day 5: AAA fell 25% on day 4 and CCC did not move. DDD is alone before the open of day 7.
  const events = [event("CCC", 2), event("BBB", 2), event("AAA", 2), event("DDD", 2, { lockedAt: hour }), event("AAA", 4), event("CCC", 4), event("DDD", 6)];
  const go = (...a: Parameters<typeof top>) => evaluate(top(...a), withEvents(...events)).run;
  const sorted = (run: Run) => went(run, "t").sort();
  const two = go(2, "move");
  assert.deepEqual([two.boxes.t.arrived, two.boxes.t.passed, two.boxes.t.crowded], [7, 5, 1]);
  assert.deepEqual(sorted(two), ["AAA2", "AAA4", "CCC4", "DDD2", "DDD6"]);
  assert.match(why(two, "BBB2", "t"), /^Number 3 of 4 for that open, with a move of 0%/);
  const three = go(3, "move");
  // BBB and CCC are equal and came at the same moment: then the alphabet.
  assert.deepEqual(sorted(three), ["AAA2", "AAA4", "BBB2", "CCC4", "DDD2", "DDD6"]);
  assert.deepEqual([go(1, "move").boxes.t.crowded, sorted(go(1, "move"))], [2, ["AAA2", "AAA4", "DDD6"]]);
  assert.deepEqual(sorted(go(1, "rose")), ["AAA2", "CCC4", "DDD6"]);
  assert.deepEqual(sorted(go(1, "fell")), ["AAA4", "DDD2", "DDD6"]);
});

test("no repeats: a company again only after so many days", () => {
  const go = (days: number) => evaluate(flow({ e: E, o: { kind: "logic", do: "once", days }, n: { kind: "action", do: "notify" } }, "eo", "on"), withEvents(...[0, 1, 3, 5, 6].map((d) => event("AAA", d)), event("BBB", 1))).run;
  // Three days: day 0, then 3, then 6. The one of day 1 does not start the count anew. Five days: 0 and 5.
  assert.deepEqual(went(go(3), "o"), ["AAA0", "BBB1", "AAA3", "AAA6"]);
  assert.deepEqual(went(go(5), "o"), ["AAA0", "BBB1", "AAA5"]);
  assert.deepEqual([go(3).boxes.o.arrived, go(3).boxes.o.passed, go(3).boxes.n.done], [6, 4, 4]);
  assert.equal(why(go(3), "AAA5", "o"), "One at this company went on 2 trading days before");
});

test("notes change nothing", () => {
  const plain = flow({ e: E, a: BUY }, "ea");
  const noted: Flow = { ...plain, boxes: [{ id: "n", kind: "note", text: "Remember this" }, ...plain.boxes] };
  assert.equal(markOf(noted), markOf(plain));
  assert.deepEqual(evaluate(noted, withEvents(event("AAA", 0))).run, evaluate(plain, withEvents(event("AAA", 0))).run);
});

/* How a trade ends */

test("the first of holding period, loss limit, profit target and close ends a trade, and the list says which", () => {
  type Limits = { days?: number; lossLimit?: number | null; profitTarget?: number };
  const go = (day: number, limits: Limits, closing?: number, act: "buy" | "short" = "buy") => {
    const data = withEvents(event("AAA", day), ...(closing === undefined ? [] : [late("AAA", closing)]));
    const { run } = evaluate(flow({ e: E, l: L, a: { ...BUY, do: act, days: 6, ...limits }, x: { kind: "action", do: "close" } }, "ea", "lx"), data);
    const { trade, note } = run.entries.find((e) => e.box === "a")!;
    return [DAYS.indexOf(trade!.closed!), trade!.last, note.replace(/ on Jun.*/, ""), run.entries.find((e) => e.box === "x")?.note].filter((x) => x !== undefined);
  };
  // Bought at 100 on day 1. It closes at 104, 108, 120 and 90, and opens at 105, 110, 120 and 80.
  assert.deepEqual(go(0, {}), [7, 80, "Its horizon of 6 trading days ended"]);
  assert.deepEqual(go(0, { profitTarget: 8 }), [3, 110, "Reached its profit target of 8%"]);
  assert.deepEqual(go(0, { profitTarget: 8.1 }), [4, 120, "Reached its profit target of 8.1%"]);
  assert.deepEqual(go(0, { lossLimit: 10 }), [5, 80, "Reached its loss limit of 10%"]);
  // Bought at 110 on day 3: up 9.1% at that close, down 18% at the next.
  assert.deepEqual(go(2, { lossLimit: 15, profitTarget: 9 }), [4, 120, "Reached its profit target of 9%"]);
  assert.deepEqual(go(2, { lossLimit: 15, profitTarget: 10 }), [5, 80, "Reached its loss limit of 15%"]);
  // A short at 120 on day 4 gains 25% when the price closes at 90, and loses when it rises.
  assert.deepEqual(go(3, { profitTarget: 25 }, undefined, "short"), [5, 80, "Reached its profit target of 25%"]);
  assert.deepEqual(go(2, { lossLimit: 9, profitTarget: 9 }, undefined, "short"), [4, 120, "Reached its loss limit of 9%"]);
  // A close before the target, and one after it.
  assert.deepEqual(go(0, { profitTarget: 8 }, 1), [2, 105, "Closed after a later event: late filing", ""]);
  assert.deepEqual(go(0, { profitTarget: 8 }, 3), [3, 110, "Reached its profit target of 8%", "It was not in the portfolio"]);
});

test("several ends at one open: limit or target, then the holding period, then a close", () => {
  const go = (days: number, profitTarget: number | undefined, lossLimit: number | null, day = 0, closing = 2) => {
    const { run } = evaluate(flow({ e: E, l: L, a: { ...BUY, days, lossLimit, ...(profitTarget && { profitTarget }) }, x: { kind: "action", do: "close" } }, "ea", "lx"), withEvents(event("AAA", day), late("AAA", closing)));
    const [a, x] = ["a", "x"].map((box) => run.entries.find((e) => e.box === box)!);
    return [DAYS.indexOf(a.trade!.closed!), a.note.replace(/ on Jun.*/, ""), x.status, x.note];
  };
  // All three at the open of day 3.
  assert.deepEqual(go(2, 8, null), [3, "Reached its profit target of 8%", "skipped", "It was already due to close"]);
  assert.deepEqual(go(2, undefined, null), [3, "Its horizon of 2 trading days ended", "skipped", "It was already due to close"]);
  assert.deepEqual(go(5, 8, null), [3, "Reached its profit target of 8%", "skipped", "It was already due to close"]);
  assert.deepEqual(go(5, undefined, null), [3, "Closed after a later event: late filing", "done", ""]);
  // The same with a loss, at the open of day 5.
  assert.deepEqual(go(1, 50, 25, 3, 4), [5, "Reached its loss limit of 25%", "skipped", "It was already due to close"]);
});

test("only closed trades count toward a result", () => {
  const tickers = Array.from({ length: 60 }, (_, i) => `T${String(i).padStart(2, "0")}`);
  const up = quotes(DAYS.map((_, d) => [100 + d, 100 + d]));
  const many = (closed: number, open: number): Data => ({
    ...DATA,
    stocks: Object.fromEntries(tickers.map((t) => [t, { market: "US", size: "small", sector: "Software", prices: up }])),
    names: {},
    // The first ones are sold two days later; the last twenty are bought on day 8 and held past the end.
    events: tickers.slice(0, closed + open).map((ticker, i) => ({ ...event("AAA", i < closed ? (i % 3) * 2 : 7), id: ticker, ticker, sector: "Software" })),
  });
  const go = (closed: number, open: number) => evaluate(flow({ e: E, a: { ...BUY, size: 1 } }, "ea"), many(closed, open)).run;
  const run = go(19, 20);
  assert.deepEqual([run.total.trades, run.open, run.boxes.a.trades, run.boxes.a.open], [19, 20, 19, 20]);
  assert.equal(judged(run.total), false);
  assert.deepEqual([judged(go(ENOUGH - 1, 20).total), judged(go(ENOUGH, 0).total)], [false, true]);
  // The average is that of the closed ones.
  const made = run.entries.flatMap((e) => (e.status === "closed" ? [e.trade!.result] : []));
  close(run.total.result!, made.reduce((a, b) => a + b, 0) / 19);
});

/* The new events and rules */

/** Sixty days of one company that stands at 10 and trades 1,000 shares a day. */
const LONG = tradingDays("2026-01-02", "2026-03-31");
const long = (change: (d: number) => { close?: number; shares?: number } = () => ({}), index: number[] = []): Data => ({
  ...DATA,
  days: LONG,
  stocks: { AAA: { market: "US", size: "small", sector: "Software", prices: Object.fromEntries(LONG.map((d, i) => [d, { open: 10, close: change(i).close ?? 10 }])) } },
  volumes: { AAA: Object.fromEntries(LONG.map((d, i) => [d, change(i).shares ?? 1000])) },
  index,
});
const times = (event: Body, data: Data) => evaluate(flow({ e: event, n: { kind: "action", do: "notify" } }, "en"), data).run.ways.map((w) => w.event);

test("price moves and unusual volume are known at the close of their day", () => {
  // Up 10% on day 30, back on day 31 (9.1%), down 5% on day 40, back on day 41 (5.3%).
  const data = long((d) => ({ close: d === 30 ? 11 : d === 40 ? 9.5 : 10 }));
  const days = (more: object) => times({ ...newEvent("jump"), ...more }, data).map((e) => LONG.indexOf(e.lockedAt.slice(0, 10)));
  assert.deepEqual(days({ percent: 10 }), [30]);
  assert.deepEqual(days({ percent: 5 }), [30, 31, 40, 41]);
  assert.deepEqual(days({ percent: 5, way: "fell" }), [31, 40]);
  const [first] = times({ ...newEvent("jump"), percent: 10 }, data);
  assert.deepEqual([first.lockedAt, first.text], [new Date(openAt(LONG[30]) + 6.5 * HOUR).toISOString(), "Its price rose 10% in a day."]);

  // Three times the usual on day 25, and on day 10, before there are twenty days to compare with.
  const busy = long((d) => ({ shares: d === 25 || d === 10 ? 3000 : 1000 }));
  // Day 10 is among the twenty before day 25, so its average is 1,100 and 3,000 is 2.7 times that.
  assert.deepEqual(times({ ...newEvent("volume"), times: 2.7 }, busy).map((e) => LONG.indexOf(e.lockedAt.slice(0, 10))), [25]);
  assert.equal(times({ ...newEvent("volume"), times: 2.8 }, busy).length, 0);
});

test("the first trading day of a month trades at that day's open", () => {
  // February and March; January only funds the portfolio.
  assert.deepEqual(times(newEvent("month"), long()).map((e) => e.lockedAt.slice(0, 10)), ["2026-02-02", "2026-03-02"]);
  assert.equal(evaluate(flow({ e: newEvent("month"), a: BUY }, "ea"), long()).run.entries[0].trade!.opened, "2026-02-02");
});

test("earnings in X days: only with a date announced by then", () => {
  const data = (at: string): Data => ({ ...long(), announced: [{ ticker: "AAA", day: LONG[30], at }] });
  const morning = openAt(LONG[25]) - HOUR / 2;
  const go = (at: number, days = 5) => times({ ...newEvent("upcoming"), days }, data(new Date(at).toISOString())).map((e) => LONG.indexOf(e.lockedAt.slice(0, 10)));
  assert.deepEqual(go(openAt(LONG[10])), [25]);
  assert.deepEqual(go(morning), [25]);
  assert.deepEqual(go(morning + 60_000), []);
  // Known in time for one day ahead.
  assert.deepEqual(go(morning + 60_000, 1), [29]);
});

test("enough trading volume: the average of the 20 days closed by then", () => {
  // 1,000 shares at 10 are 10,000 dollars a day; day 25 has a hundred times that, which makes the average 59,500.
  const data = long((d) => ({ shares: d === 25 ? 100_000 : 1000 }));
  const at = (day: number, hours: number) => ({ ...event("AAA", 0), lockedAt: new Date(openAt(LONG[day]) + hours * HOUR).toISOString() });
  const ok = (millions: number, day: number, hours = 7) => checkRule({ rule: "volume", millions }, at(day, hours), data).ok;
  assert.deepEqual([ok(0.01, 24), ok(0.011, 24)], [true, false]);
  assert.deepEqual([ok(0.0595, 25), ok(0.0596, 25)], [true, false]);
  // During day 25 its volume is not known yet.
  assert.deepEqual([ok(0.011, 25, 6.4), ok(0.011, 25, 6.5)], [false, true]);
  assert.match(checkRule({ rule: "volume", millions: 0.01 }, at(18, 7), data).text, /Not enough history/);
  assert.equal(ok(0.01, 19), true);
});

test("market trend: 200 closes up to the moment, or not enough history", () => {
  // 150 closes from before the first day, then 60 of the period. All stand at 100, but day 55 at 200.
  const index = [...Array(150).fill(100), ...LONG.map((_, d) => (d === 55 ? 200 : 100))];
  const data = long(undefined, index);
  const check = (day: number, hours: number, is: "above" | "below" = "above") => checkRule({ rule: "trend", is }, { ...event("AAA", 0), lockedAt: new Date(openAt(LONG[day]) + hours * HOUR).toISOString() }, data);
  assert.deepEqual(check(48, 7), { ok: false, text: "Not enough history: only 199 closes of the S&P 500, and it needs 200" });
  // Exactly at its average is neither above nor below.
  assert.deepEqual([check(49, 7).ok, check(49, 7, "below").ok], [false, false]);
  assert.deepEqual([check(55, 6.4).ok, check(55, 6.5).ok], [false, true]);
  assert.equal(check(55, 6.5).text, "The S&P 500 was above its 200-day average, at 200 against 100.5");
  assert.equal(check(56, 7, "below").ok, true);
});

test("debt and cash: those of the last report that was out", () => {
  const data: Data = { ...DATA, reports: { AAA: [{ at: evening(1), debt: 30, cash: 10 }, { at: evening(4), debt: 10, cash: 30 }] } };
  const ok = (day: number, is: "more" | "less", times = 1) => checkRule({ rule: "debt", is, times }, event("AAA", day), data).ok;
  assert.deepEqual([ok(0, "more"), ok(0, "less")], [false, false]);
  assert.deepEqual([ok(1, "more"), ok(3, "more"), ok(4, "more"), ok(4, "less")], [true, true, false, true]);
  // Exactly three times is neither more nor less than three times.
  assert.deepEqual([ok(2, "more", 2.9), ok(2, "more", 3), ok(2, "less", 3), ok(2, "less", 3.1)], [true, false, false, true]);
});

test("every event happens in the sample, and what was there before is the same", () => {
  const data = sampleData();
  for (const event of Object.keys(EVENTS) as EventType[]) assert.ok(evaluate(flow({ e: newEvent(event), a: BUY }, "ea"), data).run.boxes.e.arrived > 20, event);
  const sha = (value: unknown) => createHash("sha1").update(JSON.stringify(value)).digest("hex").slice(0, 12);
  assert.deepEqual([sha(data.events.filter((e) => e.id.startsWith("event-"))), sha(data.stocks), sha(data.names)], ["8b94568d78b0", "9d52f2b91625", "7da152ba6ba3"]);
});

test("of two signals on one stock the last one counts, in its own place in the queue", () => {
  // All at one moment. Who is first gets what room there is.
  const pack = packOf(withEvents(event("AAA", 0), event("CCC", 0)));
  const [a, c] = ["AAA", "CCC"].map((t) => pack.tickers.indexOf(t));
  const go = (order: number[]) => {
    const account = new Account(pack, 0.05);
    const asks = order.map((company, i): Ask => ({ company, at: 100, box: BUY, event: i }));
    account.trade(1, asks);
    return [account.positions.map((p) => pack.tickers[p.company]), asks.map((x) => x.skipped ?? "")];
  };
  const later = "A later signal on the same stock came before the open";
  assert.deepEqual(go([a, c]), [["AAA", "CCC"], ["", ""]]);
  assert.deepEqual(go([a, c, a]), [["CCC", "AAA"], [later, "", ""]]);
});

test("close and already in portfolio: any position, only bought ones, or only shorted ones", () => {
  // AAA is bought and BBB shorted at the open of day 1, for 5 days. On the evening of day 2 something happens at both, and at CCC.
  const events = [event("AAA", 0), event("BBB", 0, { type: "restate" }), ...["AAA", "BBB", "CCC"].map((t) => event(t, 2, { type: "late" }))];
  const start: Record<string, Body> = { e: E, r: { kind: "event", event: "restate" }, l: { kind: "event", event: "late" }, a: { ...BUY, days: 5 }, s: { ...BUY, do: "short", days: 5 } };
  const go = (last: Record<string, Body>, ...lines: string[]) => evaluate(flow({ ...start, ...last }, "ea", "rs", ...lines), withEvents(...events)).run;

  const closed = (of?: PositionKind) => {
    const run = go({ x: { kind: "action", do: "close", ...(of && { of }) } }, "lx");
    const early = (ticker: string) => run.entries.find((e) => e.trade && e.event.ticker === ticker)!.trade!.closed === DAYS[3];
    return [early("AAA"), early("BBB"), run.boxes.x.done, run.boxes.x.skipped, run.entries.filter((e) => e.box === "x").map((e) => e.note)];
  };
  const none = "It was not in the portfolio";
  assert.deepEqual(closed(), [true, true, 2, 1, ["", "", none]]);
  assert.deepEqual(closed("bought"), [true, false, 1, 2, ["", "Its position was shorted, and this box only closes bought ones", none]]);
  assert.deepEqual(closed("shorted"), [false, true, 1, 2, ["Its position was bought, and this box only closes shorted ones", "", none]]);

  // All six ways to ask, for AAA (bought), BBB (shorted) and CCC (neither).
  const passed = (is: boolean, of?: PositionKind) => {
    const run = go({ c: when("and", { rule: "held", is, ...(of && { of }) }), n: { kind: "action", do: "notify" } }, "lc", "cn");
    return run.ways.filter((w) => w.event.type === "late").map((w) => w.steps.find((s) => s.box === "c")!.passed);
  };
  assert.deepEqual(passed(true), [true, true, false]);
  assert.deepEqual(passed(false), [false, false, true]);
  assert.deepEqual(passed(true, "bought"), [true, false, false]);
  assert.deepEqual(passed(false, "bought"), [false, true, true]);
  assert.deepEqual(passed(true, "shorted"), [false, true, false]);
  assert.deepEqual(passed(false, "shorted"), [true, false, true]);
});

/** Ten companies for 70 days at $20, with $20 million traded a day, as the files hold them. */
async function writeSmall(folder: string, more: object = {}, filings: object | null = null) {
  const { writeFile } = await import("node:fs/promises");
  const days = tradingDays("2026-01-02", "2026-06-30").slice(0, 70);
  const cells = 700;
  const opens = days.map((d) => openAt(d) / 1000);
  const closes = opens.map((s) => s + 6.5 * 3600);
  const column = <T,>(of: (i: number) => T) => Array.from({ length: 10 }, (_, i) => of(i));
  const manifest = {
    ...{ format: 1, built: BUILT, days, opens, closes, cells, sectors: ["Technology", "Unknown"] },
    companies: { cik: column((i) => 1000 + i), ticker: column((i) => `T${i}`), name: column((i) => `Company ${i}`), sector: column(() => 0), first: column(() => 0), length: column(() => 70), start: column((i) => i * 70), splits: column(() => []), breaks: column((i) => (i === 1 ? [66] : [])) },
    benchmark: 9,
    boxes: { "event:late": { status: "real", why: "Form NT 10-K" }, "event:jump": { status: "real", why: "Prices" }, "event:metric": { status: "missing", why: "Not yet" } },
    ...more,
  };
  const numbers = new Float32Array(cells * 4).fill(20, 0, cells * 2).fill(1e6, cells * 2, cells * 3).fill(2e7, cells * 3);
  // From day 66 on company 1 costs ten times as much, and nobody knows why. Company 2 rises by a quarter.
  for (let d = 66; d < 70; d++) for (const block of [0, 1]) [numbers[block * cells + 70 + d], numbers[block * cells + 140 + d]] = [200, 25];
  await writeFile(`${folder}/pack.json`, JSON.stringify(manifest));
  await writeFile(`${folder}/prices.bin`, new Uint8Array(numbers.buffer));
  if (filings) await writeFile(`${folder}/events.json`, JSON.stringify({ from: days[0], through: days[69], ...filings }));
  return { days, closes };
}
const BUILT = "2026-06-30T00:00:00.000Z";
async function inFolder(use: (folder: string) => Promise<void>) {
  const { mkdtemp, rm } = await import("node:fs/promises");
  const folder = await mkdtemp(`${(await import("node:os")).tmpdir()}/falcon-pack-`);
  await use(folder).finally(() => rm(folder, { recursive: true }));
}

test("a price that can no longer be compared gives no result, and is no event", () =>
  inFolder(async (folder) => {
    const { days, closes } = await writeSmall(folder);
    // Late filings of company 1 and 2 an hour after the close of day 62.
    await writeSmall(folder, {}, { built: BUILT, types: ["late"], forms: ["NT 10-K"], company: [1, 2], type: [0, 0], at: [closes[62] + 3600, closes[62] + 3600], form: [0, 0], accession: ["0000000000-26-000001", "0000000000-26-000002"] });
    const both = flow({ e: { kind: "event", event: "late" }, a: { ...BUY, days: 5 }, j: { kind: "event", event: "jump", percent: 10 }, n: { kind: "action", do: "notify" } }, "ea", "jn");
    const { run, positions } = evidence.evaluate(both, await readPack(folder));
    const [one, two] = ["T1", "T2"].map((t) => run.entries.find((e) => e.event.ticker === t && e.box === "a")!);
    // Both bought at the open of day 63. The first leaves on day 66 without a result.
    assert.deepEqual([one.status, one.trade, positions[0].lost && days[positions[0].closed!]], ["unknown", undefined, days[66]]);
    assert.match(one.note, /split that is missing/);
    // The second ends on day 68 at 25 after 20: up 25%, less half a percent of 20 and of 25.
    assert.deepEqual([two.status, two.trade!.closed], ["closed", days[68]]);
    assert.ok(Math.abs(two.trade!.result - (0.25 - 0.005 - 0.005 * 1.25)) < 1e-9, String(two.trade!.result));
    assert.deepEqual([run.total.trades, run.unknown, run.boxes.a.unknown, run.total.result], [1, 1, 1, two.trade!.result]);
    // The others did not move, and the first is not among those compared with.
    assert.equal(two.trade!.similar, 0);
    // Ten times the price is no price move, a quarter more is one.
    assert.deepEqual(run.entries.filter((e) => e.box === "n").map((e) => [e.event.ticker, e.event.url]), [["T2", undefined]]);
    assert.equal(two.event.url, "https://www.sec.gov/Archives/edgar/data/1002/000000000026000002/0000000000-26-000002-index.htm");
  }));

test("data that is missing, damaged, old or mixed is told apart", () =>
  inFolder(async (folder) => {
    await assert.rejects(readPack(folder));
    await assert.rejects(readState(folder));
    const { days } = await writeSmall(folder);
    const last = Date.parse(days[69]);
    const state = await readState(folder, last + 3 * 86_400_000);
    assert.deepEqual([state.last, state.old, state.companies], [days[69], false, 9]);
    assert.equal((await readState(folder, last + 30 * 86_400_000)).old, true);
    // Without filings only what comes from prices has data, whatever the list says.
    assert.deepEqual(state.offer.boxes, { "event:late": "missing", "event:jump": "real", "event:metric": "missing" });
    const none = { types: ["late"], forms: ["NT 10-K"], company: [], type: [], at: [], form: [], accession: [] };
    await writeSmall(folder, {}, { ...none, built: "another one" });
    assert.equal((await readState(folder)).offer.boxes["event:late"], "missing");
    await writeSmall(folder, {}, { ...none, built: BUILT });
    assert.equal((await readState(folder)).offer.boxes["event:late"], "real");
    for (const wrong of [{ format: 2 }, { cells: 699 }, { benchmark: 10 }, { opens: [] }]) {
      await writeSmall(folder, wrong);
      await assert.rejects(readPack(folder), /not as described/, JSON.stringify(wrong));
    }
  }));

/** Files of their own for insiders, buybacks and expected earnings, beside two late filings. */
async function writeOwn(folder: string, more: { insider?: object; buyback?: object; upcoming?: object; balance?: object; boxes?: object } = {}) {
  const { writeFile } = await import("node:fs/promises");
  const real = { status: "real", why: "Its own file" };
  const boxes = { "event:late": real, "event:insider": real, "event:buyback": real, "event:upcoming": real, "rule:debt": real, ...more.boxes };
  const { days, closes } = await writeSmall(folder);
  const evening = (d: number) => closes[d] + 6 * 3600; // 22:00 in New York
  const late = [[7, 50], [3, 60], [6, 62]];
  await writeSmall(folder, { boxes }, { built: BUILT, types: ["late"], forms: ["NT 10-K"], company: late.map(([c]) => c), type: [0, 0, 0], at: late.map(([, d]) => closes[d] + 3600), form: [0, 0, 0], accession: late.map((_, i) => `0000000000-26-00001${i}`) });
  const own = { built: BUILT, from: days[0], through: days[64] };
  const accession = (n: number) => Array.from({ length: n }, (_, i) => `0000000000-26-00002${i}`);
  const files = {
    insider: { ...own, roles: ["CEO", "CFO", "Officer", "Director", "10% owner"], company: [3, 4, 4, 5], at: [62, 62, 63, 64].map(evening), side: [0, 1, 0, 1], value: [250_000, 4_999.5, 5_000, 2_500_000], role: [0, 3, 2, 4], planned: [0, 1, 0, 0], accession: accession(4), ...more.insider },
    buyback: { ...own, through: days[69], company: [2, 4], at: [closes[61] + 3600, closes[62] + 3600], kind: [0, 1], amount: [1.5e9, null], form: [0, 0], forms: ["8-K"], accession: accession(2), ...more.buyback },
    // Company 2 releases early, on day 40. Company 3 is known too late for more than one day ahead. Company 5 has no pattern.
    upcoming: { ...own, through: days[69], sessions: [...days, "2026-12-01"], company: [2, 4, 5, 2, 3], at: [closes[2], closes[2] + 60, closes[3], closes[40], closes[43]], day: [45, 45, -1, 70, 45], ...more.upcoming },
    // Company 2 reports before the first day and again on day 30, where its cash is not shown. Company 4 has no debt.
    balance: { ...own, from: days[0], through: days[69], company: [2, 3, 4, 5, 2], at: [evening(0) - 40 * 86_400, evening(1), evening(1), evening(2), evening(30)], end: ["2025-09-30", "2025-12-31", "2025-12-31", "2025-12-31", "2026-01-31"], until: [days[69], days[20], days[69], days[69], days[69]], debt: [300e6, 2.5e9, 0, null, 50e6], cash: [100e6, 2.5e9, 45_300, 10e6, null], currency: [0, 1, 0, 0, 0], currencies: ["USD", "EUR"], form: [0, 0, 0, 0, 0], forms: ["10-Q"], accession: accession(5), ...more.balance },
  };
  for (const [name, file] of Object.entries(files)) await writeFile(`${folder}/${name}.json`, JSON.stringify(file));
  return { days, closes };
}
const alone = (event: Body) => flow({ e: event, n: { kind: "action", do: "notify" } }, "en");
const INSIDER = { kind: "event", event: "insider" } as const;

test("insiders: by side, amount, role and plan, and traded at the open after the day of the report", () =>
  inFolder(async (folder) => {
    const { days } = await writeOwn(folder);
    const pack = await readPack(folder);
    const go = (more: object) => evidence.evaluate(alone({ ...INSIDER, ...more }), pack).run.ways.map((w) => `${w.event.ticker} ${w.event.text.split(" shares")[0]}`).sort();
    const [ceo, director, officer, owner] = ["T3 The CEO bought", "T4 A director sold", "T4 An officer bought", "T5 An owner of 10% or more sold"];
    assert.deepEqual(go({}), [ceo, director, officer, owner]);
    assert.deepEqual(go({ side: "bought" }), [ceo, officer]);
    assert.deepEqual(go({ side: "sold" }), [director, owner]);
    assert.deepEqual(go({ least: 5 }), [ceo, officer, owner]);
    assert.deepEqual(go({ least: 250 }), [ceo, owner]);
    assert.deepEqual(go({ least: 250.001 }), [owner]);
    assert.deepEqual([go({ role: "CEO" }), go({ role: "CFO" }), go({ role: "officer" }), go({ role: "director" }), go({ role: "owner" })], [[ceo], [], [ceo, officer], [director], [owner]]);
    assert.deepEqual(go({ planned: false }), [ceo, officer, owner]);
    assert.deepEqual(go({ side: "sold", least: 1, role: "director", planned: false }), []);

    const { run } = evidence.evaluate(flow({ e: { ...INSIDER, side: "bought" }, a: { ...BUY, days: 2 } }, "ea"), pack);
    assert.deepEqual(run.entries.map((e) => [e.event.ticker, e.trade!.opened, e.event.dayOnly]), [["T3", days[63], true], ["T4", days[64], true]]);
    assert.match(run.entries[0].event.text, /^The CEO bought shares for \$250,000\. Reported on Apr 2, 2026\.$/);
    assert.equal(days[62], "2026-04-02");
    assert.equal(run.entries[0].event.url, "https://www.sec.gov/Archives/edgar/data/1003/000000000026000020/0000000000-26-000020-index.htm");
    assert.match(evidence.evaluate(alone({ ...INSIDER, side: "sold" }), pack).run.ways[1].event.text, /sold shares for \$2\.5 million\./);
  }));

test("buybacks: new or increased, and a size that is not known is said to be so", () =>
  inFolder(async (folder) => {
    const { days } = await writeOwn(folder);
    const { run } = evidence.evaluate(flow({ e: { kind: "event", event: "buyback" }, a: { ...BUY, days: 2 } }, "ea"), await readPack(folder));
    assert.deepEqual(run.entries.map((e) => [e.event.ticker, e.trade!.opened, e.event.dayOnly, e.event.text]), [
      ["T2", days[62], undefined, "It announced a new buyback of $1.5 billion."],
      ["T4", days[63], undefined, "It announced more money for its buyback. Its size in dollars is not known."],
    ]);
  }));

test("expected earnings: only from what was known that morning, and a new release ends the old expectation", () =>
  inFolder(async (folder) => {
    const { days } = await writeOwn(folder);
    const pack = await readPack(folder);
    const go = (ahead: number) => evidence.evaluate(alone({ ...newEvent("upcoming"), days: ahead } as Body), pack).run.ways.map((w) => [w.event.ticker, days.indexOf(w.event.lockedAt.slice(0, 10))]);
    // Day 45 is expected at T2 and T4 from days 2 and 3 on. T2 releases on day 40 after the close: from the morning of day 41 nobody expects it any more.
    assert.deepEqual(go(5).sort(), [["T2", 40], ["T2", 65], ["T4", 40]]);
    assert.deepEqual(go(4), [["T4", 41], ["T2", 66]]);
    // T3 is known since the close of day 43, so not two days ahead, but one. Day 70 comes after the last price.
    assert.deepEqual(go(2), [["T4", 43], ["T2", 68]]);
    assert.deepEqual(go(1).sort(), [["T2", 69], ["T3", 44], ["T4", 44]]);
    assert.match(evidence.evaluate(alone({ ...newEvent("upcoming"), days: 1 } as Body), pack).run.ways.at(-1)!.event.text, /^Its next earnings were expected on Dec 1, 2026\.$/);
  }));

test("a kind that is known for a shorter time: what lies outside is never counted as nothing", () =>
  inFolder(async (folder) => {
    const { days } = await writeOwn(folder);
    const pack = await readPack(folder);
    const period = { from: days[0], through: days[64] };
    assert.deepEqual([pack.periods, (await readState(folder)).periods], [{ insider: period }, { insider: period }]);
    assert.deepEqual([coveredOpens(pack, "insider"), coveredOpens(pack, "late")], [[1, 65], [1, 70]]);
    // Late filings trade on days 51 (T7), 61 (T3) and 63 (T6), insiders on 63 (T3, T4), 64 (T4) and 65 (T5).
    const inputs = (within: number, first: Body = INSIDER, of = pack) => evidence.evaluate(flow({ e: first, l: { kind: "event", event: "late" }, b: { kind: "logic", do: "both", days: within }, n: { kind: "action", do: "notify" } }, "eb", "lb", "bn"), of).run.boxes.b.inputs!.map((i) => [i.arrived, i.matched, i.unknown]);
    // T7 and T6 found none. Up to day 65 the reports are all there, two days after T6; with five it would be day 68.
    assert.deepEqual(inputs(2), [[4, 1, 0], [3, 1, 0]]);
    assert.deepEqual(inputs(5), [[4, 1, 0], [3, 1, 1]]);
    // With fifteen it would be day 80 for the last insiders, and the prices end on day 70.
    assert.deepEqual(inputs(15), [[4, 1, 3], [3, 1, 2]]);
    // The way says so as well.
    await writeOwn(folder, { insider: { from: days[60] } });
    const cut = await readPack(folder);
    const { run } = evidence.evaluate(flow({ e: INSIDER, l: { kind: "event", event: "late" }, b: { kind: "logic", do: "both", days: 5 }, n: { kind: "action", do: "notify" } }, "eb", "lb", "bn"), cut);
    const at = (ticker: string) => run.ways.find((w) => w.event.ticker === ticker && w.event.type === "late")!.steps[1].checks[0].text;
    assert.match(at("T7"), /nothing at this company in the 5 trading days before, but there is no data for all of them$/);
    assert.equal(coveredOpens(cut, "insider")[0], 61);
    // T7 on day 51 came before the reports begin. T6 on day 63 has two days of them on both sides.
    assert.equal(inputs(2, INSIDER, cut)[1][2], 1);
    // Waiting moves the days for which something is known.
    const waited = (days: number) => evidence.evaluate(flow({ e: INSIDER, w: { kind: "logic", do: "wait", days }, l: { kind: "event", event: "late" }, b: { kind: "logic", do: "both", days: 1 }, n: { kind: "action", do: "notify" } }, "ew", "wb", "lb", "bn"), pack).run.boxes.b.inputs![1].unknown;
    assert.deepEqual([waited(1), waited(3)], [0, 0]);
  }));

test("debt and cash from the file: the newest report counts, and what is not known is said to be so", () =>
  inFolder(async (folder) => {
    const { days, closes } = await writeOwn(folder);
    const pack = await readPack(folder);
    const ask = (company: number, at: number, is: "more" | "less" = "more", times = 1) => {
      const { ok, unknown, say } = knowledge.checkRule({ rule: "debt", is, times }, { type: "late", company, at, day: 0, n: 0, value: 0, lot: 0 }, at, pack, null);
      return [ok, unknown ?? false, say()];
    };
    const noon = (d: number) => pack.opens[d] + 2.5 * HOUR;
    const night = (d: number) => closes[d] * 1000 + 6 * HOUR; // 22:00
    // 300 million against 100 million, known from before the first day until the next report at 22:00 on day 30.
    assert.deepEqual(ask(2, noon(0)), [true, false, "Its last report had $300 million of debt and $100 million of cash"]);
    assert.deepEqual([ask(2, noon(5), "more", 3)[0], ask(2, noon(5), "less", 3)[0], ask(2, noon(5), "less", 3.1)[0]], [false, false, true]);
    assert.equal(ask(2, night(30) - 60_000)[0], true);
    // That one does not show its cash, and the older figures do not come back.
    assert.deepEqual([ask(2, night(30)), ask(2, noon(60), "less")], [[false, true, "Its cash is not known"], [false, true, "Its cash is not known"]]);
    // Not before the report, and until the end of the last day it may be used.
    assert.deepEqual(ask(3, night(1) - 60_000), [false, true, "Its debt and cash are not known"]);
    assert.deepEqual([ask(3, night(1), "less", 1.1), ask(3, night(20))[1], ask(3, noon(21))], [[true, false, "Its last report had EUR 2.5 billion of debt and EUR 2.5 billion of cash"], false, [false, true, "Its last report is too old to tell its debt and cash"]]);
    // No debt is a figure, a missing one is not.
    assert.deepEqual(ask(4, noon(9), "less"), [true, false, "Its last report had $0 of debt and $45,300 of cash"]);
    assert.deepEqual([ask(5, noon(9)), ask(5, noon(9), "less")], [[false, true, "Its debt is not known"], [false, true, "Its debt is not known"]]);
    assert.deepEqual(ask(6, noon(9), "less"), [false, true, "Its debt and cash are not known"]);

    // Where the file ends before the prices, a newer report could be missing.
    await writeOwn(folder, { balance: { through: days[40] } });
    const short = await readPack(folder);
    const four = (at: number) => knowledge.checkRule({ rule: "debt", is: "less", times: 1 }, { type: "late", company: 4, at, day: 0, n: 0, value: 0, lot: 0 }, at, short, null);
    assert.deepEqual([four(night(40)).ok, four(noon(41)).ok, four(noon(41)).unknown], [true, false, true]);
  }));

test("what cannot be decided neither passes nor fails, and is counted", () => {
  // AAA owes more than it has, BBB less, and nothing is known of CCC. RRR is a mid-size company and not known either.
  const data: Data = { ...withEvents(event("AAA", 0), event("BBB", 0), event("CCC", 0), event("RRR", 0)), reports: { AAA: [{ at: "2026-01-05T12:00:00.000Z", debt: 30, cash: 10 }], BBB: [{ at: "2026-01-05T12:00:00.000Z", debt: 10, cash: 30 }] } };
  const more = { rule: "debt", is: "more", times: 1 } as const;
  const small = { rule: "size", is: "small" } as const;
  const go = (body: Body) => {
    const { run } = evaluate(flow({ e: E, c: body, n: { kind: "action", do: "notify" } }, "ec", body.kind === "logic" ? "cny" : "cn"), data);
    const { arrived, passed, unknown, went: ways } = run.boxes.c;
    return [arrived, passed, unknown, run.boxes.n.done, ...(ways ? [ways.yes, ways.no] : [])];
  };
  assert.deepEqual(go(when("and", more)), [4, 1, 2, 1]);
  assert.deepEqual(go(when("and", { ...more, is: "less" })), [4, 1, 2, 1]);
  // With "and" RRR has failed whatever its debt is. With "or" CCC has passed.
  assert.deepEqual(go(when("and", more, small)), [4, 1, 1, 1]);
  assert.deepEqual(go(when("or", more, small)), [4, 3, 1, 3]);
  // Neither to Yes nor to No.
  assert.deepEqual(go({ kind: "logic", do: "split", rule: more }), [4, 2, 2, 1, 1, 1]);
  const { run } = evaluate(flow({ e: E, c: when("and", more), n: { kind: "action", do: "notify" } }, "ec", "cn"), data);
  assert.deepEqual(run.ways.find((w) => w.event.ticker === "CCC")!.steps[1].checks, [{ ok: false, unknown: true, text: "Its debt and cash are not known" }]);
  assert.equal(run.ways.find((w) => w.event.ticker === "CCC")!.steps.length, 2);
});

test("a kind that failed its checks or has a bad file is off, and all others work", () =>
  inFolder(async (folder) => {
    const offered = async () => {
      const { offer } = await readPack(folder);
      assert.deepEqual((await readState(folder)).offer, offer);
      return ["event:late", "event:insider", "event:buyback", "event:upcoming", "rule:debt"].filter((e) => offer.boxes[e] !== "missing").map((e) => e.split(":")[1]);
    };
    await writeOwn(folder);
    assert.deepEqual(await offered(), ["late", "insider", "buyback", "upcoming", "debt"]);
    // The file alone does not turn it on.
    await writeOwn(folder, { boxes: { "event:buyback": { status: "missing", why: "Failed" } } });
    assert.deepEqual(await offered(), ["late", "insider", "upcoming", "debt"]);
    await writeOwn(folder, { boxes: { "rule:debt": { status: "missing", why: "Failed" } } });
    assert.deepEqual(await offered(), ["late", "insider", "buyback", "upcoming"]);
    assert.equal((await readPack(folder)).reports, undefined);
    await writeOwn(folder, { boxes: { "event:buyback": { status: "missing", why: "Failed" } } });
    assert.equal((await readPack(folder)).recorded.some((e) => e.type === "buyback"), false);
    const quiet = console.error;
    console.error = () => {};
    try {
      await writeOwn(folder, { insider: { built: "another one" }, buyback: { amount: [1] }, upcoming: { sessions: ["2026-01-02"] }, balance: { cash: [1, 2, 3, 4, -5] } });
      assert.deepEqual(await offered(), ["late"]);
      await writeOwn(folder, { insider: { roles: ["CEO", "CFO", "Officer", "Janitor", "10% owner"] }, upcoming: { at: [5, 4, 3, 2, 1] }, balance: { until: ["soon", "", "", "", ""] } });
      assert.deepEqual(await offered(), ["late", "buyback"]);
    } finally {
      console.error = quiet;
    }
    const { rm } = await import("node:fs/promises");
    await rm(`${folder}/buyback.json`);
    assert.deepEqual(await offered(), ["late"]);
    await writeOwn(folder);
    await rm(`${folder}/balance.json`);
    assert.deepEqual(await offered(), ["late", "insider", "buyback", "upcoming"]);
  }));

test("changed code never gets what the code before it had read", () =>
  inFolder(async (folder) => {
    await writeSmall(folder);
    const [env, all] = [process.env, globalThis as Record<string, unknown>];
    const had = env.FALCON_WORKFLOW_DATA;
    env.FALCON_WORKFLOW_DATA = folder;
    /** The module as the development server runs it again after a change, in the same process. */
    const again = () => {
      delete require.cache[require.resolve("./pack-files")];
      return require("./pack-files") as typeof import("./pack-files");
    };
    try {
      const before = again();
      const [state, pack] = [await before.stateNow(), await before.packNow()];
      // One set of code reads the files once.
      assert.ok(state && pack && state === (await before.stateNow()) && pack === (await before.packNow()));
      const after = again();
      const [newState, newPack] = [await after.stateNow(), await after.packNow()];
      assert.ok(newState && newPack && newState !== state && newPack !== pack);
      // Nor does it take what the first version of this left for the whole process.
      all.falconWorkflows = { pack: async () => "old", state: async () => "old" };
      const last = again();
      assert.notEqual(await last.stateNow(), "old");
      assert.notEqual(await last.packNow(), "old");
    } finally {
      delete all.falconWorkflows;
      if (had === undefined) delete env.FALCON_WORKFLOW_DATA;
      else env.FALCON_WORKFLOW_DATA = had;
      again();
    }
  }));

test("a count stops when nobody waits for it, and when it takes too long", async () => {
  const pack = { ...packOf(sampleData()), built: "" };
  const { signal } = new AbortController();
  assert.deepEqual(await count({ flow: EVERYTHING[0] }, pack, signal), evidence.evaluate(EVERYTHING[0], pack, evidence.MOST).run);
  await assert.rejects(count({ flow: EVERYTHING[0] }, pack, signal, 0), (e) => e instanceof Stopped && e.late);
  await assert.rejects(count({ flow: EVERYTHING[0] }, pack, AbortSignal.abort()), (e) => e instanceof Stopped && !e.late);
});

test("the lot is the same every time, and another one every day", () => {
  const order = (day: number) => Array.from({ length: 100 }, (_, i) => i).sort((a, b) => lot(1000 + a, day) - lot(1000 + b, day));
  assert.deepEqual(order(5), order(5));
  assert.notDeepEqual(order(5), order(6));
  assert.notDeepEqual(order(5), order(5).toSorted((a, b) => a - b));
});

// The rest needs the real prices, which are only on the machines that may have them.
const skip = existsSync(`${PACK_FOLDER}/prices.bin`) ? false : "the real prices are not on this machine";
const FALL: Body = { kind: "event", event: "jump", percent: 20, way: "fell" };
const REAL_FLOWS: Flow[] = [
  flow({ e: FALL, c: when("and", { rule: "volume", millions: 5 }, { rule: "move", way: "fell", percent: 10, days: 20 }, { rule: "held", is: false }), a: { ...BUY, days: 10, lossLimit: 15, profitTarget: 20 } }, "ec", "ca"),
  flow({ e: { kind: "event", event: "volume", times: 20 }, s: { kind: "logic", do: "split", rule: { rule: "trend", is: "above" } }, o: { kind: "logic", do: "once", days: 20 }, w: { kind: "logic", do: "wait", days: 3 }, a: BUY, b: { ...BUY, do: "short" } }, "es", "soy", "oa", "swn", "wb"),
  flow({ e: FALL, v: { kind: "event", event: "volume", times: 8 }, b: { kind: "logic", do: "both", days: 5 }, t: { kind: "logic", do: "top", keep: 2, by: "volume", days: 20 }, c: when("and", { rule: "size", is: "mid" }), a: { ...BUY, days: 7 } }, "eb", "vb", "bt", "tc", "ca"),
  EXAMPLES[0].flow,
];

test("real prices: nothing from after a moment changes what was done by then", { skip }, async () => {
  const pack = await readPack();
  const cut = 400;
  const until = pack.opens[cut];
  // Every later price, volume and usual volume is another one, later breaks are gone, and so are later filings.
  const [open, close, volume, typical] = [pack.open, pack.close, pack.volume, pack.typical].map((numbers, block) => {
    const other = Float32Array.from(numbers);
    for (let c = 0; c < pack.tickers.length; c++) {
      const row = pack.start[c] - pack.first[c];
      for (let day = Math.max(cut, pack.first[c]); day < pack.first[c] + pack.length[c]; day++) other[row + day] *= 0.4 + ((c * 7 + day * 3 + block) % 11) / 5;
    }
    return other;
  });
  const fund = pack.start[pack.benchmark!];
  const other: Pack = { ...pack, ...{ open, close, volume, typical }, index: close.subarray(fund, fund + pack.days.length), breaks: pack.breaks.map((all) => all.filter((day) => day < cut)), recorded: pack.recorded.filter((r) => r.at < until) };
  for (const [n, flow] of REAL_FLOWS.entries()) {
    const [a, b] = [pack, other].map((p) => evidence.evaluate(flow, p));
    const did = ({ run }: typeof a) => run.ways.flatMap((w) => w.steps.filter((s) => s.at < until).map((s) => `${w.event.id} ${s.box} ${s.passed} ${s.output} ${s.checks.map((c) => c.text)}`)).sort();
    const ended = ({ positions }: typeof a, before: boolean) => positions.filter((p) => (p.closed ?? Infinity) < cut === before).map((p) => [p.company, p.side, p.opened, p.closed, p.bought, p.entry, p.last, p.profit, p.note]);
    assert.ok(did(a).length > 100 && ended(a, true).length > 10, `flow ${n}: ${did(a).length} ${ended(a, true).length}`);
    assert.deepEqual(did(a), did(b), `flow ${n}`);
    assert.deepEqual(ended(a, true), ended(b, true), `flow ${n}`);
    assert.notDeepEqual(ended(a, false), ended(b, false), `flow ${n}`);
  }
});

test("real prices: trades counted again from the file itself", { skip }, async () => {
  const { readFile } = await import("node:fs/promises");
  const m = JSON.parse(await readFile(`${PACK_FOLDER}/pack.json`, "utf8"));
  const bin = await readFile(`${PACK_FOLDER}/prices.bin`);
  const read = (block: number, at: number) => bin.readFloatLE((block * m.cells + at) * 4);
  const { first, length, start, sector, breaks, splits, ticker } = m.companies;
  // Held for exactly 3 days without limits, and so small that nothing is cut back: two opens and the costs are all there is.
  const { run } = evidence.evaluate(flow({ e: { ...FALL, percent: 20 } as Body, a: { ...BUY, size: 1, days: 3 } }, "ea"), await readPack());
  const trades = run.entries.filter((e) => e.status === "closed" && m.days.indexOf(e.trade!.closed) - m.days.indexOf(e.trade!.opened) === 3);
  assert.ok(trades.length > 100);
  for (let i = 0; i < trades.length; i += Math.floor(trades.length / 12)) {
    const { event, trade: t } = trades[i];
    const c = ticker.indexOf(event.ticker);
    const day = m.days.indexOf(t!.opened) - 1;
    const at = start[c] + day - first[c];
    const what = `${event.ticker} ${t!.opened}`;
    assert.ok(read(1, at) / read(1, at - 1) - 1 < -0.1999, what);
    assert.equal(event.lockedAt, new Date(m.closes[day] * 1000).toISOString(), what);
    assert.deepEqual([t!.entry, t!.last], [read(0, at + 1), read(0, at + 4)], what);
    const usual = read(3, at);
    assert.ok(usual >= 1e6, what);
    const half = usual >= 25e6 ? 0.0025 : usual >= 5e6 ? 0.005 : 0.01;
    assert.ok(Math.abs(t!.result - (t!.last / t!.entry - 1 - half * (1 + t!.last / t!.entry))) < 1e-9, `${what} ${t!.result}`);
    // Every other company of its sector and size, one by one.
    const moves: number[] = [];
    for (let o = 0; o < ticker.length; o++) {
      if (o === c || o === m.benchmark || sector[o] !== sector[c] || day < first[o] || day + 4 >= first[o] + length[o]) continue;
      const row = start[o] + day - first[o];
      const [dollars, a, b] = [read(3, row), read(0, row + 1), read(0, row + 4)];
      const printed = splits[o].reduce((price: number, [d, ratio]: [number, number]) => (d > day + 1 ? price * ratio : price), a);
      if (dollars >= 1e6 && dollars >= 25e6 === usual >= 25e6 && b > 0 && printed >= 1 && !breaks[o].some((d: number) => d > day + 1 && d <= day + 4)) moves.push(b / a - 1);
    }
    if (m.sectors[sector[c]] === "Unknown" || moves.length === 0) assert.equal(t!.similar, null, what);
    else assert.ok(Math.abs(t!.similar! - moves.reduce((x, y) => x + y, 0) / moves.length) < 1e-6, `${what} ${t!.similar}`);
  }
});
