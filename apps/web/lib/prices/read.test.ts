import assert from "node:assert/strict";
import { test } from "node:test";
import { adjust, readDaily, type Query } from "./read";

const day = (date: string, close: number, split?: number) => ({ date, open: close, close, volume: 100, ...(split ? { split } : {}) });

test("days before a split are in the shares after it, two splits multiply", () => {
  const out = adjust([day("2026-01-05", 1000), day("2026-01-06", 102, 10), day("2026-01-07", 100), day("2026-01-08", 210, 0.5)]);
  assert.deepEqual(out.map((d) => d.close), [200, 204, 200, 210]);
  assert.deepEqual(out.map((d) => d.volume), [500, 50, 50, 100]);
});

test("the answer has every ticker as asked, class shares found with a dot or a dash", async () => {
  const asked: unknown[][] = [];
  const query: Query = async (sql, params) => {
    if (sql.includes("max(date)")) return [{ day: "2026-01-06" }];
    asked.push(params);
    return [{ ticker: "BRK-B", ...day("2026-01-05", 500), split: null }];
  };
  assert.deepEqual(await readDaily(query, ["BRK.B", "NONE"], "2026-01-01"), { lastDay: "2026-01-06", prices: { "BRK.B": [day("2026-01-05", 500)], NONE: [] } });
  assert.deepEqual(asked, [[["BRK-B", "NONE"], "2026-01-01", null]]);
});

test("bad days and too many tickers are refused before the database is asked", async () => {
  const never: Query = async () => assert.fail("asked");
  await assert.rejects(readDaily(never, ["AAPL"], "yesterday"), /YYYY-MM-DD/);
  await assert.rejects(readDaily(never, ["AAPL"], "2026-01-01", "2026-13-45"), /YYYY-MM-DD/);
  await assert.rejects(readDaily(never, Array.from({ length: 501 }, (_, i) => `T${i}`), "2026-01-01"), /At most 500/);
});
