import assert from "node:assert/strict";
import zlib from "node:zlib";
import { describe, it } from "node:test";
import { DatabentoClient, type HttpFn, type HttpResponseLike, type RangeRequest } from "../src/shared/databento.ts";
import { BudgetError, SpendGuard } from "../src/shared/spend.ts";

const zstd = (zlib as unknown as { zstdCompressSync: (b: Buffer) => Buffer }).zstdCompressSync;

function response(status: number, body: string | Buffer, headers: Record<string, string> = {}, opts: { dropBody?: boolean } = {}): HttpResponseLike {
  const buf = typeof body === "string" ? Buffer.from(body) : body;
  return {
    status,
    headers: { get: (n: string) => headers[n.toLowerCase()] ?? null },
    text: async () => buf.toString("utf8"),
    arrayBuffer: async () => {
      if (opts.dropBody) throw new TypeError("terminated");
      return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
    },
  };
}

const RECORDS = [
  { hd: { ts_event: "2026-11-13T00:00:00.000000000Z", rtype: 35, publisher_id: 31, instrument_id: 1 }, open: "1.0", high: "1.2", low: "0.9", close: "1.1", volume: "7", symbol: "X" },
  { hd: { ts_event: "2026-11-13T00:00:00.000000000Z", rtype: 35, publisher_id: 32, instrument_id: 1 }, open: "1.0", high: "1.2", low: "0.9", close: "1.1", volume: "3", symbol: "X" },
];

/** Fake Databento: prices every request at `price`, serves RECORDS, counts calls. */
function fakeHttp(price: number, opts: { failRange?: number; status?: number } = {}) {
  const calls: Array<{ url: string; body?: string; auth: string }> = [];
  let rangeFails = opts.failRange ?? 0;
  const http: HttpFn = async (url, init) => {
    calls.push({ url, body: init.body, auth: init.headers.Authorization ?? "" });
    if (url.includes("metadata.get_cost")) return response(200, JSON.stringify(price));
    if (url.includes("timeseries.get_range")) {
      if (rangeFails > 0) {
        rangeFails--;
        return response(opts.status ?? 422, '{"detail":"bad"}');
      }
      return response(200, zstd(Buffer.from(RECORDS.map((r) => JSON.stringify(r)).join("\n") + "\n")));
    }
    return response(404, "nope");
  };
  return { http, calls };
}

const REQ: RangeRequest = { dataset: "OPRA.PILLAR", schema: "ohlcv-1d", symbols: ["KLAC.OPT"], start: "2026-11-13", end: "2026-11-14", stype_in: "parent" };
const noSleep = async () => {};

const client = (http: HttpFn, maxUsd = 10, apiKey = "db-test") => new DatabentoClient({ http, apiKey, guard: new SpendGuard(maxUsd), sleep: noSleep });
const pulls = (calls: ReadonlyArray<{ url: string }>) => calls.filter((x) => x.url.includes("get_range")).length;

describe("Databento client", () => {
  it("dry run prices only: nothing reserved, no data pull, no budget needed", async () => {
    const { http, calls } = fakeHttp(0.25);
    const c = client(http, 0);
    const res = await c.getRange(REQ, { dryRun: true });
    assert.equal(res.dryRun, true);
    assert.equal(res.pricedUsd, 0.25);
    assert.equal(res.costUsd, 0);
    assert.equal(res.records.length, 0);
    assert.equal(c.guard.spentUsd, 0);
    assert.equal(pulls(calls), 0);
  });

  it("a paid pull is priced, reserved and parsed; the same pull again is paid again", async () => {
    const { http, calls } = fakeHttp(0.25);
    const c = client(http);
    const r1 = await c.getRange(REQ);
    assert.equal(r1.costUsd, 0.25);
    assert.equal(r1.records.length, 2);
    assert.equal(c.guard.spentUsd, 0.25);
    assert.ok(calls[0]!.url.includes("metadata.get_cost"), "priced before it is pulled");
    await c.getRange(REQ);
    assert.equal(c.guard.spentUsd, 0.5);
    assert.equal(pulls(calls), 2);
  });

  it("without a budget the default client buys nothing", async () => {
    const { http, calls } = fakeHttp(0.01);
    const c = new DatabentoClient({ http, apiKey: "db-test", sleep: noSleep });
    await assert.rejects(() => c.getRange(REQ), (err: unknown) => err instanceof BudgetError && err.reason === "total");
    assert.equal(pulls(calls), 0);
  });

  it("sends Basic auth with the key as user name and form params; never puts the key in errors", async () => {
    const { http, calls } = fakeHttp(0.01, { failRange: 1 });
    const c = client(http, 10, "db-SECRET");
    await assert.rejects(
      () => c.getRange(REQ),
      (err: Error) => !err.message.includes("db-SECRET") && /422/.test(err.message),
    );
    const call = calls.find((x) => x.url.includes("get_range"))!;
    assert.equal(call.auth, `Basic ${Buffer.from("db-SECRET:").toString("base64")}`);
    const form = new URLSearchParams(call.body);
    assert.equal(form.get("encoding"), "json");
    assert.equal(form.get("stype_in"), "parent");
    assert.equal(form.get("symbols"), "KLAC.OPT");
    assert.equal(form.get("map_symbols"), "true");
  });

  it("refuses a pull over the per-call cap before any data call", async () => {
    const { http, calls } = fakeHttp(2.5);
    const c = client(http);
    await assert.rejects(() => c.getRange(REQ, { maxCallUsd: 1 }), (err: unknown) => err instanceof BudgetError && err.reason === "per_call");
    assert.equal(c.guard.spentUsd, 0);
    assert.equal(pulls(calls), 0);
  });

  it("refuses the pull that would pass the budget", async () => {
    const { http, calls } = fakeHttp(0.6);
    const c = client(http, 1);
    await c.getRange(REQ);
    await assert.rejects(() => c.getRange({ ...REQ, schema: "trades" }), (err: unknown) => err instanceof BudgetError && err.reason === "total");
    assert.equal(c.guard.spentUsd, 0.6);
    assert.equal(pulls(calls), 1);
  });

  it("pulls side by side never pass the budget", async () => {
    const { http, calls } = fakeHttp(0.3);
    const c = client(http, 1);
    const results = await Promise.all(Array.from({ length: 12 }, () => c.getRange(REQ).then(() => "ok", (err) => (err instanceof BudgetError ? "refused" : `error ${err}`))));
    assert.equal(results.filter((r) => r === "ok").length, 3);
    assert.equal(results.filter((r) => r === "refused").length, 9);
    assert.equal(pulls(calls), 3);
    assert.ok(c.guard.spentUsd <= 1);
  });

  it("a pull Databento refused is not counted; a later try is counted once", async () => {
    const { http } = fakeHttp(0.3, { failRange: 1, status: 400 });
    const c = client(http);
    await assert.rejects(() => c.getRange(REQ));
    assert.equal(c.guard.spentUsd, 0);
    await c.getRange(REQ);
    assert.equal(c.guard.spentUsd.toFixed(2), "0.30");
  });

  it("a dropped connection may have been billed: it stays counted and the retry needs room of its own", async () => {
    const base = fakeHttp(0.3);
    let drops = 1;
    const http: HttpFn = async (url, init) => {
      if (url.includes("get_range") && drops-- > 0) throw new Error("socket hang up");
      return base.http(url, init);
    };
    const c = client(http, 1);
    const r = await c.getRange(REQ);
    assert.equal(r.costUsd.toFixed(2), "0.60");
    assert.equal(c.guard.spentUsd.toFixed(2), "0.60");
    drops = 1;
    const tight = client(http, 0.5);
    await assert.rejects(() => tight.getRange(REQ), (err: unknown) => err instanceof BudgetError);
    assert.ok(tight.guard.spentUsd <= 0.5);
  });

  it("retries 429 with backoff, then succeeds", async () => {
    let n = 0;
    const base = fakeHttp(0.1).http;
    const http: HttpFn = async (url, init) => {
      if (url.includes("get_cost") && n++ < 2) return response(429, "slow down", { "retry-after": "0" });
      return base(url, init);
    };
    assert.equal(await client(http).getCost(REQ), 0.1);
    assert.equal(n, 3);
  });
});

describe("Databento client: 206 and bodies that do not arrive", () => {
  const body = () => zstd(Buffer.from(JSON.stringify(RECORDS[0]) + "\n"));
  const ranged = (range: (n: number) => HttpResponseLike) => {
    const state = { ranges: 0 };
    const http: HttpFn = async (url) => (url.includes("get_cost") ? response(200, "0.02") : range(++state.ranges));
    return { http, state };
  };

  it("treats 206 Partial Content as success, flags it, and counts it once", async () => {
    const { http } = ranged(() => response(206, body(), { "x-warning": "symbol FOO did not resolve" }));
    const c = client(http);
    const r = await c.getRange(REQ);
    assert.equal(r.records.length, 1);
    assert.equal(r.partial, true);
    assert.match(r.warning ?? "", /FOO/);
    assert.equal(c.guard.spentUsd, 0.02);
  });

  it("retries a dropped body, counting every try", async () => {
    const { http, state } = ranged((n) => response(200, body(), {}, { dropBody: n < 3 }));
    const c = client(http);
    const r = await c.getRange(REQ);
    assert.equal(state.ranges, 3);
    assert.equal(r.records.length, 1);
    assert.equal(c.guard.spentUsd.toFixed(2), "0.06");
  });

  it("an undecodable body: four tries, then the error; the tries stay counted", async () => {
    const { http, state } = ranged(() => response(200, Buffer.from("not a zstd frame")));
    const c = client(http);
    await assert.rejects(() => c.getRange(REQ));
    assert.equal(state.ranges, 4);
    assert.equal(c.guard.spentUsd.toFixed(2), "0.08");
  });

  it("does not retry after a final HTTP error (422)", async () => {
    const { http, state } = ranged(() => response(422, '{"detail":"bad symbol"}'));
    const c = client(http);
    await assert.rejects(() => c.getRange(REQ), /422/);
    assert.equal(state.ranges, 1);
    assert.equal(c.guard.spentUsd, 0);
  });
});

describe("spend guard", () => {
  it("refuses an unusable price or budget", () => {
    assert.throws(() => new SpendGuard(NaN));
    assert.throws(() => new SpendGuard(-1));
    assert.throws(() => new SpendGuard(1).reserve(NaN, "x"));
  });

  it("release gives back the part a call did not use", () => {
    const g = new SpendGuard(1);
    g.reserve(0.9, "x");
    g.release(0.6);
    assert.equal(g.spentUsd.toFixed(2), "0.30");
    g.reserve(0.7, "y");
    assert.equal(g.leftUsd.toFixed(2), "0.00");
  });
});
