import { test } from "node:test";
import assert from "node:assert/strict";
import { impliedAbsMovePct } from "../src/sources/options/cards.ts";
import { definitionsFromRecords, parseOsi, recordsByRoot } from "../src/sources/options/osi.ts";

test("parseOsi reads padded and compact OCC symbols", () => {
  assert.deepEqual(parseOsi("KLAC  261120C00150000"), { root: "KLAC", expiration: "2026-11-20", right: "C", strike: 150 });
  assert.deepEqual(parseOsi("ON    250117P00012500"), { root: "ON", expiration: "2025-01-17", right: "P", strike: 12.5 });
  assert.deepEqual(parseOsi("KLAC1 261120C00150000")?.root, "KLAC1");
  assert.equal(parseOsi("KLAC"), null);
  assert.equal(parseOsi("KLAC  261320C00150000"), null);
});

test("definitionsFromRecords keeps the standard root, one per instrument", () => {
  const recs = [
    { hd: { instrument_id: 1 }, symbol: "KLAC  261120C00150000" },
    { hd: { instrument_id: 1 }, symbol: "KLAC  261120C00150000" },
    { hd: { instrument_id: 2 }, symbol: "KLAC  261120P00140000" },
    { hd: { instrument_id: 3 }, symbol: "KLAC1 261120P00140000" },
    { hd: { instrument_id: 4 }, symbol: "LRCX  261120P00140000" },
  ];
  const defs = definitionsFromRecords(recs, "KLAC");
  assert.equal(defs.length, 2);
  const put = defs.find((d) => d.instrumentId === 2)!;
  assert.equal(put.right, "P");
  assert.equal(put.strike, 140);
  assert.equal(put.expiration, "2026-11-20");
  assert.equal(put.multiplier, 100);
  const groups = recordsByRoot(recs);
  assert.deepEqual([...groups.keys()].sort(), ["KLAC", "KLAC1", "LRCX"]);
  assert.equal(groups.get("KLAC")!.length, 3);
});

test("impliedAbsMovePct removes the market part and scales by horizon", () => {
  const total = impliedAbsMovePct(0.5, 5);
  assert.ok(Math.abs(total - 0.5 * Math.sqrt(5 / 252) * Math.sqrt(2 / Math.PI) * 100) < 1e-12);
  const idio = impliedAbsMovePct(0.5, 5, 1.2, 0.2);
  assert.ok(Math.abs(idio - Math.sqrt(0.25 - 1.44 * 0.04) * Math.sqrt(5 / 252) * Math.sqrt(2 / Math.PI) * 100) < 1e-12);
  assert.equal(impliedAbsMovePct(0.1, 5, 1, 0.3), 0);
});
