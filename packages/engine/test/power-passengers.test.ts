// The Power and travel refresh: EIA API v2 URLs and parsing, the TSA table, merging hours.
import assert from "node:assert/strict";
import { test } from "node:test";
import { dailyUrl, hourlyUrl, parseDaily, parseHourly } from "../src/power/eia.ts";
import { addHours, hourDiff } from "../src/power/series.ts";
import { mergeHours } from "../src/power/store.ts";
import { parseTsa, tsaUrl } from "../src/power/tsa.ts";

test("hourly URL: demand facet, every respondent, UTC hour range, paging, the key last", () => {
  const u = new URL(hourlyUrl(["US48", "PJM"], "2026-12-01T00", "2026-12-02T23", 5000, "KEY"));
  assert.equal(u.pathname, "/v2/electricity/rto/region-data/data/");
  assert.equal(u.searchParams.get("frequency"), "hourly");
  assert.equal(u.searchParams.get("facets[type][]"), "D");
  assert.deepEqual(u.searchParams.getAll("facets[respondent][]"), ["US48", "PJM"]);
  assert.equal(u.searchParams.get("start"), "2026-12-01T00");
  assert.equal(u.searchParams.get("offset"), "5000");
  assert.equal(u.searchParams.get("length"), "5000");
  assert.equal(u.searchParams.get("api_key"), "KEY");
});

test("daily URL: the daily route with a timezone facet", () => {
  const u = new URL(dailyUrl(["CAL"], "2023-01-01", "2026-12-02", 0, "KEY", "Eastern"));
  assert.equal(u.pathname, "/v2/electricity/rto/daily-region-data/data/");
  assert.equal(u.searchParams.get("facets[timezone][]"), "Eastern");
});

test("parseHourly: period is the hour's end in UTC, string values, empty values skipped", () => {
  const body = {
    response: {
      total: "3",
      data: [
        { period: "2026-12-02T05", respondent: "PJM", type: "D", value: "97733", "value-units": "megawatthours" },
        { period: "2026-12-02T05", respondent: "US48", type: "D", value: 475478.9 },
        { period: "2026-12-02T06", respondent: "SWPP", type: "D", value: null },
      ],
    },
  };
  const { total, rows } = parseHourly(body);
  assert.equal(total, 3);
  assert.deepEqual(rows, [
    { respondent: "PJM", hour: "2026-12-02T05:00:00Z", mw: 97733 },
    { respondent: "US48", hour: "2026-12-02T05:00:00Z", mw: 475478.9 },
  ]);
});

test("parseHourly: an error answer throws without echoing a key", () => {
  assert.throws(() => parseHourly({ error: { code: "API_KEY_MISSING", message: "No api_key was supplied." } }), /EIA answered without data/);
});

test("parseDaily: local days", () => {
  const { rows } = parseDaily({ response: { total: 1, data: [{ period: "2026-11-30", respondent: "US48", type: "D", timezone: "Eastern", value: "11335794" }] } });
  assert.deepEqual(rows, [{ respondent: "US48", day: "2026-11-30", mwh: 11335794 }]);
});

test("parseTsa: M/D/YYYY dates, thousands separators, oldest first, other rows ignored", () => {
  const html = `<table class="table"><thead><tr><th>Date</th><th>Numbers</th></tr></thead><tbody>
    <tr><td class="text-align-center">12/1/2026</td><td class="text-align-center">2,209,122</td></tr>
    <tr><td class="text-align-center">11/30/2026 </td><td class="text-align-center">2,726,902</td></tr>
    <tr><td>Total</td><td>4,936,024</td></tr>
    <tr><td class="text-align-center">2/29/2024</td><td class="text-align-center"><p>2,147,001</p></td></tr>
  </tbody></table>`;
  assert.deepEqual(parseTsa(html), [
    { day: "2024-02-29", travelers: 2147001 },
    { day: "2026-11-30", travelers: 2726902 },
    { day: "2026-12-01", travelers: 2209122 },
  ]);
  assert.equal(tsaUrl(), "https://www.tsa.gov/travel/passenger-volumes");
  assert.equal(tsaUrl(2025), "https://www.tsa.gov/travel/passenger-volumes/2025");
});

test("hours: arithmetic across days and months", () => {
  assert.equal(addHours("2026-11-30T23:00:00Z", 2), "2026-12-01T01:00:00Z");
  assert.equal(hourDiff("2026-12-01T00:00:00Z", "2026-12-02T05:00:00Z"), 29);
});

test("mergeHours: newer values win, gaps stay null, the series grows both ways", () => {
  const prev = { from: "2026-12-01T01:00:00Z", mw: [10, 11, 12] };
  const merged = mergeHours(prev, [
    { hour: "2026-12-01T03:00:00Z", mw: 13 },
    { hour: "2026-12-01T05:00:00Z", mw: 15 },
    { hour: "2026-12-01T00:00:00Z", mw: 9 },
  ]);
  assert.deepEqual(merged, { from: "2026-12-01T00:00:00Z", mw: [9, 10, 11, 13, null, 15] });
  assert.equal(mergeHours(undefined, []), undefined);
});
