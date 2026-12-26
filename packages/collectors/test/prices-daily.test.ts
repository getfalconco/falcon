import assert from "node:assert/strict";
import zlib from "node:zlib";
import { describe, it } from "node:test";
import { DatabentoClient, type HttpFn, type HttpResponseLike } from "../src/shared/databento.ts";
import { SpendGuard } from "../src/shared/spend.ts";
import { BENCHMARK_ETFS, barsToRows, chunkSessions, detectSplits, pricesLine, pricesUniverse, storedThreshold, MAX_SYMBOLS, reverseDivisor, collectPrices, toDatabentoSymbol } from "../src/sources/prices/collect.ts";
import { PriceBook, type DayBar, type PriceRow } from "../src/sources/prices/types.ts";

const zstd = (zlib as unknown as { zstdCompressSync: (b: Buffer) => Buffer }).zstdCompressSync;
const noSleep = async () => {};
const NOW = Date.parse("2026-11-16T22:00:00Z");

function response(status: number, body: string | Buffer): HttpResponseLike {
  const buf = typeof body === "string" ? Buffer.from(body) : body;
  return {
    status,
    headers: { get: () => null },
    text: async () => buf.toString("utf8"),
    arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer,
  };
}

const addDay = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** A fake Databento: dataset range ends `end`; get_range answers one bar per symbol per weekday in [start, end). */
function fakeDatabento(price: number, end = "2026-11-14", status: number | null = null, silent: ReadonlySet<string> = new Set()) {
  const calls: Array<{ endpoint: string; method: string; start: string; end: string; symbols: string[] }> = [];
  const http: HttpFn = async (url, init) => {
    const endpoint = url.split("?")[0]!.split("/").pop()!;
    const p = new URLSearchParams(init.method === "GET" ? url.split("?")[1] ?? "" : init.body ?? "");
    const symbols = (p.get("symbols") ?? "").split(",").filter(Boolean);
    calls.push({ endpoint, method: init.method, start: p.get("start") ?? "", end: p.get("end") ?? "", symbols });
    if (endpoint === "metadata.get_dataset_range") return response(200, JSON.stringify({ start: "2024-07-01", end: `${end}T00:00:00Z`, schema: { "ohlcv-1d": { start: "2024-07-01", end: `${end}T00:00:00.000000000Z` } } }));
    if (endpoint === "metadata.get_cost") return response(200, JSON.stringify(price));
    if (status !== null) return response(status, '{"detail":"Insufficient credit: add a payment method"}');
    const lines: string[] = [];
    for (let d = p.get("start")!.slice(0, 10); d < p.get("end")!.slice(0, 10); d = addDay(d, 1)) {
      const w = new Date(`${d}T00:00:00Z`).getUTCDay();
      if (w === 0 || w === 6) continue;
      symbols.forEach((sym, i) => {
        if (silent.has(sym)) return;
        lines.push(JSON.stringify({ hd: { ts_event: `${d}T00:00:00.000000000Z`, rtype: 35, publisher_id: 90, instrument_id: i + 1 }, open: "10.5", high: "11", low: "10", close: "10.75", volume: "1000", symbol: sym }));
      });
    }
    return response(200, zstd(Buffer.from(lines.join("\n") + "\n")));
  };
  return { http, calls, ranges: () => calls.filter((c) => c.endpoint === "timeseries.get_range") };
}

const client = (http: HttpFn, maxUsd = 50) => new DatabentoClient({ http, apiKey: "test", sleep: noSleep, guard: new SpendGuard(maxUsd) });
/** Keeps what a run returns, as a caller passing `previous` to the next one would. */
const keep = () => {
  const rows: PriceRow[] = [];
  return { rows, onRows: (r: PriceRow[]) => void rows.push(...r) };
};

/** Bars with a steady price, then `jump` applied from `at` on, with that session's volume times `volX`. */
function series(n: number, at: number, jump: number, volX: number): DayBar[] {
  const out: DayBar[] = [];
  let d = "2025-03-03";
  for (let i = 0; i < n; i++) {
    while ([0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay())) d = addDay(d, 1);
    const p = i >= at ? 100 * jump : 100;
    const v = i === at ? 1_000_000 * volX : 1_000_000;
    out.push({ date: d, open: p * 1.001, high: p * 1.01, low: p * 0.99, close: p, volume: v });
    d = addDay(d, 1);
  }
  return out;
}

describe("helpers", () => {
  it("universe: the 11 SPDR sector ETFs and SPY are always in it", () => {
    assert.deepEqual(BENCHMARK_ETFS, ["SPY", "XLB", "XLC", "XLE", "XLF", "XLI", "XLK", "XLP", "XLRE", "XLU", "XLV", "XLY"]);
    const u = pricesUniverse(["NVDA", "AAPL", "XLK"]);
    for (const t of BENCHMARK_ETFS) assert.ok(u.includes(t), t);
    assert.equal(u.filter((t) => t === "XLK").length, 1);
    // --max limits the stocks, never the benchmark ETFs.
    const capped = pricesUniverse(["AAPL", "NVDA", "ZTS"], 1);
    assert.deepEqual(capped, ["AAPL", ...BENCHMARK_ETFS].sort());
  });

  it("symbols: graph form to Databento form", () => {
    assert.equal(toDatabentoSymbol("BRK-B"), "BRK.B");
    assert.equal(toDatabentoSymbol("NVDA"), "NVDA");
  });

  it("chunks: runs of consecutive sessions to fetch, at most `size` long", () => {
    const all = ["a", "b", "c", "d", "e", "f", "g"];
    assert.deepEqual(chunkSessions(all, new Set(["a", "b", "c", "e", "f", "g"]), 2), [["a", "b"], ["c"], ["e", "f"], ["g"]]);
    assert.deepEqual(chunkSessions(all, new Set(), 5), []);
    assert.deepEqual(chunkSessions(all, new Set(all), 1).length, 7);
  });

  it("rows: symbols mapped back, unknown symbols and bad bars dropped", () => {
    const bars = new Map([
      ["BRK.B", new Map([["2026-11-13", { open: 1, high: 2, low: 0.5, close: 1.5, volume: 10 }]])],
      ["ZZZ", new Map([["2026-11-13", { open: 1, high: 2, low: 0.5, close: 1.5, volume: 10 }]])],
      ["AAPL", new Map([["2026-11-13", { open: 1, high: 2, low: 0.5, close: 0, volume: 10 }]])],
    ]);
    const rows = barsToRows(bars, new Map([["BRK.B", "BRK-B"], ["AAPL", "AAPL"]]));
    assert.deepEqual(rows, [{ ticker: "BRK-B", date: "2026-11-13", open: 1, high: 2, low: 0.5, close: 1.5, volume: 10, source: "EQUS.SUMMARY" }]);
  });
});

describe("split detection", () => {
  it("finds a 10-for-1 and a 1-for-20 with ordinary dollar volume", () => {
    // 10-for-1: price / 10, share volume x 10 (dollar volume flat).
    const fwd = detectSplits("NVDA", series(30, 20, 0.1, 10));
    assert.equal(fwd.length, 1);
    assert.equal(fwd[0]!.ratio, 10);
    assert.equal(fwd[0]!.ticker, "NVDA");
    const rev = detectSplits("XYZ", series(30, 20, 20, 1 / 20));
    assert.equal(rev.length, 1);
    assert.equal(rev[0]!.ratio, 0.05);
  });

  it("a 2-for-1 is found, a 50% crash on heavy dollar volume is not", () => {
    assert.equal(detectSplits("A", series(30, 20, 0.5, 2))[0]?.ratio, 2);
    // Halving on 10x share volume = 5x dollar volume: a crash.
    assert.deepEqual(detectSplits("B", series(30, 20, 0.5, 10)), []);
  });

  it("reverse splits: sold hard still found, a genuine 5x jump on huge volume is not", () => {
    // 1-for-10, then sold off 25% on the day with 6x the usual dollar volume.
    const sold = series(30, 20, 10, 0.8).map((b, i) => (i === 20 ? { ...b, close: b.close * 0.75 } : b));
    assert.equal(detectSplits("R", sold)[0]?.ratio, 0.1);
    // +400% (biotech data) on 500x dollar volume.
    assert.deepEqual(detectSplits("J", series(30, 20, 5, 100)), []);
  });

  it("reverse ratios: the nearest when exact, else the roundest within tolerance", () => {
    assert.equal(reverseDivisor(Math.log(16.2), 0.12), 16);
    assert.equal(reverseDivisor(Math.log(9.46), 0.12), 10);
    assert.equal(reverseDivisor(Math.log(15.5), 0.12), 15);
    assert.equal(reverseDivisor(Math.log(3.6), 0.05), null);
  });

  it("the SPDR sector ETF 2-for-1 of 2025-12-05 (stored XLK bars) is found at ratio 2", () => {
    // XLK in prices_daily: 20 ordinary sessions near 290, then 2025-12-04 close 291.07, 2025-12-05 open 146.21 close 146.6, share volume up ~1.3x.
    const before: DayBar[] = Array.from({ length: 20 }, (_, i) => ({ date: addDay("2025-11-05", i), open: 289, high: 292, low: 287, close: 290, volume: 11_000_000 }));
    const bars: DayBar[] = [...before, { date: "2025-12-04", open: 290.38, high: 292, low: 289, close: 291.07, volume: 4_997_634 }, { date: "2025-12-05", open: 146.21, high: 147.5, low: 145.9, close: 146.6, volume: 6_627_969 }];
    const found = detectSplits("XLK", bars);
    assert.equal(found.length, 1);
    assert.equal(found[0]!.date, "2025-12-05");
    assert.equal(found[0]!.ratio, 2);
    // Split-adjusted (prices before divided by 2), the day is +0.72%: an ordinary session, not a -50% loss.
    assert.ok(Math.abs(146.6 / (291.07 / 2) - 1 - 0.0073) < 0.001);
  });

  it("ordinary moves, odd ratios and too little history are left alone", () => {
    assert.deepEqual(detectSplits("C", series(30, 20, 0.8, 1)), []);
    assert.deepEqual(detectSplits("D", series(30, 20, 0.43, 2.3)), []);
    assert.deepEqual(detectSplits("E", series(4, 2, 0.1, 10)), []);
  });
});

describe("collectPrices", () => {
  it("daily: fetches each session not given in previous, one request each, POSTs get_cost, counts spend", async () => {
    const fake = fakeDatabento(0.0025);
    // 2026-11-12 was bought before for both tickers.
    const previous = ["AAPL", "BRK-B"].map((t) => ({ ticker: t, date: "2026-11-12", open: 1, high: 1, low: 1, close: 1, volume: 1, source: "EQUS.SUMMARY" }));
    const got = keep();
    const s = await collectPrices({ client: client(fake.http), previous, onRows: got.onRows, tickers: ["AAPL", "BRK-B"], mode: "daily", nowMs: NOW });
    assert.equal(s.to, "2026-11-13");
    assert.equal(s.from, "2026-11-03");
    assert.equal(s.stored, 1);
    assert.equal(s.bought, 8);
    assert.equal(fake.ranges().length, 8);
    assert.ok(fake.ranges().every((c) => c.symbols.includes("BRK.B")));
    assert.ok(fake.calls.filter((c) => c.endpoint === "metadata.get_cost").every((c) => c.method === "POST"));
    assert.equal(s.rows, 16);
    assert.ok(got.rows.some((r) => r.ticker === "BRK-B" && r.date === "2026-11-13"));
    assert.ok(Math.abs(s.spendUsd - 0.02) < 1e-9);
    assert.match(s.line, /8 of 9 sessions/);

    // A second run given both buys nothing.
    const again = await collectPrices({ client: client(fake.http), previous: [...previous, ...got.rows], tickers: ["AAPL", "BRK-B"], mode: "daily", nowMs: NOW });
    assert.equal(again.bought, 0);
    assert.equal(fake.ranges().length, 8);
    // Without them it buys the same sessions again: nothing is remembered.
    const blind = await collectPrices({ client: client(fake.http), tickers: ["AAPL", "BRK-B"], mode: "daily", nowMs: NOW });
    assert.equal(blind.bought, 9);
  });

  it("backfill: chunks of sessions from the dataset start", async () => {
    const fake = fakeDatabento(0.15, "2024-10-01");
    const s = await collectPrices({ client: client(fake.http), tickers: ["AAPL"], mode: "backfill", nowMs: NOW, chunkSessions: 30 });
    assert.equal(s.from, "2024-07-01");
    assert.equal(s.to, "2024-09-30");
    assert.equal(fake.ranges().length, Math.ceil(s.sessions / 30));
    assert.equal(fake.ranges()[0]!.start, "2024-07-01");
    assert.equal(s.bought, s.sessions);
  });

  it("sessions already had are judged against the tickers that trade: symbols with no bars never force a rebuy", async () => {
    // 10 tickers, 3 of which never trade (a pending IPO, a delisted name): 7 rows a session is 70%, under DONE_SHARE.
    const tickers = ["AAA", "BBB", "CCC", "DDD", "EEE", "FFF", "GGG", "XIPO", "XGONE", "XOTC"];
    const fake = fakeDatabento(0.01, "2024-08-01", null, new Set(["XIPO", "XGONE", "XOTC"]));
    const got = keep();
    const first = await collectPrices({ client: client(fake.http), onRows: got.onRows, tickers, mode: "backfill", nowMs: NOW });
    assert.equal(first.bought, first.sessions);
    const n = fake.ranges().length;
    const again = await collectPrices({ client: client(fake.http), previous: got.rows, tickers, mode: "backfill", nowMs: NOW });
    assert.equal(again.bought, 0);
    assert.equal(again.stored, again.sessions);
    assert.equal(fake.ranges().length, n);
  });

  it("a universe over Databento's 2,000-symbol limit goes in batches, priced and pulled", async () => {
    const tickers = Array.from({ length: 4118 }, (_, i) => `T${i}`);
    const fake = fakeDatabento(0.001, "2024-07-04");
    const s = await collectPrices({ client: client(fake.http), tickers, mode: "backfill", nowMs: NOW });
    assert.equal(s.sessions, 3);
    assert.deepEqual(fake.ranges().map((r) => r.symbols.length), [2000, 2000, 118]);
    assert.ok(fake.calls.filter((c) => c.endpoint === "metadata.get_cost").every((c) => c.symbols.length <= MAX_SYMBOLS));
    assert.equal(s.bought, 3);
    assert.equal(s.rows, 3 * 4118);
    const priced = fakeDatabento(0.001, "2024-07-04");
    const p = await collectPrices({ client: client(priced.http), tickers, mode: "backfill", nowMs: NOW, dryRun: true });
    assert.equal(p.requests, 3);
    assert.equal(priced.ranges().length, 0);
  });

  it("threshold of a session already had: DONE_SHARE of the best-covered session, or of the whole list when there is none", () => {
    assert.equal(storedThreshold(10, 0), 8);
    assert.equal(storedThreshold(10, 7), 5);
    assert.equal(storedThreshold(5743, 1632), 1305);
    assert.equal(storedThreshold(12, 40), 9);
    assert.equal(storedThreshold(1, 0), 1);
  });

  it("the budget stops the run before a pull would pass it, and what was bought is returned", async () => {
    const fake = fakeDatabento(0.4);
    const got = keep();
    const s = await collectPrices({ client: client(fake.http, 1), onRows: got.onRows, tickers: ["AAPL"], mode: "daily", nowMs: NOW });
    assert.match(s.stopped ?? "", /spent of/);
    assert.equal(s.bought, 2);
    assert.equal(fake.ranges().length, 2);
    assert.equal(got.rows.length, 2);
    assert.ok(s.spendUsd <= 1);
  });

  it("without a budget nothing is bought", async () => {
    const fake = fakeDatabento(0.0025);
    const s = await collectPrices({ client: client(fake.http, 0), tickers: ["AAPL"], mode: "daily", nowMs: NOW });
    assert.match(s.stopped ?? "", /no spending is allowed/);
    assert.equal(s.bought, 0);
    assert.equal(fake.ranges().length, 0);
  });

  it("billing refusal stops quietly with the account error", async () => {
    const fake = fakeDatabento(0.0025, "2026-11-14", 402);
    const s = await collectPrices({ client: client(fake.http), tickers: ["AAPL"], mode: "daily", nowMs: NOW });
    assert.match(s.accountError ?? "", /billing/);
    assert.equal(s.rows, 0);
  });

  it("dry run: priced, nothing bought", async () => {
    const fake = fakeDatabento(0.0025);
    const s = await collectPrices({ client: client(fake.http, 0), tickers: ["AAPL"], mode: "daily", nowMs: NOW, dryRun: true });
    assert.equal(fake.ranges().length, 0);
    assert.equal(s.rows, 0);
    assert.equal(s.spendUsd, 0);
    assert.ok(Math.abs(s.pricedUsd - 0.0225) < 1e-9);
    assert.match(pricesLine(s, true), /would cost/);
  });

  it("detects a split against the bars of an earlier run", () => {
    const rows = series(30, 25, 0.25, 4).map((b) => ({ ticker: "AAPL", ...b, source: "EQUS.SUMMARY" }));
    const book = new PriceBook(rows.slice(0, 25));
    book.add(rows.slice(25));
    const found = detectSplits("AAPL", book.bars("2025-01-01", "2026-12-31", ["AAPL"]).get("AAPL")!);
    assert.equal(found.length, 1);
    assert.equal(found[0]!.ratio, 4);
  });
});
