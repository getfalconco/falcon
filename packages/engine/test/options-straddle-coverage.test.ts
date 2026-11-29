// Which reporting names have their straddles after a daily run (daily.ts straddleCoverage, the summary line), and
// the calendar edge of the 2026-11-27 run: a Monday release locks at the Friday before, a half day snapshot at 12:45.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { after, before, describe, it } from "node:test";
import type { KnownEntry } from "../src/options/chains.ts";
import { snapshotMinute } from "../src/options/chains.ts";
import { DatabentoClient, type HttpFn, type HttpResponseLike } from "../src/options/client.ts";
import { runDaily, snapshotsToFill, straddleCoverage, straddlesDue, straddlesUpcoming } from "../src/options/daily.ts";
import { releaseSessions, type EarningsRelease, type EarningsStraddle } from "../src/options/earnings-straddle.ts";
import type { MarketData } from "../src/market.ts";
import { memoryOptionsStore, type SkipMetrics } from "../src/options/store.ts";

const ST = { implied_move: 0.05, expiry: "2026-12-04", strike: 100, call_mid: 2.6, put_mid: 2.4, spot: 100, as_of: "2026-11-27T17:45:00.000Z", dte: 7, source_minute: "2026-11-27 12:45 ET", earnings_date: "2026-11-30", earnings_time: "before_open" as const, reaction_day: "2026-11-30", source: "test" } satisfies EarningsStraddle;
const D = { ...ST, session: "2026-11-27", t1: 5 };

describe("straddleCoverage: stored or new, and why the rest have none", () => {
  it("counts stored straddles as present and names every reason", () => {
    const known = new Map<string, KnownEntry>([
      ["OLD", { skip: "poor chain: x", earningsStraddle: ST }], // locked by an earlier run
      ["REC", { skip: "no quotes at the snapshot" }], // a stored skip: never bought again
      ["BARE", { ticker: "BARE", date: "2026-11-27", asOf: "", spot: 100, spotSource: "itch", atmIv30: 0.4, skew: null, cpSpread: null, beta: null, vix: null, term: [] }],
    ]);
    const fresh = new Map<string, KnownEntry>([
      ["NEW", { skip: "poor chain: y", earningsStraddle: ST, earningsStraddleDaily: D }],
      ["THIN", { skip: "poor chain: only 5 contracts with an IV" }],
      ["NOEXP", { ticker: "NOEXP", date: "2026-11-27", asOf: "", spot: 100, spotSource: "itch", atmIv30: 0.4, skew: null, cpSpread: null, beta: null, vix: null, term: [] }],
    ]);
    const at = { known, fresh, notLiquid: new Set(["PSNY"]), skipped: [{ ticker: "CAPD", why: "cap" }] };
    const c = straddleCoverage(["OLD", "NEW", "PSNY", "REC", "BARE", "THIN", "NOEXP", "CAPD", "GONE"], "earningsStraddle", at);
    assert.equal(c.have, 2);
    assert.equal(c.fresh, 1);
    assert.deepEqual(c.missed, [
      { ticker: "PSNY", why: "not liquid" },
      { ticker: "REC", why: "no quotes at the snapshot" },
      { ticker: "BARE", why: "stored without one" },
      { ticker: "THIN", why: "poor chain: only 5 contracts with an IV" },
      { ticker: "NOEXP", why: "no straddle in the chain" },
      { ticker: "CAPD", why: "cap" },
      { ticker: "GONE", why: "not pulled" },
    ]);
    // The display field is counted on its own: OLD has only the scored one.
    const d = straddleCoverage(["OLD", "NEW"], "earningsStraddleDaily", at);
    assert.deepEqual([d.have, d.fresh, d.missed], [1, 1, [{ ticker: "OLD", why: "poor chain: x" }]]);
  });
});

describe("Monday releases after the half day of 2026-11-27", () => {
  it("a Monday before-open (or unknown-time) release locks at the Friday before, a half day at 12:45", () => {
    for (const time of ["before_open", "unknown"] as const) {
      assert.equal(releaseSessions({ date: "2026-11-30", time }).snapshotSession, "2026-11-27", time);
    }
    assert.equal(releaseSessions({ date: "2026-11-27", time: "after_close" }).reactEarliest, "2026-11-30", "after the half-day close: reacts Monday");
    assert.equal(releaseSessions({ date: "2026-11-27", time: "after_close" }).snapshotSession, "2026-11-27", "locked at that 12:45, before the release");
    assert.equal(snapshotMinute("2026-11-27"), 12 * 60 + 45);
    // MRVL and OKTA report 2026-12-01 after the close: display from 11-27 on, locked at 12-01 15:45.
    const releases = new Map<string, EarningsRelease[]>([
      ["MRVL", [{ date: "2026-12-01", time: "after_close" }]],
      ["DAVA", [{ date: "2026-11-30", time: "before_open" }]],
    ]);
    assert.deepEqual([...straddlesDue(releases, "2026-11-27").keys()], ["DAVA"]);
    assert.deepEqual([...straddlesUpcoming(releases, "2026-11-27").keys()].sort(), ["DAVA", "MRVL"]);
    assert.deepEqual([...straddlesDue(releases, "2026-12-01").keys()], ["MRVL"]);
    assert.equal(snapshotMinute("2026-12-01"), 15 * 60 + 45);
    // The runs after Databento publishes 12-01 fill it with the two sessions before (11-27 and 11-30).
    const snaps = snapshotsToFill(Date.parse("2026-12-02T12:30:00Z"), Date.parse("2026-12-02T10:00:00Z"));
    assert.deepEqual(snaps.map((x) => x.label), ["2026-11-27 12:45 ET", "2026-11-30 15:45 ET", "2026-12-01 15:45 ET"]);
  });
});

/* ------------------------------------------------------------------ end to end with a fake Databento */

const zstd = (zlib as unknown as { zstdCompressSync: (b: Buffer) => Buffer }).zstdCompressSync;
const noSleep = async () => {};
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), "falcon-straddle-coverage-"));
function response(status: number, body: string | Buffer): HttpResponseLike {
  const buf = typeof body === "string" ? Buffer.from(body) : body;
  return { status, headers: { get: () => null }, text: async () => buf.toString("utf8"), arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer };
}
const ndjson = (rows: unknown[]) => zstd(Buffer.from(rows.map((r) => JSON.stringify(r)).join("\n") + "\n"));
const nsIso = (ms: number) => new Date(ms).toISOString().replace("Z", "000000Z");

/** A thin chain per requested root (a skip that keeps its straddles): weeklies 11-27, 12-04, 12-11 around 100. */
function chain(root: string, startIso: string, idBase: number): unknown[] {
  const ts = nsIso(Date.parse(startIso) + 4 * 60_000);
  const out: unknown[] = [];
  let i = 0;
  for (const [exp, mid] of [["261127", 0.5], ["261204", 3], ["261211", 4]] as const) {
    for (const right of ["C", "P"] as const) {
      out.push({
        hd: { ts_event: ts, rtype: 194, publisher_id: 30, instrument_id: idBase + i++ },
        ts_recv: ts,
        symbol: `${root.padEnd(6)}${exp}${right}${String(100 * 1000).padStart(8, "0")}`,
        levels: [{ bid_px: (mid - 0.05).toFixed(2), ask_px: (mid + 0.05).toFixed(2), bid_sz: 10, ask_sz: 10 }],
      });
    }
  }
  return out;
}

function fakeDatabento() {
  const windows: Array<{ start: string; end: string; symbols: string[] }> = [];
  const http: HttpFn = async (url, init) => {
    const endpoint = url.split("?")[0]!.split("/").pop()!;
    const params = new URLSearchParams(init.method === "GET" ? url.split("?")[1] ?? "" : init.body ?? "");
    if (endpoint === "metadata.get_dataset_range") return response(200, JSON.stringify({ start: "2013-01-01", end: "2026-11-29T00:00:00Z", schema: {} }));
    if (endpoint === "metadata.get_cost") return response(200, "0.001");
    const start = params.get("start") ?? "";
    const symbols = (params.get("symbols") ?? "").split(",").filter(Boolean);
    if (params.get("schema") === "ohlcv-1m") {
      const ts = nsIso(Date.parse(params.get("end") ?? start) - 60_000);
      return response(200, ndjson(symbols.map((s, k) => ({ hd: { ts_event: ts, rtype: 33, publisher_id: 2, instrument_id: 1 + k }, open: "100", high: "100", low: "100", close: "100", volume: "100", symbol: s }))));
    }
    windows.push({ start, end: params.get("end") ?? "", symbols });
    return response(200, ndjson(symbols.flatMap((s, k) => chain(s.replace(/\.OPT$/, ""), start, 1000 * (k + 1)))));
  };
  return { client: new DatabentoClient({ dir: tmpDir(), http, apiKey: "k", totalBudgetUsd: 100, sleep: noSleep }), windows };
}

/** Yahoo closes: liquid ($100, $50M a day) except the names given (a $2 stock). */
const marketWithThin = (thin: readonly string[]) =>
  ({
    dailyCloses: async (t: string) =>
      Array.from({ length: 30 }, (_, i) => {
        const price = thin.includes(t) ? 2 : 100;
        return { date: `2026-10-${String(i + 1).padStart(2, "0")}`, close: price, rawClose: price, dollarVolume: thin.includes(t) ? 400_000 : 50_000_000 };
      }),
  }) as unknown as MarketData;

describe("runDaily on the half day: the lock straddle at 12:45, and the summary counts what is stored", () => {
  const realFetch = globalThis.fetch;
  before(() => {
    globalThis.fetch = (async () => new Response("offline", { status: 404 })) as typeof fetch;
  });
  after(() => {
    globalThis.fetch = realFetch;
  });
  const SUNDAY = Date.parse("2026-11-29T16:20:00Z");
  const earnings = async () => ({
    releases: new Map<string, EarningsRelease[]>([
      ["MONB", [{ date: "2026-11-30", time: "before_open" }]], // due 11-27
      ["PNNY", [{ date: "2026-11-30", time: "unknown" }]], // due 11-27, fails the gate
      ["MRVL", [{ date: "2026-12-01", time: "after_close" }]], // display only at 11-27
    ]),
    problems: [],
  });
  const run = (store: ReturnType<typeof memoryOptionsStore>, client: DatabentoClient) =>
    runDaily({ client, market: marketWithThin(["PNNY"]), store, ledger: store, backfill: 1, tickers: ["MONB", "PNNY", "MRVL"], nowMs: SUNDAY, runCapUsd: 7, monthCapUsd: 110, earnings });

  it("a Monday before-open release gets its scored straddle from the 12:45 quotes of the Friday half day", async () => {
    const store = memoryOptionsStore();
    const fake = fakeDatabento();
    const s = await run(store, fake.client);
    assert.equal(s.snapshot, "2026-11-27 12:45 ET");
    // The quote window ends at the half day's 12:46 New York (17:46Z), five minutes of lookback.
    assert.deepEqual(fake.windows.map((w) => [w.start.slice(0, 16), w.end.slice(0, 16)]), [["2026-11-27T17:40", "2026-11-27T17:46"]]);
    assert.deepEqual(fake.windows[0]!.symbols.sort(), ["MONB.OPT", "MRVL.OPT"], "the thin name is not bought");
    const m = store.rows.get("MONB|2026-11-27")!.metrics as SkipMetrics;
    assert.equal(m.earnings_straddle!.source_minute, "2026-11-27 12:45 ET");
    assert.equal(m.earnings_straddle!.as_of, "2026-11-27T17:45:00.000Z");
    assert.equal(m.earnings_straddle!.expiry, "2026-12-04", "the 11-27 weekly expires before the Monday reaction");
    assert.equal(m.earnings_straddle!.reaction_day, "2026-11-30");
    assert.equal(m.earnings_straddle!.implied_move, 0.06);
    const mr = store.rows.get("MRVL|2026-11-27")!.metrics as SkipMetrics;
    assert.equal(mr.earnings_straddle, undefined);
    assert.equal(mr.earnings_straddle_daily!.expiry, "2026-12-04");
    assert.deepEqual(s.sessions[0]!.missed, [{ ticker: "PNNY", why: "not liquid" }]);
    assert.match(s.line, /earnings straddles 1 of 2 due \(none for not liquid 1 \(PNNY\)\)/);
    assert.match(s.line, /display straddles 2 new, 2 of 3 names reporting within 10 sessions have one at 2026-11-27 \(none for not liquid 1 \(PNNY\)\)/);
  });

  it("a later run over the same session buys nothing and still counts the stored straddles", async () => {
    const store = memoryOptionsStore();
    await run(store, fakeDatabento().client);
    const fake = fakeDatabento();
    const again = await run(store, fake.client);
    assert.equal(fake.windows.length, 0);
    assert.equal(again.wanted, 0);
    assert.match(again.line, /earnings straddles 1 of 2 due \(none for not liquid 1 \(PNNY\)\)/);
    assert.match(again.line, /display straddles 0 new, 2 of 3 names reporting within 10 sessions have one at 2026-11-27/);
  });
});
