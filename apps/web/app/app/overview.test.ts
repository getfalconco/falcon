// Run: pnpm --filter web test
// All companies and prices here are made up.
import assert from "node:assert/strict";
import { test } from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RULES } from "./engine";
import { countAll, pageOf } from "./skipped/count";
import { emptyOverview, overviewOf, rateIn, type Overview } from "./overview";
import { packOf, sampleData } from "./workflows/fixtures/invented";
import { DAYS, HOUR, at, flow, small } from "./workflows/fixtures/small";
import type { Body, TradeBox } from "./workflows/model";
import type { Pack } from "./workflows/pack";
import type { RealPack } from "./workflows/pack-files";
import type { Time } from "./workflows/saved";
import { together, type Rate, type Together } from "./workflows/together";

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
const viewOf = (times: Time[], pack: Pack, { owner = false, corrected = [], rate = { trades: 36, months: 12 }, now = NOW }: { owner?: boolean; corrected?: string[]; rate?: Rate; now?: string } = {}) =>
  overviewOf({ times, pack, count: count(times, pack), rates: new Map(times.map((t) => [t, rate])), corrected, owner, now });

/** Prices with cents that show up nowhere else: the invented ones moved a little. */
const pack = packOf(sampleData());
/** Three workflows on 120 invented companies, one of them deleted. */
const sample = (): Time[] => [
  time("Impairment, short", flow({ e: E, a: { ...BUY, do: "short", days: 60 } }, "ea"), pack.opens[60] + HOUR, { version: 2 }),
  time("Late filing", flow({ e: L, a: BUY }, "ea"), pack.opens[80] + HOUR, { deleted: true, until: iso(pack.opens[200] + HOUR) }),
  time("Insider buying", flow({ e: { kind: "event", event: "insider", side: "bought" }, a: { ...BUY, days: 45, lossLimit: 12 } }, "ea"), pack.opens[90] + HOUR),
];

const render = async (portfolio: Overview) => {
  const [{ default: PortfolioOverview }, { default: EmptyPortfolio }, { default: TradeLog, logOf }] = await Promise.all([import("./PortfolioOverview"), import("./EmptyPortfolio"), import("./TradeLog")]);
  // Without a day there is no chart, and the page is the empty one.
  const chart = portfolio.days.length > 0;
  return {
    page: chart ? renderToStaticMarkup(createElement(PortfolioOverview, { portfolio, analyst: false })) : "",
    empty: renderToStaticMarkup(createElement(EmptyPortfolio, { portfolio })),
    log: renderToStaticMarkup(createElement(TradeLog, { log: logOf(portfolio) })),
    logged: logOf(portfolio),
  };
};
const textOf = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

test("positions: what comes next first, each with its workflow, its reason, its days and its planned end", () => {
  const p = viewOf(sample(), pack);
  const profits = p.positions.map((x) => x.profit);
  assert.ok(profits.length > 5 && Math.max(...profits) > 0 && Math.min(...profits) < 0, profits.join());
  const next = p.positions.map((x) => [x.ends ?? "9999", x.results ?? "9999"].sort()[0]);
  assert.deepEqual(next, [...next].sort());
  for (const x of p.positions) {
    assert.ok(x.value > 0 && x.invested > 0 && x.day >= 1 && x.day <= x.days && (x.ends === null || x.ends > p.days.at(-1)!.date), JSON.stringify(x));
    assert.match(x.reason.text, /filed on \w+ \d+$/);
  }
  assert.deepEqual(new Set([...p.positions, ...p.closed].map((x) => x.by.name)), new Set(["Impairment, short", "Late filing", "Insider buying"]));
  assert.deepEqual(p.closed.find((x) => x.by.name === "Late filing")!.by, { id: "Late filing", name: "Late filing", version: 1, deleted: true });
  assert.deepEqual(p.closed.map((t) => t.closed), p.closed.map((t) => t.closed).sort().reverse());
  // The money adds up: what is in cash and in the market, and what every trade brought.
  assert.ok(Math.abs(p.value - (p.cash + p.invested.long - p.invested.short)) < 2);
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

test("no price and no number of shares is sent to the browser, for the owner and for everybody else", async () => {
  const ended = pack.tickers.map(() => null);
  // One company was bought up at a price that nobody may see here.
  const first = count(sample(), pack).placed.find((p) => p.position.closed !== null && p.position.closed - p.position.opened > 10)!.position;
  const market: Pack = { ...pack, ended: ended.with(first.company, { day: first.opened + 3, why: "cash", value: 77.31 } as never) };
  for (const owner of [true, false]) {
    const times = sample();
    const counted = count(times, market);
    const p = viewOf(times, market, { owner, corrected: ["The data was corrected."] });
    assert.ok(p.closed.some((t) => /^It was bought for cash, last traded on /.test(t.note)));
    const { page, empty, log } = await render(p);
    const sent = JSON.stringify(p) + page + empty + log;
    // Without the drawings and the percentages, which have two digits as well.
    const plain = JSON.stringify({ ...p, positions: p.positions.map(({ line: _, ...position }) => position) }) + (page + empty + log).replace(/ (d|style|y1|y2)="[^"]*"|[\d.]+%/g, "");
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
    assert.deepEqual(fields(p.positions).filter((k) => !["early", "results", "staleSince"].includes(k)), [...of, "day", "days", "ends", "invested", ...(owner ? ["line"] : []), "opened", "profit", "share", "value"].sort());
    assert.deepEqual(fields(p.closed), [...of, "closed", "costs", "invested", "note", "opened", "profit", "share"].sort());
    assert.deepEqual(fields([p]), ["cards", "cash", "closed", "closedCount", "coming", "corrected", "days", "everOn", "invested", "lastDay", "lines", "next", "notes", "positions", "said", "sources", "value", "waiting"]);
    // What is said in words has whole dollars, of positions that are on the page and of the filings' own amounts.
    assert.deepEqual([fields(p.said.flat()), fields(p.cards), fields(p.sources.parts), fields([p.sources]), fields(Object.values(p.notes).flat())].map((x) => x.join(" ")), ["text tone", "id text title", "amount id label name", "parts total without", "date text"]);
    assert.doesNotMatch(JSON.stringify([p.said, p.cards.map((c) => c.text.replace(/[\d.]+%/g, "")), p.sources]), /\d\.\d/);
    assert.ok(p.sources.parts.every((x) => Number.isInteger(x.amount)) && p.sources.parts.reduce((sum, x) => sum + x.amount, 0) === p.sources.total);
    // Dollars of one stock are whole, so that no price can be worked out from two of them.
    for (const t of [...p.positions, ...p.closed]) for (const n of [t.invested, t.profit ?? 0, "value" in t ? t.value : t.costs]) assert.ok(Number.isInteger(n));
  }
});

test("the small lines are the owner's, and the column is not there for others", async () => {
  const [own, other] = [viewOf(sample(), pack, { owner: true }), viewOf(sample(), pack)];
  assert.ok(own.positions.every((p) => /^M[\d.]+ /.test(p.line!)));
  assert.doesNotMatch(JSON.stringify(other), /"line":/);
  assert.deepEqual({ ...own, lines: false, positions: own.positions.map(({ line: _, ...p }) => p) }, other);
  assert.match((await render(own)).page, /Last 90 days/);
  assert.doesNotMatch((await render(other)).page, /Last 90 days/);
});

test("a card can ask the Analyst only when the chat is on, and shows the trade otherwise", async () => {
  const { default: PortfolioOverview } = await import("./PortfolioOverview");
  const portfolio = viewOf(sample(), pack);
  assert.ok(portfolio.cards.length > 0 && portfolio.cards.length <= 3);
  const [on, off] = [true, false].map((analyst) => textOf(renderToStaticMarkup(createElement(PortfolioOverview, { portfolio, analyst }))));
  assert.match(on, /Look at these first .* Ask Analyst/);
  assert.doesNotMatch(off, /Analyst/);
  assert.match(off, /Look at these first .* Show the trade/);
  assert.doesNotMatch(textOf(renderToStaticMarkup(createElement(PortfolioOverview, { portfolio: { ...portfolio, cards: [] }, analyst: true }))), /Look at these first|Ask Analyst/);
});

test("the page: a link to each company and each filing, the workflow beside it, and nothing is chosen at the start", async () => {
  const market = small([["AAA", at(0, 8)], ["BBB", at(1, 8), "late"], ["CCC", at(9, 8)]]);
  const p = viewOf([time("Write-downs", flow({ e: E, a: BUY }, "ea"), at(0, 1)), time("Late ones", flow({ e: L, a: { ...BUY, do: "short", days: 3 } }, "ea"), at(0, 2))], market);
  const { page, log } = await render(p);
  assert.match(page, /<h1>Portfolio<\/h1>/);
  // A click on a row opens the rest.
  const [{ default: SignalDetail }, { detailOf }] = await Promise.all([import("./SignalDetail"), import("./Positions")]);
  const detail = renderToStaticMarkup(createElement(SignalDetail, { detail: detailOf(p.positions[0]), onClose: () => {} }));
  assert.match(detail, /href="\/company\/AAA"/);
  assert.match(detail, /href="https:\/\/www\.sec\.gov\/Archives\/AAA" target="_blank" rel="noopener noreferrer"/);
  assert.match(textOf(detail), /Bought on Jun 2, 2026 Reason Impairment filed on June 1\. Workflow Write-downs, version 1 Amount \$\d,\d{3} Value now \$\d,\d{3} Profit after costs -\$\d+, -\d\.\d% Time in trade 9 of 30 days Planned end At the open on Jul 16, 2026/);
  assert.match(page, /9 of 30 days/);
  assert.match(page, /aria-label="Jun 2 Bought AAA, still open"/);
  assert.match(page, /aria-label="Jun 3 Shorted BBB, closed"/);
  assert.doesNotMatch(page, /data-on|class="pointer"|class="here"/);
  // What already waits for the next open, and what the workflows wait for.
  const text = textOf(page);
  assert.match(text, /CCC at the open on Jun 15 Impairment filed on June 12\. Write-downs wants to buy it, if there is room\./);
  assert.match(text, /Late ones When a company tells the SEC that a report will be late\. It would have opened about 3 trades a month in the last year\./);
  for (const words of [/Bought Jun 2/, /Shorted Jun 3/, /Bought back Jun 8/]) assert.match(textOf(log), words);
});

test("results and officers' sales: on the chart while held, in the cards, and always as expected", async () => {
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
  assert.deepEqual(p.cards.map((c) => [c.title, c.text]), [
    ["It closes on the day its results are expected", "The trade ends at the open on July 2. Results of Beta are expected around July 2."],
    ["Its results are expected while you hold it", "Alpha is expected to publish around June 22. The trade runs until July 1."],
  ]);
  const { page } = await render(p);
  assert.match(textOf(page), /Jun 22 Results expected/);
  assert.match(page, /<li style="left:\d[^"]*;height:\d[^"]*"><i>Jun 4<\/i><span>Alpha CFO sale filed<\/span><\/li>/);
  // Without the expected days the sale is the reason for the card.
  const [card] = viewOf([time("one", flow({ e: E, a: { ...BUY, days: 20 } }, "ea"), at(0, 1))], { ...market, announced: [] }).cards;
  assert.deepEqual(card, { id: "trade 0", title: "The CFO sold, and the filing does not call it planned", text: "It was $522,960, filed on June 4.", url: "https://www.sec.gov/Archives/AAA" });
});

test("the trade log: every trade twice, when it was opened and when it ended", async () => {
  const p = viewOf(sample(), pack);
  const { logged, log } = await render(p);
  assert.equal(logged.length, p.positions.length + 2 * p.closed.length);
  assert.equal(new Set(logged.map((t) => t.id)).size, logged.length);
  assert.deepEqual(logged.map((t) => t.day), logged.map((t) => t.day).sort().reverse());
  assert.equal(log.match(/<tr/g)!.length, logged.length + 1);
});

test("a signal on a stock that another workflow has says whose it is", async () => {
  const market = small([["AAA", at(0, 8)], ["AAA", at(1, 8), "late"]]);
  const times = [time("Write-downs", flow({ e: E, a: BUY }, "ea"), at(0, 1)), time("Late ones", flow({ e: L, a: { ...BUY, do: "short" } }, "ea"), at(0, 2))];
  const { rows } = pageOf(await countAll("me", times, market as RealPack), market, {}, false);
  assert.deepEqual(rows.map((r) => [r.ticker, r.by, r.day, r.text]), [["AAA", "Late ones", DAYS[1], "Already long this stock: Write-downs opened it"]]);
});

test("before any workflow is on: all the money, and the place for what can be done first", async () => {
  const p = emptyOverview(NOW);
  assert.deepEqual([p.value, p.cash, p.days, p.positions, p.closed, p.waiting], [100_000, 100_000, [], [], [], []]);
  const { empty } = await render(p);
  const text = textOf(empty);
  assert.match(text, /Portfolio \$100,000 \.00 All of it is cash, and virtual money\. Your line starts with the first trade\./);
  // That comes from first/First.tsx (first/first.test.ts).
  assert.equal(empty.match(/href="[^"]*"/g), null);
  assert.doesNotMatch(text, /[—–·]/);
});

test("the first days: what each workflow waits for, how often it traded and when the market opens, and no invented trade", async () => {
  const market = small([]);
  const p = viewOf([time("Write-downs", flow({ e: E, a: BUY }, "ea"), at(9, 7)), time("Old", flow({ e: L, a: BUY }, "ea"), at(9, 7), { until: iso(at(9, 9)) })], market, { rate: { trades: 5, months: 12 } });
  assert.deepEqual([p.value, p.positions, p.closedCount, p.next], [100_000, [], 0, "2026-12-28"]);
  assert.deepEqual(p.waiting, [{ id: "Write-downs", name: "Write-downs", waits: ["When a company tells the SEC that something it owns lost its value"], rate: "It would have opened 5 trades in the last year." }], "only what is on");
  const text = textOf((await render(p)).empty);
  assert.match(text, /No trade yet\./);
  assert.match(text, /Next open on Dec 28\./);
  assert.doesNotMatch(text, /Turn on a workflow|[—–·]/);
});

test("how often: a month, a year, a shorter time, never", () => {
  const f = flow({ e: E, a: BUY }, "ea");
  const said = (trades: number, months: number) => rateIn(f, { trades, months });
  assert.deepEqual([said(36, 12), said(12, 12), said(5, 12), said(0, 12), said(1, 12), said(12, 6.1)], [
    "It would have opened about 3 trades a month in the last year.",
    "It would have opened about 1 trade a month in the last year.",
    "It would have opened 5 trades in the last year.",
    "It would have opened no trade in the last year.",
    "It would have opened 1 trade in the last year.",
    "It would have opened about 2 trades a month in the last 6 months.",
  ]);
  assert.match(rateIn(f, null)!, /too little data/);
  assert.equal(rateIn(f, undefined), null);
  assert.match(rateIn(flow({ e: E, n: { kind: "action", do: "notify" } }, "en"), null)!, /only notifies/);
});

test("corrections are on the page, the newest open and the older ones behind it", async () => {
  const p = viewOf(sample(), pack, { corrected: ["The newest.", "An older one.", "The oldest."] });
  assert.match((await render(p)).page, /<p>The newest\.<\/p><details><summary>2 earlier corrections<\/summary><p>An older one\.<\/p><p>The oldest\.<\/p><\/details>/);
});
