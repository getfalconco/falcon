import assert from "node:assert/strict";
import zlib from "node:zlib";
import { describe, it } from "node:test";
import { DatabentoClient, type HttpFn, type HttpResponseLike } from "../src/shared/databento.ts";
import { SpendGuard } from "../src/shared/spend.ts";
import { collectPrices } from "../src/sources/prices/collect.ts";
import { RELIST_GAP_SESSIONS, cutoffsOf, detectRelistings, dropBeforeListing, isListed, relistingOf, sessionsBetween, type Listing } from "../src/sources/prices/listings.ts";
import { PriceBook, type DayBar, type PriceRow } from "../src/sources/prices/types.ts";
import { nyseSessions } from "../src/shared/abnormal.ts";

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
const client = () => new DatabentoClient({ http: fakeDatabento(), apiKey: "test", sleep: async () => {}, guard: new SpendGuard(50) });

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

describe("prices collector guard", () => {
  const manual = (ticker: string, listedFrom: string, status: Listing["status"], detail = ""): Listing => ({ ticker, listedFrom, status, source: "manual", detail });

  it("drops bars dated before a ticker's listing start and never detects splits across it", async () => {
    const rows: PriceRow[] = [];
    const listings = [manual("SPCX", "2026-11-11", "cut"), manual("AZUL", "2026-11-11", "review")];
    const s = await collectPrices({ client: client(), listings, onRows: (r) => void rows.push(...r), tickers: ["SPCX", "AZUL", "AAPL"], mode: "daily", nowMs: NOW });
    assert.equal(s.bought, 9);
    assert.deepEqual(rows.filter((r) => r.ticker === "SPCX").map((r) => r.date).sort(), ["2026-11-11", "2026-11-12", "2026-11-13"]);
    assert.equal(rows.filter((r) => r.ticker === "AZUL").length, 9);
    assert.equal(s.dropped, 6);
    assert.match(s.line, /6 bar\(s\) before a listing start dropped/);
    assert.equal(s.listings.length, 0);
  });

  it("returns a restart after a long gap, keeps manual rows, and splits ignore the earlier holder", async () => {
    // An earlier holder's bars ending in September at 2.00 (OLD) and at the new level (QUIET); NEW has a manual review row.
    const previous: PriceRow[] = ["OLD", "QUIET", "NEW"].flatMap((t) => {
      const close = t === "QUIET" ? 10.7 : 2;
      return ["2026-08-31", "2026-09-01", "2026-09-02"].map((date) => ({ ticker: t, date, open: close, high: close, low: close, close, volume: 1000, source: "EQUS.SUMMARY" }));
    });
    const listings = [manual("NEW", "2026-09-02", "review", "by hand")];
    const rows: PriceRow[] = [];
    const run = { listings, tickers: ["OLD", "QUIET", "NEW", "AAPL"], mode: "daily" as const, nowMs: NOW };
    const s = await collectPrices({ ...run, client: client(), previous, onRows: (r) => void rows.push(...r) });
    assert.deepEqual(s.listings.map((l) => `${l.ticker} ${l.listedFrom} ${l.status} ${l.source}`).sort(), ["OLD 2026-11-03 cut detected", "QUIET 2026-11-03 review detected"]);
    assert.match(s.line, /restart after a long gap: .*OLD from 2026-11-03 \(cut\)/);
    // 2.00 to 10.50 looks like a 1-for-5 reverse split, but it is the listing start: no split.
    assert.equal(s.splits.length, 0);
    // A second run given the first one's output finds nothing new.
    const again = await collectPrices({ ...run, client: client(), previous: [...previous, ...rows], listings: [...listings, ...s.listings] });
    assert.equal(again.listings.length, 0);
  });

  it("the book finds the bar before a date", () => {
    const book = new PriceBook([bar("2026-01-02", 1), bar("2026-01-05", 2), bar("2026-01-06", 3)].map((b) => ({ ticker: "X", ...b, source: "EQUS.SUMMARY" })));
    assert.equal(book.lastBarBefore("X", "2026-01-06")?.date, "2026-01-05");
    assert.equal(book.lastBarBefore("Y", "2026-01-06"), undefined);
  });
});
