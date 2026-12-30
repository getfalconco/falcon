// Run: pnpm --filter web test
// All companies and prices here are made up.
import assert from "node:assert/strict";
import { test } from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RULES } from "./engine";
import { entriesOf } from "./card/entries";
import { countAll, pageOf } from "./skipped/count";
import { emptyOverview, overviewOf, partsOf, type Overview } from "./overview";
import { packOf, sampleData } from "./workflows/fixtures/invented";
import { DAYS, HOUR, at, flow, small } from "./workflows/fixtures/small";
import type { Body, TradeBox } from "./workflows/model";
import type { Pack } from "./workflows/pack";
import type { RealPack } from "./workflows/pack-files";
import type { Time } from "./workflows/saved";
import { together, type Together } from "./workflows/together";

// Next compiles the components otherwise: here they look for React, and every style is called by its own name.
Object.assign(globalThis, { React });
require.extensions[".css"] = (module) => {
  module.exports = new Proxy({}, { get: (_, name) => (name === "__esModule" ? undefined : String(name)) });
};

const E: Body = { kind: "event", event: "impairment" };
const L: Body = { kind: "event", event: "late" };
const BUY: TradeBox = { kind: "action", do: "buy", size: 5, days: 30, lossLimit: null };
const NOW = "2026-12-28T12:00:00.000Z";
const iso = (moment: number) => new Date(moment).toISOString();
const time = (name: string, flow: Time["flow"], since: number, more: Partial<Time> = {}): Time => ({ workflow: name, name, deleted: false, version: 1, flow, since: iso(since), ...more });

function count(times: Time[], pack: Pack): Together {
  const work = together(times, pack);
  for (;;) {
    const { done, value } = work.next();
    if (done) return value;
  }
}
const viewOf = (times: Time[], pack: Pack, { corrected, now = NOW }: { corrected?: string; now?: string } = {}) => overviewOf({ times, pack, count: count(times, pack), corrected, now });

/** Prices with cents that show up nowhere else: the invented ones moved a little. */
const pack = packOf(sampleData());
/** Three workflows on 120 invented companies, one of them deleted. */
const sample = (): Time[] => [
  time("Impairment, short", flow({ e: E, a: { ...BUY, do: "short", days: 60 } }, "ea"), pack.opens[60] + HOUR, { version: 2 }),
  time("Late filing", flow({ e: L, a: BUY }, "ea"), pack.opens[80] + HOUR, { deleted: true, until: iso(pack.opens[200] + HOUR) }),
  time("Insider buying", flow({ e: { kind: "event", event: "insider", side: "bought" }, a: { ...BUY, days: 45, lossLimit: 12 } }, "ea"), pack.opens[90] + HOUR),
];

/** Both pages with the card, and every detail that the card can open. */
const render = async (portfolio: Overview) => {
  const [{ default: PortfolioOverview }, { default: EmptyPortfolio }, { default: SignalDetail }] = await Promise.all([import("./PortfolioOverview"), import("./EmptyPortfolio"), import("./SignalDetail")]);
  // Without a day there is no chart, and the page is the empty one.
  const chart = portfolio.days.length > 0;
  return {
    page: chart ? renderToStaticMarkup(createElement(PortfolioOverview, { portfolio, analyst: false })) : "",
    empty: renderToStaticMarkup(createElement(EmptyPortfolio, { portfolio })),
    details: entriesOf(portfolio).map(({ detail }) => renderToStaticMarkup(createElement(SignalDetail, { detail, onClose: () => {} }))),
  };
};
const textOf = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

test("positions: the largest first, each with its workflow, its reason, its days and its planned end", () => {
  const p = viewOf(sample(), pack);
  const profits = p.positions.map((x) => x.profit);
  assert.ok(profits.length > 5 && Math.max(...profits) > 0 && Math.min(...profits) < 0, profits.join());
  const parts = p.positions.map((x) => x.part);
  assert.deepEqual(parts, [...parts].sort((a, b) => b - a));
  for (const x of p.positions) {
    assert.ok(x.value > 0 && x.invested > 0 && x.day >= 1 && x.day <= x.days && (x.ends === null || x.ends > p.days.at(-1)!.date), JSON.stringify(x));
    assert.match(x.reason.text, /filed on \w+ \d+$/);
  }
  assert.deepEqual(new Set([...p.positions, ...p.closed].map((x) => x.by.name)), new Set(["Impairment, short", "Late filing", "Insider buying"]));
  assert.deepEqual(p.closed.find((x) => x.by.name === "Late filing")!.by, { id: "Late filing", name: "Late filing", version: 1, deleted: true });
  assert.deepEqual(p.closed.map((t) => t.closed), p.closed.map((t) => t.closed).sort().reverse());
  // The money adds up: what is in cash and in the market, and what every trade brought.
  assert.equal(parts.reduce((sum, n) => sum + n, p.cash), Math.round(p.value));
  assert.ok(Math.abs([...p.positions, ...p.closed].reduce((sum, t) => sum + t.profit!, 0) - (p.value - RULES.startCash)) < p.positions.length + p.closed.length);
  assert.deepEqual([p.days[0].value, p.days.at(-1)!.value], [RULES.startCash, p.value]);
});

test("days, planned end, an early end and a price that is missing, counted by hand", () => {
  const prices = { BBB: DAYS.map((_, d): [number, number] => (d < 9 ? [50, 50] : [50, 60])), CCC: DAYS.map((_, d): [number, number] => (d < 7 ? [20, 20] : [NaN, NaN])) };
  const market = small([["AAA", at(0, 8)], ["BBB", at(3, 8)], ["CCC", at(4, 8)]], { prices });
  const p = viewOf([time("one", flow({ e: E, a: { ...BUY, days: 20, profitTarget: 15 } }, "ea"), at(0, 1))], market);
  const by = Object.fromEntries(p.positions.map((x) => [x.ticker, x]));
  // In on Tuesday, June 2: ten sessions are listed, so Friday, June 12 is its ninth day. June 19 is a holiday.
  assert.deepEqual([by.AAA.opened, by.AAA.day, by.AAA.days, by.AAA.ends, by.AAA.early], ["2026-06-02", 9, 20, "2026-07-01", undefined]);
  // It reached its target at the last close, so the next open is its end.
  assert.deepEqual([by.BBB.ends, by.BBB.early], ["2026-06-15", "Reached its profit target of 15% on Jun 12, 2026"]);
  assert.deepEqual([by.CCC.staleSince, by.AAA.staleSince], ["2026-06-09", undefined]);
});

test("no price and no number of shares is sent to the browser", async () => {
  const ended = pack.tickers.map(() => null);
  // One company was bought up at a price that nobody may see here.
  const first = count(sample(), pack).placed.find((p) => p.position.closed !== null && p.position.closed - p.position.opened > 10)!.position;
  const market: Pack = { ...pack, ended: ended.with(first.company, { day: first.opened + 3, why: "cash", value: 77.31 } as never) };
  {
    const times = sample();
    const counted = count(times, market);
    const p = viewOf(times, market, { corrected: "The data was corrected." });
    assert.ok(p.closed.some((t) => /^It was bought for cash, last traded on /.test(t.note)));
    const { page, empty, details } = await render(p);
    const shown = page + empty + details.join("");
    assert.equal(details.length, p.positions.length + 2 * p.closed.length + p.coming.signals.length);
    const sent = JSON.stringify(p) + shown;
    // Without the drawings and the percentages, which have two digits as well.
    const plain = JSON.stringify(p) + shown.replace(/ (d|style|y1|y2)="[^"]*"|[\d.]+%/g, "");
    assert.doesNotMatch(sent, /"(price|close|closes|open|shares|quantity|entry|last|prices|previousClose|bought)":/);
    assert.doesNotMatch(sent, /77\.31|a share/);
    // The numbers themselves, of every stock that was traded: as they are anywhere, and to the cent outside the drawings.
    const numbersIn = (text: string) => new Set((text.replace(/(\d),(?=\d{3}\b)/g, "$1").match(/\d+\.\d+/g) ?? []).map(Number));
    const [all, outside] = [numbersIn(sent), numbersIn(plain)];
    const values = new Set([...p.days.map((d) => d.value), Math.abs(p.lastDay)]);
    assert.ok(counted.placed.length > 20);
    for (const { position: t } of counted.placed) {
      for (let row = market.start[t.company]; row < market.start[t.company] + market.length[t.company]; row++)
        for (const price of [market.open[row], market.close[row]]) {
          // Those of the sample are to the cent, so one that ends in a whole tenth could be a share in percent.
          const n = Number(price.toFixed(2));
          if (Number.isFinite(n) && !Number.isInteger(Math.round(n * 100) / 10)) assert.ok(!outside.has(n) || values.has(n), `${market.tickers[t.company]} ${n}`);
        }
      for (const n of [t.entry, t.last]) if (Math.round(n * 1e4) % 100 !== 0) assert.ok(!all.has(n), `${n}`);
    }
    // Every field that is sent, by name: a new one has to be thought about here.
    const fields = (list: object[]) => [...new Set(list.flatMap((x) => Object.keys(x)))].sort();
    const of = ["by", "id", "name", "reason", "short", "ticker"];
    assert.deepEqual(fields(p.positions).filter((k) => !["early", "results", "staleSince"].includes(k)), [...of, "day", "days", "ends", "invested", "opened", "part", "profit", "share", "value"].sort());
    assert.deepEqual(fields(p.closed), [...of, "closed", "costs", "invested", "note", "opened", "profit", "share"].sort());
    assert.deepEqual(fields([p]), ["cash", "closed", "closedCount", "coming", "corrected", "days", "lastDay", "notes", "positions", "said", "today", "value", "waiting"]);
    assert.deepEqual([fields([p.coming]), fields(p.coming.signals)], [["day", "signals"], p.coming.signals.length ? of : []]);
    // What is said in words has whole dollars, of positions that are on the page.
    assert.deepEqual([fields(p.said.flat()), fields(Object.values(p.notes).flat())].map((x) => x.join(" ")), ["text tone", "date text"]);
    assert.doesNotMatch(JSON.stringify(p.said), /\d\.\d/);
    // Dollars of one stock are whole, so that no price can be worked out from two of them.
    for (const t of [...p.positions, ...p.closed]) for (const n of [t.invested, t.profit ?? 0, ...("part" in t ? [t.value, t.part] : [t.costs])]) assert.ok(Number.isInteger(n));
    assert.ok(Number.isInteger(p.cash));
  }
});

test("the page: a link to each company and each filing, the workflow beside it, and nothing is chosen at the start", async () => {
  const market = small([["AAA", at(0, 8)], ["BBB", at(1, 8), "late"], ["CCC", at(9, 8)]]);
  const p = viewOf([time("Write-downs", flow({ e: E, a: BUY }, "ea"), at(0, 1)), time("Late ones", flow({ e: L, a: { ...BUY, do: "short", days: 3 } }, "ea"), at(0, 2))], market);
  const { page, details } = await render(p);
  assert.match(page, /<h1>Portfolio<\/h1>/);
  // A click on a row opens the rest.
  const detail = details.find((d) => textOf(d).includes("Bought on Jun 2"))!;
  assert.match(detail, /href="\/company\/AAA"/);
  assert.match(detail, /href="https:\/\/www\.sec\.gov\/Archives\/AAA" target="_blank" rel="noopener noreferrer"/);
  assert.match(textOf(detail), /Bought on Jun 2, 2026 Reason Impairment filed on June 1\. Workflow Write-downs, version 1 Amount \$\d,\d{3} Value now \$\d,\d{3} Profit after costs -\$\d+, -\d\.\d% Time in trade 9 of 30 days Planned end At the open on Jul 16, 2026/);
  assert.match(page, /aria-label="Jun 2 Bought AAA, still open"/);
  assert.match(page, /aria-label="Jun 3 Shorted BBB, closed"/);
  assert.doesNotMatch(page, /<li data-on|class="pointer"|class="here"/);
  // What already waits for the next open is the newest of the transactions, and has no check mark.
  const text = textOf(page);
  assert.match(text, /Buy Write-downs (\w+ at the open|At the next open) CCC CCC (Close short|Buy)/);
  for (const words of [/Bought on Jun 2/, /Shorted on Jun 3/, /Bought back on Jun 8/, /To be bought at the open on Jun 15, 2026, if there is room/]) assert.equal(details.filter((d) => words.test(textOf(d))).length, 1, String(words));
});

test("results and officers' sales: on the chart while held, and always as expected", async () => {
  const officer = { role: "CFO", side: "sold", value: 522_960, planned: false } as const;
  const market = small([["AAA", at(0, 8)], ["AAA", at(3, 13.5), "insider"], ["AAA", at(5, 13.5), "insider"], ["AAA", at(6, 8), "earnings"], ["BBB", at(1, 8)], ["BBB", at(6, 8), "earnings"], ["CCC", at(6, 8), "earnings"]]);
  market.names = ["ALPHA GROUP INC", "BETA CORP /DE/", "CCC"];
  market.recorded = market.recorded.map((e) => (e.type === "insider" ? { ...e, about: { ...officer, planned: e.at === at(5, 13.5) } } : e));
  const sessions = market.sessions!;
  market.announced = [{ company: 0, day: sessions.indexOf("2026-06-22"), at: 0 }, { company: 1, day: sessions.indexOf("2026-07-02"), at: 0 }, { company: 2, day: sessions.indexOf("2026-06-22"), at: 0 }];
  const on = (now: string) => viewOf([time("one", flow({ e: E, a: { ...BUY, days: 20 } }, "ea"), at(0, 1))], market, { now });
  const p = on("2026-06-13T12:00:00.000Z");
  // As the other pages count it: a day that is over in New York is no longer expected, also when its prices have not come.
  assert.deepEqual(on("2026-06-23T12:00:00.000Z").positions.map((x) => x.results), [undefined, "2026-07-02"]);
  assert.deepEqual(p.positions.map((x) => [x.ticker, x.name, x.results, x.ends]), [["AAA", "Alpha Group", "2026-06-22", "2026-07-01"], ["BBB", "Beta", "2026-07-02", "2026-07-02"]]);
  // Not CCC, which was not held, and not the sale the filing calls planned.
  assert.deepEqual(p.notes.All, [{ date: "2026-06-04", text: "Alpha CFO sale filed" }, { date: "2026-06-09", text: "Alpha results" }]);
  const { page, details } = await render(p);
  assert.match(textOf(details.join("")), /Next results Expected around Jun 22, 2026/);
  assert.match(page, /<li style="left:\d[^"]*;height:\d[^"]*"><i>Jun 4<\/i><span>Alpha CFO sale filed<\/span><\/li>/);
});

test("a signal on a stock that another workflow has says whose it is", async () => {
  const market = small([["AAA", at(0, 8)], ["AAA", at(1, 8), "late"]]);
  const times = [time("Write-downs", flow({ e: E, a: BUY }, "ea"), at(0, 1)), time("Late ones", flow({ e: L, a: { ...BUY, do: "short" } }, "ea"), at(0, 2))];
  const { rows } = pageOf(await countAll("me", times, market as RealPack), market, {}, false);
  assert.deepEqual(rows.map((r) => [r.ticker, r.by, r.day, r.text]), [["AAA", "Late ones", DAYS[1], "Already long this stock: Write-downs opened it"]]);
});

test("before any workflow is on: all the money, and nothing else", async () => {
  const p = emptyOverview(NOW);
  assert.deepEqual([p.value, p.cash, p.days, p.positions, p.closed, p.waiting], [100_000, 100_000, [], [], [], false]);
  const { empty } = await render(p);
  const text = textOf(empty);
  assert.match(text, /Portfolio \$100,000 \.00 No trade yet Holdings/);
  assert.equal(empty.match(/href="[^"]*"/g), null);
  assert.doesNotMatch(text, /[—–·]/);
});

test("the first days: a workflow waits, and there is no invented trade", async () => {
  const market = small([]);
  const p = viewOf([time("Write-downs", flow({ e: E, a: BUY }, "ea"), at(9, 7)), time("Old", flow({ e: L, a: BUY }, "ea"), at(9, 7), { until: iso(at(9, 9)) })], market);
  assert.deepEqual([p.value, p.positions, p.closedCount, p.waiting], [100_000, [], 0, true]);
  const text = textOf((await render(p)).empty);
  assert.match(text, /No trade yet , waiting for a new event /);
  assert.doesNotMatch(text, /Turn on a workflow|[—–·]/);
});

test("a short is the money put aside for it with its gain or loss, and the parts and the cash are the value", () => {
  type P = Together["placed"][number]["position"];
  const position = (side: 1 | -1, shares: number, entry: number, last: number, more: Partial<P> = {}) => ({ side, shares, entry, last, closed: null, ...more }) as P;
  const parts = (cash: number, ...open: P[]) => {
    const got = partsOf({ cash, placed: open.map((position) => ({ position })) as Together["placed"] });
    // The value of the portfolio: the cash, with what is held, without what has to be bought back.
    const value = open.reduce((sum, p) => sum + (p.closed === null ? p.side * p.shares * p.last : 0), cash);
    const each = open.filter((p) => p.closed === null).map((p) => got.get(p)!);
    const rest = value - each.reduce((sum, n) => sum + n, 0);
    assert.ok(rest > -1e-6, `${rest}`);
    return [...each, rest].map((n) => Math.round(n * 100) / 100);
  };
  // 100,000, of it 10,000 in a stock, and 5,000 shorted: it brought in 5,000 more.
  assert.deepEqual(parts(95_000, position(1, 100, 100, 110), position(-1, 50, 100, 90)), [11_000, 5_500, 85_000]);
  assert.deepEqual(parts(95_000, position(-1, 50, 100, 120)), [4_000, 85_000]);
  // It lost more than was put aside for it.
  assert.deepEqual(parts(105_000, position(-1, 50, 100, 210)), [-500, 95_000]);
  // Only 3,000 is there for shorts of 6,000: each has half.
  assert.deepEqual(parts(9_000, position(-1, 20, 100, 100), position(-1, 40, 100, 100)), [1_000, 2_000, 0]);
  // One that ended is no part of it any more.
  assert.deepEqual(parts(100_300, position(-1, 50, 100, 90, { closed: 4 })), [100_300]);
});
