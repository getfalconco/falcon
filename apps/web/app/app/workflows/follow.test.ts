// Run: pnpm --filter web test
// What a workflow does since it was turned on: nothing from before, nothing from later, the same however often one looks.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { openAt, tradingDays } from "../market";
import { evaluate, settledDays, type Part, type Run } from "./evidence";
import { EXAMPLES } from "./fixtures/examples";
import { packAfter } from "./fixtures/cut";
import { packOf, sampleData } from "./fixtures/invented";
import { cannotConnect, newEvent } from "./flow";
import { changed, correctionOf, firstNewDay, openedBetween, pastOf, runningOf, shown, unfinished, withShown } from "./follow";
import { readWorkflow, type Body, type Flow, type Period, type Results, type Seen, type SeenTrade, type TradeBox, type Workflow } from "./model";
import type { Ended, Pack } from "./pack";
import { PACK_FOLDER, readPack } from "./pack-files";
import { count, readQuestion } from "./run/answer";
import { turnOff, turnOn, withFlow, withResults } from "./versions";
import { corrected, leftOut, saidOf, sinceOf } from "./words";

const HOUR = 3_600_000;
const BUY: TradeBox = { kind: "action", do: "buy", size: 5, days: 2, lossLimit: null };
const NOTIFY: Body = { kind: "action", do: "notify" };
const E: Body = { kind: "event", event: "impairment" };
/** Lines like "ab", or "aby" and "abn" for the two ways out of a split. */
const flow = (boxes: Record<string, Body>, ...lines: string[]): Flow => ({
  boxes: Object.entries(boxes).map(([id, body]) => ({ id, ...body })),
  lines: lines.map((l) => ({ from: l[0], to: l[1], ...(l[2] && { output: l[2] === "y" ? ("yes" as const) : ("no" as const) }) })),
});
const run = (f: Flow, pack: Pack, part: Part) => evaluate(f, pack, undefined, part).run;
const close = (a: number, b: number, what?: string) => assert.ok(Math.abs(a - b) < 1e-5, `${what ?? ""} ${a} is not ${b}`);

/* A small market counted by hand: Monday 1 June to Friday 12 June 2026 */

const DAYS = tradingDays("2026-06-01", "2026-06-12");
/** So many hours after the open of a day. The close is at 6.5. */
const at = (day: number, hours: number) => openAt(DAYS[day]) + hours * HOUR;
type Small = { prices?: Record<string, [number, number][]>; splits?: Record<string, [number, number][]>; breaks?: Record<string, number[]>; ended?: Record<string, Ended> };
/** Three companies of one sector at 100, 50 and 20, where `prices` does not say otherwise. Events: company, moment. */
function small(events: [string, number][], { prices = {}, splits = {}, breaks = {}, ended }: Small = {}, days = DAYS): Pack {
  const tickers = ["AAA", "BBB", "CCC"];
  const price = (t: string, d: number, which: 0 | 1) => (prices[t] ? (prices[t][d]?.[which] ?? NaN) : { AAA: 100, BBB: 50, CCC: 20 }[t]!);
  const numbers = (of: (t: string, d: number) => number) => Float32Array.from(tickers.flatMap((t) => days.map((_, d) => of(t, d))));
  const ordered = [...events].sort((a, b) => a[1] - b[1]);
  return {
    ...{ days, sessions: tradingDays("2026-06-01", "2026-07-31"), opens: days.map(openAt), closes: days.map((d) => openAt(d) + 6.5 * HOUR) },
    ...{ tickers, names: tickers, sectors: tickers.map(() => "Energy"), first: [0, 0, 0], length: tickers.map(() => days.length), start: tickers.map((_, i) => i * days.length) },
    ...{ open: numbers((t, d) => price(t, d, 0)), close: numbers((t, d) => price(t, d, 1)), volume: numbers(() => 1e6), typical: numbers(() => 10e6) },
    ...{ splits: tickers.map((t) => splits[t] ?? []), breaks: tickers.map((t) => breaks[t] ?? []), index: days.map(() => 100), benchmark: null },
    recorded: ordered.map(([t, at]) => ({ type: "impairment", company: tickers.indexOf(t), at })),
    filing: (n) => ({ id: `${ordered[n][0]}-${ordered[n][1]}`, text: "It happened." }),
    offer: { boxes: { "event:impairment": "real" }, sectors: ["Energy"], details: false },
    lot: (company) => company,
    ...(ended && { ended: tickers.map((t) => ended[t] ?? null) }),
  };
}
const what = (r: Run) => r.entries.map((e) => [e.event.ticker, e.status, e.trade?.opened ?? null, e.trade?.closed ?? null]);

test("turned on in the middle of a trading day: only what became known later, at the next open", () => {
  // At 13:30 on day 2. One event the evening before, one that morning, one at that very moment, one a minute later.
  const on = at(2, 4);
  const pack = small([["AAA", at(1, 9)], ["AAA", at(2, 1)], ["BBB", on], ["CCC", on + 60_000], ["AAA", at(3, 8)]]);
  const r = run(flow({ e: E, a: BUY }, "ea"), pack, { after: on });
  assert.deepEqual(what(r), [["CCC", "closed", DAYS[3], DAYS[5]], ["AAA", "closed", DAYS[4], DAYS[6]]]);
  assert.deepEqual([r.seen!.signals, r.seen!.closed, r.seen!.open, r.seen!.through], [2, 2, 0, DAYS[9]]);
  // The price does not move, so all that is left are the costs of half a percent each way.
  close(r.total.result!, -0.01);
  // The test on all days has the other three as well, two of them at one stock.
  assert.equal(evaluate(flow({ e: E, a: BUY }, "ea"), pack).run.boxes.a.arrived, 5);
  // And the past test ends with the last day that had closed. What was public by that moment waits there, so every event is in exactly one of the two.
  const past = run(flow({ e: E, a: BUY }, "ea"), pack, { before: on });
  assert.deepEqual([past.boxes.a.arrived, past.boxes.a.waiting, past.last, past.seen], [3, 3, DAYS[1], undefined]);
});

test("turned on during a weekend: Monday is the first day", () => {
  const on = Date.parse("2026-06-06T12:00:00Z");
  const pack = small([["AAA", at(4, 8)], ["BBB", on + 2 * HOUR], ["CCC", at(5, -1)]]);
  const f = flow({ e: E, a: BUY, n: NOTIFY }, "ea", "en");
  const r = run(f, pack, { after: on });
  assert.deepEqual(r.entries.filter((e) => e.box === "a").map((e) => [e.event.ticker, e.trade!.opened]), [["BBB", DAYS[5]], ["CCC", DAYS[5]]]);
  assert.equal(r.boxes.n.done, 2);
  assert.equal(firstNewDay(new Date(on).toISOString()), DAYS[5]);
  // On that weekend itself there is no new day, and what is known already waits.
  const friday = run(f, packAfter(pack, 4, on + 3 * HOUR), { after: on });
  assert.deepEqual([friday.seen, friday.boxes.a.waiting, friday.boxes.n.done, friday.open], [undefined, 1, 1, 0]);
});

test("the first new day is the next one that opens", () => {
  const first = (hour: string) => firstNewDay(`2026-12-${hour}:00.000Z`);
  // Sunday, Monday a minute before the open, Monday at that open and in the evening, the short day before Christmas.
  assert.deepEqual([first("27T12:00"), first("28T14:29"), first("28T14:30"), first("28T23:00"), first("24T15:00")], ["2026-12-28", "2026-12-28", "2026-12-29", "2026-12-29", "2026-12-28"]);
  assert.equal(firstNewDay("2031-01-01T12:00:00.000Z"), null);
  assert.deepEqual([openedBetween("2026-12-26T12:00:00.000Z", "2026-12-28T14:00:00.000Z"), openedBetween("2026-12-26T12:00:00.000Z", "2026-12-28T14:30:00.000Z"), openedBetween("2031-01-01T12:00:00.000Z", "2031-01-01T12:01:00.000Z")], [false, true, true]);
});

test("turned off: nothing new is opened, and what is open runs to its own end", () => {
  const pack = small([["AAA", at(0, 8)], ["BBB", at(1, 8)], ["CCC", at(2, 8)], ["AAA", at(4, 8)]]);
  const f = flow({ e: E, a: { ...BUY, days: 5 }, n: NOTIFY }, "ea", "en");
  const on = at(0, 1);
  // Off in the evening of day 1, an hour after the event at BBB: its open would have been the next morning.
  const until = at(1, 9);
  const r = run(f, pack, { after: on, until });
  assert.deepEqual(r.entries.filter((e) => e.box === "a").map((e) => [e.event.ticker, e.status, e.trade?.closed ?? e.note]), [["AAA", "closed", DAYS[6]], ["BBB", "skipped", "It was turned off before that open"]]);
  assert.equal(r.boxes.n.done, 2);
  // Over only once AAA is sold.
  const done = [0, 1, 2, 5, 6, 9].map((day) => run(f, packAfter(pack, day), { after: on, until }).done);
  assert.deepEqual(done, [undefined, undefined, undefined, undefined, true, true]);
  // Known already, and its open is still to come: it says at once that nothing will come of it.
  assert.equal(run(f, packAfter(pack, 1, at(1, 10)), { after: on, until }).boxes.a.skipped, 1);
  // A close still ends it early.
  const g = flow({ e: E, a: { ...BUY, days: 5 }, x: { kind: "action", do: "close" }, f: { kind: "event", event: "late" } }, "ea", "fx");
  const late: Pack = { ...pack, offer: { ...pack.offer, boxes: { "event:impairment": "real", "event:late": "real" } }, recorded: [...pack.recorded, { type: "late" as const, company: 0, at: at(3, 8) }, { type: "late" as const, company: 2, at: at(3, 9) }], filing: (n) => (n < 4 ? pack.filing(n) : { id: `late-${n}`, text: "Late." }) };
  const ended = run(g, late, { after: on, until });
  assert.equal(ended.entries.find((e) => e.trade)!.trade!.closed, DAYS[4]);
  // One that only closes shorted ones has nothing to do either.
  const wrongKind: Flow = { ...g, boxes: g.boxes.map((b) => (b.id === "x" ? ({ ...b, of: "shorted" } as typeof b) : b)) };
  const kept = run(wrongKind, late, { after: on, until });
  assert.deepEqual([kept.boxes.x.arrived, kept.entries.find((e) => e.trade)!.trade!.closed, kept.seen!.signals], [0, DAYS[6], ended.seen!.signals - 1]);
  // The other late filing is at a stock it does not have, and after it was turned off: nothing to tell.
  assert.deepEqual([ended.boxes.x.arrived, ended.boxes.x.done], [1, 1]);
});

test("a later split changes nothing about a trade that was shown", () => {
  // AAA at 100, then one share becomes three on day 6: 33.33 before in the shares of the last day.
  const third: [number, number][] = DAYS.map((_, d) => (d < 6 ? [100 / 3, 100 / 3] : [110 / 3, 110 / 3]));
  const pack = small([["AAA", at(1, 8)]], { prices: { AAA: third }, splits: { AAA: [[6, 3]] } });
  const f = flow({ e: E, a: { ...BUY, days: 7 } }, "ea");
  const trade = (day: number) => run(f, packAfter(pack, day), { after: at(1, 1) }).entries[0].trade!;
  const [before, after] = [trade(5), trade(9)];
  // 5,000 at 100 are 50 shares, before the split and when one looks back from after it.
  assert.deepEqual([before.shares, after.shares, before.opened, after.closed], [50, 50, DAYS[2], DAYS[9]]);
  close(before.entry, 100, "entry");
  close(after.entry, 100, "entry later");
  // Up a tenth, less half a percent of 100 and of 110.
  close(after.result, 0.1 - 0.005 - 0.0055);
  // Without this it would be 149 shares of the last day, not 150.
  const cheap = small([["AAA", at(1, 8)]], { prices: { AAA: DAYS.map((): [number, number] => [100 / 3, 100 / 3]) }, splits: { AAA: [[6, 3]] } });
  assert.equal(run(f, cheap, { after: at(1, 1) }).entries[0].trade!.shares, 50);
});

test("a share of exactly a dollar is one, and a split that comes later is no correction", () => {
  const f = flow({ e: E, a: { ...BUY, days: 3 } }, "ea");
  const part = { after: at(1, 1) };
  // CCC opens at $1.00 every day and is one of those AAA is compared with, up to its rise of a tenth on day 5.
  // In single precision, 1/25, 1/50 and 49 times their split come out just below a dollar.
  for (const ratio of [2, 3, 1.1, 25, 50, 1 / 7, 1 / 30, 1 / 49, 1 / 98]) {
    const prices = (cents: number) => ({ CCC: DAYS.map((_, d): [number, number] => (d < 5 ? [cents / ratio, cents / ratio] : [(cents * 1.1) / ratio, (cents * 1.1) / ratio])) });
    const pack = (cents: number) => small([["AAA", at(1, 8)], ["CCC", at(1, 9)]], { prices: prices(cents), splits: { CCC: [[8, ratio]] } });
    const [was, now, then] = [run(f, packAfter(pack(1), 7), part), run(f, pack(1), part), run(f, pack(1), { ...part, to: 8 })];
    for (const r of [was, now]) {
      // Buying AAA for 5,000 cost 25, so the next one is 5% of 99,975.
      const [aaa, ccc] = ["AAA", "CCC"].map((t) => r.entries.find((e) => e.event.ticker === t)!);
      assert.deepEqual([aaa.status, ccc.status, ccc.trade!.shares], ["closed", "closed", 4998], `a split of ${ratio}`);
      // BBB did not move and CCC rose by a tenth.
      close(aaa.trade!.similar!, 0.05, `a split of ${ratio}`);
    }
    assert.equal(correctionOf(was.seen!, then.seen!, "x"), null, `a split of ${ratio}`);
    // The past test and the comparison there use the same rule, and a hundredth of a cent less is not a dollar.
    close(evaluate(f, pack(1)).run.entries.find((e) => e.event.ticker === "AAA")!.trade!.similar!, 0.05);
    const less = run(f, pack(0.9999), part).entries;
    assert.deepEqual([less[1].note, less[0].trade!.similar], ["A share cost less than $1", 0], `a split of ${ratio}`);
  }
});

test("an unclear day ends a trade without a result, and it is said when that is cleared up later", () => {
  // The price is a tenth from day 5 on, and nobody knows why. Later a split of ten for one is found.
  const events: [string, number][] = [["AAA", at(1, 8)], ["BBB", at(1, 8)]];
  const fell = DAYS.map((_, d): [number, number] => (d < 5 ? [100, 100] : [11, 11]));
  const found = DAYS.map((_, d): [number, number] => (d < 5 ? [10, 10] : [11, 11]));
  const f = flow({ e: E, a: { ...BUY, days: 5 } }, "ea");
  const part = { after: at(1, 1) };
  const was = run(f, packAfter(small(events, { prices: { AAA: fell }, breaks: { AAA: [5] } }), 7), part);
  assert.deepEqual([was.seen!.closed, was.unknown, was.seen!.trades[0]], [1, 1, ["AAA", DAYS[2], DAYS[5], null]]);
  const cleared = small(events, { prices: { AAA: found }, splits: { AAA: [[5, 10]] } });
  const [now, then] = [run(f, cleared, part), run(f, cleared, { ...part, to: 8 })];
  const period = shown({ since: new Date(part.after).toISOString(), seen: was.seen }, { seen: now.seen, then: then.seen }, "2026-06-13T12:00:00.000Z");
  assert.equal(period.seen, now.seen);
  assert.deepEqual(period.corrected!.map((c) => [c.through, c.was.closed, c.is.closed, c.trades.map(([a, b]) => [a?.[0], b?.[0]])]), [[DAYS[7], 1, 2, [["AAA", "AAA"]]]]);
  assert.equal(corrected(period.corrected![0]), "The data was corrected, noticed on Jun 13, 2026. Up to Jun 10, 2026 this showed 1 closed trade, now 2. AAA opened on Jun 3, 2026: result not known and closed on Jun 8, 2026, now +8.95% and closed on Jun 10, 2026.");
});

test("a company that leaves the market ends its trade, by what is known of it", () => {
  // AAA trades up to day 4, last at 120.
  const prices = { AAA: DAYS.flatMap((_, d): [number, number][] => (d < 4 ? [[100, 100]] : d === 4 ? [[118, 120]] : [])) };
  const f = flow({ e: E, a: { ...BUY, days: 8 } }, "ea");
  const go = (ended?: Omit<Ended, "day">, side: "buy" | "short" = "buy") => {
    const g: Flow = side === "buy" ? f : { ...f, boxes: f.boxes.map((b) => (b.id === "a" ? ({ ...b, do: "short" } as typeof b) : b)) };
    const r = run(g, small([["AAA", at(1, 8)], ["AAA", at(6, 8)]], { prices, ...(ended && { ended: { AAA: { day: 4, ...ended } } }) }), { after: at(1, 1) });
    const [first, second] = r.entries;
    // Nothing is bought after it has left.
    assert.deepEqual([second.status, second.note], ["skipped", "No opening price that day"]);
    return { r, first };
  };
  const bought = go({ why: "cash", value: 125 }).first;
  assert.deepEqual([bought.status, bought.trade!.closed, bought.note], ["closed", DAYS[5], "It was bought for cash, last traded on Jun 5, 2026. Counted at $125 a share"]);
  // The way in costs half a percent, being paid out costs nothing.
  close(bought.trade!.result, 0.25 - 0.005);
  close(go({ why: "stock", value: null }).first.trade!.result, 0.2 - 0.005);
  assert.match(go({ why: "stock", value: null }).first.note, /shares of another company.*Counted at its last close$/);
  for (const why of ["bankrupt", "delisted", "other"] as const) {
    const { r, first } = go({ why, value: null });
    // The last price before it says little about what was left. It is in no average.
    assert.deepEqual([first.status, first.trade, r.unknown, r.total.trades, r.total.result], ["unknown", undefined, 1, 0, null], why);
    assert.equal(r.left, 1);
  }
  // Nothing was left, and somebody said so: all is lost, or won.
  close(go({ why: "bankrupt", value: 0 }).first.trade!.result, -1 - 0.005);
  assert.ok(go({ why: "bankrupt", value: 0 }, "short").first.trade!.result > 0.99);
  assert.equal(go({ why: "bankrupt", value: 0 }).r.left, 0);
  assert.equal(leftOut(1, false), "Loss not counted: 1 trade whose company left the market, and what remained is not known.");
  assert.match(leftOut(2, true), /^Loss not counted: 2 trades .* The portfolio return has them at the last price\.$/);
  // Nothing is known of an end, as with a halt: it stays open.
  assert.equal(go().first.status, "open");
  // Before that day nothing told it.
  const early = run(f, packAfter(small([["AAA", at(1, 8)]], { prices, ended: { AAA: { day: 4, why: "bankrupt", value: 0 } } }), 4), { after: at(1, 1) });
  assert.deepEqual([early.entries[0].status, early.entries[0].trade!.last], ["open", 120]);
  // As one of the similar companies it counts with what was left, or not at all.
  const similar = (ended: Omit<Ended, "day">) => run(f, small([["BBB", at(1, 8)]], { prices, ended: { AAA: { day: 4, ...ended } } }), { after: at(1, 1), to: 8 }).entries[0].trade!.similar!;
  close(similar({ why: "cash", value: 110 }), 0.05);
  close(similar({ why: "delisted", value: null }), 0);
  close(similar({ why: "bankrupt", value: 0 }), -0.5);
});

test("it is followed up to the last day of which everything is known", () => {
  const pack: Pack = { ...packOf(sampleData()), periods: { insider: { from: "2026-01-02", through: "2026-12-20" }, late: { from: "2026-01-02", through: "2026-12-22" } }, reportsThrough: "2026-12-18" };
  const last = (f: Flow) => pack.days[settledDays(f, pack) - 1];
  const debt: Body = { kind: "condition", join: "and", rules: [{ rule: "debt", is: "more", times: 1 }] };
  const [insider, late] = (["insider", "late"] as const).map((event): Body => ({ kind: "event", event }));
  assert.deepEqual([last(flow({ e: E }, "")), last(flow({ e: late })), last(flow({ e: late, i: insider })), last(flow({ e: late, d: debt }, "ed"))], ["2026-12-24", "2026-12-22", "2026-12-18", "2026-12-18"]);
  assert.equal(last(flow({ e: E, s: { kind: "logic", do: "split", rule: { rule: "debt", is: "less", times: 1 } } }, "es")), "2026-12-18");
});

/* The same on a whole invented year, with splits, unclear days and companies that leave */

const FLOWS: Flow[] = [
  flow({ e: { kind: "event", event: "insider" }, w: { kind: "logic", do: "wait", days: 3 }, c: { kind: "condition", join: "or", rules: [{ rule: "volume", millions: 5 }, { rule: "move", way: "fell", percent: 5, days: 10 }] }, a: { ...BUY, lossLimit: 5, profitTarget: 6, days: 15 }, n: NOTIFY }, "ew", "wc", "ca", "en"),
  flow({ e: { kind: "event", event: "earnings" }, f: { kind: "event", event: "insider" }, b: { kind: "logic", do: "both", days: 10 }, t: { kind: "condition", join: "and", rules: [{ rule: "trend", is: "above" }] }, a: { ...BUY, profitTarget: 4, days: 10 } }, "eb", "fb", "bt", "ta"),
  flow({ e: newEvent("jump"), f: newEvent("volume"), s: { kind: "logic", do: "split", rule: { rule: "debt", is: "more", times: 1 } }, a: BUY, x: { ...BUY, do: "short" }, c: { kind: "action", do: "close" }, l: { kind: "event", event: "debt" } }, "es", "fs", "say", "sxn", "lc"),
  flow({ e: newEvent("month"), f: newEvent("upcoming"), t: { kind: "logic", do: "top", keep: 2, by: "move", days: 20 }, o: { kind: "logic", do: "once", days: 30 }, a: { ...BUY, days: 12 } }, "et", "ft", "to", "oa"),
  flow({ e: { kind: "event", event: "earnings" }, h: { kind: "condition", join: "and", rules: [{ rule: "held", is: false }] }, a: { ...BUY, days: 8 } }, "eh", "ha"),
];
const YEAR = ((): Pack => {
  const pack = packOf(sampleData());
  const [splits, breaks] = [pack.splits.map((): [number, number][] => []), pack.breaks.map((): number[] => [])];
  // Of every fourth company one share became three on some day, of every tenth twenty became one, every fifth has an unclear day, and every fourth leaves.
  const ended = pack.tickers.map((_, c): Ended | null => (c % 4 === 1 ? { day: 160 + ((c * 7) % 70), why: (["cash", "bankrupt", "stock"] as const)[c % 3], value: c % 2 ? 7.5 : null } : null));
  const [open, close, volume] = [pack.open, pack.close, pack.volume].map((block) => Float32Array.from(block));
  pack.tickers.forEach((_, c) => {
    if (c % 4 === 0) splits[c].push([150 + (c % 60), 3]);
    if (c % 10 === 3) splits[c].push([165 + (c % 40), 1 / 20]);
    // Whoever has left splits no more.
    splits[c] = splits[c].filter(([day]) => day <= (ended[c]?.day ?? Infinity));
    if (c % 5 === 2) breaks[c].push(158 + (c % 70));
    for (let d = 0; d < pack.days.length; d++) {
      const row = pack.start[c] + d;
      const ratio = splits[c].reduce((all, [day, r]) => (day > d ? all * r : all), 1);
      [open[row], close[row], volume[row]] = [open[row] / ratio, close[row] / ratio, volume[row] * ratio];
      if (d > (ended[c]?.day ?? Infinity)) open[row] = close[row] = volume[row] = NaN;
    }
  });
  return { ...pack, open, close, volume, splits, breaks, ended, sessions: tradingDays("2026-01-02", "2027-03-31") };
})();
const [FROM, LAST] = [148, YEAR.days.length - 1];
/** During a day, on a weekend, a minute before an open and in the evening. */
const MOMENTS = [YEAR.opens[FROM] + 2 * HOUR, Date.parse("2026-08-08T15:00:00Z"), YEAR.opens[FROM + 3] - 60_000, YEAR.closes[FROM + 5] + HOUR];

/** Every trade as it stood, to a millionth, whatever shares a price is counted in. */
const trades = (r: Run) => r.seen?.trades.map(([t, o, c, result]) => `${t} ${o} ${c} ${result === null ? null : result.toFixed(5)}`);
const alike = (a: Seen | undefined, b: Seen | undefined, message: string) => {
  assert.equal(!a, !b, message);
  if (a && b) assert.deepEqual(correctionOf(a, b, "x"), null, message);
};

test("looked at every day or once at the end: the same trades, and no day changes what was shown before", () => {
  let [closed, unknown, left] = [0, 0, 0];
  for (const [n, f] of FLOWS.entries()) {
    const after = MOMENTS[n % MOMENTS.length];
    const until = n % 2 ? YEAR.opens[FROM + 50] + HOUR : undefined;
    const part: Part = { after, ...(until !== undefined && { until }) };
    let period: Period = { since: new Date(after).toISOString() };
    for (let day = FROM - 1; day <= LAST; day++) {
      // The data of that day, with what had been filed by one in the morning after it.
      const today = run(f, packAfter(YEAR, day, Math.min(YEAR.closes[day] + 9 * HOUR, YEAR.opens[day + 1] ?? Infinity)), part);
      const then = period.seen && run(f, packAfter(YEAR, day), { ...part, to: day }).seen;
      period = shown(period, { ...today, then }, "2027-01-01T00:00:00.000Z");
      assert.deepEqual([period.corrected, period.seen?.through], [undefined, YEAR.opens[day] > after ? YEAR.days[day] : undefined], `flow ${n}, day ${day}`);
      // The whole year cut off after that day knows no more than that day did.
      if (day % 7 === 0) alike(today.seen, run(f, YEAR, { ...part, to: day + 1 }).seen, `flow ${n}, day ${day}`);
    }
    const once = run(f, YEAR, part);
    alike(period.seen, once.seen, `flow ${n}`);
    assert.deepEqual(trades({ ...once, seen: period.seen }), trades(once));
    assert.equal(!!period.done, until !== undefined, `flow ${n}`);
    closed += once.total.trades;
    unknown += once.unknown;
    left += once.entries.filter((e) => /last traded on/.test(e.note)).length;
    // Nothing from before, and every trade at the first open after its moment or later.
    for (const e of once.entries) {
      assert.ok(Date.parse(e.event.lockedAt) > after, e.id);
      if (e.trade && e.act !== "close") assert.ok(openAt(e.trade.opened) > Date.parse(e.event.lockedAt) && (until === undefined || openAt(e.trade.opened) <= until), e.id);
    }
  }
  assert.ok(closed > 200 && unknown > 3 && left > 3, `${closed} closed, ${unknown} not known, ${left} left the market`);
});

test("a correction of the data is noticed, and what was shown before is kept", () => {
  const [f] = FLOWS.slice(4);
  const part = { after: MOMENTS[0] };
  const was = run(f, packAfter(YEAR, 200), part).seen!;
  // One price of a day that was shown is another one now.
  const [ticker, opened] = was.trades.find((t) => t[2] !== null && t[3] !== null)!;
  const company = YEAR.tickers.indexOf(ticker);
  const open = Float32Array.from(YEAR.open);
  open[YEAR.start[company] + YEAR.days.indexOf(opened)] *= 1.02;
  const now = { ...YEAR, open };
  const period = shown({ since: "2026-08-05T15:30:00.000Z", seen: was }, { seen: run(f, now, part).seen, then: run(f, now, { ...part, to: 201 }).seen }, "2026-12-26T12:00:00.000Z");
  assert.equal(period.corrected!.length, 1);
  assert.ok(period.corrected![0].trades.some(([was, is]) => was?.[0] === ticker && is?.[0] === ticker));
  assert.equal(period.corrected![0].was.result, was.result);
  assert.notEqual(period.corrected![0].is.result, was.result);
  // Looked at again it is not said twice.
  const again = run(f, now, part).seen;
  assert.equal(shown(period, { seen: again, then: again }, "2026-12-27T12:00:00.000Z"), period);
  // A new name of a company, or a digit that rounds in another way, is no correction.
  assert.deepEqual(changed(was.trades, was.trades.map(([t, o, c, r]): SeenTrade => [t === ticker ? "NEW" : t, o, c, r === null ? r : r + 1e-7])), []);
  assert.deepEqual(changed(was.trades, was.trades.slice(1)), [[was.trades[0], null]]);
  // Data that goes less far than what was shown takes nothing away.
  assert.equal(shown(period, { seen: was, then: undefined }, "x"), period);
});

test("a correction of a trade older than those kept one by one is said as well", () => {
  // 310 trades, one a day, of which the newest 300 are kept.
  const all = tradingDays("2026-01-02", "2027-06-30").slice(0, 310).map((day, i): SeenTrade => [`T${i}`, day, day, 0.01]);
  const seen = (trades: SeenTrade[]): Seen => {
    const closed = trades.filter((t) => t[3] !== null);
    return { through: "2027-06-30", signals: 310, coming: 0, closed: closed.length, open: 0, result: closed.reduce((sum, t) => sum + t[3]!, 0) / closed.length, against: 0, trades: trades.slice(-300) };
  };
  const was = seen(all);
  const other = (at: number, result: number | null) => seen(all.map((t, i) => (i === at ? [t[0], t[1], t[2], result] : t)));
  assert.equal(correctionOf(was, seen(all), "x"), null);
  const old = correctionOf(was, other(3, 0.09), TUESDAY)!;
  assert.deepEqual([old.trades, old.older], [[], true]);
  assert.match(corrected(old), /A trade older than those listed was corrected\.$/);
  const listed = correctionOf(was, other(200, 0.09), "x")!;
  assert.deepEqual([listed.trades.map(([a]) => a![0]), listed.older], [["T200"], undefined]);
  // One that is gone moves the beginning of the list, and that is no other correction.
  const gone = correctionOf(was, seen(all.filter((_, i) => i !== 200)), "x")!;
  assert.deepEqual([gone.trades.map(([a, b]) => [a?.[0], b]), gone.older], [[["T200", null]], undefined]);
  assert.deepEqual([correctionOf(was, seen(all.filter((_, i) => i !== 3)), "x")!.trades, correctionOf(was, other(3, null), "x")!.older], [[], true]);
  assert.equal(corrected(correctionOf(was, { ...was, against: 0.01 }, TUESDAY)!), "The data was corrected, noticed on Dec 29, 2026. Up to Jun 30, 2027 this showed 0.00% against similar companies, now +1.00%.");
});

test("the server answers with the present and with the day that was shown", async () => {
  const pack = { ...YEAR, built: "b" };
  const [f] = FLOWS;
  const { signal } = new AbortController();
  const since = new Date(MOMENTS[0]).toISOString();
  const answer = await count({ flow: f, since, shown: YEAR.days[190] }, pack, signal);
  alike(answer.seen, run(f, YEAR, { after: MOMENTS[0] }).seen, "now");
  alike(answer.then, run(f, YEAR, { after: MOMENTS[0], to: 191 }).seen, "then");
  assert.equal(answer.then!.through, YEAR.days[190]);
  // A day that is not there, or not yet counted, has no answer.
  assert.equal((await count({ flow: f, since, shown: "2026-07-04" }, pack, signal)).then, undefined);
  assert.equal((await count({ flow: f, since, shown: YEAR.days[190] }, { ...pack, periods: { insider: { from: YEAR.days[0], through: YEAR.days[180] } } }, signal)).then, undefined);
  const ask = (more: object) => readQuestion(JSON.stringify({ flow: EXAMPLES[0].flow, ...more }), Date.parse("2026-12-27T12:00:00Z"));
  const [yes, later] = ["2026-12-27T11:59:00.000Z", "2026-12-27T13:00:00.000Z"];
  for (const good of [{}, { before: yes }, { since: yes }, { since: yes, until: yes, shown: "2026-12-24" }]) assert.deepEqual(ask(good), { flow: EXAMPLES[0].flow, ...good });
  for (const bad of [{ since: later }, { since: "yesterday" }, { since: 5 }, { before: yes, since: yes }, { until: yes }, { shown: "2026-12-24" }, { since: yes, shown: "24 Dec" }, { since: null }]) assert.ok("problem" in ask(bad), JSON.stringify(bad));
});

/* What is saved */

const START = EXAMPLES[0];
const RESULTS: Results = { trades: 40, result: -0.01, against: 0.002, through: "2026-12-24" };
const [SATURDAY, MONDAY, TUESDAY] = ["2026-12-26T12:00:00.000Z", "2026-12-28T17:00:00.000Z", "2026-12-29T17:00:00.000Z"];
const hold = (w: Workflow, days: number, now: string) => withFlow(w, { ...w.flow, boxes: w.flow.boxes.map((b) => (b.id === "action-1" ? ({ ...b, days } as typeof b) : b)) }, now);
const SEEN: Seen = { through: "2026-12-28", signals: 2, coming: 1, closed: 1, open: 1, result: 0.0123, against: null, trades: [["AAA", "2026-12-28", null, 0.01]] };
const answered = (seen: Seen, more: Partial<Run> = {}) => ({ seen, ...more }) as Run;

test("on, off and on again: each time starts with nothing, and one without an open leaves no trace", () => {
  const on = turnOn(START, RESULTS, SATURDAY);
  assert.deepEqual([on.on, on.followed, runningOf(on)], [true, [{ since: SATURDAY }], { since: SATURDAY }]);
  // The market did not open before Monday 9:30.
  assert.equal(turnOff(on, "2026-12-27T12:00:00.000Z").followed, undefined);
  const off = turnOff(withShown(on, SATURDAY, answered(SEEN), MONDAY), MONDAY);
  assert.deepEqual(off.followed, [{ since: SATURDAY, seen: SEEN, until: MONDAY }]);
  const again = turnOn(off, RESULTS, TUESDAY);
  assert.deepEqual(again.followed, [...off.followed!, { since: TUESDAY }]);
  // It is the same version all the time, with the results it had when it was first turned on.
  assert.deepEqual([again.version, again.ran, again.history], [1, RESULTS, []]);
  // Both can still change: the first one has an open trade.
  assert.deepEqual(unfinished(again).map((u) => u.period.since), [SATURDAY, TUESDAY]);
  const done = withShown(again, SATURDAY, answered({ ...SEEN, open: 0, closed: 2 }, { done: true }), TUESDAY);
  assert.deepEqual(unfinished(done).map((u) => u.period.since), [TUESDAY]);
  assert.equal(pastOf(done, "2026-12-24"), undefined);
  assert.deepEqual(pastOf(done, "2026-12-28"), { before: SATURDAY });
});

test("changing a workflow that is on: the old version keeps its trades, the next one starts with its first result", () => {
  const on = withShown(turnOn(START, RESULTS, SATURDAY), SATURDAY, answered(SEEN), MONDAY);
  const w = hold(on, 25, MONDAY);
  assert.deepEqual([w.version, w.on, w.followed, w.history[0].followed], [2, true, undefined, [{ since: SATURDAY, seen: SEEN, until: MONDAY }]]);
  assert.equal(runningOf(w), null);
  const counted = withResults(w, RESULTS, TUESDAY);
  assert.deepEqual([counted.followed, unfinished(counted).map((u) => u.flow)], [[{ since: TUESDAY }], [START.flow, w.flow]]);
  assert.equal(withResults(counted, RESULTS, TUESDAY), counted);
  // News of the old one goes to the old one.
  const later = withShown(counted, SATURDAY, answered({ ...SEEN, open: 0 }, { done: true }), TUESDAY);
  assert.deepEqual([later.history[0].followed![0].done, later.followed, later.history[0].results], [true, counted.followed, RESULTS]);
  // Several changes in a row, before the market opens, leave nothing behind.
  const quick = hold(withResults(hold(turnOn(START, RESULTS, SATURDAY), 25, SATURDAY), RESULTS, SATURDAY), 26, "2026-12-26T12:01:00.000Z");
  assert.deepEqual(quick.history.map((h) => h.followed), [undefined, undefined]);
  // A clock that went back does not end a time before it began.
  assert.ok((turnOff(turnOn(START, RESULTS, TUESDAY), MONDAY).followed ?? []).every((p) => p.until! >= p.since));
});

test("one that was on before anything was followed starts when it is counted", () => {
  const old = { ...START, schema: 4, on: true, ran: RESULTS, tested: ["x"] };
  const reading = readWorkflow(JSON.stringify(old), cannotConnect) as { workflow: Workflow };
  assert.deepEqual([reading.workflow.on, runningOf(reading.workflow)], [true, null]);
  assert.deepEqual(withResults(reading.workflow, { ...RESULTS, trades: 99 }, MONDAY).followed, [{ since: MONDAY }]);
  assert.deepEqual(withResults(reading.workflow, { ...RESULTS, trades: 99 }, MONDAY).ran, RESULTS);
});

test("what was shown is saved and read back, and damage is refused", () => {
  const seen: Seen = { ...SEEN, trades: [["AAA", "2026-12-28", null, 0.01], ["BBB", "2026-12-28", "2026-12-29", null]] };
  const corrected = correctionOf(seen, { ...seen, closed: 0 }, TUESDAY)!;
  const w = hold(withShown(turnOn(START, RESULTS, SATURDAY), SATURDAY, answered(seen), MONDAY), 25, MONDAY);
  const full: Workflow = { ...w, followed: [{ since: SATURDAY, until: MONDAY, done: true, seen, corrected: [corrected, { ...corrected, trades: [], older: true }] }, { since: TUESDAY }] };
  const read = (value: unknown) => readWorkflow(JSON.stringify(value), cannotConnect);
  assert.deepEqual(read(full), { workflow: full });
  const damaged = (change: (p: any) => void) => {
    const other = structuredClone(full);
    change(other.followed![0]);
    const reading = read(other);
    return "problem" in reading ? reading.problem : "accepted";
  };
  assert.match(damaged((p) => delete p.since), /entry 1: its start is not a moment/);
  assert.match(damaged((p) => (p.until = "2026-12-25T00:00:00.000Z")), /ends before it starts/);
  assert.match(damaged((p) => delete p.until), /earlier one has no end/);
  assert.match(damaged((p) => (p.seen.closed = -1)), /closed trades is not a whole number/);
  assert.match(damaged((p) => (p.seen.trades = [["AAA"]])), /start of a trade is not a day/);
  assert.match(damaged((p) => (p.corrected = {})), /corrections is not a list/);
});

test("it is said in a few words", () => {
  const on = turnOn(START, RESULTS, SATURDAY);
  assert.equal(sinceOf(on), "On since Dec 26, 2026, first new day Dec 28, 2026");
  assert.equal(sinceOf(withShown(on, SATURDAY, answered(SEEN), MONDAY)), "Since Dec 26, 2026: 3 signals, 1 open, 1 closed");
  assert.equal(sinceOf(START), null);
  // A single result is no reason to show an average.
  assert.equal(saidOf({ since: SATURDAY, until: MONDAY, seen: SEEN }), "On from Dec 26, 2026 to Dec 28, 2026: 3 signals, 1 closed trade, 1 still open, too few cases to judge.");
  assert.match(saidOf({ since: SATURDAY, seen: { ...SEEN, closed: 31 } }), /31 closed trades, 1 still open, \+1\.23% average after costs\.$/);
});

// The rest needs the real prices, which are only on the machines that may have them.
const skip = existsSync(`${PACK_FOLDER}/prices.bin`) ? false : "the real prices are not on this machine";

test("real prices: followed day by day and in one go", { skip }, async () => {
  const pack = await readPack();
  const [from, last] = [560, 600];
  const after = pack.opens[from] + 3 * HOUR;
  let all = 0;
  for (const [n, { flow: f }] of EXAMPLES.entries()) {
    let before: Seen | undefined;
    for (let day = from; day <= last; day += 5) {
      const { seen } = run(f, packAfter(pack, day), { after });
      if (before) alike(before, run(f, packAfter(pack, day), { after, to: day - 4 }).seen, `flow ${n}, day ${day}`);
      before = seen;
    }
    alike(before, run(f, pack, { after, to: last + 1 }).seen, `flow ${n}`);
    all += before!.trades.length;
  }
  assert.ok(all > 30, String(all));
});
