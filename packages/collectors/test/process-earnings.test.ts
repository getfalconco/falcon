// Every request is answered by a mocked fetch; nothing leaves the machine.
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { earningsTool } from "../src/analysis/process/earnings.ts";
import { resetYahoo } from "../src/shared/yahoo.ts";

type Handler = (url: string, init?: RequestInit) => Response | Promise<Response>;
const realFetch = globalThis.fetch;

function mockFetch(routes: [RegExp, Handler][]) {
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    for (const [re, fn] of routes) if (re.test(url)) return fn(url, init);
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const text = (body: string, status = 200) => new Response(body, { status });

/** Yahoo's cookie and crumb pages. */
const yahooSession: [RegExp, Handler][] = [
  [/^https:\/\/fc\.yahoo\.com/, () => new Response("", { status: 404, headers: { "set-cookie": "A3=d=abc; path=/" } })],
  [/getcrumb/, () => text("crumb123")],
];

const NOW = Date.parse("2026-11-13T18:00:00Z");

beforeEach(resetYahoo);
afterEach(() => {
  globalThis.fetch = realFetch;
});

test("earnings: archive and recent quarters merged, timing, next date", async () => {
  const cols = ["ticker", "eventname", "startdatetime", "startdatetimetype", "epsestimate", "epsactual", "epssurprisepct", "gmtOffsetMilliSeconds"].map((id) => ({ id }));
  mockFetch([
    ...yahooSession,
    [
      /visualization/,
      () =>
        json({
          finance: {
            result: [
              {
                documents: [
                  {
                    columns: cols,
                    rows: [
                      ["AAPL", " Annual Meeting", "2025-02-25T16:00:00.000Z", "TAS", null, null, null, -18000000],
                      ["AAPL", null, "2025-05-01T20:30:00.000Z", "TAS", 1.63, 1.65, 1.2, -14400000],
                      ["AAPL", null, "2025-01-30T21:30:00.000Z", "TAS", 2.35, 2.4, 2.1, -18000000],
                    ],
                  },
                ],
              },
            ],
          },
        }),
    ],
    [
      /quoteSummary\/AAPL\?modules=earnings,calendarEvents/,
      () =>
        json({
          quoteSummary: {
            result: [
              {
                earnings: {
                  earningsChart: {
                    quarterly: [
                      { fiscalQuarter: "4Q2026", actual: { raw: 2.1 }, estimate: { raw: 1.98483 }, periodEndDate: { fmt: "2026-09-30" }, reportedDate: { raw: 1793655000, fmt: "2026-11-02" } },
                      { fiscalQuarter: "3Q2026", actual: { raw: 2.02 }, estimate: { raw: 1.89243 }, reportedDate: { raw: 1785443428 } },
                    ],
                  },
                },
                calendarEvents: {
                  earnings: {
                    earningsDate: [{ raw: 1801170000 }],
                    isEarningsDateEstimate: true,
                    earningsAverage: { raw: 2.91057 },
                    earningsLow: { raw: 2.83 },
                    earningsHigh: { raw: 3.18 },
                    revenueAverage: { raw: 156429989490 },
                  },
                },
              },
            ],
          },
        }),
    ],
  ]);
  const e = JSON.parse(JSON.stringify(await earningsTool("AAPL", new AbortController().signal, NOW)));
  assert.deepEqual(
    e.quarters.map((q: { date: string; time: string }) => [q.date, q.time]),
    [
      ["2026-11-02", "after_close"],
      ["2026-07-30", "after_close"],
      ["2025-05-01", "after_close"],
      ["2025-01-30", "after_close"],
    ],
  );
  assert.equal(e.quarters[0].surprisePct, 5.8);
  assert.equal(e.next.date, "2027-01-28");
  assert.equal(e.next.estimated, true);
  assert.equal(e.next.epsEstimate.average, 2.911);
  assert.ok(e.notes.some((n: string) => /missing/.test(n)), "flags the gap between the archive and the recent quarters");
});
