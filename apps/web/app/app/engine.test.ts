// Run: pnpm --filter web test
import assert from "node:assert/strict";
import { test } from "node:test";
import { changeOf, holdingSeries, profitAt } from "./chart-series";
import { RULES, simulate, statistics, type Input, type Quote, type Rules, type Stock } from "./engine";
import { openAt, sessionOf, tradingDays } from "./market";
import { closes, toRows, type Direction, type Portfolio, type Signal } from "./portfolio";
import { SAMPLE } from "./invented.fixture";

const DAYS = tradingDays("2026-06-01", "2026-06-12");
const close = (a: number, b: number, message?: string) => assert.ok(Math.abs(a - b) < 1e-6, `${message ?? ""} ${a} is not ${b}`);

/** One price per day: [open, close], or null for a day without any. */
const stock = (prices: ([number, number] | null)[], more: Partial<Stock> = {}): Stock => ({
  market: "US",
  size: "mid",
  sector: "Test",
  prices: Object.fromEntries(prices.flatMap((p, i) => (p ? [[DAYS[i], { open: p[0], close: p[1] }]] : []))),
  ...more,
});
const steady = (price: number, more?: Partial<Stock>) => stock(DAYS.map(() => [price, price]), more);
/** Locked at 20:00 in New York on that day, so it trades at the next open. */
const signal = (ticker: string, day: number, direction: Direction = "long", horizonDays = 100, more: Partial<Signal> = {}): Signal => ({
  id: `${ticker}${day}${direction}`,
  ticker,
  company: ticker,
  direction,
  horizonDays,
  lockedAt: new Date(openAt(DAYS[day]) + 10.5 * 3_600_000).toISOString(),
  reason: "Because.",
  sourceUrl: "https://example.com/sample/test",
  ...more,
});
const log = (p: Portfolio) => p.trades.map((t) => `${t.date.slice(8)} ${t.action} ${t.signal.ticker} ${t.shares}${t.note && `: ${t.note}`}`);

test("a long by hand: 5% of $100,000 at $100, out at $110", () => {
  const p = simulate({ signals: [signal("AAA", 0, "long", 2)], stocks: { AAA: stock([[90, 90], [100, 104], [105, 108], [110, 120], [120, 120]]) }, days: DAYS.slice(0, 5) });
  const [buy, sell] = p.trades;
  // 50 shares cost 5,000 and 0.25% of it; they bring 5,500, less 0.25%.
  assert.deepEqual([buy.date, buy.shares, buy.price, buy.amount, buy.cost, buy.result], [DAYS[1], 50, 100, 5000, 12.5, null]);
  assert.deepEqual([sell.date, sell.shares, sell.price, sell.amount, sell.cost, sell.result], [DAYS[3], 50, 110, 5500, 13.75, 473.75]);
  assert.deepEqual(closes(p.points).map((x) => x.value), [100_000, 100_187.5, 100_387.5, 100_473.75, 100_473.75]);
  assert.deepEqual([p.positions.length, p.cash, p.buyingPower], [0, 100_473.75, 100_473.75]);
});

test("a short by hand: a small company, 0.5% each way and a borrow fee of 0.1% a day", () => {
  const rules: Rules = { ...RULES, borrowFee: 0.252 };
  const p = simulate({ signals: [signal("AAA", 0, "short", 2)], stocks: { AAA: stock([[100, 100], [100, 95], [92, 90], [80, 80]], { size: "small" }) }, days: DAYS.slice(0, 4), rules });
  const [short, cover] = p.trades;
  assert.deepEqual([short.action, short.shares, short.cost, cover.action, cover.amount, cover.cost], ["Short", 50, 25, "Cover", 4000, 20]);
  // 50 x $20, less both costs and a fee on 50 x $95 and 50 x $90.
  close(cover.result!, 1000 - 25 - 20 - 4.75 - 4.5);
  assert.deepEqual(closes(p.points).map((x) => Math.round(x.value * 100) / 100), [100_000, 100_220.25, 100_465.75, 100_945.75]);
  const { costs, fees, invested } = p.holdings[0];
  assert.deepEqual([costs, Math.round(fees * 100) / 100, invested], [45, 9.25, 5000]);
});

test("a selected position by hand: a long that is trimmed", () => {
  const stocks = { AAA: stock([[100, 100], [100, 170], [160, 165]]) };
  const p = simulate({ signals: [signal("AAA", 0)], stocks, days: DAYS.slice(0, 3) });
  // At the close 8,500 of 103,487.50 is 8.2%. At the next open 5% of 102,987.50 is 32 shares at $160.
  assert.deepEqual(log(p), ["02 Buy AAA 50", "03 Trim AAA 18: Grew past 8% of the portfolio, cut back to 5%"]);
  close(p.trades[1].result!, 18 * 60 - 18 * 160 * 0.0025 - (18 / 50) * 12.5);
  const [holding] = p.holdings;
  // 18 x $60 and 32 x $65, less costs of 12.50 and 7.20.
  close(holding.profits.at(-1)!, 3140.3);
  close(holding.costs, 19.7);
  assert.deepEqual(holding.worth, [5000, 8500, 32 * 165]);
  const series = holdingSeries(p.points, p.points, holding);
  close(changeOf(series, "percent", 0, 2), 3140.3 / 5000);
  // Over the last day against what it was worth the evening before.
  close(changeOf(series, "percent", 1, 2), (3140.3 - 3487.5) / 8500);
  const [row] = toRows(p);
  assert.deepEqual([row.quantity, row.unrealized, row.marketValue], [32, 32 * 65, 32 * 165]);
});

test("a selected position by hand: a long and a short, from the day they were opened", () => {
  const stocks = { AAA: stock([[100, 100], [100, 100], [100, 100], [100, 110]]), BBB: stock([[50, 50], [50, 50], [50, 45], [45, 40]]) };
  const p = simulate({ signals: [signal("AAA", 1), signal("BBB", 0, "short")], stocks, days: DAYS.slice(0, 4), rules: { ...RULES, borrowFee: 0 } });
  const [short, long] = p.holdings.map((h) => holdingSeries(p.points, p.points, h));
  // The short of 100 shares at $50 costs 12.50 and gains as the price falls. The long begins at the close before it was bought.
  assert.deepEqual(short.map((x) => x.profit), [0, -12.5, 487.5, 987.5]);
  assert.deepEqual(long.map((x) => x.profit), [null, 0, -p.trades[1].cost, 10 * p.trades[1].shares - p.trades[1].cost]);
  close(changeOf(short, "percent", 0, 3), 987.5 / 5000);
  close(changeOf(short, "percent", 2, 3), 500 / 4500);
});

test("the first open after the lock time, never one before or at it", () => {
  const stocks = { AAA: stock(DAYS.map((_, i) => [100 + i, 200 + i])) };
  const entry = (lockedAt: string) => simulate({ signals: [signal("AAA", 0, "long", 100, { lockedAt })], stocks, days: DAYS }).trades.map((t) => `${t.date} ${t.price}`)[0];
  // Tuesday, June 2, 9:30 in New York is 13:30 UTC.
  assert.equal(entry("2026-06-02T13:29:59Z"), "2026-06-02 101");
  assert.equal(entry("2026-06-02T13:30:00Z"), "2026-06-03 102");
  assert.equal(entry("2026-06-02T17:00:00Z"), "2026-06-03 102");
  // Friday evening and Saturday wait for Monday. An offset other than UTC counts too.
  assert.equal(entry("2026-06-05T21:00:00Z"), "2026-06-08 105");
  assert.equal(entry("2026-06-06T12:00:00Z"), "2026-06-08 105");
  assert.equal(entry("2026-06-02T09:29:00-04:00"), "2026-06-02 101");
  // After the last open there is nothing yet, not even a skipped signal.
  assert.equal(entry("2026-06-12T13:30:00Z"), undefined);
});

test("a horizon counts from the entry: in at one open, out at the open that many trading days later", () => {
  const p = simulate({ signals: [signal("AAA", 0, "long", 5)], stocks: { AAA: steady(10) }, days: DAYS });
  // June 2 to June 9, with a weekend between.
  assert.deepEqual(log(p), ["02 Buy AAA 500", "09 Sell AAA 500: Its horizon of 5 trading days ended"]);
});

test("a short is trimmed like a long", () => {
  const p = simulate({ signals: [signal("AAA", 0, "short")], stocks: { AAA: stock([[100, 100], [100, 170], [160, 160]]) }, days: DAYS.slice(0, 3) });
  // 5% of 96,986.49 is 30 shares at $160.
  assert.deepEqual(log(p)[1], "03 Trim AAA 20: Grew past 8% of the portfolio, cut back to 5%");
  assert.equal(p.positions[0].quantity, -30);
});

test("no more than 20 positions; a place that frees up at the same open can be taken", () => {
  const names = Array.from({ length: 22 }, (_, i) => `S${String(i).padStart(2, "0")}`);
  const stocks = Object.fromEntries(names.map((n) => [n, steady(10)]));
  // Small first purchases leave the cash for all of them.
  const rules: Rules = { ...RULES, positionShare: 0.04 };
  const signals = names.map((n, i) => signal(n, i === 21 ? 2 : 0, "long", i === 0 ? 2 : 100, { lockedAt: new Date(openAt(DAYS[i === 21 ? 2 : 0]) + 3_600_000 + i * 1000).toISOString() }));
  const p = simulate({ signals, stocks, days: DAYS, rules });
  assert.deepEqual(log(p).slice(20), ["02 Skipped S20 0: No room: 20 positions are already open", "04 Sell S00 400: Its horizon of 2 trading days ended", "04 Buy S21 399"]);
  assert.equal(p.positions.length, 20);
});

test("shorts stay within half of the portfolio, the new one included", () => {
  const names = Array.from({ length: 11 }, (_, i) => `S${String(i).padStart(2, "0")}`);
  const stocks = Object.fromEntries(names.map((n) => [n, steady(10)]));
  const p = simulate({ signals: names.map((n) => signal(n, 0, "short")), stocks, days: DAYS });
  // Costs make each one a little smaller than the one before, so ten stay just under the half.
  assert.equal(p.trades.filter((t) => t.action === "Short").length, 10);
  assert.deepEqual(p.trades.slice(10).map((t) => t.note), ["No room: shorts would pass 50% of the portfolio"]);
  assert.ok(p.points[1].shorts > 49_800 && p.points[1].shorts <= p.points[1].value / 2);
});

test("no buying with borrowed money, or with what a short brought in", () => {
  const names = Array.from({ length: 5 }, (_, i) => `S${i}`);
  const stocks = Object.fromEntries(names.map((n) => [n, steady(10)]));
  const rules: Rules = { ...RULES, positionShare: 0.25 };
  const p = simulate({ signals: names.map((n, i) => signal(n, 0, i === 0 ? "short" : "long")), stocks, days: DAYS.slice(0, 2), rules });
  assert.deepEqual(p.trades.map((t) => t.action), ["Short", "Buy", "Buy", "Buy", "Skipped"]);
  assert.equal(p.trades[4].note, "No room: not enough cash");
  assert.ok(p.buyingPower >= 0 && p.buyingPower < p.cash);
});

test("a changed view closes the position and opens the other way; the same view again is skipped", () => {
  const p = simulate({ signals: [signal("AAA", 0), signal("AAA", 1), signal("AAA", 2, "short")], stocks: { AAA: steady(10) }, days: DAYS });
  assert.deepEqual(log(p), ["02 Buy AAA 500", "03 Skipped AAA 0: Already long this stock", "04 Sell AAA 500: The view on this stock changed", "04 Short AAA 499"]);
  // Two views before one open: only the last one counts.
  const both = simulate({ signals: [signal("AAA", 0, "short", 100, { lockedAt: "2026-06-01T22:00:00Z" }), signal("AAA", 0, "long", 100, { lockedAt: "2026-06-01T23:00:00Z" })], stocks: { AAA: steady(10) }, days: DAYS });
  assert.deepEqual(log(both), ["02 Skipped AAA 0: A later signal on the same stock came before the open", "02 Buy AAA 500"]);
});

test("of two signals on one stock the last one counts, in its own place in the queue", () => {
  // All locked at one moment, with room for one position: whoever is first gets it.
  const go = (...tickers: string[]) => log(simulate({ signals: tickers.map((t, i) => signal(t, 0, "long", 100, { id: `${i}` })), stocks: { AAA: steady(10), CCC: steady(10) }, days: DAYS.slice(0, 2), rules: { ...RULES, maxPositions: 1 } }));
  const full = "No room: 1 positions are already open";
  assert.deepEqual(go("AAA", "CCC"), ["02 Buy AAA 500", `02 Skipped CCC 0: ${full}`]);
  assert.deepEqual(go("AAA", "CCC", "AAA"), ["02 Skipped AAA 0: A later signal on the same stock came before the open", "02 Buy CCC 500", `02 Skipped AAA 0: ${full}`]);
});

test("missing prices: none is made up", () => {
  const prices = (...p: Parameters<typeof stock>[0]) => ({ AAA: stock(p) });
  // Without an open on the entry day the signal is skipped, not bought later.
  const noEntry = simulate({ signals: [signal("AAA", 0)], stocks: prices([10, 10], null, [10, 10]), days: DAYS.slice(0, 3) });
  assert.deepEqual(log(noEntry), ["02 Skipped AAA 0: No opening price that day"]);
  // While stale it counts at its last close, and says since when.
  const stale = simulate({ signals: [signal("AAA", 0)], stocks: prices([10, 10], [10, 12], null, null), days: DAYS.slice(0, 4) });
  assert.deepEqual([stale.positions[0].price, stale.positions[0].staleSince, stale.dayChange], [12, DAYS[1], 0]);
  assert.equal(stale.value, 100_000 - 12.5 + 1000);
  // The end of the horizon waits for the next open.
  const lateExit = simulate({ signals: [signal("AAA", 0, "long", 1)], stocks: prices([10, 10], [10, 12], null, [15, 15]), days: DAYS.slice(0, 4) });
  assert.deepEqual(log(lateExit), ["02 Buy AAA 500", "04 Sell AAA 500: Its horizon of 1 trading days ended"]);
  // A zero or a NaN is no price either.
  for (const broken of [0, NaN, -1]) assert.equal(simulate({ signals: [signal("AAA", 0)], stocks: prices([10, 10], [broken, 10]), days: DAYS.slice(0, 2) }).trades[0].note, "No opening price that day");
});

test("other reasons to skip", () => {
  const stocks = { DEAR: steady(6000), ABROAD: steady(10, { market: "UK" }) };
  const p = simulate({ signals: [signal("DEAR", 0), signal("ABROAD", 0), signal("NONE", 0), signal("DEAR", 0, "long", 9, { id: "early", lockedAt: "2026-05-29T22:00:00Z" })], stocks, days: DAYS });
  assert.deepEqual(p.trades.map((t) => t.note).sort(), ["Locked before the portfolio started", "No prices for this stock", "Not a US stock", "One share costs more than 5% of the portfolio"]);
  assert.deepEqual([p.value, p.positions.length], [100_000, 0]);
});

test("statistics by hand", () => {
  const s = statistics([100, 110, 99, 105], { ...RULES, sharpeMinDays: 3, riskFreeRate: 0 });
  close(s.portfolioReturn, 0.05);
  close(s.bestAllTime, 0.1);
  close(s.maxDrawdown, 0.1);
  // Returns of 10%, -10% and 6.0606%.
  const r = [0.1, -0.1, 105 / 99 - 1];
  const mean = (r[0] + r[1] + r[2]) / 3;
  close(s.sharpe!, (mean / Math.sqrt(((r[0] - mean) ** 2 + (r[1] - mean) ** 2 + (r[2] - mean) ** 2) / 2)) * Math.sqrt(252));
  assert.equal(statistics([100, 110, 99, 105]).sharpe, null);
  assert.deepEqual(statistics([]), { portfolioReturn: 0, bestAllTime: 0, maxDrawdown: 0, sharpe: null });
  assert.equal(statistics(Array(100).fill(100), { ...RULES, riskFreeRate: 0 }).sharpe, null);
});

test("no signals, no days", () => {
  const idle = simulate({ signals: [], stocks: {}, days: DAYS });
  assert.deepEqual([idle.value, idle.dayChange, idle.trades, idle.positions, idle.points.length], [100_000, 0, [], [], DAYS.length]);
  assert.equal(simulate({ signals: [signal("AAA", 0)], stocks: {}, days: [] }).points.length, 0);
});

test("points during the day: at every hour there are prices for, and none where one is missing", () => {
  const hours = (n: number) => Object.fromEntries(sessionOf(DAYS[1]).slice(1, -1).map(({ time }, i) => [time, n + i]));
  const base = stock([[100, 100], [100, 110], [110, 110]]);
  const at = (quote: Quote) => simulate({ signals: [signal("AAA", 0)], stocks: { AAA: { ...base, prices: { ...base.prices, [DAYS[1]]: quote } } }, days: DAYS.slice(0, 2) }).points;
  const points = at({ open: 100, hours: hours(101), close: 110 });
  assert.deepEqual(points.map((p) => p.time), ["09:30", "16:00", "09:30", "10:30", "11:30", "12:30", "13:30", "14:30", "15:30", "16:00"]);
  assert.deepEqual(points.slice(2).map((p) => p.longs), [5000, 5050, 5100, 5150, 5200, 5250, 5300, 5500]);
  const { "12:30": _, ...gap } = hours(101);
  assert.deepEqual(at({ open: 100, hours: gap, close: 110 }).slice(2).map((p) => p.time), ["09:30", "10:30", "11:30", "13:30", "14:30", "15:30", "16:00"]);
  assert.deepEqual(at({ open: 100, close: 110 }).map((p) => p.time), ["16:00", "16:00"]);
});

/** Plays the trades again from the prices alone, without the engine's own sums, and checks every rule on the way. */
function audit({ signals, stocks, days, rules = RULES }: Input, p: Portfolio) {
  const near = (a: number, b: number, what: string) => assert.ok(Math.abs(a - b) < 1e-5, `${what}: ${a}, expected ${b}`);
  const held = new Map<string, { shares: number; side: number; entry: number; last: number; from: number; horizon: number }>();
  const seen = new Set<string>();
  let cash = rules.startCash;
  let at = 0;
  /** Past 8% at the last close. */
  let over = new Set<string>();
  const profits = p.holdings.map(() => 0);
  days.forEach((date, i) => {
    const value = () => cash + [...held].reduce((sum, [ticker, h]) => sum + h.side * h.shares * (stocks[ticker].prices[date]?.open || h.last), 0);
    for (const t of p.trades.filter((x) => x.date === date)) {
      const { ticker } = t.signal;
      seen.add(t.signal.id);
      assert.ok(t.date === days[0] || openAt(date) > Date.parse(t.signal.lockedAt), "traded before the lock time");
      if (t.action === "Skipped") {
        assert.ok(t.note.length > 5 && t.price === null && t.amount === null && t.shares === 0);
        continue;
      }
      const { size, prices } = stocks[ticker];
      assert.equal(t.price, prices[date].open, "not the opening price");
      assert.ok(Number.isInteger(t.shares) && t.shares > 0);
      near(t.amount!, t.shares * t.price!, "amount");
      near(t.cost, (t.amount! * rules.roundTripCost[size]) / 2, "cost");
      if (t.action === "Buy" || t.action === "Short") {
        // The very next open after the lock time.
        assert.ok(openAt(days[i - 1]) <= Date.parse(t.signal.lockedAt), "not the first open");
        assert.ok(!held.has(ticker) && held.size < rules.maxPositions, "too many positions");
        assert.ok(t.amount! <= rules.positionShare * value() + 1e-6, "position too large");
        const side = t.action === "Buy" ? 1 : -1;
        assert.equal(side, t.signal.direction === "long" ? 1 : -1);
        const before = value();
        cash -= side * t.amount! + t.cost;
        held.set(ticker, { shares: t.shares, side, entry: t.price!, last: t.price!, from: i, horizon: t.signal.horizonDays });
        const shorts = [...held].filter(([, h]) => h.side < 0);
        const now = (s: string, last: number) => stocks[s].prices[date]?.open || last;
        if (side < 0) assert.ok(shorts.reduce((sum, [s, h]) => sum + h.shares * now(s, h.last), 0) <= rules.maxShortShare * before + 1e-6, "too much short");
        assert.ok(cash - shorts.reduce((sum, [s, h]) => sum + h.shares * Math.max(h.entry, now(s, h.last)), 0) >= -1e-6, "borrowed to buy");
      } else {
        const h = held.get(ticker)!;
        cash += h.side * t.amount! - t.cost;
        h.shares -= t.shares;
        if (t.action === "Trim") assert.ok(over.has(ticker) && h.shares > 0, "trimmed for no reason");
        else assert.equal(h.shares, 0);
        assert.equal(t.action === "Trim" ? 0 : h.side, { Sell: 1, Cover: -1, Trim: 0 }[t.action as "Sell" | "Cover" | "Trim"]);
        if (h.shares === 0) held.delete(ticker);
      }
    }
    // What had to happen at this open did.
    for (const [ticker, h] of held) {
      const open = stocks[ticker].prices[date]?.open;
      if (!open) continue;
      assert.ok(i < h.from + h.horizon, `${ticker} kept past its horizon`);
      // Costs of later trades at the same open make the portfolio a little smaller.
      if (over.has(ticker)) assert.ok(h.shares === 1 || h.shares * open <= rules.positionShare * value() * 1.01, `${ticker} not cut back`);
    }

    const quotes = sessionOf(date);
    for (; at < p.points.length && p.points[at].date === date; at++) {
      const point = p.points[at];
      const moment = quotes.find((m) => m.time === point.time)!;
      assert.equal(new Date(moment.at).toISOString(), point.at);
      const closing = moment === quotes.at(-1);
      let [longs, shorts] = [0, 0];
      for (const [ticker, h] of held) {
        const quote = stocks[ticker].prices[date];
        const price = closing ? quote?.close || h.last : !quote ? h.last : moment === quotes[0] ? quote.open : quote.hours?.[point.time];
        assert.ok(price, `${ticker} has no price at ${point.at}, but the portfolio has a value`);
        if (closing) {
          h.last = price;
          if (h.side < 0) cash -= (h.shares * price * rules.borrowFee) / rules.tradingDaysPerYear;
        }
        if (h.side > 0) longs += h.shares * price;
        else shorts += h.shares * price;
      }
      near(point.longs, longs, "longs");
      near(point.shorts, shorts, "shorts");
      near(point.cash, cash, "cash");
      near(point.value, cash + longs - shorts, "value");
      assert.ok(point.value === point.cash + point.longs - point.shorts);
      assert.ok(held.size <= rules.maxPositions);
      // All holdings together, open and closed, are the portfolio's own profit.
      p.holdings.forEach((h, k) => (profits[k] = profitAt(h, at) ?? 0));
      near(profits.reduce((a, b) => a + b, 0), point.value - rules.startCash, "holdings");
    }
    assert.equal(p.points[at - 1].time, quotes.at(-1)!.time, "no close");
    over = new Set([...held].filter(([, h]) => h.shares * h.last > rules.trimAbove * p.points[at - 1].value).map(([ticker]) => ticker));
  });
  assert.equal(at, p.points.length);
  const last = openAt(days[days.length - 1]);
  for (const s of signals) assert.equal(seen.has(s.id), Date.parse(s.lockedAt) < last, `signal ${s.id} is unaccounted for`);
  assert.deepEqual(p.positions.map((x) => [x.symbol, x.quantity, x.price]), [...held].map(([ticker, h]) => [ticker, h.side * h.shares, h.last]));
  p.holdings.forEach((h) => {
    assert.equal(h.profits.length, h.worth.length);
    const own = p.trades.filter((t) => t.signal === h.signal && t.result !== null);
    if (h.closed) near(h.profits.at(-1)!, own.reduce((sum, t) => sum + t.result!, 0), "result in the log");
  });
  const open = p.holdings.filter((h) => !h.closed);
  toRows(p).forEach((row, k) => {
    const realized = p.trades.filter((t) => t.signal === open[k].signal && t.action === "Trim").reduce((sum, t) => sum + t.result!, 0);
    const paid = p.trades.filter((t) => t.signal === open[k].signal && t.action !== "Trim").reduce((sum, t) => sum + t.cost, 0);
    // Total = trims + unrealized - what is left of the entry cost and fees: never more than without costs.
    assert.ok(open[k].profits.at(-1)! <= realized + row.unrealized + 1e-6 && open[k].profits.at(-1)! >= realized + row.unrealized - paid - open[k].fees - 1e-6);
  });
}

test("the sample: every value and trade checked again from the prices, and everything it should show is in it", () => {
  const p = simulate(SAMPLE);
  audit(SAMPLE, p);
  const actions = new Set(p.trades.map((t) => t.action));
  for (const action of ["Buy", "Sell", "Short", "Cover", "Trim", "Skipped"]) assert.ok(actions.has(action as never), action);
  assert.ok(p.trades.some((t) => t.result! < 0) && p.trades.some((t) => t.result! > 0));
  assert.ok(p.positions.some((x) => x.staleSince));
  assert.equal(SAMPLE.days.at(-1), "2026-12-24");
  for (const s of SAMPLE.signals) assert.match(s.sourceUrl!, /^https:\/\/example\.com\/sample\//);
  // One source for the hours: 4h and 1h charts read the same prices, inside the last 15 sessions at least.
  for (const day of SAMPLE.days.slice(-15)) for (const s of Object.values(SAMPLE.stocks)) if (s.prices[day]) assert.equal(Object.keys(s.prices[day].hours!).length, sessionOf(day).length - 2);
});

test("400 random portfolios hold every rule at every point", () => {
  let state = 12345;
  const random = () => ((state = (state * 1103515245 + 12345) % 2147483648), state / 2147483648);
  const pick = <T>(items: T[]) => items[Math.floor(random() * items.length)];
  const days = tradingDays("2026-10-12", "2026-12-04");
  const count: Record<string, number> = {};
  for (let run = 0; run < 400; run++) {
    const names = Array.from({ length: 3 + Math.floor(random() * 30) }, (_, i) => `T${i}`);
    const wild = pick([0.02, 0.06, 0.12]);
    const gaps = pick([0, 0.03, 0.15]);
    const intraday = random() < 0.5;
    const stocks = Object.fromEntries(
      names.map((name): [string, Stock] => {
        let price = pick([3, 20, 90, 400, 7000]) * (0.5 + random());
        const move = () => (price *= Math.exp(wild * (random() + random() - 1) * 2));
        const prices: Record<string, Quote> = {};
        for (const day of days) {
          const open = move();
          const hours = Object.fromEntries(sessionOf(day).slice(1, -1).flatMap(({ time }) => (random() < gaps / 20 ? [] : [[time, move()]])));
          const quote: Quote = { open, close: move(), ...(intraday && { hours }) };
          if (random() < gaps / 3) delete quote.open;
          if (random() < gaps / 3) delete quote.close;
          if (random() >= gaps) prices[day] = quote;
        }
        return [name, { market: random() < 0.03 ? "UK" : "US", size: pick(["mid", "small"] as const), sector: pick(["A", "B"]), prices }];
      }),
    );
    const signals = Array.from({ length: Math.floor(random() * pick([30, 60, 150])) }, (_, i): Signal => {
      const first = openAt(days[0]) - 86_400_000;
      return signal(random() < 0.02 ? "GHOST" : pick(names), 0, random() < pick([0.1, 0.5, 0.9]) ? "short" : "long", 1 + Math.floor(random() * 30), {
        id: `s${i}`,
        lockedAt: new Date(first + random() * (openAt(days[days.length - 1]) - first + 86_400_000)).toISOString(),
      });
    });
    const input = { signals, stocks, days, rules: { ...RULES, positionShare: pick([0.05, 0.05, 0.02, 0.1]) } };
    const p = simulate(input);
    audit(input, p);
    for (const t of p.trades) count[t.note || t.action] = (count[t.note || t.action] ?? 0) + 1;
  }
  // Every kind of event really came up.
  for (const kind of ["Buy", "Short", "Grew past 8% of the portfolio, cut back to 5%", "The view on this stock changed", "No room: 20 positions are already open", "No room: not enough cash", "No room: shorts would pass 50% of the portfolio", "No opening price that day", "Already long this stock", "One share costs more than 5% of the portfolio"]) assert.ok(count[kind] > 0, `${kind} never happened`);
});
