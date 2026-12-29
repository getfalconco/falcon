// Run: pnpm --filter web test
// All workflows of a user in one portfolio: who gets a stock, what stays when one is turned off, changed or deleted, and that it comes out as the engine has it.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { RULES, simulate } from "../engine";
import { openAt } from "../market";
import type { Signal } from "../portfolio";
import { evaluate } from "./evidence";
import { EXAMPLES } from "./examples";
import { EXAMPLES as INVENTED } from "./fixtures/examples";
import { EVENT_TYPES_UNDER_TEST, body } from "./fixtures/bodies";
import { packAfter } from "./fixtures/cut";
import { packOf, sampleData } from "./fixtures/invented";
import { DAYS, HOUR, at, flow, small } from "./fixtures/small";
import { correctionOf } from "./follow";
import { isTrade, type Body, type Flow, type TradeBox } from "./model";
import type { Happening, Pack } from "./pack";
import { PACK_FOLDER, readPack, type RealPack } from "./pack-files";
import { reasonOf } from "./reasons";
import { inLine } from "./run/answer";
import { rateOf, together, type On, type Together } from "./together";
import { countRates, countTogether } from "./together-count";
import { corrected } from "./words";

const E: Body = { kind: "event", event: "impairment" };
const L: Body = { kind: "event", event: "late" };
const BUY: TradeBox = { kind: "action", do: "buy", size: 5, days: 3, lossLimit: null };
const SHORT: TradeBox = { ...BUY, do: "short" };
const iso = (moment: number) => new Date(moment).toISOString();
const on = (flow: Flow, since: number, until?: number): On => ({ flow, since: iso(since), ...(until !== undefined && { until: iso(until) }) });
const buys = (more: Partial<TradeBox> = {}, event = E) => flow({ e: event, a: { ...BUY, ...more } }, "ea");
const shorts = (more: Partial<TradeBox> = {}, event = E) => flow({ e: event, a: { ...SHORT, ...more } }, "ea");

function count(times: On[], pack: Pack, shown?: string): Together {
  const work = together(times, pack, shown);
  for (;;) {
    const { done, value } = work.next();
    if (done) return value;
  }
}
/** Which time it was, the stock, the way, and the days it was opened and closed on. */
const trades = (r: Together, pack: Pack) => r.placed.map(({ time, position: p }) => [time, pack.tickers[p.company], p.side === 1 ? "long" : "short", p.opened, p.closed]);
const skips = (r: Together, pack: Pack) => r.skipped.map((s) => [s.time, pack.tickers[s.event.company], s.day, s.note, s.holder]);
const close = (a: number, b: number, what = "") => assert.ok(Math.abs(a - b) < 1e-6, `${what} ${a} is not ${b}`);

/* Who gets a stock */

test("the first one gets the stock, and the page can tell which one that was", () => {
  // The first waits for late filings, the second for impairments. The second one's event comes a day earlier.
  const pack = small([["AAA", at(0, 8)], ["AAA", at(1, 8), "late"], ["BBB", at(2, 8), "late"]]);
  const r = count([on(buys({}, L), at(0, 1)), on(buys(), at(0, 2))], pack);
  assert.deepEqual(trades(r, pack), [[1, "AAA", "long", 1, 4], [0, "BBB", "long", 3, 6]]);
  assert.deepEqual(skips(r, pack), [[0, "AAA", 2, "Already long this stock", 1]]);
  assert.equal(r.skippedCount, 1);
});

test("at the same open the one that was turned on first gets it, whichever event came first", () => {
  const pack = small([["AAA", at(0, 8)], ["AAA", at(0, 9), "late"], ["BBB", at(0, 10)]]);
  const [late, impaired] = [buys({ days: 2 }, L), buys()];
  assert.deepEqual(trades(count([on(late, at(0, 1)), on(impaired, at(0, 2))], pack), pack).filter((t) => t[1] === "AAA"), [[0, "AAA", "long", 1, 3]]);
  assert.deepEqual(trades(count([on(impaired, at(0, 1)), on(late, at(0, 2))], pack), pack).filter((t) => t[1] === "AAA"), [[0, "AAA", "long", 1, 4]]);
  // The other one is told so, and the stock nobody else wants is not affected.
  const r = count([on(late, at(0, 1)), on(impaired, at(0, 2))], pack);
  assert.deepEqual(skips(r, pack), [[1, "AAA", 1, "Already long this stock", 0]]);
  assert.deepEqual(trades(r, pack).at(-1), [1, "BBB", "long", 1, 4]);
});

test("when the first one cannot trade at that open, the next one may", () => {
  // A share costs more than the first one may spend.
  const pack = small([["AAA", at(0, 8), "late"], ["AAA", at(0, 9)]], { prices: { AAA: DAYS.map((): [number, number] => [2000, 2000]) } });
  const r = count([on(buys({ size: 1 }, L), at(0, 1)), on(shorts(), at(0, 2))], pack);
  assert.deepEqual(skips(r, pack), [[0, "AAA", 1, "One share costs more than 1% of the portfolio", undefined]]);
  assert.deepEqual(trades(r, pack), [[1, "AAA", "short", 1, 4]]);
});

test("the opposite view of another workflow closes nothing; its own does, as on the Workflows page", () => {
  const pack = small([["AAA", at(0, 8)], ["AAA", at(1, 8), "late"], ["AAA", at(3, 8), "late"]]);
  const r = count([on(buys(), at(0, 1)), on(shorts({}, L), at(0, 2))], pack);
  // Long until its planned end on day 4. At that open it is gone, so the second signal of the other one gets the stock.
  assert.deepEqual(trades(r, pack), [[0, "AAA", "long", 1, 4], [1, "AAA", "short", 4, 7]]);
  assert.deepEqual(skips(r, pack), [[1, "AAA", 2, "Already long this stock", 0]]);
  assert.equal(r.placed[0].position.note, "Its horizon of 3 trading days ended");
  // One workflow that changes its mind.
  const both = flow({ e: E, a: BUY, l: L, s: SHORT }, "ea", "ls");
  assert.deepEqual(trades(count([on(both, at(0, 1))], pack), pack).slice(0, 2), [[0, "AAA", "long", 1, 2], [0, "AAA", "short", 2, 5]]);
  assert.equal(count([on(both, at(0, 1))], pack).placed[0].position.note, "The view on this stock changed");
});

test("a close box ends only what its own workflow opened", () => {
  const closing = flow({ l: L, x: { kind: "action", do: "close" }, e: E, a: { ...BUY, days: 8 } }, "lx", "ea");
  const pack = small([["AAA", at(0, 8)], ["AAA", at(1, 8), "late"]]);
  assert.deepEqual(trades(count([on(buys({ days: 8 }), at(0, 1)), on(closing, at(0, 2))], pack), pack), [[0, "AAA", "long", 1, 9]]);
  assert.deepEqual(trades(count([on(closing, at(0, 1)), on(buys({ days: 8 }), at(0, 2))], pack), pack), [[0, "AAA", "long", 1, 2]]);
});

test("two workflows together never hold more than 20 positions, and share one sum of money", () => {
  const more = Array.from({ length: 25 }, (_, i) => `X${String(i).padStart(2, "0")}`);
  const events = more.map((t, i): [string, number, "late" | "impairment"] => [t, at(0, 8) + i * 60_000, i % 2 ? "late" : "impairment"]);
  const pack = small(events, { more });
  const r = count([on(buys({ size: 2, days: 9 }), at(0, 1)), on(buys({ size: 1, days: 9 }, L), at(0, 2))], pack);
  assert.equal(r.placed.length, 20);
  assert.deepEqual(new Set(r.skipped.map((s) => s.note)), new Set(["No room: 20 positions are already open"]));
  assert.equal(r.skippedCount, 5);
  // In the order of the events, and each with the size of its own box.
  assert.deepEqual(r.placed.map((p) => p.time), more.slice(0, 20).map((_, i) => i % 2));
  assert.deepEqual([r.placed[0].position.invested, r.placed[1].position.invested], [2000, 990]);
  close(r.cash + r.longs - r.shorts, r.values.at(-1)!);
});

/* Turned off, on again, changed, deleted */

test("off and on: nothing new in between, and what was open runs to its planned end", () => {
  const pack = small([["AAA", at(0, 8)], ["BBB", at(2, 8)], ["AAA", at(3, 8)], ["CCC", at(5, 8)]]);
  const f = buys({ days: 5 });
  // Off during day 2, on again during day 3.
  const r = count([on(f, at(0, 1), at(2, 1)), on(f, at(3, 1))], pack);
  assert.deepEqual(trades(r, pack), [[0, "AAA", "long", 1, 6], [1, "CCC", "long", 6, null]]);
  // The trade of the first time on is still there, so the second one cannot open it once more.
  assert.deepEqual(skips(r, pack), [[1, "AAA", 4, "Already long this stock", 0]]);
});

test("changed: the new version counts from then on, and the old trades stay as they were", () => {
  const pack = small([["AAA", at(0, 8)], ["BBB", at(2, 8)], ["CCC", at(3, 8)]]);
  const first = on(buys({ days: 6 }), at(0, 1), at(2, 1));
  const r = count([first, on(shorts({ days: 2 }), at(2, 1))], pack);
  assert.deepEqual(trades(r, pack), [[0, "AAA", "long", 1, 7], [1, "BBB", "short", 3, 5], [1, "CCC", "short", 4, 6]]);
  assert.deepEqual(count([first], pack).placed[0].position.profit, r.placed[0].position.profit);
});

test("a version that is off still closes its own positions with its close box, and nobody else's", () => {
  const f = flow({ e: E, a: { ...BUY, days: 8 }, l: L, x: { kind: "action", do: "close" } }, "ea", "lx");
  const pack = small([["AAA", at(0, 8)], ["BBB", at(2, 8)], ["AAA", at(4, 8), "late"], ["BBB", at(5, 8), "late"]]);
  const r = count([on(f, at(0, 1), at(2, 1)), on(buys({ days: 6 }), at(2, 1))], pack);
  assert.deepEqual(trades(r, pack), [[0, "AAA", "long", 1, 5], [1, "BBB", "long", 3, 9]]);
});

/* The edges of the data */

test("it starts before the first day of the data, or after the last one", () => {
  const pack = small([["AAA", at(0, 8)], ["BBB", at(9, 8)]]);
  const early = count([on(buys(), Date.parse("2024-01-02T12:00:00Z"))], pack);
  assert.deepEqual([early.from, early.end, early.values.length, trades(early, pack)], [0, 10, 11, [[0, "AAA", "long", 1, 4]]]);
  assert.deepEqual(early.coming.map((c) => pack.tickers[c.event.company]), ["BBB"]);
  // Turned on in the evening of the last day: no day yet, all the money, and what is known by then already waits.
  const late = count([on(buys(), at(9, 7))], pack);
  assert.deepEqual([late.from, late.end, late.values, late.placed, late.seen], [10, 10, [RULES.startCash], [], undefined]);
  assert.equal(late.coming.length, 1);
  const later = count([on(buys(), at(9, 7) + 90 * 24 * HOUR)], pack);
  assert.deepEqual([later.values, later.coming], [[RULES.startCash], []]);
  assert.equal(later.cash, RULES.startCash);
});

test("a workflow that is off and has all its data does not hold the others back", () => {
  const pack: Pack = { ...small([["AAA", at(0, 8)], ["BBB", at(5, 8), "late"]]), periods: { impairment: { from: DAYS[0], through: DAYS[4] } } };
  const late = on(buys({}, L), at(1, 1));
  assert.equal(count([on(buys(), at(0, 1)), late], pack).end, 5, "one that is on waits for its data");
  const r = count([on(buys(), at(0, 1), at(3, 1)), late], pack);
  assert.deepEqual([r.end, trades(r, pack)], [10, [[0, "AAA", "long", 1, 4], [1, "BBB", "long", 6, 9]]]);
});

test("a company that leaves the market: out at what was paid, or not known", () => {
  const prices = { AAA: DAYS.map((_, d): [number, number] => (d < 4 ? [100, 100] : [NaN, NaN])) };
  const go = (value: number | null) => count([on(buys({ days: 8 }), at(0, 1))], small([["AAA", at(0, 8)]], { prices, ended: { AAA: { day: 3, why: value === null ? "bankrupt" : "cash", value } } }));
  const [bought, bankrupt] = [go(125), go(null)];
  const { position } = bought.placed[0];
  assert.deepEqual([position.closed, position.lost, position.last], [4, false, 125]);
  // 50 shares at 100 with half a percent to buy them, and nothing to pay at the end.
  close(position.profit, 50 * 25 - 25);
  assert.deepEqual([bankrupt.placed[0].position.lost, bankrupt.seen!.trades[0][3], bankrupt.seen!.closed], [true, null, 0]);
});

/* What was shown */

test("a corrected price says what a trade was and what it is", () => {
  const events: [string, number][] = [["AAA", at(0, 8)], ["BBB", at(5, 8)]];
  const times = [on(buys(), at(0, 1)), on(buys({}, L), at(0, 2))];
  const was = count(times, packAfter(small(events), 4)).seen!;
  assert.deepEqual([was.through, was.closed], [DAYS[4], 1]);
  // Later data, the same prices: the days up to then are as they were.
  assert.equal(correctionOf(was, count(times, small(events), was.through).then!, iso(at(9, 9))), null);
  // Its close was at 110 all along.
  const fixed = small(events, { prices: { AAA: DAYS.map((_, d): [number, number] => (d < 4 ? [100, 100] : [110, 110])) } });
  const correction = correctionOf(was, count(times, fixed, was.through).then!, iso(at(9, 9)))!;
  assert.match(corrected(correction), /AAA opened on Jun 2, 2026: -1\.00%, now \+8\.95%\.$/);
});

test("however often one looks, the days that were there stay the same", () => {
  const pack = packOf(sampleData());
  const times = INVENTED.slice(0, 3).map(({ flow }, i) => on(flow, pack.opens[60 + 10 * i] + HOUR, i === 1 ? pack.opens[130] + HOUR : undefined));
  const all = count(times, pack);
  assert.ok(all.placed.length > 20, `${all.placed.length}`);
  for (const day of [75, 100, 131, 140, 170]) {
    const then = count(times, packAfter(pack, day));
    // A split that comes later only rounds the prices before it in another way.
    assert.equal(correctionOf(then.seen!, count(times, pack, pack.days[day]).then!, iso(0)), null, pack.days[day]);
    for (const [i, value] of then.values.entries()) assert.ok(Math.abs(value - all.values[i]) < 0.01, `${day} ${i}`);
  }
});

/* The same as elsewhere */

test("the engine of the Portfolio page makes the same of the same trades", () => {
  const data = sampleData();
  const pack = packOf(data);
  const flows = [flow({ e: E, a: { ...SHORT, days: 30, lossLimit: 10 } }, "ea"), flow({ l: L, a: { ...BUY, days: 20 } }, "la"), flow({ e: { kind: "event", event: "insider", side: "bought" }, a: { ...BUY, days: 15, profitTarget: 8 } }, "ea")];
  const r = count(flows.map((f, i) => on(f, pack.opens[20 + 5 * i] + HOUR)), pack);
  assert.ok(new Set(r.placed.map((p) => p.time)).size === 3 && r.placed.length > 30, `${r.placed.length}`);
  // Each trade as a signal just before its open, in the order they were made in, with the days it was held in the end.
  const signals = r.placed.map(({ position: p }, i): Signal => ({
    ...{ id: String(i), ticker: pack.tickers[p.company], company: "", direction: p.side === 1 ? "long" : "short", reason: "" },
    ...{ horizonDays: p.closed === null ? p.box.days : p.closed - p.opened, lockedAt: iso(openAt(data.days[p.opened]) - (r.placed.length - i) * 1000) },
  }));
  const engine = simulate({ signals, stocks: data.stocks, days: data.days, rules: RULES });
  assert.deepEqual(engine.trades.filter((t) => t.action === "Skipped"), []);
  close(engine.value, r.values.at(-1)!, "the value");
  close(engine.maxDrawdown, r.maxDrawdown);
  for (const [i, h] of engine.holdings.entries()) {
    const { position: p } = r.placed[Number(h.signal.id)];
    assert.deepEqual([h.opened, h.closed], [data.days[p.opened], p.closed === null ? undefined : data.days[p.closed]], `trade ${i}`);
    close(h.invested, p.invested);
    close(h.profits.at(-1)!, p.profit, h.signal.ticker);
  }
  // Every dollar comes from a trade.
  close(r.placed.reduce((sum, p) => sum + p.position.profit, 0), r.values.at(-1)! - RULES.startCash);
});

const same = (f: Flow, pack: Pack, since: number, until?: number) => {
  const r = count([on(f, since, until)], pack);
  const { run, positions } = evaluate(f, pack, undefined, { after: since, ...(until !== undefined && { until }) });
  assert.deepEqual(r.placed.map((p) => p.position), positions);
  close(r.values.at(-1)! / RULES.startCash - 1, run.portfolioReturn);
  assert.equal(r.maxDrawdown, run.maxDrawdown);
  assert.equal(r.skippedCount, run.reasons.reduce((sum, x) => sum + x.count, 0));
  return positions.length;
};

test("one workflow alone does here what its own page says", () => {
  const pack = packOf(sampleData());
  let made = 0;
  for (const { flow: f } of INVENTED) made += same(f, pack, pack.opens[40] + HOUR, pack.opens[150] + HOUR) + same(f, pack, pack.opens[40] + HOUR);
  assert.ok(made > 50);
});

test("how often it trades is counted on the last year, and never where there is no trade box", () => {
  const rate = (f: Flow, pack: Pack) => {
    const work = rateOf(f, pack);
    for (let step = work.next(); ; step = work.next()) if (step.done) return step.value;
  };
  const pack = packOf(sampleData());
  const { trades, months } = rate(INVENTED[0].flow, pack)!;
  assert.ok(trades > 5 && months > 11 && months <= 12, `${trades} in ${months}`);
  assert.equal(rate(flow({ e: E, n: { kind: "action", do: "notify" } }, "en"), pack), null);
  assert.equal(rate(buys(), small([["AAA", at(0, 8)]])), null, "ten days say nothing");
});

/* Reasons */

test("the reason of a trade is its event, with the day in New York and the filing", () => {
  // The evening of June 1 there is already June 2 in UTC.
  const pack = small([["AAA", at(0, 11.5)], ["BBB", at(1, 8), "late"]]);
  const r = count([on(buys(), at(0, 1)), on(buys({}, L), at(0, 1))], pack);
  assert.deepEqual(r.placed.map((p) => reasonOf(pack, p.event as Happening)), [
    { text: "Impairment filed on June 1", url: "https://www.sec.gov/Archives/AAA" },
    { text: "Notice of a late report filed on June 2", url: "https://www.sec.gov/Archives/BBB" },
  ]);
  const elsewhere: Pack = { ...pack, filing: (n) => ({ ...pack.filing(n), url: "https://example.com/" }) };
  assert.deepEqual(reasonOf(elsewhere, r.placed[0].event as Happening), { text: "Impairment filed on June 1" });
});

test("every kind of event has a sentence, and what is no filing has no link of its own", () => {
  const pack = packOf(sampleData());
  const said = new Map<string, string>();
  for (const event of EVENT_TYPES_UNDER_TEST) {
    const r = count([on(flow({ e: body(event), a: BUY }, "ea"), pack.opens[30] + HOUR)], pack);
    const h = [...r.placed, ...r.skipped][0];
    if (h) said.set(event, reasonOf(pack, h.event as Happening).text);
  }
  assert.ok(said.size > 10, [...said].join());
  for (const [event, text] of said) assert.doesNotMatch(text, /undefined|NaN|Invalid|[—–·]/, `${event}: ${text}`);
  assert.match(said.get("jump")!, /^Price (fell|rose) [\d.]+% on \w+ \d+$/);
  assert.match(said.get("month")!, /^First trading day of \w+$/);
  assert.match(said.get("upcoming")!, /^Results expected on \w+ \d+$/);
});

/* On the server */

test("the count waits for its turn, is kept, and gives up in time", async () => {
  const pack = { ...packOf(sampleData()), built: "together" } as RealPack;
  const times = [on(INVENTED[0].flow, pack.opens[40] + HOUR)];
  let free = () => {};
  const busy = [1, 2].map(() => inLine("p1", () => new Promise<void>((resolve) => { const before = free; free = () => { before(); resolve(); }; })));
  const waiting = countTogether("p1", times, pack);
  let done = false;
  void waiting.then(() => (done = true));
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.equal(done, false);
  const other = [on(INVENTED[1].flow, pack.opens[41] + HOUR)];
  await assert.rejects(countTogether("p1", other, pack, undefined, 0), /too long/);
  assert.deepEqual(await countRates("p1", [INVENTED[2].flow], pack, 0), [undefined], "not known in time");
  free();
  await Promise.all(busy);
  assert.equal(await waiting, await countTogether("p2", times, pack), "the same answer for the same question");
  assert.ok((await countTogether("p1", other, pack)).values.length > 1, "and it is tried again");
  assert.ok((await countRates("p1", [INVENTED[2].flow], pack))[0] !== undefined);
});

test("real prices: together and alone, and well within a second", { skip: existsSync(PACK_FOLDER) ? false : "the real prices are not on this machine" }, async () => {
  const pack = await readPack();
  const D = pack.days.length;
  for (const { flow: f } of EXAMPLES) same(f, pack, pack.opens[D - 150] + HOUR, pack.opens[D - 50] + HOUR);
  const times = EXAMPLES.map(({ flow: f }, i) => on(f, pack.opens[D - 120 + 10 * i] + HOUR));
  count(times, pack);
  const began = performance.now();
  const r = count(times, pack);
  assert.ok(performance.now() - began < 1_000, "slower than a second");
  assert.ok(r.placed.length > 0 && r.placed.every((p) => isTrade(p.position.box) && p.position.opened > D - 120));
  close(r.placed.reduce((sum, p) => sum + p.position.profit, 0), r.values.at(-1)! - RULES.startCash);
  for (const { event } of r.placed) assert.match(reasonOf(pack, event as Happening).url ?? "", /^https:\/\/www\.sec\.gov\/Archives\/edgar\/data\/\d+\/\d+\/[\d-]+-index\.htm$/);
});
