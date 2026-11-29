// Run: node <tsx cli> --test apps/web/lib/desk/ipos.test.ts
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { IPO_MAX, cleanIpos, formatIpoBlock, ipoExchange, recentIposBlock, resetIpos } from "./ipos";
import { deskDateLine } from "./system";

const TODAY = "2026-11-29";
const row = (o: Record<string, unknown>) => ({ date: "2026-11-13", exchange: "NYSE", name: "Test Co", numberOfShares: 1, price: "10.00", status: "priced", symbol: "TST", totalSharesValue: 10, ...o });

test("IPO list: priced or listed with a symbol, inside 90 days, one per symbol, newest first", () => {
  const raw = {
    ipoCalendar: [
      row({ symbol: "OLD", date: "2026-08-30" }),
      row({ symbol: "VVVV", name: "vVARDIS Holding AG", date: "2026-11-13" }),
      row({ symbol: "ANT", name: "Example Labs, PBC", exchange: "NASDAQ Global Select", date: "2026-11-19" }),
      row({ symbol: "WDRN", status: "withdrawn" }),
      row({ symbol: "FILD", status: "filed" }),
      row({ symbol: null, name: "No Symbol Inc" }),
      row({ symbol: "LIST", status: "Listed", name: "GEORGIA BANKING CO INC", exchange: "NASDAQ Capital", date: "2026-10-29" }),
      row({ symbol: "VVVV", name: "vVARDIS Holding AG", date: "2026-11-10" }),
      row({ symbol: "SOON", date: "2026-12-03" }),
    ],
  };
  assert.deepEqual(cleanIpos(raw, TODAY), [
    { symbol: "ANT", name: "Example Labs, PBC", exchange: "Nasdaq GS", date: "2026-11-19" },
    { symbol: "VVVV", name: "vVARDIS Holding AG", exchange: "NYSE", date: "2026-11-13" },
    { symbol: "LIST", name: "Georgia Banking Co", exchange: "Nasdaq CM", date: "2026-10-29" },
  ]);
  assert.deepEqual(cleanIpos({ nope: 1 }, TODAY), []);
  assert.deepEqual(cleanIpos(null, TODAY), []);
});

test("IPO list: capped at 150 entries", () => {
  const many = { ipoCalendar: Array.from({ length: 400 }, (_, i) => row({ symbol: `T${i}`, date: `2026-${i % 2 ? "10" : "11"}-${String((i % 28) + 1).padStart(2, "0")}` })) };
  const out = cleanIpos(many, TODAY);
  assert.equal(out.length, IPO_MAX);
  assert.ok(out.every((r, i) => i === 0 || out[i - 1]!.date >= r.date), "newest first");
});

test("IPO block: a header, then one compact line per IPO; nothing when empty", () => {
  const block = formatIpoBlock(
    [
      { symbol: "ANT", name: "Example Labs, PBC", exchange: "Nasdaq GS", date: "2026-11-19" },
      { symbol: "MDRN", name: "Modern | Mining", exchange: "NYSE American", date: "2026-11-13" },
    ],
    TODAY,
  )!;
  const lines = block.split("\n");
  assert.equal(lines.length, 3);
  assert.match(lines[0]!, /^Recent US IPOs \(Finnhub IPO calendar, priced in the 90 days to 2026-11-29; ticker \| name \| exchange \| IPO date\)\. These companies are publicly listed/);
  assert.equal(lines[1], "ANT | Example Labs, PBC | Nasdaq GS | 2026-11-19");
  assert.equal(lines[2], "MDRN | Modern / Mining | NYSE American | 2026-11-13");
  assert.ok(!/[—–]/.test(block), "no dashes of the em or en kind");
  assert.equal(formatIpoBlock([], TODAY), null);
});

test("exchange names are shortened", () => {
  assert.equal(ipoExchange("NASDAQ Global"), "Nasdaq GM");
  assert.equal(ipoExchange("NYSE MKT"), "NYSE American");
  assert.equal(ipoExchange(null), "US");
});

const realFetch = globalThis.fetch;
const realKey = process.env.FINNHUB_API_KEY;
afterEach(() => {
  globalThis.fetch = realFetch;
  if (realKey === undefined) delete process.env.FINNHUB_API_KEY;
  else process.env.FINNHUB_API_KEY = realKey;
  resetIpos();
});

test("IPO block: fetched once a day; a Finnhub failure leaves it out and is not retried at once", async () => {
  process.env.FINNHUB_API_KEY = "test-key";
  let n = 0;
  globalThis.fetch = (async (input: string | URL | Request) => {
    n++;
    const url = String(input instanceof Request ? input.url : input);
    assert.match(url, /\/calendar\/ipo\?from=2026-08-31&to=2026-11-29$/);
    return new Response(JSON.stringify({ ipoCalendar: [row({ symbol: "VVVV", name: "vVARDIS Holding AG" })] }));
  }) as typeof fetch;
  const now = Date.parse("2026-11-29T15:00:00Z");
  const a = await recentIposBlock(now);
  const b = await recentIposBlock(now + 60_000);
  assert.equal(a, b);
  assert.equal(n, 1);
  assert.match(a!, /\nVVVV \| vVARDIS Holding AG \| NYSE \| 2026-11-13$/);

  resetIpos();
  n = 0;
  globalThis.fetch = (async () => {
    n++;
    return new Response("limit", { status: 429 });
  }) as typeof fetch;
  assert.equal(await recentIposBlock(now), null);
  assert.equal(await recentIposBlock(now + 60_000), null);
  assert.equal(n, 1, "the failure is remembered for a while");
});

test("date line: names the day explicitly and says to use it as today", () => {
  const line = deskDateLine(new Date("2026-11-29T15:00:00Z"));
  assert.match(line, /^Today is Sunday, November 29, 2026 \(2026-11-29, New York time\)\. Use this date as today\./);
  assert.match(line, /never assume your training cutoff is the present/);
  assert.ok(!/[—–]/.test(line));
});
