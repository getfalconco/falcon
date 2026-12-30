// Run: pnpm --filter web test
// Why it did not buy: every signal is a trade, was stopped by one thing, or still waits, and the reason is the one the count itself gives.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { evaluate, stopsOf, type Part } from "./evidence";
import { EXAMPLES } from "./examples";
import { EXAMPLES as INVENTED } from "./fixtures/examples";
import { packAfter } from "./fixtures/cut";
import { packOf, sampleData } from "./fixtures/invented";
import { DAYS, at, flow, small } from "./fixtures/small";
import type { Body, Flow, TradeBox } from "./model";
import type { Pack } from "./pack";
import { PACK_FOLDER, readPack } from "./pack-files";
import type { Stops } from "./stops";
import { together, type On, type Together } from "./together";

const E: Body = { kind: "event", event: "impairment" };
const L: Body = { kind: "event", event: "late" };
const BUY: TradeBox = { kind: "action", do: "buy", size: 5, days: 3, lossLimit: null };
const iso = (moment: number) => new Date(moment).toISOString();

function done<T>(work: Generator<void, T>): T {
  for (;;) {
    const { done, value } = work.next();
    if (done) return value;
  }
}
const stopsIn = (flow: Flow, pack: Pack, part?: Part) => done(stopsOf(flow, pack, part));
const sum = (s: Stops) => s.reasons.reduce((n, r) => n + r.count, 0);
const said = (s: Stops) => s.reasons.flatMap((r) => r.newest.map(({ h, say }) => [h.company, r.why, say()] as const)).sort((a, b) => a[0] - b[0]);

/** Compares it with the run of the Workflows page: the same events, the same trades, and words that stand on the event's own way. */
function same(flow: Flow, pack: Pack, part: Part = {}, name = "") {
  const s = stopsIn(flow, pack, part);
  const { run, positions } = evaluate(flow, pack, undefined, part);
  const { until = Infinity } = part;
  const ways = new Map(run.ways.filter((w) => Date.parse(w.event.lockedAt) <= until).map((w) => [`${w.event.ticker} ${w.event.type} ${w.event.lockedAt}`, w]));
  assert.equal(s.signals + s.waiting, run.ways.filter((w) => Date.parse(w.event.lockedAt) <= until).length, `${name}: every event`);
  assert.equal(s.trades + s.again, positions.length, `${name}: trades`);
  assert.equal(s.signals, s.trades + sum(s), `${name}: signals = trades + skipped`);
  assert.ok(s.reasons.every((r) => r.count > 0));
  for (const { why, newest } of s.reasons)
    for (const { h, say } of newest) {
      const { steps } = ways.get(`${pack.tickers[h.company]} ${h.type} ${iso(h.at)}`)!;
      const words = say();
      if (why === "off" || why === "notice" || why === "close" || why === "end") continue;
      const found = steps.some((step) => step.checks.some((c) => words.split(". ").includes(c.text) || c.text === words) || step.entry?.note === words);
      assert.ok(found, `${name}: "${words}" is not on the way of its event`);
    }
  return { s, run };
}

test("every example: signals are trades and stopped ones, at any day the data may end on, and with it turned on and off", () => {
  const whole = packOf(sampleData());
  const last = whole.days.length - 1;
  for (const pack of [whole, packAfter(whole, last - 40), packAfter(whole, last - 41, whole.closes[last - 41] + 5 * 3_600_000)]) {
    const n = pack.days.length;
    for (const { name, flow } of [...EXAMPLES, ...INVENTED]) {
      same(flow, pack, {}, name);
      same(flow, pack, { before: pack.closes[n - 60] + 1 }, `${name}, before`);
      same(flow, pack, { after: pack.opens[n - 60] + 1 }, `${name}, since`);
      same(flow, pack, { after: pack.opens[n - 60] + 1, until: pack.opens[n - 20] + 1 }, `${name}, off again`);
      same(flow, pack, { after: pack.closes[n - 1] + 1 }, `${name}, just turned on`);
    }
  }
});

const count = (times: On[], pack: Pack): { all: Stops[]; r: Together } => {
  const stops = new Map<number, Stops>();
  const r = done(together(times, pack, undefined, stops));
  return { all: [...stops.values()], r };
};

test("all examples together in the account, some turned off: the same sum, and counting it changes no trade", () => {
  const pack = packOf(sampleData());
  const from = pack.days.length - 120;
  const times = [...EXAMPLES, ...INVENTED].map(({ flow }, i): On => ({ flow, since: iso(pack.opens[from + 5 * i] + 1), ...(i % 2 === 1 && { until: iso(pack.opens[from + 60 + i] + 1) }) }));
  const { all, r } = count(times, pack);
  assert.equal(all.length, times.length);
  for (const [i, s] of all.entries()) {
    assert.equal(s.signals, s.trades + sum(s), String(i));
    assert.equal(s.trades + s.again, r.placed.filter((p) => p.time === i).length, String(i));
  }
  assert.ok(all.reduce((n, s) => n + s.trades, 0) > 0);
  // What the account refused is in it, each only once.
  const account = all.flatMap((s) => s.reasons.filter((x) => !x.box && x.why !== "off"));
  assert.ok(account.reduce((n, x) => n + x.count, 0) <= r.skippedCount);
  const without = done(together(times, pack));
  assert.deepEqual([without.values, without.skippedCount, without.placed.length], [r.values, r.skippedCount, r.placed.length]);
});

test("a condition names the rule that stopped it, with its number; a missing figure is no failed condition", () => {
  const pack = small([["AAA", at(1, 8)], ["BBB", at(1, 9)], ["CCC", at(1, 10)]]);
  const withReports: Pack = { ...pack, offer: { ...pack.offer!, boxes: { ...pack.offer!.boxes, "rule:debt": "real", "rule:held": "real" } }, reports: { 0: [{ at: 0, debt: 5e6, cash: 2e6 }], 1: [{ at: 0, debt: 1e6, cash: 2e6 }] } };
  const f = flow({ e: E, c: { kind: "condition", join: "and", rules: [{ rule: "held", is: false }, { rule: "debt", is: "less", times: 1 }] }, a: BUY }, "ec", "ca");
  const { s } = same(f, withReports);
  assert.deepEqual([s.signals, s.trades], [3, 1]);
  assert.deepEqual(said(s), [
    [0, "rule", "Its last report had $5 million of debt and $2 million of cash"],
    [2, "data", "Its debt and cash are not known"],
  ]);
  assert.deepEqual(s.reasons.map((r) => r.rules?.map((x) => x.rule)), [["debt"], ["debt"]]);
});

test("what was measured on prices has words without it", () => {
  const pack = small([["AAA", at(5, 8)]]);
  const f = flow({ e: E, c: { kind: "condition", join: "and", rules: [{ rule: "move", way: "fell", percent: 10, days: 2 }] }, a: BUY }, "ec", "ca");
  const [{ newest }] = stopsIn(f, { ...pack, offer: { ...pack.offer!, boxes: { ...pack.offer!.boxes, "rule:move": "real" } } }).reasons;
  assert.equal(newest[0].say(), "Its price rose 0% in 2 trading days, and had to fall at least 10%");
  assert.equal(newest[0].plain!(), "Its price had to fall at least 10% in 2 trading days");
});

test("already held, no opening price, and an open that is still to come", () => {
  const prices = { BBB: DAYS.map((_, d): [number, number] => (d === 2 ? [NaN, NaN] : [50, 50])) };
  const pack = small([["AAA", at(0, 8)], ["AAA", at(1, 8)], ["BBB", at(1, 9)], ["CCC", at(DAYS.length - 1, 8)]], { prices });
  const { s } = same(flow({ e: E, a: BUY }, "ea"), pack);
  assert.deepEqual([s.signals, s.trades, s.waiting], [3, 1, 1]);
  assert.deepEqual(said(s), [[0, "held", "Already long this stock"], [1, "price", "No opening price that day"]]);
});

test("events from before it was turned on, or after it was turned off, are no signals of it", () => {
  const pack = small([["AAA", at(0, 8)], ["BBB", at(2, 8)], ["CCC", at(6, 8)]]);
  const { s } = same(flow({ e: E, a: BUY }, "ea"), pack, { after: at(1, 1), until: at(5, 1) });
  assert.deepEqual([s.signals, s.trades, s.waiting], [1, 1, 0]);
});

test("one that was on its way when it was turned off is stopped by that, alone and in the account", () => {
  const pack = small([["AAA", at(1, 8)]]);
  const f = flow({ e: E, w: { kind: "logic", do: "wait", days: 3 }, a: BUY }, "ew", "wa");
  const part = { after: at(0, 1), until: at(3, 1) };
  const { s } = same(f, pack, part);
  assert.deepEqual([s.signals, s.trades, s.waiting, said(s)], [1, 0, 0, [[0, "off", "It was turned off before that open"]]]);
  const { all } = count([{ flow: f, since: iso(part.after), until: iso(part.until) }], pack);
  assert.deepEqual([all[0].signals, all[0].trades, all[0].waiting, said(all[0])], [1, 0, 0, said(s)]);
});

test("a workflow that only notifies trades nothing, and a close opens nothing", () => {
  const pack = small([["AAA", at(0, 8)], ["AAA", at(1, 8), "late"], ["BBB", at(1, 9), "late"]]);
  const notify = same(flow({ e: E, n: { kind: "action", do: "notify" } }, "en"), pack).s;
  assert.deepEqual([notify.signals, notify.trades, said(notify)], [1, 0, [[0, "notice", "It was put on the list. This box trades nothing"]]]);
  const { s } = same(flow({ e: E, l: L, a: BUY, c: { kind: "action", do: "close" } }, "ea", "lc"), pack);
  assert.deepEqual([s.signals, s.trades], [3, 1]);
  assert.deepEqual(said(s), [[0, "close", "It closed the position in this stock. This box opens none"], [1, "close", "It was not in the portfolio. This box only closes positions"]]);
});

test("an event that goes two ways: a trade counts, and a notice hides no reason", () => {
  const pack = small([["AAA", at(0, 8)], ["AAA", at(1, 8)]]);
  const { s } = same(flow({ e: E, a: BUY, n: { kind: "action", do: "notify" }, w: { kind: "logic", do: "wait", days: 4 }, b: BUY }, "ea", "en", "ew", "wb"), pack);
  // The first is bought on day 1 and again on day 5; the second finds the stock held both times.
  assert.deepEqual([s.signals, s.trades, s.again], [2, 1, 1]);
  assert.deepEqual(said(s), [[0, "held", "Already long this stock"]]);
});

test("a split of which only one way leads on names its rule", () => {
  const pack = small([["AAA", at(1, 8)]]);
  const { s } = same(flow({ e: E, s: { kind: "logic", do: "split", rule: { rule: "held", is: true } }, a: BUY }, "es", "say"), { ...pack, offer: { ...pack.offer!, boxes: { ...pack.offer!.boxes, "rule:held": "real" } } });
  assert.deepEqual([s.signals, s.trades, said(s)], [1, 0, [[0, "rule", "It was not in the portfolio"]]]);
});

test("on the real data as well", { skip: !existsSync(PACK_FOLDER) && "no data here" }, async () => {
  const pack = await readPack();
  for (const { name, flow } of EXAMPLES) {
    const s = stopsIn(flow, pack);
    assert.equal(s.signals, s.trades + sum(s), name);
    assert.equal(s.trades + s.again, evaluate(flow, pack, { trades: 0, others: 0, stopped: 0 }).positions.length, name);
  }
});
