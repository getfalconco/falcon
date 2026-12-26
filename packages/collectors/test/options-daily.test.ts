import assert from "node:assert/strict";
import zlib from "node:zlib";
import { describe, it } from "node:test";
import { DatabentoError, accountProblem, type HttpFn, type HttpResponseLike } from "../src/shared/databento.ts";
import { optionsBlock, type TickerOptions } from "../src/sources/options/cards.ts";
import { mapPool, noOptionsListed, priceChains, NO_OPTIONS_LISTED, type KnownEntry, type Snapshot } from "../src/sources/options/chains.ts";
import { collectOptions } from "../src/sources/options/collect.ts";
import { universeTickers } from "../src/shared/tickers.ts";
import type { MarketData } from "../src/sources/options/market.ts";
import { fromMetrics, ivPercentile, knownFromRow, OptionsRows, skipMetrics, toMetrics, trimTerm, MIN_IV_DAYS } from "../src/sources/options/rows.ts";
import { KeptRows, fakeClient } from "./helpers.ts";

const zstd = (zlib as unknown as { zstdCompressSync: (b: Buffer) => Buffer }).zstdCompressSync;
const NOW = Date.parse("2026-11-15T12:00:00Z");
const SNAP: Snapshot = { date: "2026-11-13", minute: 945, asOfMs: Date.parse("2026-11-13T20:45:00Z"), label: "2026-11-13 15:45 ET" };

function response(status: number, body: string | Buffer): HttpResponseLike {
  const buf = typeof body === "string" ? Buffer.from(body) : body;
  return {
    status,
    headers: { get: () => null },
    text: async () => buf.toString("utf8"),
    arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer,
  };
}

/** An empty-ish body: one ohlcv record, which carries no OPRA quotes (every name ends "no quotes at the snapshot"). */
const BAR = { hd: { ts_event: "2026-11-13T00:00:00.000000000Z", rtype: 35, publisher_id: 31, instrument_id: 1 }, open: "1", high: "1", low: "1", close: "1", volume: "7", symbol: "X" };
const body = () => zstd(Buffer.from(JSON.stringify(BAR) + "\n"));

type Call = { endpoint: string; symbols: string[]; schema: string };

/** A fake Databento: get_cost answers `price` (per request), get_range answers `rangeStatus(symbols)` or the empty body. */
function fakeDatabento(price: number, rangeStatus: (symbols: string[]) => number | null = () => null) {
  const calls: Call[] = [];
  const http: HttpFn = async (url, init) => {
    const endpoint = url.split("?")[0]!.split("/").pop()!;
    const params = new URLSearchParams(init.method === "GET" ? url.split("?")[1] ?? "" : init.body ?? "");
    const symbols = (params.get("symbols") ?? "").split(",").filter(Boolean);
    calls.push({ endpoint, symbols, schema: params.get("schema") ?? "" });
    if (endpoint === "metadata.get_dataset_range") return response(200, JSON.stringify({ start: "2013-01-01", end: "2026-11-15T00:00:00Z", schema: {} }));
    if (endpoint === "metadata.get_cost") return response(200, JSON.stringify(price));
    const st = rangeStatus(symbols);
    if (st !== null) return response(st, st === 402 ? '{"detail":"Insufficient credit: add a payment method"}' : "<html>504 Gateway Time-out</html>");
    return response(200, body());
  };
  const quotePulls = () => calls.filter((c) => c.endpoint === "timeseries.get_range" && c.schema === "cbbo-1m");
  return { http, calls, quotePulls };
}

const T = (ticker: string, iv = 0.4): TickerOptions => ({
  ticker,
  date: "2026-11-13",
  asOf: "2026-11-13T20:45:00.000Z",
  spot: 100,
  spotSource: "itch",
  atmIv30: iv,
  skew: 0.03,
  cpSpread: -0.01,
  beta: 1.2,
  vix: 0.18,
  term: [
    { expiration: "2026-11-20", days: 7, iv },
    { expiration: "2026-12-18", days: 35, iv },
    { expiration: "2027-03-19", days: 126, iv },
    { expiration: "2027-06-18", days: 217, iv },
  ],
});

const tickers = (n: number) => Array.from({ length: n }, (_, i) => `T${String.fromCharCode(65 + Math.floor(i / 26))}${String.fromCharCode(65 + (i % 26))}`);

describe("universe and helpers", () => {
  it("universe: the graph's US listings, sorted, without preferreds", () => {
    assert.deepEqual(universeTickers({ names: { NVDA: "", "BRK-B": "", "PCG-PE": "", "SCE-PG": "", aapl: "", "MOG-A": "", TOOLONGX: "" } }), ["AAPL", "BRK-B", "MOG-A", "NVDA"]);
  });

  it("mapPool keeps input order and the limit", async () => {
    let active = 0;
    let peak = 0;
    const out = await mapPool([5, 1, 3, 2, 4], 2, async (x) => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, x));
      active--;
      return x * 10;
    });
    assert.deepEqual(out, [50, 10, 30, 20, 40]);
    assert.equal(peak, 2);
  });

  it("account problems: 401/402/403 and billing words, not a 504 or a 422", () => {
    assert.match(accountProblem(new DatabentoError(402, "Databento timeseries.get_range HTTP 402: payment required"))!, /billing/);
    assert.match(accountProblem(new DatabentoError(401, "x"))!, /API key/);
    assert.match(accountProblem(new DatabentoError(400, "Databento HTTP 400: insufficient credit balance"))!, /billing/);
    assert.equal(accountProblem(new DatabentoError(504, "gateway time-out")), null);
    assert.equal(accountProblem(new DatabentoError(422, "symbol did not resolve")), null);
    assert.equal(accountProblem(new Error("payment")), null);
  });
});

describe("rows: IV percentile, metrics, reuse", () => {
  it("IV percentile: null under 20 days, ties count half", () => {
    assert.equal(ivPercentile(Array(MIN_IV_DAYS - 1).fill(0.3), 0.5), null);
    const h = Array.from({ length: 20 }, (_, i) => 0.2 + i * 0.01); // 0.20 .. 0.39
    assert.equal(ivPercentile(h, 0.5), 100);
    assert.equal(ivPercentile(h, 0.1), 0);
    assert.equal(ivPercentile(h, 0.295), 50);
    assert.equal(ivPercentile(Array(20).fill(0.3), 0.3), 50);
  });

  it("term trimmed after the first expiry past 120 days; metrics round-trip to the same card block", () => {
    assert.deepEqual(trimTerm(T("A").term).map((p) => p.days), [7, 35, 126]);
    const t = T("KLAC", 0.631);
    const m = toMetrics(t, []);
    assert.equal(m.ivPct, null);
    assert.equal(m.block.atmIv, 63.1);
    const back = fromMetrics("KLAC", "2026-11-13", JSON.parse(JSON.stringify(m)));
    assert.deepEqual(optionsBlock(back), optionsBlock(t));
    const m2 = toMetrics(t, Array(25).fill(0.5));
    assert.equal(m2.ivPct, 100);
    assert.equal(m2.block.ivPct, 100);
    assert.equal(optionsBlock(fromMetrics("KLAC", "2026-11-13", m2)).ivPct, 100);
  });

  it("rows: records get their percentile from earlier days, skips are kept, days past the lookback do not count", () => {
    const rows = new OptionsRows();
    for (let i = 0; i < 25; i++) {
      const d = new Date(Date.parse("2026-09-01T00:00:00Z") + i * 86_400_000).toISOString().slice(0, 10);
      rows.add(d, new Map([["NVDA", { ...T("NVDA", 0.3 + i * 0.001), date: d }]]));
    }
    const added = rows.add("2026-11-13", new Map<string, KnownEntry>([["NVDA", T("NVDA", 0.9)], ["BF-B", { skip: "poor chain: only 7 contracts with an IV" }]]));
    assert.deepEqual(added.map((r) => [r.ticker, r.date, r.skip]), [["NVDA", "2026-11-13", null], ["BF-B", "2026-11-13", "poor chain: only 7 contracts with an IV"]]);
    const known = rows.known("2026-11-13", ["NVDA", "BF-B", "AMD"]);
    assert.equal(known.size, 2);
    assert.deepEqual(known.get("BF-B"), { skip: "poor chain: only 7 contracts with an IV" });
    assert.equal((known.get("NVDA") as TickerOptions).ivPct, 100);
    const late = rows.add("2026-12-20", new Map([["NVDA", { ...T("NVDA", 0.9), date: "2026-12-20" }]]));
    assert.equal((late[0]!.metrics as { ivPct: number | null }).ivPct, null, "September is more than 92 days back");
  });
});

describe("priceChains: batching", () => {
  it("splits into batches of the given size, in flight at most pullConcurrency", async () => {
    const { http, quotePulls } = fakeDatabento(0.001);
    const client = fakeClient(http);
    const out = await priceChains(tickers(10), { client, market: null, snapshot: SNAP, batchSize: 4, pullConcurrency: 3 });
    assert.deepEqual(quotePulls().map((c) => c.symbols.length), [4, 4, 2]);
    assert.equal(out.batches, 3);
    // The fake answers no OPRA records: every name is a data skip, kept as a row.
    assert.equal(out.skipped.filter((s) => s.why === "no quotes at the snapshot").length, 10);
    assert.equal(out.fresh.size, 10);
    // Parent symbology, one OPRA root per name.
    assert.ok(quotePulls().every((c) => c.symbols.every((s) => s.endsWith(".OPT"))));
  });

  it("a failed batch (gateway timeout) is retried name by name", async () => {
    const { http, quotePulls } = fakeDatabento(0.001, (symbols) => (symbols.length > 1 ? 504 : null));
    const client = fakeClient(http);
    const out = await priceChains(tickers(3), { client, market: null, snapshot: SNAP, batchSize: 3 });
    assert.deepEqual(quotePulls().map((c) => c.symbols.length).sort(), [1, 1, 1, 3]); // the batch once (no retry of a timeout), then 3 singles
    assert.equal(out.fresh.size, 3);
    assert.equal(out.stopped, null);
    // The failed batch was reserved and released: nothing counted for it.
    assert.ok(Math.abs(client.guard.spentUsd - 0.003) < 1e-9);
  });

  it("known entries are reused and never pulled", async () => {
    const { http, quotePulls } = fakeDatabento(0.001);
    const client = fakeClient(http);
    const known = new Map<string, KnownEntry>([["AAA", T("AAA")], ["BBB", { skip: "poor chain: x" }]]);
    const out = await priceChains(["AAA", "BBB", "CCC"], { client, market: null, snapshot: SNAP, known });
    assert.equal(out.reused, 1);
    assert.deepEqual(quotePulls().map((c) => c.symbols), [["CCC.OPT"]]);
    assert.ok(out.result.has("AAA"));
  });

  it("a billing refusal stops quietly with the account error; nothing throws", async () => {
    const { http, quotePulls } = fakeDatabento(0.001, () => 402);
    const client = fakeClient(http);
    const out = await priceChains(tickers(12), { client, market: null, snapshot: SNAP, batchSize: 4 });
    assert.match(out.accountError ?? "", /billing/);
    assert.equal(out.stopped, out.accountError);
    assert.equal(quotePulls().length, 1);
    assert.equal(out.skipped.filter((s) => s.why === "Databento refused").length, 12);
    assert.equal(client.guard.spentUsd, 0); // reserved, then released
  });

  it("the deadline starts no new batch", async () => {
    const { http, quotePulls } = fakeDatabento(0.001);
    const client = fakeClient(http);
    const out = await priceChains(tickers(8), { client, market: null, snapshot: SNAP, batchSize: 4, deadlineMs: Date.now() - 1 });
    assert.equal(quotePulls().length, 0);
    assert.equal(out.stopped, "time limit reached");
    assert.equal(out.skipped.filter((s) => s.why === "time limit").length, 8);
  });
});

describe("collectOptions: budget and earlier rows", () => {
  const setup = (price: number, maxUsd = 1000) => {
    const fake = fakeDatabento(price);
    return { ...fake, client: fakeClient(fake.http, maxUsd), store: new KeptRows() };
  };

  it("names already given for the session are not bought; data skips come back as rows", async () => {
    const { client, store, quotePulls } = setup(0.002);
    store.seed("2026-11-13", [["TAA", T("TAA")]]);
    const s = await collectOptions({ client, market: null, ...store.io, sessions: 1, tickers: tickers(6), nowMs: NOW, batchSize: 4 });
    assert.equal(s.stored, 1);
    assert.equal(s.wanted, 5);
    assert.deepEqual(quotePulls().flatMap((c) => c.symbols).sort(), ["TAB.OPT", "TAC.OPT", "TAD.OPT", "TAE.OPT", "TAF.OPT"]);
    assert.equal(store.rows.length, 6);
    assert.ok(s.spendUsd > 0);
    assert.match(s.line, /^options: 0 of 5 names priced at 2026-11-13 15:45 ET; universe 6, already had 1/);

    // A second run given those rows buys nothing; one without them buys them again.
    const again = await collectOptions({ client, market: null, ...store.io, sessions: 1, tickers: tickers(6), nowMs: NOW + 3_600_000 });
    assert.equal(again.wanted, 0);
    assert.equal(again.spendUsd, 0);
    const blind = await collectOptions({ client, market: null, sessions: 1, tickers: tickers(6), nowMs: NOW + 3_600_000 });
    assert.equal(blind.wanted, 6);
    assert.ok(blind.spendUsd > 0);
  });

  it("the budget stops the run quietly before the pull that would pass it, and what was priced is returned", async () => {
    const { client, store, quotePulls } = setup(3, 7);
    const s = await collectOptions({ client, market: null, ...store.io, sessions: 1, tickers: tickers(12), nowMs: NOW, batchSize: 4 });
    assert.equal(s.spendUsd, 6);
    assert.equal(quotePulls().length, 2);
    assert.match(s.stopped ?? "", /spent of/);
    assert.equal(s.skipped.filter((x) => x.why === "cap").length, 4);
    assert.equal(store.rows.length, 8);
    assert.match(s.line, /\$6\.00 spent$/);
  });

  it("without a budget nothing is pulled", async () => {
    const { client, store, quotePulls } = setup(0.002, 0);
    const s = await collectOptions({ client, market: null, ...store.io, sessions: 1, tickers: tickers(4), nowMs: NOW });
    assert.match(s.stopped ?? "", /no spending is allowed/);
    assert.equal(quotePulls().length, 0);
  });

  it("dry run: get_cost for every batch, nothing bought", async () => {
    const { client, store, calls } = setup(0.01, 0);
    const s = await collectOptions({ client, market: null, ...store.io, sessions: 1, tickers: tickers(9), nowMs: NOW, batchSize: 4, dryRun: true });
    assert.equal(calls.filter((c) => c.endpoint === "timeseries.get_range").length, 0);
    assert.ok(Math.abs(s.pricedUsd - 0.06) < 1e-9, "three quote pulls and their three spot pulls");
    assert.equal(store.rows.length, 0);
    assert.match(s.line, /dry run/);
  });
});

describe("collectOptions: backfill and earnings straddles", () => {
  const setup = () => {
    const fake = fakeDatabento(0.001);
    return { ...fake, client: fakeClient(fake.http), store: new KeptRows() };
  };

  it("fills the missed sessions, each at its own 15:45 (names already stored cost nothing)", async () => {
    const { client, store, quotePulls, calls } = setup();
    store.seed("2026-11-12", tickers(3).map((t) => [t, T(t)]));
    const s = await collectOptions({ client, market: null, ...store.io, sessions: 3, tickers: tickers(3), nowMs: NOW });
    assert.deepEqual(s.sessions.map((x) => x.date), ["2026-11-11", "2026-11-12", "2026-11-13"]);
    assert.equal(s.sessions[1]!.stored, 3);
    // Two sessions pulled, each window ending at that session's 15:46 New York.
    const ranges = calls.filter((c) => c.endpoint === "timeseries.get_range" && c.schema === "cbbo-1m");
    assert.equal(quotePulls().length, 2);
    assert.equal(ranges.length, 2);
    assert.equal(s.snapshot, "2026-11-13 15:45 ET");
  });

  it("a name reporting after the snapshot session is priced that session, outside the universe too; a stored row without its straddle is priced again", async () => {
    const { client, store, quotePulls } = setup();
    store.seed("2026-11-13", [["TAA", T("TAA")], ["TAB", T("TAB")]]);
    const seen: Array<[number, string, string]> = [];
    const s = await collectOptions({
      client,
      market: null,
      ...store.io, sessions: 1,
      tickers: tickers(2),
      nowMs: NOW,
      earnings: async (ts, from, to) => {
        seen.push([ts.length, from, to]);
        return {
          releases: new Map([
            ["TAA", [{ date: "2026-11-13", time: "after_close" as const }]], // straddle due 2026-11-13: stored without it, priced again
            ["ZZZ", [{ date: "2026-11-16", time: "before_open" as const }]], // outside the universe, due 2026-11-13
            ["TAB", [{ date: "2026-11-18", time: "after_close" as const }]], // not due yet
          ]),
          problems: [],
        };
      },
    });
    assert.deepEqual(seen, [[2, "2026-11-13", "2026-11-30"]]); // to the end of the last session's 10-session display window
    assert.equal(s.sessions[0]!.earnings, 2);
    assert.deepEqual(quotePulls().flatMap((c) => c.symbols).sort(), ["TAA.OPT", "ZZZ.OPT"]);
    assert.match(s.line, /earnings straddles 0 of 2 due \(none for no quotes at the snapshot 2 \(TAA, ZZZ\)\)/);
  });
});

describe("collectOptions: alwaysTickers", () => {
  /** Yahoo with no history: every gated name fails the liquidity gate. */
  const noHistory = { dailyCloses: async () => [] } as unknown as MarketData;
  const ST = { implied_move: 0.05, expiry: "2026-11-20", strike: 100, call_mid: 2.6, put_mid: 2.4, spot: 100, as_of: "2026-11-13T20:45:00.000Z", dte: 7, source_minute: "2026-11-13 15:45 ET", earnings_date: "2026-11-13", earnings_time: "after_close" as const, reaction_day: "2026-11-14", source: "test" };

  it("they pass the liquidity gate, inside or outside the universe, and go first", async () => {
    const fake = fakeDatabento(0.001);
    const client = fakeClient(fake.http);
    const store = new KeptRows();
    const s = await collectOptions({ client, market: noHistory, ...store.io, sessions: 1, tickers: tickers(3), alwaysTickers: ["TAB", "OUTX"], nowMs: NOW, batchSize: 1 });
    assert.equal(s.notLiquid, 2); // TAA and TAC fail the gate
    assert.deepEqual(fake.quotePulls().map((c) => c.symbols[0]), ["TAB.OPT", "OUTX.OPT"]);
    assert.equal(s.always, 2);
    assert.equal(s.alwaysOutside, 1);
    assert.match(s.line, /always priced 2 \(1 outside the universe\)/);
  });

  it("the budget still holds for them", async () => {
    const fake = fakeDatabento(3);
    const client = fakeClient(fake.http, 7);
    const store = new KeptRows();
    const s = await collectOptions({ client, market: null, ...store.io, sessions: 1, tickers: [], alwaysTickers: tickers(4), nowMs: NOW, batchSize: 1 });
    assert.equal(s.spendUsd, 6);
    assert.match(s.stopped ?? "", /spent of/);
  });

  it("a name OPRA lists no options for (HTTP 422 symbology) comes back as a skip, not retried next run", async () => {
    const calls: string[] = [];
    const http: HttpFn = async (url, init) => {
      const endpoint = url.split("?")[0]!.split("/").pop()!;
      const params = new URLSearchParams(init.method === "GET" ? url.split("?")[1] ?? "" : init.body ?? "");
      const symbols = (params.get("symbols") ?? "").split(",").filter(Boolean);
      if (endpoint === "metadata.get_dataset_range") return response(200, JSON.stringify({ start: "2013-01-01", end: "2026-11-15T00:00:00Z", schema: {} }));
      calls.push(`${endpoint}:${symbols.join(",")}`);
      if (symbols.includes("NOPT.OPT") && symbols.length === 1)
        return response(422, '{"detail":{"case":"symbology_invalid_request","message":"None of the symbols could be resolved","status_code":422}}');
      if (endpoint === "metadata.get_cost") return response(200, "0.001");
      return response(200, body());
    };
    const client = fakeClient(http);
    const store = new KeptRows();
    const s = await collectOptions({ client, market: null, ...store.io, sessions: 1, tickers: [], alwaysTickers: ["NOPT"], nowMs: NOW });
    assert.deepEqual(store.rows, [{ ticker: "NOPT", date: "2026-11-13", metrics: null, skip: NO_OPTIONS_LISTED }]);
    assert.equal(s.stopped, null);
    const again = await collectOptions({ client, market: null, ...store.io, sessions: 1, tickers: [], alwaysTickers: ["NOPT"], nowMs: NOW + 60_000 });
    assert.equal(again.wanted, 0);
    assert.ok(noOptionsListed(new DatabentoError(422, "Databento metadata.get_cost HTTP 422: None of the symbols could be resolved")));
    assert.ok(!noOptionsListed(new DatabentoError(422, "Databento HTTP 422: end is after the available range")));
  });

  it("a thin chain's straddle comes back with its skip and is read back", () => {
    assert.deepEqual(skipMetrics({ skip: "poor chain: x", earningsStraddle: ST }), { earnings_straddle: ST });
    assert.equal(skipMetrics({ skip: "poor chain: x" }), null);
    assert.deepEqual(knownFromRow("THN", "2026-11-13", { earnings_straddle: ST }, "poor chain: x"), { skip: "poor chain: x", earningsStraddle: ST });
    const rows = new OptionsRows();
    const [thin] = rows.add("2026-11-13", new Map<string, KnownEntry>([["THN", { skip: "poor chain: only 5 contracts with an IV", earningsStraddle: ST }]]));
    assert.deepEqual(thin!.metrics, { earnings_straddle: ST });
  });
});
