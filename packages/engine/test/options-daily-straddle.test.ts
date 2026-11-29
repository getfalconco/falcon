// The daily display straddle (earnings-straddle.ts UPCOMING_SESSIONS, DailyStraddle; daily.ts straddlesUpcoming;
// chains.ts computeOne) and the rule that it never touches the scored, session-before `earnings_straddle`.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { after, before, describe, it } from "node:test";
import { DatabentoClient, type HttpFn, type HttpResponseLike } from "../src/options/client.ts";
import type { TickerOptions } from "../src/options/cards.ts";
import { runDaily, straddlesDue, straddlesUpcoming } from "../src/options/daily.ts";
import {
  UPCOMING_SESSIONS,
  dailyStraddle,
  earningsStraddle,
  latestStoredStraddle,
  sessionAfter,
  upcomingRelease,
  type EarningsRelease,
  type StraddleRow,
} from "../src/options/earnings-straddle.ts";
import { fromMetrics, knownFromRow, memoryOptionsStore, skipMetrics, toMetrics, type SkipMetrics, type StoredMetrics } from "../src/options/store.ts";
import { nyInstantMs } from "../src/study/abnormal.ts";

describe("upcoming releases: the 10-session window", () => {
  it("sessionAfter counts NYSE sessions (Thanksgiving skipped)", () => {
    assert.equal(UPCOMING_SESSIONS, 10);
    assert.equal(sessionAfter("2026-11-13", 1), "2026-11-16");
    // 16 17 18 19 20 23 24 25 (26 closed) 27 30
    assert.equal(sessionAfter("2026-11-13", 10), "2026-11-30");
    assert.equal(sessionAfter("2026-11-29", 10), "2026-12-11");
  });

  it("upcomingRelease: the earliest release within 10 sessions whose reaction is still ahead", () => {
    const rs: EarningsRelease[] = [
      { date: "2026-11-12", time: "after_close" }, // reacted 11-13: past for the 11-13 snapshot
      { date: "2026-11-30", time: "before_open" }, // the 10th session: in
      { date: "2026-11-19", time: "after_close" },
    ];
    assert.deepEqual(upcomingRelease(rs, "2026-11-13"), { date: "2026-11-19", time: "after_close" });
    assert.equal(upcomingRelease([{ date: "2026-12-01", time: "before_open" }], "2026-11-13"), null, "the 11th session is out");
    assert.deepEqual(upcomingRelease([{ date: "2026-11-30", time: "before_open" }], "2026-11-13"), { date: "2026-11-30", time: "before_open" });
    // After the close on the snapshot day: that session's 15:45 is still before the reaction (the scored one, too).
    assert.deepEqual(upcomingRelease([{ date: "2026-11-13", time: "after_close" }], "2026-11-13"), { date: "2026-11-13", time: "after_close" });
    // Before the open on the snapshot day: already reacting.
    assert.equal(upcomingRelease([{ date: "2026-11-13", time: "before_open" }], "2026-11-13"), null);
    // Unknown time on the next session: it may react that morning, so the snapshot before it still counts.
    assert.deepEqual(upcomingRelease([{ date: "2026-11-16", time: "unknown" }], "2026-11-13"), { date: "2026-11-16", time: "unknown" });
  });

  it("straddlesUpcoming covers every session of the window; straddlesDue only the session before", () => {
    const releases = new Map<string, EarningsRelease[]>([
      ["DG", [{ date: "2026-12-03", time: "before_open" }]],
      ["MRVL", [{ date: "2026-12-02", time: "after_close" }]],
      ["FAR", [{ date: "2026-12-18", time: "after_close" }]],
    ]);
    assert.deepEqual([...straddlesUpcoming(releases, "2026-11-25").keys()].sort(), ["DG", "MRVL"]);
    assert.deepEqual([...straddlesDue(releases, "2026-11-25").keys()], []);
    assert.deepEqual([...straddlesDue(releases, "2026-12-02").keys()].sort(), ["DG", "MRVL"]);
    assert.deepEqual([...straddlesUpcoming(releases, "2026-12-02").keys()].sort(), ["DG", "MRVL"]);
    assert.deepEqual([...straddlesUpcoming(releases, "2026-12-03").keys()], [], "DG reacts that morning, MRVL reacted");
  });
});

describe("dailyStraddle: the expiry choice and T1", () => {
  const row = (right: "C" | "P", strike: number, expiration: string, mid: number): StraddleRow => ({ right, strike, expiration, bid: mid - 0.05, ask: mid + 0.05 });
  const rows = [
    // 11-27 expires before a 12-03 reaction; 12-04 is the first that covers it.
    row("C", 100, "2026-11-27", 1),
    row("P", 100, "2026-11-27", 1),
    row("C", 100, "2026-12-04", 4.6),
    row("P", 100, "2026-12-04", 4.4),
    row("C", 100, "2026-12-11", 5.6),
    row("P", 100, "2026-12-11", 5.4),
  ];
  const meta = (session: string) => ({ session, asOfMs: nyInstantMs(session, 15 * 60 + 45), sourceMinute: `${session} 15:45 ET`, source: "test" });

  it("the first expiry on or after the reaction session, with the session and T1 in sessions", () => {
    const d = dailyStraddle(rows, 100, { date: "2026-12-03", time: "before_open" }, meta("2026-11-25"))!;
    assert.equal(d.expiry, "2026-12-04");
    assert.equal(d.strike, 100);
    assert.equal(d.implied_move, 0.09);
    assert.equal(d.session, "2026-11-25");
    // 11-27, 11-30, 12-01, 12-02, 12-03, 12-04 (Thanksgiving closed).
    assert.equal(d.t1, 6);
    // The same fields as the scored straddle on the same quotes.
    const { session: _s, t1: _t, ...rest } = d;
    assert.deepEqual(rest, earningsStraddle(rows, 100, { date: "2026-12-03", time: "before_open" }, meta("2026-11-25")));
  });

  it("a report after the close: the expiry must be on or after the next session", () => {
    // Thursday 12-03 after the close reacts Friday 12-04: 12-04 covers it.
    assert.equal(dailyStraddle(rows, 100, { date: "2026-12-03", time: "after_close" }, meta("2026-11-25"))!.expiry, "2026-12-04");
    // Friday 12-04 after the close reacts Monday 12-07: next week's.
    assert.equal(dailyStraddle(rows, 100, { date: "2026-12-04", time: "after_close" }, meta("2026-11-25"))!.expiry, "2026-12-11");
    // No listed expiry past the reaction: none.
    assert.equal(dailyStraddle(rows, 100, { date: "2026-12-11", time: "after_close" }, meta("2026-11-25")), null);
  });

  it("store: kept on records and thin-chain skips, read back, never written as earnings_straddle", () => {
    const d = dailyStraddle(rows, 100, { date: "2026-12-03", time: "before_open" }, meta("2026-11-25"))!;
    const rec: TickerOptions = { ticker: "DG", date: "2026-11-25", asOf: "2026-11-25T20:45:00.000Z", spot: 100, spotSource: "itch", atmIv30: 0.5, skew: null, cpSpread: null, beta: null, vix: null, term: [{ expiration: "2026-12-04", days: 9, iv: 0.7 }], earningsStraddleDaily: d };
    const m = toMetrics(rec);
    assert.deepEqual(m.earnings_straddle_daily, d);
    assert.equal(m.earnings_straddle, undefined);
    assert.deepEqual(fromMetrics("DG", "2026-11-25", JSON.parse(JSON.stringify(m)) as StoredMetrics).earningsStraddleDaily, d);
    assert.deepEqual(skipMetrics({ skip: "poor chain: x", earningsStraddleDaily: d }), { earnings_straddle_daily: d });
    assert.deepEqual(knownFromRow("DG", "2026-11-25", { earnings_straddle_daily: d }, "poor chain: x"), { skip: "poor chain: x", earningsStraddleDaily: d });
  });

  it("latestStoredStraddle: newest for the report, the display field first, the reaction not started", () => {
    const a = dailyStraddle(rows, 100, { date: "2026-12-03", time: "before_open" }, meta("2026-11-24"))!;
    const b = { ...dailyStraddle(rows, 100, { date: "2026-12-03", time: "before_open" }, meta("2026-11-25"))!, implied_move: 0.1 };
    const rs = [
      { as_of: "2026-11-24", daily: a, scored: null },
      { as_of: "2026-11-25", daily: b, scored: null },
      { as_of: "2026-11-23", daily: null, scored: null },
    ];
    assert.equal(latestStoredStraddle(rs, { earningsDate: "2026-12-03" })!.session, "2026-11-25");
    assert.equal(latestStoredStraddle(rs, { earningsDate: "2026-12-10" }), null);
    assert.equal(latestStoredStraddle(rs, { earningsDate: "2026-12-03", nowMs: nyInstantMs("2026-12-03", 9 * 60 + 30) }), null);
    assert.equal(latestStoredStraddle([{ as_of: "2026-11-25", daily: { implied_move: 0 }, scored: null }]), null, "an unusable value is skipped");
  });
});

/* ------------------------------------------------------------------ end to end: display never feeds the scored value */

const zstd = (zlib as unknown as { zstdCompressSync: (b: Buffer) => Buffer }).zstdCompressSync;
const noSleep = async () => {};
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), "falcon-options-straddle-"));

function response(status: number, body: string | Buffer): HttpResponseLike {
  const buf = typeof body === "string" ? Buffer.from(body) : body;
  return { status, headers: { get: () => null }, text: async () => buf.toString("utf8"), arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer };
}
const ndjson = (rows: unknown[]) => zstd(Buffer.from(rows.map((r) => JSON.stringify(r)).join("\n") + "\n"));
const nsIso = (ms: number) => new Date(ms).toISOString().replace("Z", "000000Z");

/** A thin TAA chain (too thin for the card block, so a skip that keeps its straddles): the 100 straddle costs more each session. */
function taaChain(startIso: string): unknown[] {
  const session = startIso.slice(0, 10);
  const ts = nsIso(Date.parse(startIso) + 4 * 60_000);
  const mid100 = { "2026-11-11": 3, "2026-11-12": 3.5, "2026-11-13": 4 }[session] ?? 3;
  const contracts: Array<[string, "C" | "P", number, number]> = [
    ["261113", "C", 100, 0.5],
    ["261113", "P", 100, 0.5],
    ["261120", "C", 95, mid100 + 4],
    ["261120", "P", 95, mid100 - 1.5],
    ["261120", "C", 100, mid100],
    ["261120", "P", 100, mid100],
    ["261120", "C", 105, mid100 - 1.5],
    ["261120", "P", 105, mid100 + 4],
  ];
  return contracts.map(([exp, right, strike, mid], i) => ({
    hd: { ts_event: ts, rtype: 194, publisher_id: 30, instrument_id: 1000 + i },
    ts_recv: ts,
    symbol: `TAA   ${exp}${right}${String(strike * 1000).padStart(8, "0")}`,
    levels: [{ bid_px: (mid - 0.05).toFixed(2), ask_px: (mid + 0.05).toFixed(2), bid_sz: 10, ask_sz: 10 }],
  }));
}

function fakeDatabento() {
  const http: HttpFn = async (url, init) => {
    const endpoint = url.split("?")[0]!.split("/").pop()!;
    const params = new URLSearchParams(init.method === "GET" ? url.split("?")[1] ?? "" : init.body ?? "");
    if (endpoint === "metadata.get_dataset_range") return response(200, JSON.stringify({ start: "2013-01-01", end: "2026-11-15T00:00:00Z", schema: {} }));
    if (endpoint === "metadata.get_cost") return response(200, "0.001");
    const start = params.get("start") ?? "";
    if (params.get("schema") === "ohlcv-1m") {
      const ts = nsIso(Date.parse(params.get("end") ?? start) - 60_000);
      return response(200, ndjson([{ hd: { ts_event: ts, rtype: 33, publisher_id: 2, instrument_id: 1 }, open: "100", high: "100", low: "100", close: "100", volume: "100", symbol: "TAA" }]));
    }
    return response(200, ndjson(taaChain(start)));
  };
  return new DatabentoClient({ dir: tmpDir(), http, apiKey: "k", totalBudgetUsd: 100, sleep: noSleep });
}

describe("runDaily: display straddles every session, the scored one locked at the session before", () => {
  // Yahoo (dividends) and FRED are not reached in tests: every outside fetch fails at once.
  const realFetch = globalThis.fetch;
  before(() => {
    globalThis.fetch = (async () => new Response("offline", { status: 404 })) as typeof fetch;
  });
  after(() => {
    globalThis.fetch = realFetch;
  });
  const NOW = Date.parse("2026-11-15T12:00:00Z");
  const earnings = async () => ({ releases: new Map([["TAA", [{ date: "2026-11-13", time: "after_close" as const }]]]), problems: [] });
  const run = (store: ReturnType<typeof memoryOptionsStore>, backfill: number) =>
    runDaily({ client: fakeDatabento(), market: null, store, ledger: store, backfill, tickers: ["TAA"], nowMs: NOW, runCapUsd: 7, monthCapUsd: 110, earnings });
  const metricsOf = (store: ReturnType<typeof memoryOptionsStore>, d: string) => store.rows.get(`TAA|${d}`)!.metrics as SkipMetrics;

  it("earlier sessions get only earnings_straddle_daily; the session before gets both, the same value", async () => {
    const store = memoryOptionsStore();
    const s = await run(store, 3);
    assert.deepEqual(s.sessions.map((x) => [x.date, x.upcoming, x.display, x.earnings, x.straddles]), [
      ["2026-11-11", 1, 1, 0, 0],
      ["2026-11-12", 1, 1, 0, 0],
      ["2026-11-13", 1, 1, 1, 1],
    ]);
    assert.match(s.line, /earnings straddles 1 of 1 due; display straddles 3 new, 1 of 1 names reporting within 10 sessions have one at 2026-11-13/);
    for (const d of ["2026-11-11", "2026-11-12"]) {
      const m = metricsOf(store, d);
      assert.equal(m.earnings_straddle, undefined, `${d}: no scored straddle`);
      assert.equal(m.earnings_straddle_daily!.session, d);
      assert.equal(m.earnings_straddle_daily!.expiry, "2026-11-20", "the first expiry on or after the 11-16 reaction");
    }
    assert.equal(metricsOf(store, "2026-11-11").earnings_straddle_daily!.implied_move, 0.06);
    assert.equal(metricsOf(store, "2026-11-12").earnings_straddle_daily!.implied_move, 0.07);
    assert.equal(metricsOf(store, "2026-11-11").earnings_straddle_daily!.t1, 7);
    const last = metricsOf(store, "2026-11-13");
    assert.equal(last.earnings_straddle!.implied_move, 0.08);
    assert.equal(last.earnings_straddle!.as_of, "2026-11-13T20:45:00.000Z");
    const { session: _s, t1, ...shape } = last.earnings_straddle_daily!;
    assert.deepEqual(shape, last.earnings_straddle, "on the session before, the display value is the scored one");
    assert.equal(t1, 5);
    // What the scoreboard reads (scripts/scoreboard.ts: rows with metrics.earnings_straddle): only the locked session.
    const scoredRows = [...store.rows].filter(([, r]) => r.metrics && "earnings_straddle" in r.metrics && r.metrics.earnings_straddle);
    assert.deepEqual(scoredRows.map(([k]) => k), ["TAA|2026-11-13"]);
  });

  it("the locked scored value is the same with or without the earlier display straddles", async () => {
    const withDisplay = memoryOptionsStore();
    await run(withDisplay, 3);
    const alone = memoryOptionsStore();
    await run(alone, 1);
    assert.equal(alone.rows.has("TAA|2026-11-11"), false);
    assert.deepEqual(metricsOf(withDisplay, "2026-11-13").earnings_straddle, metricsOf(alone, "2026-11-13").earnings_straddle);
    // A later run sees the stored scored straddle and buys nothing: the locked row is never rewritten.
    const before = JSON.stringify(metricsOf(withDisplay, "2026-11-13"));
    const again = await run(withDisplay, 3);
    assert.equal(again.wanted, 0);
    assert.match(again.line, /earnings straddles 1 of 1 due; display straddles 0 new, 1 of 1 names/, "the stored straddles are not reported missing");
    assert.equal(JSON.stringify(metricsOf(withDisplay, "2026-11-13")), before);
  });
});
