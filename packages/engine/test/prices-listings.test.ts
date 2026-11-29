import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { describe, it } from "node:test";
import { DatabentoClient, type HttpFn, type HttpResponseLike } from "../src/options/client.ts";
import { memoryOptionsStore } from "../src/options/store.ts";
import { redetectSplits, runPrices } from "../src/prices/daily.ts";
import { RELIST_GAP_SESSIONS, cutoffsOf, detectRelistings, dropBeforeListing, isListed, relistingOf, sessionsBetween } from "../src/prices/listings.ts";
import { memoryPricesStore, type DayBar } from "../src/prices/store.ts";
import { nyseSessions } from "../src/study/abnormal.ts";
import { ADJUST, CUT, ENTRIES, matchupsUsing, pollutedEvents, type EventRow } from "../scripts/listing-cleanup.ts";
import { continuousAround, firstRegistration } from "../scripts/listing-audit.ts";

const zstd = (zlib as unknown as { zstdCompressSync: (b: Buffer) => Buffer }).zstdCompressSync;
const NOW = Date.parse("2026-11-16T22:00:00Z");
const addDay = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const bar = (date: string, close: number, open = close): DayBar => ({ date, open, high: Math.max(open, close), low: Math.min(open, close), close, volume: 1000 });

function response(status: number, body: string | Buffer): HttpResponseLike {
  const buf = typeof body === "string" ? Buffer.from(body) : body;
  return { status, headers: { get: () => null }, text: async () => buf.toString("utf8"), arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer };
}

/** A fake Databento: every weekday bar opens 10.5 and closes 10.75; the dataset ends 2026-11-14. */
function fakeDatabento(): HttpFn {
  return async (url, init) => {
    const endpoint = url.split("?")[0]!.split("/").pop()!;
    const p = new URLSearchParams(init.method === "GET" ? url.split("?")[1] ?? "" : init.body ?? "");
    if (endpoint === "metadata.get_dataset_range") return response(200, JSON.stringify({ start: "2024-07-01", end: "2026-11-14T00:00:00Z", schema: { "ohlcv-1d": { start: "2024-07-01", end: "2026-11-14T00:00:00.000000000Z" } } }));
    if (endpoint === "metadata.get_cost") return response(200, "0.001");
    const symbols = (p.get("symbols") ?? "").split(",").filter(Boolean);
    const lines: string[] = [];
    for (let d = p.get("start")!.slice(0, 10); d < p.get("end")!.slice(0, 10); d = addDay(d, 1)) {
      if ([0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay())) continue;
      symbols.forEach((sym, i) => lines.push(JSON.stringify({ hd: { ts_event: `${d}T00:00:00.000000000Z`, rtype: 35, publisher_id: 90, instrument_id: i + 1 }, open: "10.5", high: "11", low: "10", close: "10.75", volume: "1000", symbol: sym })));
    }
    return response(200, zstd(Buffer.from(lines.join("\n") + "\n")));
  };
}
const client = () => new DatabentoClient({ http: fakeDatabento(), apiKey: "test", dir: fs.mkdtempSync(path.join(os.tmpdir(), "falcon-listings-")), sleep: async () => {}, totalBudgetUsd: 50 });

describe("listing starts (pure)", () => {
  it("cutoffs: only status 'cut' applies, the latest start wins", () => {
    const c = cutoffsOf([
      { ticker: "SPCX", listedFrom: "2026-06-12", status: "cut" },
      { ticker: "AZUL", listedFrom: "2026-06-01", status: "review" },
      { ticker: "B", listedFrom: "2025-01-02", status: "cut" },
      { ticker: "B", listedFrom: "2025-05-09", status: "cut" },
    ]);
    assert.deepEqual([...c], [["SPCX", "2026-06-12"], ["B", "2025-05-09"]]);
    assert.ok(!isListed(c, "SPCX", "2026-04-06"));
    assert.ok(isListed(c, "SPCX", "2026-06-12"));
    assert.ok(isListed(c, "AZUL", "2024-07-01"));
    assert.ok(isListed(c, "AAPL", "2024-07-01"));
    const { kept, dropped } = dropBeforeListing(
      [
        { ticker: "SPCX", date: "2026-04-06" },
        { ticker: "SPCX", date: "2026-06-12" },
        { ticker: "AAPL", date: "2024-07-01" },
      ],
      c,
    );
    assert.deepEqual(kept.map((r) => `${r.ticker} ${r.date}`), ["SPCX 2026-06-12", "AAPL 2024-07-01"]);
    assert.deepEqual(dropped.map((r) => r.date), ["2026-04-06"]);
  });

  it("sessions between two bars skip weekends and holidays", () => {
    assert.equal(sessionsBetween("2026-11-13", "2026-11-16"), 0);
    // 2026-11-26 is Thanksgiving.
    assert.equal(sessionsBetween("2026-11-24", "2026-11-27"), 1);
    assert.equal(sessionsBetween("2026-04-06", "2026-06-12"), 47);
  });

  it("a restart after a long gap: cut with a level jump, review without, nothing for a short gap", () => {
    const spcx = relistingOf("SPCX", bar("2026-04-06", 21.98), bar("2026-06-12", 160.95, 150));
    assert.equal(spcx?.status, "cut");
    assert.equal(spcx?.listedFrom, "2026-06-12");
    assert.equal(spcx?.source, "detected");
    assert.match(spcx!.detail, /47 sessions/);
    // B: Barnes Group 47.48, then Barrick at 19.04 (down 60%).
    assert.equal(relistingOf("B", bar("2025-01-24", 47.48), bar("2025-05-09", 19.46, 19.04))?.status, "cut");
    // ARIS: 23.69 to 19.04 after 128 days: a new company, but the level alone does not say so.
    assert.equal(relistingOf("ARIS", bar("2025-10-14", 23.69), bar("2026-02-19", 19.84, 19.035))?.status, "review");
    assert.equal(relistingOf("X", bar("2026-11-02", 10), bar("2026-11-20", 30)), null);
    assert.equal(relistingOf("X", null, bar("2026-11-20", 30)), null);
    // Exactly at the threshold.
    const after = nyseSessions("2026-01-06", "2026-03-31");
    assert.ok(relistingOf("X", bar("2026-01-05", 10), bar(after[RELIST_GAP_SESSIONS]!, 30)));
    assert.equal(relistingOf("X", bar("2026-01-05", 10), bar(after[RELIST_GAP_SESSIONS - 1]!, 30)), null);
  });

  it("detects every restart in a series", () => {
    const b = [bar("2026-04-02", 22), bar("2026-04-06", 21.98), bar("2026-06-12", 160.95, 150), bar("2026-06-15", 192.5)];
    assert.deepEqual(detectRelistings("SPCX", b).map((l) => l.listedFrom), ["2026-06-12"]);
    assert.deepEqual(detectRelistings("AAPL", [bar("2026-11-12", 1), bar("2026-11-13", 1)]), []);
  });
});

describe("prices job guard", () => {
  it("drops bars dated before a ticker's listing start and never detects splits across it", async () => {
    const store = memoryPricesStore();
    store.listingRows.set("SPCX", { ticker: "SPCX", listedFrom: "2026-11-11", status: "cut", source: "manual", detail: "" });
    store.listingRows.set("AZUL", { ticker: "AZUL", listedFrom: "2026-11-11", status: "review", source: "manual", detail: "" });
    const s = await runPrices({ client: client(), store, ledger: memoryOptionsStore(), tickers: ["SPCX", "AZUL", "AAPL"], mode: "daily", nowMs: NOW });
    assert.equal(s.bought, 9);
    const spcx = [...store.rows.values()].filter((r) => r.ticker === "SPCX").map((r) => r.date).sort();
    assert.deepEqual(spcx, ["2026-11-11", "2026-11-12", "2026-11-13"]);
    assert.equal([...store.rows.values()].filter((r) => r.ticker === "AZUL").length, 9);
    assert.equal(s.dropped, 6);
    assert.match(s.line, /6 bar\(s\) before a listing start dropped/);
    assert.equal(s.listings.length, 0);
  });

  it("records a restart after a long gap, keeps manual rows, and splits ignore the earlier holder", async () => {
    const store = memoryPricesStore();
    // An earlier holder's bars ending in September at 2.00 (OLD) and at the new level (QUIET); NEW has a manual review row.
    for (const t of ["OLD", "QUIET", "NEW"]) {
      const close = t === "QUIET" ? 10.7 : 2;
      for (const d of ["2026-08-31", "2026-09-01", "2026-09-02"]) await store.save([{ ticker: t, date: d, open: close, high: close, low: close, close, volume: 1000, source: "EQUS.SUMMARY" }]);
    }
    store.listingRows.set("NEW", { ticker: "NEW", listedFrom: "2026-09-02", status: "review", source: "manual", detail: "by hand" });
    const s = await runPrices({ client: client(), store, ledger: memoryOptionsStore(), tickers: ["OLD", "QUIET", "NEW", "AAPL"], mode: "daily", nowMs: NOW });
    assert.deepEqual(s.listings.map((l) => `${l.ticker} ${l.listedFrom} ${l.status}`).sort(), ["OLD 2026-11-03 cut", "QUIET 2026-11-03 review"]);
    assert.equal(store.listingRows.get("OLD")?.source, "detected");
    assert.equal(store.listingRows.get("NEW")?.detail, "by hand");
    assert.match(s.line, /restart after a long gap: .*OLD from 2026-11-03 \(cut\)/);
    // 2.00 to 10.50 looks like a 1-for-5 reverse split, but it is the listing start: no split.
    assert.equal(s.splits.length, 0);
    // A second run finds nothing new.
    const again = await runPrices({ client: client(), store, ledger: memoryOptionsStore(), tickers: ["OLD", "QUIET", "NEW", "AAPL"], mode: "daily", nowMs: NOW });
    assert.equal(again.listings.length, 0);
  });

  it("redetect ignores bars before a listing start", async () => {
    const store = memoryPricesStore();
    const days: string[] = [];
    for (let d = "2026-01-05"; days.length < 30; d = addDay(d, 1)) if (![0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay())) days.push(d);
    // A 10x drop on day 25 with ordinary dollar volume looks like a 10-for-1 split.
    await store.save(days.map((d, i) => ({ ticker: "X", date: d, open: i >= 25 ? 10 : 100, high: i >= 25 ? 10 : 100, low: i >= 25 ? 10 : 100, close: i >= 25 ? 10 : 100, volume: i >= 25 ? 10_000 : 1000, source: "EQUS.SUMMARY" })));
    assert.equal((await redetectSplits(store, NOW)).length, 1);
    store.listingRows.set("X", { ticker: "X", listedFrom: days[25]!, status: "cut", source: "manual", detail: "" });
    assert.equal((await redetectSplits(store, NOW)).length, 0);
  });

  it("the store keeps manual listing rows and finds the bar before a date", async () => {
    const store = memoryPricesStore();
    await store.save([bar("2026-01-02", 1), bar("2026-01-05", 2), bar("2026-01-06", 3)].map((b) => ({ ticker: "X", ...b, source: "EQUS.SUMMARY" })));
    assert.equal((await store.lastBarsBefore(new Map([["X", "2026-01-06"], ["Y", "2026-01-06"]]))).get("X")?.date, "2026-01-05");
    store.listingRows.set("X", { ticker: "X", listedFrom: "2026-01-05", status: "cut", source: "manual", detail: "" });
    assert.equal(await store.saveListings([{ ticker: "X", listedFrom: "2026-01-06", status: "review", source: "detected", detail: "" }]), 0);
    assert.equal(store.listingRows.get("X")?.listedFrom, "2026-01-05");
  });
});

describe("cleanup and audit helpers", () => {
  it("the list holds SPCX, AZUL kept with its ADS ratio, and no ticker twice", () => {
    assert.ok(CUT.some((e) => e.ticker === "SPCX" && e.listedFrom === "2026-06-12"));
    assert.equal(new Set(ENTRIES.map((e) => e.ticker)).size, ENTRIES.length);
    assert.ok(ENTRIES.every((e) => /^\d{4}-\d{2}-\d{2}$/.test(e.listedFrom) && e.evidence.length > 20 && e.cik > 0));
    assert.ok(ENTRIES.every((e) => !/\u2014/.test(e.evidence)));
    const azul = ADJUST.find((e) => e.ticker === "AZUL");
    assert.ok(azul && !CUT.some((e) => e.ticker === "AZUL"));
    // 3 preferred per old ADS, 75 common per preferred, 75:1 and 150,000:1 consolidations, 2 common per ADS today.
    assert.ok(Math.abs(azul.ratio - 1e-5) < 1e-15);
    assert.equal(azul.listedFrom, "2026-06-01");
  });

  it("finds reactions computed from the earlier holder's bars and the matchups that average them", () => {
    const ev: EventRow[] = [
      { id: "1", ticker: "CALY", event_date: "2024-05-08", price_source: "yahoo", flags: [], abn: 0.05 },
      { id: "2", ticker: "CALY", event_date: "2024-08-07", price_source: "mixed", flags: ["price_source_disagree"], abn: 0.016 },
      { id: "3", ticker: "CALY", event_date: "2024-11-13", price_source: "yahoo", flags: [], abn: -0.1 },
      { id: "4", ticker: "CALY", event_date: "2026-02-13", price_source: "mixed", flags: [], abn: -0.15 },
    ];
    const bad = pollutedEvents(ev, [{ ticker: "CALY", listedFrom: "2026-01-16" }]);
    assert.deepEqual(bad.map((e) => e.id), ["2"]);
    const using = matchupsUsing(bad, ev, [
      { key: "earn:CALY:2026-02-13", ticker: "CALY", event_date: "2026-02-13", falcon_abs_pct: 8.9 },
      { key: "earn:CALY:2024-08-07", ticker: "CALY", event_date: "2024-08-07", falcon_abs_pct: 5 },
      { key: "earn:CALY:2026-05-08", ticker: "CALY", event_date: "2026-05-08", falcon_abs_pct: null },
    ]);
    assert.deepEqual(using.map((m) => m.key), ["earn:CALY:2026-02-13"]);
    // Out of the 8 most recent: no longer used.
    assert.equal(matchupsUsing(bad, ev, [{ key: "k", ticker: "CALY", event_date: "2026-05-08", falcon_abs_pct: 9 }], 2).length, 0);
  });

  it("SEC first registration and price continuity", () => {
    const r = firstRegistration({ filings: { recent: { form: ["10-Q", "424B4", "S-1", "D"], filingDate: ["2026-08-10", "2026-06-12", "2026-05-20", "2008-01-01"] }, files: [] } });
    assert.deepEqual(r, { reg: "2026-05-20", prospectus: "2026-06-12" });
    assert.equal(firstRegistration({ filings: { recent: { form: ["10-K"], filingDate: ["2026-02-01"] }, files: [{ filingFrom: "2001-03-04" }] } }).reg, "2001-03-04");
    const flat = [bar("2026-06-29", 136), bar("2026-06-30", 136.7), bar("2026-07-01", 136.3), bar("2026-07-02", 137.1)];
    assert.ok(continuousAround(flat, "2026-07-01"));
    assert.ok(!continuousAround([bar("2026-04-06", 21.98), bar("2026-06-12", 160.95, 150)], "2026-06-12"));
  });
});
