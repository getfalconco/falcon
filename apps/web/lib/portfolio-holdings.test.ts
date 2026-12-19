// Run: cd packages/engine && node --import tsx --test ../../apps/web/lib/portfolio-holdings.test.ts
// The stored portfolio's pure rules: validation, keys, caps, the screenshot / broker mappings, valuation and weights.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MAX_POSITIONS,
  benchmarkChange,
  benchmarkStart,
  aiWeights,
  brokerAccountSkipped,
  brokerPosition,
  clampNumber,
  cleanImport,
  costFromGain,
  screenshotGains,
  cleanAccount,
  cleanScreenshotChoice,
  institutionKey,
  isScreenshotAccount,
  placeImport,
  placeScreenshotImport,
  screenshotPlacement,
  cleanPosition,
  contractLabel,
  holdingsOf,
  importSummary,
  occSymbol,
  parseOcc,
  quoteSymbol,
  screenshotImport,
  valuePortfolio,
  watchTickers,
  type PortfolioAccount,
  type PortfolioPosition,
  type Quote,
  type ScreenshotAnswer,
} from "./portfolio-holdings";
import { setupDue } from "./today/setup-due";

const NOW = Date.UTC(2026, 10, 17, 15);
const B = "b_0123456789abcdef01234567";
const acct = (id = B) => ({ id, name: "Individual", institution: "Broker", numberLast4: "123456789", currency: "USD", totalValue: 1000, cash: 10, buyingPower: 20, asOf: "2026-11-17T10:00:00Z" });
const pos = (p: Record<string, unknown>) => ({ accountId: B, kind: "stock", name: "", quantity: 1, ...p });

test("numbers are clamped to finite, bounded values; strings with separators are read", () => {
  assert.equal(clampNumber(1.123456789123, 1e12), 1.12345679);
  assert.equal(clampNumber("1,234.5", 1e12), 1234.5);
  assert.equal(clampNumber(Infinity, 1e12), null);
  assert.equal(clampNumber(2e12, 1e12), null);
  assert.equal(clampNumber(-5, 1e9, { min: 0 }), null);
  assert.equal(clampNumber("abc", 1e9), null);
  const p = cleanPosition(pos({ symbol: "AAPL", quantity: 1e15, price: -3, avgCost: 1e10, marketValue: "12,000.50" }), NOW)!;
  assert.equal(p.quantity, null, "a quantity beyond 1e12 is dropped, not capped");
  assert.equal(p.price, null, "a negative price is dropped");
  assert.equal(p.avgCost, null);
  assert.equal(p.marketValue, 12000.5);
});

test("accounts keep only the last 4 of the number and a known id", () => {
  const r = cleanImport({ source: "broker", accounts: [acct(), { ...acct("b_raw-snaptrade-id") }], positions: [] }, NOW);
  assert.ok(r.ok);
  assert.equal(r.value.accounts.length, 1, "an id that is not ours is dropped");
  assert.equal(r.value.accounts[0]!.numberLast4, "6789");
  assert.deepEqual(cleanImport({ source: "nope", accounts: [], positions: [] }), { ok: false, error: "Unknown import source." });
  const mixed = cleanImport({ source: "screenshot", accounts: [acct(), { id: "screenshot" }], positions: [] }, NOW);
  assert.ok(mixed.ok);
  assert.deepEqual(mixed.value.accounts.map((a) => a.id), ["screenshot"], "accounts of another source are dropped");
  const paper = cleanImport({ source: "csv", accounts: [{ id: "paper" }], positions: [] }, NOW);
  assert.ok(paper.ok && paper.value.accounts.length === 0, "an import never writes the paper account");
});

test("options keep underlying, type, strike, expiry and multiplier; the key is the OCC symbol", () => {
  assert.deepEqual(parseOcc("NVDA  261218C00150000"), { underlying: "NVDA", expiry: "2026-12-18", optionType: "call", strike: 150 });
  assert.equal(occSymbol("NVDA", "2026-12-18", "put", 152.5), "NVDA261218P00152500");
  const fromOcc = cleanPosition(pos({ kind: "option", symbol: "NVDA  261218C00150000", ticker: "NVDA", quantity: 2, multiplier: "100" }), NOW)!;
  assert.equal(fromOcc.symbol, "NVDA261218C00150000");
  assert.equal(fromOcc.ticker, "NVDA");
  assert.deepEqual([fromOcc.optionType, fromOcc.strike, fromOcc.expiry, fromOcc.multiplier], ["call", 150, "2026-12-18", 100]);
  assert.equal(contractLabel(fromOcc), "NVDA 150C 2026-12-18");
  const fromFields = cleanPosition(pos({ kind: "option", symbol: "AAPL", ticker: "AAPL", optionType: "put", strike: 200, expiry: "2027-01-15" }), NOW)!;
  assert.equal(fromFields.symbol, "AAPL270115P00200000");
  assert.equal(cleanPosition(pos({ kind: "option", symbol: "AAPL", ticker: "AAPL", optionType: "put" }), NOW), null, "an option without its full contract is dropped");
});

test("shorts keep a negative quantity; crypto never collides with a stock of the same letters", () => {
  const r = cleanImport(
    {
      source: "broker",
      accounts: [acct()],
      positions: [pos({ symbol: "COIN", quantity: -50 }), pos({ kind: "crypto", symbol: "coin", quantity: 3 }), pos({ kind: "crypto", symbol: "BTC/USD", quantity: 0.5 })],
    },
    NOW,
  );
  assert.ok(r.ok);
  const [short, coin, btc] = r.value.positions;
  assert.equal(short!.quantity, -50);
  assert.deepEqual([coin!.kind, coin!.symbol, coin!.ticker], ["crypto", "COIN", null], "same letters, a different key, no ticker");
  assert.equal(btc!.symbol, "BTC-USD");
  assert.deepEqual(watchTickers(r.value.positions), ["COIN"], "crypto does not feed the ticker list");
});

test("one row per (account, kind, symbol): duplicates add up with cost averaged; at most 200 positions", () => {
  const r = cleanImport({ source: "broker", accounts: [acct()], positions: [pos({ symbol: "AAPL", quantity: 10, avgCost: 100, marketValue: 1500 }), pos({ symbol: "aapl", quantity: 30, avgCost: 140, marketValue: 4500 })] }, NOW);
  assert.ok(r.ok);
  assert.equal(r.value.positions.length, 1);
  assert.deepEqual([r.value.positions[0]!.quantity, r.value.positions[0]!.avgCost, r.value.positions[0]!.marketValue], [40, 130, 6000]);
  const many = Array.from({ length: 260 }, (_, i) => pos({ kind: "crypto", symbol: `C${i}` }));
  const capped = cleanImport({ source: "broker", accounts: [acct()], positions: many }, NOW);
  assert.ok(capped.ok);
  assert.equal(capped.value.positions.length, MAX_POSITIONS);
  assert.deepEqual(cleanImport({ source: "broker", accounts: [acct()], positions: Array.from({ length: 401 }, () => ({})) }), { ok: false, error: "At most 200 positions." });
});

test("the screenshot reader's answer maps to the screenshot account; nothing is computed", () => {
  const answer: ScreenshotAnswer = {
    is_portfolio: true,
    account: { name: "Roth IRA", currency: "usd", total_value: 52000, cash: 1200.5, buying_power: null },
    holdings: [
      { ticker: "AAPL", name: "Apple", kind: "stock", shares: 10, value: 2300, avg_cost: 150, price: 230, unrealized_pnl: 800, currency: null, option_type: null, strike: null, expiry: null, multiplier: null, underlying: null },
      { ticker: "NVDA", name: "NVDA Dec 150 Call", kind: "option", shares: 2, value: null, avg_cost: null, price: 21.1, unrealized_pnl: null, currency: null, option_type: "CALL", strike: 150, expiry: "2026-12-18", multiplier: null, underlying: "NVDA" },
      { ticker: "SPAXX", name: "Fidelity Government Money Market", kind: "fund", shares: 100, value: 100, avg_cost: null, price: null, unrealized_pnl: null, currency: null, option_type: null, strike: null, expiry: null, multiplier: null, underlying: null },
      { ticker: "ETH", name: "Ethereum", kind: "crypto", shares: 1.5, value: null, avg_cost: null, price: null, unrealized_pnl: null, currency: null, option_type: null, strike: null, expiry: null, multiplier: null, underlying: null },
    ],
  };
  const imp = screenshotImport(answer, NOW);
  assert.equal(imp.source, "screenshot");
  assert.deepEqual(imp.accounts[0], { id: "screenshot", source: "screenshot", name: "Roth IRA", institution: null, numberLast4: null, currency: "USD", totalValue: 52000, cash: 1200.5, buyingPower: null, holdingsUnavailable: false, asOf: new Date(NOW).toISOString(), totalGain: null });
  assert.deepEqual(imp.positions.map((p) => [p.kind, p.symbol, p.ticker]), [
    ["stock", "AAPL", "AAPL"],
    ["option", "NVDA261218C00150000", "NVDA"],
    ["crypto", "ETH", null],
  ]);
  assert.equal(imp.positions[1]!.multiplier, null, "a multiplier the screen did not show stays null");
  assert.equal(imp.positions[0]!.currency, "USD", "a row without its own currency takes the account's");
  assert.deepEqual(holdingsOf(imp), [
    { ticker: "AAPL", name: "Apple", shares: 10, value: 2300 },
    { ticker: "NVDA", name: "" },
  ], "the routes' holdings stay one row per ticker for the iPhone app");
  assert.equal(importSummary(imp), "Added 3 positions and 1 account balance.");
});

test("a SnapTrade position maps with P&L from reported price and cost; cash and paper or closed accounts are skipped", () => {
  const option = brokerPosition(
    {
      units: "-2",
      price: "3.5",
      cost_basis: "5",
      currency: "USD",
      instrument: { kind: "option", symbol: "AAPL  270115P00200000", option_type: "PUT", strike_price: "200", expiration_date: "2027-01-15", multiplier: "100", underlying: { kind: "stock", symbol: "AAPL" } },
    },
    B,
    "2026-11-17T10:00:00Z",
  )!;
  assert.equal(option.marketValue, -700);
  assert.equal(option.unrealizedPnl, 300, "a short put that fell gained (3.5 - 5) x -2 x 100");
  const p = cleanPosition(option, NOW)!;
  assert.deepEqual([p.kind, p.symbol, p.ticker, p.optionType, p.quantity], ["option", "AAPL270115P00200000", "AAPL", "put", -2]);
  assert.equal(brokerPosition({ cash_equivalent: true, instrument: { kind: "mutualfund", symbol: "SPAXX" } }, B, null), null);
  assert.equal(brokerPosition({ instrument: { kind: "cash", symbol: "USD" } }, B, null), null);
  const btc = cleanPosition(brokerPosition({ units: "0.5", price: "90000", instrument: { kind: "crypto", symbol: "BTC" } }, B, null), NOW)!;
  assert.deepEqual([btc.kind, btc.symbol, btc.ticker, btc.marketValue, btc.unrealizedPnl], ["crypto", "BTC", null, 45000, null], "no cost basis, no P&L");
  assert.equal(brokerAccountSkipped({ is_paper: true, status: "open" }), true);
  assert.equal(brokerAccountSkipped({ is_paper: false, status: "closed" }), true);
  assert.equal(brokerAccountSkipped({ is_paper: false, status: "open" }), false);
});

const valued = (positions: Partial<PortfolioPosition>[]) =>
  positions.map((p) => cleanPosition({ accountId: B, name: "", currency: "USD", ...p }, NOW)!).filter(Boolean);

test("value = quantity x live price x contract size; weights use the largest currency group, shorts negative", () => {
  const positions = valued([
    { kind: "stock", symbol: "AAPL", quantity: 10, avgCost: 100 },
    { kind: "stock", symbol: "INTC", quantity: -10, avgCost: 50 },
    { kind: "option", symbol: "AAPL261218C00150000", ticker: "AAPL", quantity: 1, avgCost: 10, price: 12 },
    { kind: "stock", symbol: "THYAO.IS", quantity: 10, currency: "TRY" },
    { kind: "crypto", symbol: "BTC", quantity: 0.1, avgCost: 50000 },
  ]);
  const q = (price: number, change: number | null = null): Quote => ({ price, change, changePct: null, currency: "USD", at: NOW, source: "live" });
  const quotes: Record<string, Quote> = { AAPL: q(200, 2), INTC: q(40), "BTC-USD": q(60000), "THYAO.IS": { ...q(300), currency: "TRY" } };
  const v = valuePortfolio(positions, quotes);
  const by = Object.fromEntries(v.positions.map((p) => [p.symbol, p]));
  assert.equal(by.AAPL!.value, 2000);
  assert.equal(by.AAPL!.dayChange, 20);
  assert.equal(by.INTC!.value, -400);
  assert.equal(by.INTC!.unrealized, 100, "a short that fell is a gain");
  assert.equal(by.AAPL261218C00150000!.value, 1200, "no option quote: the import price x 100");
  assert.equal(by.AAPL261218C00150000!.priceSource, "import");
  assert.equal(by["THYAO.IS"]!.weight, null, "another currency has no weight");
  assert.equal(v.weightCurrency, "USD");
  const gross = 2000 + 400 + 1200 + 6000;
  assert.ok(Math.abs(by.AAPL!.weight! - (2000 / gross) * 100) < 1e-9);
  assert.ok(by.INTC!.weight! < 0);
  assert.equal(v.totals[0]!.currency, "USD");
  assert.equal(v.totals[1]!.currency, "TRY", "no FX: the other currency has its own total");
  assert.equal(quoteSymbol({ kind: "stock", symbol: "BRK.B", ticker: "BRK.B", currency: null }), "BRK-B");

  const ai = aiWeights(v);
  assert.deepEqual(ai.find((w) => w.ticker === "AAPL"), { ticker: "AAPL", kind: "equity", weightPct: Math.round(((2000 + 1200) / gross) * 100), unrealisedPct: Math.round(((1000 + 200) / (1000 + 1000)) * 100) });
  assert.deepEqual(ai.find((w) => w.ticker === "BTC"), { ticker: "BTC", kind: "crypto", weightPct: Math.round((6000 / gross) * 100), unrealisedPct: 20 });
  assert.equal(ai.find((w) => w.ticker === "THYAO.IS")!.weightPct, null);
  for (const w of ai) for (const value of Object.values(w)) assert.ok(typeof value !== "number" || Number.isInteger(value), "whole percents only");
});

test("the benchmark window: from the start date, none under a day old, closes then a live price", () => {
  const now = Date.UTC(2026, 10, 17, 15);
  assert.equal(benchmarkStart(["2026-11-14T21:00:00Z", "2026-11-16T10:00:00Z", null], now), "2026-11-14", "the earliest date");
  assert.equal(benchmarkStart([new Date(now - 3_600_000).toISOString()], now), null, "under a day: no comparison");
  assert.equal(benchmarkStart([null], now), null);
  const bars: [string, number][] = [
    ["2026-11-13", 100],
    ["2026-11-14", 110],
    ["2026-11-16", 115.5],
  ];
  assert.equal(Math.round(benchmarkChange(bars, "2026-11-14")! * 100) / 100, 5, "first close on or after the start, to the last close");
  assert.equal(benchmarkChange(bars, "2026-11-15"), null, "only the start's own close: nothing to compare yet");
  assert.equal(Math.round(benchmarkChange(bars, "2026-11-15", 121.275)! * 100) / 100, 5, "a live price ends the window");
  assert.equal(benchmarkChange(bars, "2026-12-01", 120), null, "no close from the start on");
});

/** A reader row with only the figures a Wio screenshot shows: shares, value, the all-time gain and its percent. */
const wio = (ticker: string, shares: number | null, value: number | null, gain: number | null, pct: number | null, kind = "stock") => ({
  ticker, name: "", kind, shares, value, avg_cost: null, price: null, unrealized_pnl: gain, unrealized_pnl_pct: pct, currency: null, option_type: null, strike: null, expiry: null, multiplier: null, underlying: null,
});

test("cost basis from a screenshot: value minus gain, checked against the shown percent within its rounding", () => {
  const aapl = costFromGain(532.32, 32.6, 6.52);
  assert.deepEqual(aapl, { ok: true, cost: 499.72 }, "AAPL $532.32, +$32.60 (6.52%): 32.60 / 499.72 = 6.5236%");
  const mp = costFromGain(377.72, -120.28, 24.15);
  assert.deepEqual(mp, { ok: true, cost: 498 }, "MP $377.72, -$120.28 (24.15%): a loss of 24.15% of $498.00");
  assert.deepEqual(costFromGain(377.72, -120.28, -24.15), { ok: true, cost: 498 }, "a percent read with its minus sign goes with a loss");
  assert.deepEqual(costFromGain(377.72, 120.28, 24.15), { ok: false, reason: "mismatch" }, "a loss read as a gain: 120.28 / 257.44 is 46.7%, caught");
  assert.deepEqual(costFromGain(532.32, 32.6, -6.52), { ok: false, reason: "mismatch" }, "a minus percent on a gain");
  assert.deepEqual(costFromGain(250, 10, 9), { ok: false, reason: "mismatch" }, "10 / 240 is 4.17%, not 9%");
  assert.deepEqual(costFromGain(532.32, 32.6, 6.54), { ok: false, reason: "mismatch" }, "two hundredths off is beyond the rounding of 2-decimal figures");
  assert.deepEqual(costFromGain(532.32, 32.6, 6.5), { ok: true, cost: 499.72 }, "a percent shown with one decimal gets that rounding");
  assert.deepEqual(costFromGain(100, 150, 300), { ok: false, reason: "mismatch" }, "no positive cost");
  assert.deepEqual(costFromGain(532.32, null, 6.52), { ok: false, reason: "missing" });
  assert.deepEqual(costFromGain(532.32, 32.6, null), { ok: false, reason: "missing" }, "a gain without its percent can't be checked");
  assert.deepEqual(costFromGain(null, 32.6, 6.52), { ok: false, reason: "missing" });
  assert.deepEqual(costFromGain(100, 0, 0), { ok: true, cost: 100 });
});

test("a Wio-like screenshot keeps cost basis on the rows that pass, flags the one that does not, asks for the rest; the account keeps its all-time result", () => {
  const answer: ScreenshotAnswer = {
    is_portfolio: true,
    account: { name: "Wio", currency: "USD", total_value: null, cash: null, buying_power: null, total_gain: -125.67 },
    holdings: [wio("AAPL", 2, 532.32, 32.6, 6.52), wio("MP", 6, 377.72, -120.28, 24.15), wio("TSLA", 1, 410.05, -47.99, 10.48), wio("AMD", 1, 250, 10, 9), wio("VOO", 1, 600.4, null, null, "etf")],
  };
  const imp = screenshotImport(answer, NOW);
  const by = (s: string) => imp.positions.find((p) => p.symbol === s)!;
  assert.equal(by("AAPL").avgCost, 249.86, "499.72 over 2 shares");
  assert.equal(by("AAPL").unrealizedPnl, 32.6);
  assert.equal(by("MP").avgCost, 83);
  assert.equal(by("MP").unrealizedPnl, -120.28);
  assert.deepEqual([by("AMD").avgCost, by("AMD").unrealizedPnl, by("AMD").costFlag], [null, null, "mismatch"], "nothing kept for a row that does not add up, and it is flagged");
  assert.deepEqual([by("VOO").avgCost, by("VOO").unrealizedPnl, by("VOO").costFlag], [null, null, null], "no gain shown: left empty, not guessed");
  assert.equal(imp.accounts[0]!.totalGain, -125.67);
  const v = valuePortfolio(imp.positions, { AAPL: { price: 266.16, change: null, changePct: null, currency: "USD", at: NOW, source: "live" } }).positions.find((p) => p.symbol === "AAPL")!;
  assert.deepEqual([v.cost, v.unrealized], [499.72, 32.6], "valued at the screenshot's price, the gain is the one shown");

  const noTotal = screenshotGains({ ...answer, account: { ...answer.account, total_gain: null }, holdings: answer.holdings.slice(0, 3) });
  assert.equal(noTotal.totalGain, -135.67, "no total on screen but every row checked: their sum");
  assert.equal(screenshotGains({ ...answer, account: { ...answer.account, total_gain: null } }).totalGain, null, "no total and a row unchecked: none");
  const off = screenshotGains({ ...answer, account: { ...answer.account, total_gain: -100 }, holdings: answer.holdings.slice(0, 3) });
  assert.deepEqual([off.totalGain, off.totalDisagrees], [-100, true], "a shown total that disagrees with the rows is kept, and flagged");
  const option = screenshotGains({ ...answer, holdings: [wio("NVDA", 1, 1200, 200, 20, "option")] });
  assert.deepEqual(option.rows, [null], "options are left alone: their value carries a contract size");
});

/* ------------------------------------------------------------------ which account a screenshot is */

const shotAnswer = (institution: string | null, accountNumber: string | null = null, tickers = ["AAPL"]): ScreenshotAnswer => ({
  is_portfolio: true,
  account: { name: null, institution, account_number: accountNumber, currency: "USD", total_value: null, cash: null, buying_power: null, total_gain: null },
  holdings: tickers.map((ticker) => ({ ticker, name: "", kind: "stock", shares: 1, value: 100, avg_cost: null, price: null, unrealized_pnl: null, currency: null, option_type: null, strike: null, expiry: null, multiplier: null, underlying: null })),
});
test("screenshot text fields come as \"\" when not shown (HOLDINGS_SCHEMA): read as not shown", () => {
  const imp = screenshotImport(
    {
      is_portfolio: true,
      account: { name: "", institution: "", account_number: "", currency: "USD", total_value: null, cash: null, buying_power: null, total_gain: null },
      holdings: [
        { ticker: "AAPL", name: "", kind: "stock", shares: 2, value: 460, avg_cost: null, price: null, unrealized_pnl: null, currency: "", option_type: null, strike: null, expiry: "", multiplier: null, underlying: "" },
        { ticker: "NVDA", name: "", kind: "option", shares: 1, value: null, avg_cost: null, price: null, unrealized_pnl: null, currency: "", option_type: "call", strike: 150, expiry: "2026-12-18", multiplier: null, underlying: "" },
      ],
    },
    NOW,
  );
  assert.deepEqual([imp.accounts[0]!.id, imp.accounts[0]!.name, imp.accounts[0]!.institution, imp.accounts[0]!.numberLast4], ["screenshot", null, null, null]);
  assert.deepEqual(imp.positions.map((p) => [p.symbol, p.ticker, p.currency]), [
    ["AAPL", "AAPL", "USD"],
    ["NVDA261218C00150000", "NVDA", "USD"],
  ], "a row's empty currency takes the account's; an option's empty underlying falls back to its ticker");
});

const shotAccount = (id: string, institution: string | null, name: string | null = null, numberLast4: string | null = null) =>
  ({ id, source: "screenshot", name, institution, numberLast4 }) as Pick<PortfolioAccount, "id" | "source" | "name" | "institution" | "numberLast4">;

test("screenshot accounts: one per broker account, its id from the broker's name and the last 4; never more of the number", () => {
  assert.equal(institutionKey("Wio Bank"), "wio");
  assert.equal(institutionKey("  WIO "), "wio");
  assert.equal(institutionKey("Interactive Brokers LLC"), "interactivebrokers");
  assert.equal(institutionKey("Banque Société Générale"), "banquesocietegenerale", "accents are dropped");
  assert.equal(institutionKey("Bank"), "bank", "a name made only of filler words keeps them");
  assert.equal(institutionKey("•••"), null);
  assert.equal(institutionKey(null), null);

  const imp = screenshotImport(shotAnswer("Wio Bank", "Account ••••••1234"), NOW);
  assert.deepEqual([imp.accounts[0]!.id, imp.accounts[0]!.institution, imp.accounts[0]!.numberLast4], ["screenshot-wio-1234", "Wio Bank", "1234"]);
  assert.deepEqual(imp.positions.map((p) => p.accountId), ["screenshot-wio-1234"]);
  assert.equal(screenshotImport(shotAnswer("Wio"), NOW).accounts[0]!.id, "screenshot-wio");
  assert.equal(screenshotImport(shotAnswer(null, "••1234"), NOW).accounts[0]!.id, "screenshot", "no broker on screen: the plain id");

  for (const id of ["screenshot", "screenshot-wio", "screenshot-wio-1234", "screenshot-wio-1234-2", "screenshot-2"]) {
    assert.ok(isScreenshotAccount(id), id);
    assert.equal(cleanAccount({ id })?.source, "screenshot", id);
  }
  for (const id of ["screenshot-", "screenshot-WIO", "screenshot_wio", "screenshot-a-b-c-d", "screenshots", "csv-wio"]) {
    assert.ok(!isScreenshotAccount(id), id);
    assert.equal(cleanAccount({ id }), null, id);
  }
});

test("a screenshot of the same broker account updates it in place; another broker is a new account", () => {
  // The first screenshot ever: a new account on the plain id or the broker's.
  assert.deepEqual(screenshotPlacement({ institution: "Wio", numberLast4: null }, []), { ask: false, id: "screenshot-wio", existing: false });
  assert.deepEqual(screenshotPlacement({ institution: null, numberLast4: null }, []), { ask: false, id: "screenshot", existing: false });

  // A stored account read before brokers were (id "screenshot", no institution), named after its broker.
  const legacyWio = shotAccount("screenshot", null, "Wio");
  assert.deepEqual(screenshotPlacement({ institution: "Wio Bank", numberLast4: null }, [legacyWio]), { ask: false, id: "screenshot", existing: true });
  // ... or named otherwise: it may be that account, so the member is asked.
  const legacyRoth = shotAccount("screenshot", null, "Roth IRA");
  assert.deepEqual(screenshotPlacement({ institution: "Wio", numberLast4: null }, [legacyRoth]), { ask: true, newId: "screenshot-wio", candidates: ["screenshot"] });

  // Once it carries its broker, the same broker matches it and another broker is new, with no question.
  const wio = shotAccount("screenshot", "Wio");
  assert.deepEqual(screenshotPlacement({ institution: "WIO", numberLast4: null }, [wio]), { ask: false, id: "screenshot", existing: true });
  assert.deepEqual(screenshotPlacement({ institution: "Interactive Brokers", numberLast4: "9876" }, [wio]), { ask: false, id: "screenshot-interactivebrokers-9876", existing: false });

  // Last 4: a different number at the same broker is another account; a screen without one fits; an exact match wins.
  const wio1234 = shotAccount("screenshot-wio-1234", "Wio", null, "1234");
  assert.deepEqual(screenshotPlacement({ institution: "Wio", numberLast4: "5678" }, [wio1234]), { ask: false, id: "screenshot-wio-5678", existing: false });
  assert.deepEqual(screenshotPlacement({ institution: "Wio", numberLast4: null }, [wio1234]), { ask: false, id: "screenshot-wio-1234", existing: true });
  const wio5678 = shotAccount("screenshot-wio-5678", "Wio", null, "5678");
  const wioNoNumber = shotAccount("screenshot-wio", "Wio");
  assert.deepEqual(screenshotPlacement({ institution: "Wio", numberLast4: null }, [wio1234, wio5678]), { ask: true, newId: "screenshot-wio", candidates: ["screenshot-wio-1234", "screenshot-wio-5678"] });
  assert.deepEqual(screenshotPlacement({ institution: "Wio", numberLast4: "5678" }, [wioNoNumber, wio5678]), { ask: false, id: "screenshot-wio-5678", existing: true });

  // No broker on screen with screenshot accounts stored: asked, never merged by guess.
  assert.deepEqual(screenshotPlacement({ institution: null, numberLast4: null }, [wio, wio1234]), { ask: true, newId: "screenshot-2", candidates: ["screenshot", "screenshot-wio-1234"] });

  // Broker, CSV and paper accounts are never a screenshot's, even with the same institution.
  const broker = { id: "b_0123456789abcdef01234567", source: "broker", name: null, institution: "Wio", numberLast4: null } as const;
  assert.deepEqual(screenshotPlacement({ institution: "Wio", numberLast4: null }, [broker]), { ask: false, id: "screenshot-wio", existing: false });
});

test("ids stay put across re-imports, so only a new broker account brings Make Falcon yours back", () => {
  let stored: Pick<PortfolioAccount, "id" | "source" | "name" | "institution" | "numberLast4">[] = [];
  const importOnce = (answer: ScreenshotAnswer) => {
    const placed = placeScreenshotImport(screenshotImport(answer, NOW), { accounts: stored, positions: [] });
    assert.equal(placed.choice, null);
    const a = placed.import.accounts[0]!;
    // saveImport upserts by id, keeping what the screenshot did not show.
    stored = [...stored.filter((x) => x.id !== a.id), { ...stored.find((x) => x.id === a.id), ...Object.fromEntries(Object.entries(a).filter(([, v]) => v !== null)) } as PortfolioAccount];
    return stored.map((x) => x.id);
  };
  const first = importOnce(shotAnswer("Wio", null, ["AAPL", "MP"]));
  const known = { known: first };
  assert.deepEqual(first, ["screenshot-wio"]);
  assert.equal(setupDue(known, importOnce(shotAnswer("Wio", null, ["AAPL", "MP", "TSLA"]))), false, "the same Wio account again: same id");
  assert.equal(setupDue(known, importOnce(shotAnswer("Wio Bank"))), false);
  assert.equal(setupDue(known, importOnce(shotAnswer("Robinhood", "••4821"))), true, "another broker: a new account");
  assert.deepEqual(stored.map((x) => x.id), ["screenshot-wio", "screenshot-robinhood-4821"]);
});

test("when it is not clear, the import waits on the new id and the member picks; the choice survives the trip to the browser", () => {
  const stored = {
    accounts: [shotAccount("screenshot", null, "Roth IRA"), { id: "csv", source: "csv", name: null, institution: null, numberLast4: null } as const],
    positions: [
      { accountId: "screenshot", symbol: "VOO", marketValue: 600 },
      { accountId: "screenshot", symbol: "AAPL", marketValue: 2300 },
      { accountId: "screenshot", symbol: "MP", marketValue: 380 },
      { accountId: "screenshot", symbol: "TSLA", marketValue: 410 },
      { accountId: "csv", symbol: "NVDA", marketValue: 9000 },
    ],
  };
  const read = screenshotImport(shotAnswer(null, null, ["AMD", "INTC"]), NOW);
  const placed = placeScreenshotImport(read, stored);
  assert.deepEqual(placed.choice, { newId: "screenshot-2", options: [{ id: "screenshot", label: "Roth IRA", symbols: ["AAPL", "VOO", "TSLA"], positions: 4 }] });
  assert.deepEqual(placed.import.positions.map((p) => p.accountId), ["screenshot-2", "screenshot-2"], "saved as is, it never touches a stored account");

  const wire = JSON.parse(JSON.stringify(placed.choice));
  assert.deepEqual(cleanScreenshotChoice(wire), placed.choice);
  assert.equal(cleanScreenshotChoice(null), null);
  assert.equal(cleanScreenshotChoice({ newId: "b_0123456789abcdef01234567", options: wire.options }), null, "only screenshot ids");
  assert.equal(cleanScreenshotChoice({ newId: "screenshot-2", options: [{ id: "csv", label: "x" }] }), null, "nothing left to pick");

  const picked = placeImport(placed.import, "screenshot");
  assert.deepEqual([picked.accounts[0]!.id, ...picked.positions.map((p) => p.accountId)], ["screenshot", "screenshot", "screenshot"]);
  assert.equal(placeImport(placed.import, "csv"), placed.import, "never onto an account that is not a screenshot's");
  const csv = cleanImport({ source: "csv", accounts: [{ id: "csv" }], positions: [] }, NOW);
  assert.ok(csv.ok);
  assert.equal(placeImport(csv.value, "screenshot"), csv.value);
});
