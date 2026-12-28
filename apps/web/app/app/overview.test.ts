// Run: pnpm --filter web test
// All prices here are made up.
import assert from "node:assert/strict";
import { test } from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { DailyPrices } from "@/lib/prices/read";
import { tradingDays } from "./market";
import { loadOverview, type Overview } from "./overview";
import { firstDemoPortfolio } from "./sample-trades";
import { secondSample } from "./sample-trades.fixture";

// Next compiles the components otherwise: here they look for React, and every style is called by its own name.
Object.assign(globalThis, { React });
require.extensions[".css"] = (module) => {
  module.exports = new Proxy({}, { get: (_, name) => (name === "__esModule" ? undefined : String(name)) });
};

const DAYS = tradingDays("2026-03-02", "2026-12-24");
/** Every stock moves in its own way, and every price has cents that show up nowhere else. */
const priceOf = (ticker: string, day: number) => {
  const own = [...ticker].reduce((n, c) => n * 7 + c.charCodeAt(0), 0) % 97;
  return Number((60 + own + (30 + own / 4) * Math.sin(day / (9 + (own % 20)) + own) + 0.137).toFixed(3));
};
/** The price table, and what was asked of it. */
function table() {
  const asked: { tickers: string[]; from: string }[] = [];
  const read = async (tickers: string[], from: string): Promise<DailyPrices> => {
    asked.push({ tickers, from });
    const rows = (t: string) => DAYS.map((date, i) => ({ date, open: priceOf(t, i), close: priceOf(t, i + 0.5), volume: 1 })).filter((d) => d.date >= from);
    return { lastDay: DAYS.at(-1)!, prices: Object.fromEntries(tickers.map((t) => [t, rows(t)])) };
  };
  return { asked, read };
}
const page = async (portfolio: Overview) => {
  const { default: PortfolioOverview } = await import("./PortfolioOverview");
  return renderToStaticMarkup(createElement(PortfolioOverview, { portfolio }));
};

test("positions: the biggest gain first, longs and shorts, and closed trades only in the log", async () => {
  const p = await loadOverview(secondSample(), table().read, true);
  const profits = p.positions.map((x) => x.profit);
  assert.ok(profits.length > 3 && profits[0] > 0 && profits.at(-1)! < 0);
  assert.deepEqual(profits, [...profits].sort((a, b) => b - a));
  assert.ok(p.positions.every((x) => x.value > 0));
  assert.deepEqual(new Set(p.openings.filter((o) => o.open).map((o) => o.id)), new Set(p.positions.map((x) => x.id)));
  assert.ok(p.openings.some((o) => !o.open) && p.trades.some((t) => t.action === "Sell"));
  assert.deepEqual(p.trades.map((t) => t.date), p.trades.map((t) => t.date).sort().reverse());
});

test("no price and no number of shares is sent to the browser, for the owner and for everybody else", async () => {
  for (const owner of [true, false]) {
    const { read } = table();
    const p = await loadOverview(secondSample(), read, owner);
    const data = JSON.stringify({ ...p, positions: p.positions.map(({ line: _, ...position }) => position) });
    const sent = JSON.stringify(p) + (await page(p));
    assert.doesNotMatch(sent, /"(price|close|closes|open|shares|quantity|entry|prices|previousClose)":\d/);
    // The numbers themselves, of every stock that was traded: as they are anywhere, and to the cent outside the drawings.
    const numbersIn = (text: string) => new Set((text.match(/\d+\.\d+/g) ?? []).map(Number));
    const [all, plain] = [numbersIn(sent), numbersIn(data)];
    for (const { ticker } of secondSample().signals)
      for (const i of DAYS.keys())
        for (const n of [priceOf(ticker, i), priceOf(ticker, i + 0.5)]) assert.ok(!(n.toFixed(3).at(-1) !== "0" && all.has(n)) && !plain.has(Number(n.toFixed(2))), `${ticker} ${DAYS[i]} ${n}`);
  }
});

test("the small lines are the owner's: for others the closes are not even read, and the column is not there", async () => {
  const [mine, theirs] = [table(), table()];
  const [own, other] = [await loadOverview(secondSample(), mine.read, true), await loadOverview(secondSample(), theirs.read, false)];
  assert.deepEqual([mine.asked.length, theirs.asked.length], [2, 1]);
  assert.deepEqual([mine.asked[1].from, mine.asked[1].tickers.length], ["2026-09-25", own.positions.length]);
  assert.ok(own.positions.every((p) => /^M[\d.]+ /.test(p.line!)));
  assert.doesNotMatch(JSON.stringify(other), /"line":/);
  assert.deepEqual({ ...own, lines: false, positions: own.positions.map(({ line: _, ...p }) => p) }, other);
  assert.match(await page(own), /Last 90 days/);
  assert.doesNotMatch(await page(other), /Last 90 days/);
});

test("when the closes for the small lines do not come, the page does without them", async () => {
  const { read, asked } = table();
  const p = await loadOverview(secondSample(), (t, from) => (asked.length > 0 ? Promise.reject(new Error("down")) : read(t, from)), true);
  assert.equal(p.lines, false);
  assert.ok(p.positions.length > 0);
});

test("the page: every position is a link to its company, squares have names, and nothing is chosen at the start", async () => {
  const p = await loadOverview(secondSample(), table().read, true);
  const html = await page(p);
  assert.match(html, /<h1>Portfolio<\/h1>/);
  assert.match(html, /(Up|Down) \d+\.\d\d%<\/b> since June 22\. Last day/);
  for (const { ticker } of p.positions) assert.ok(html.includes(`href="/company/${ticker}"`), ticker);
  assert.match(html, /aria-label="Oct 6 Bought Amazon, still open"/);
  assert.match(html, /aria-label="Jun 24 Shorted ExxonMobil, closed"/);
  assert.equal(html.match(/class="mark"/g)!.length, p.openings.length);
  assert.doesNotMatch(html, /data-on|class="pointer"|class="here"/);
  assert.match(html, /<button type="button">Trade log<\/button>/);
});

test("the trade log: what happened, in the same words as on the chart", async () => {
  const p = await loadOverview(secondSample(), table().read, false);
  const { default: TradeLog } = await import("./TradeLog");
  const html = renderToStaticMarkup(createElement(TradeLog, { trades: p.trades }));
  for (const words of ["Bought Oct 6", "Shorted Jun 24", /Bought back \w+ \d/, /Sold \w+ \d/]) assert.match(html, new RegExp(words));
  assert.equal(html.match(/<tr/g)!.length, p.trades.length + 1);
});

test("the first day: the empty page, both cards open Workflows, and nothing says that they trade", async () => {
  const p = await loadOverview(await firstDemoPortfolio(), table().read, true);
  assert.deepEqual([p.value, p.positions, p.trades, p.openings], [0, [], [], []]);
  const { default: EmptyPortfolio } = await import("./EmptyPortfolio");
  const html = renderToStaticMarkup(createElement(EmptyPortfolio, { value: p.value }));
  const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  assert.match(text, /Portfolio \$0 \.00 Nothing in it yet\. Your line starts with the first trade\./);
  assert.deepEqual(html.match(/href="[^"]*"/g), ['href="/workflows"', 'href="/workflows"']);
  assert.doesNotMatch(text, /trades here|trades? (for|into)|from then on|[—–·]/);
});
