import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { OptionDefinition, Quote } from "../src/shared/databento.ts";
import { bsmGreeks, bsmPrice, type Right } from "../src/sources/options/math.ts";
import { bs2002Price } from "../src/sources/options/american.ts";
import { callPutSpread, constantMaturityIv, DEFAULT_SURFACE_OPTIONS, expiryInstantMs, surfaceFeatures, xzzSkew, type ContractRow, type SurfaceInput } from "../src/sources/options/surface.ts";

const close = (a: number | null, b: number, tol: number, msg = "") => assert.ok(a !== null && Math.abs(a - b) <= tol, `${msg} ${a} vs ${b} (tol ${tol})`);
// ---------------------------------------------------------------------------
// Surface on a synthetic chain with known answers

function syntheticChain(ivOf: (right: Right, k: number, days: number) => number, model: "bsm" | "bs2002" = "bs2002"): SurfaceInput {
  const S = 100;
  const asOfMs = Date.parse("2026-11-13T20:45:00Z");
  const r = 0.04;
  const q = 0.01;
  const defs: OptionDefinition[] = [];
  const quotes = new Map<number, Quote>();
  const oi = new Map<number, number>();
  let id = 1;
  for (const exp of ["2026-11-20", "2026-12-11", "2026-12-18", "2027-01-15", "2027-02-19"]) {
    const T = (expiryInstantMs(exp) - asOfMs) / (365 * 86_400_000);
    const days = T * 365;
    for (let k = 70; k <= 130; k += 2.5) {
      for (const right of ["C", "P"] as const) {
        const sigma = ivOf(right, k, days);
        const o = { S, K: k, T, r, q, sigma, right };
        const p = model === "bsm" ? bsmPrice(o) : bs2002Price(o);
        defs.push({ instrumentId: id, rawSymbol: `X${id}`, underlying: "X", right, strike: k, expiration: exp, expirationMs: Date.parse(exp), multiplier: 100 });
        quotes.set(id, { instrumentId: id, tsMs: asOfMs, bid: p * 0.995, ask: p * 1.005, bidSize: 1, askSize: 1 });
        oi.set(id, right === "C" ? 100 : 300);
        id++;
      }
    }
  }
  return { underlying: "X", date: "2026-11-13", asOfMs, spot: S, rate: r, divYield: q, definitions: defs, quotes, openInterest: oi };
}

describe("surface features on a synthetic chain", () => {
  it("flat 30% surface: ATM IV 30%, zero slope, zero skew, zero call-put spread", () => {
    const f = surfaceFeatures(syntheticChain(() => 0.3));
    close(f.atmIv30, 0.3, 1e-4);
    close(f.atmIv90, 0.3, 1e-4);
    close(f.termSlope, 0, 1e-4);
    close(f.skew, 0, 1e-4);
    close(f.callPutSpread, 0, 1e-4);
  });

  it("recovers a planted smirk, a call premium and an inverted term structure", () => {
    const iv = (right: Right, k: number, days: number) => 0.3 + 0.4 * Math.max(0, 1 - k / 100) + (right === "C" ? 0.02 : 0) + (days < 40 ? 0.1 : 0);
    const f = surfaceFeatures(syntheticChain(iv));
    // Put at K = 95 (K/S 0.95) minus call at K = 100: 0.4 x 0.05 - 0.02 = 0.
    close(f.skew, 0.4 * 0.05 - 0.02, 2e-4);
    close(f.callPutSpread, 0.02, 2e-4);
    assert.ok(f.expiries[0]!.atmIv! > 0.39);
    assert.ok(f.termSlope! > 0);
  });

  it("GEX sign: calls add, puts subtract, scaled by gamma x OI x 100 x S^2 x 1%", () => {
    const input = syntheticChain(() => 0.3);
    const f = surfaceFeatures(input);
    let expect = 0;
    for (const d of input.definitions) {
      const T = (expiryInstantMs(d.expiration) - input.asOfMs) / (365 * 86_400_000);
      const g = bsmGreeks({ S: 100, K: d.strike, T, r: input.rate, q: input.divYield, sigma: 0.3, right: d.right }).gamma;
      expect += (d.right === "C" ? 1 : -1) * g * input.openInterest!.get(d.instrumentId)! * 100 * 100 * 100 * 0.01;
    }
    close(f.gex, expect, Math.abs(expect) * 0.002);
    assert.ok(f.gex! < 0, "3x put OI makes the naive GEX negative");
  });

  it("liquidity filters: wide, zero-bid and stale quotes get no IV", () => {
    const input = syntheticChain(() => 0.3);
    const ids = [...input.quotes.keys()];
    const quotes = new Map(input.quotes);
    quotes.set(ids[0]!, { ...quotes.get(ids[0]!)!, bid: 0 });
    quotes.set(ids[1]!, { ...quotes.get(ids[1]!)!, bid: 0.01, ask: 5 });
    quotes.set(ids[2]!, { ...quotes.get(ids[2]!)!, tsMs: input.asOfMs - 3_600_000 });
    quotes.delete(ids[3]!);
    const f = surfaceFeatures({ ...input, quotes });
    const byId = new Map(f.contracts.map((c) => [c.instrumentId, c]));
    assert.deepEqual(byId.get(ids[0]!)!.flags, ["zero_bid"]);
    assert.deepEqual(byId.get(ids[1]!)!.flags, ["wide"]);
    assert.deepEqual(byId.get(ids[2]!)!.flags, ["stale_quote"]);
    assert.deepEqual(byId.get(ids[3]!)!.flags, ["no_quote"]);
    for (const i of ids.slice(0, 4)) assert.equal(byId.get(i)!.iv, null);
  });
});

describe("surface helpers", () => {
  it("constant maturity interpolates total variance and is flat beyond the ends", () => {
    const pts = [
      { T: 0.1, iv: 0.4 },
      { T: 0.3, iv: 0.3 },
    ];
    const w = 0.4 * 0.4 * 0.1 + ((0.3 * 0.3 * 0.3 - 0.4 * 0.4 * 0.1) * (0.2 - 0.1)) / 0.2;
    close(constantMaturityIv(pts, 0.2), Math.sqrt(w / 0.2), 1e-12);
    assert.equal(constantMaturityIv(pts, 0.05), 0.4);
    assert.equal(constantMaturityIv(pts, 1), 0.3);
    assert.equal(constantMaturityIv([], 0.2), null);
  });

  it("xzzSkew needs both legs; callPutSpread weights by mean OI", () => {
    const row = (right: Right, strike: number, iv: number | null, oi: number | null): ContractRow => ({
      instrumentId: strike * 10 + (right === "C" ? 1 : 2),
      symbol: "",
      right,
      strike,
      expiration: "2026-12-18",
      days: 30,
      T: 30 / 365,
      moneyness: strike / 100,
      bid: 1,
      ask: 1.1,
      mid: 1.05,
      relSpread: 0.1,
      oi,
      volume: 0,
      iv,
      delta: null,
      gamma: null,
      flags: [],
    });
    assert.equal(xzzSkew([row("C", 100, 0.3, 1)]), null);
    const s = xzzSkew([row("P", 90, 0.4, 1), row("P", 94, 0.36, 1), row("C", 100, 0.3, 1), row("C", 104, 0.29, 1)])!;
    assert.equal(s.putStrike, 94);
    assert.equal(s.callStrike, 100);
    close(s.skew, 0.06, 1e-12);
    const cw = callPutSpread([row("C", 100, 0.32, 100), row("P", 100, 0.3, 300), row("C", 105, 0.3, 10), row("P", 105, 0.34, 30)], DEFAULT_SURFACE_OPTIONS);
    // Weights 200 and 20: (200 x 0.02 + 20 x -0.04) / 220.
    close(cw.value, (200 * 0.02 + 20 * -0.04) / 220, 1e-12);
    assert.equal(cw.pairs, 2);
  });
});
