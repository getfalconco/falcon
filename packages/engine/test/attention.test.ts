// The Attention refresh: Wikimedia parsing and URLs, page moves, day filling, the --limit order, the sector groups.
import assert from "node:assert/strict";
import { test } from "node:test";
import { GROUPS, groupForSector } from "../src/attention/curated.ts";
import { addUtcDays, fillDays, limitOrder } from "../src/attention/days.ts";
import { allSubjects } from "../src/attention/subjects.ts";
import { mergeMoved, parseMoves } from "../src/attention/moves.ts";
import { pageviewsUrl, parsePageviews } from "../src/attention/wikimedia.ts";

test("pageviews URL: underscores, slashes and ampersands escaped, compact dates", () => {
  assert.equal(
    pageviewsUrl("Tiffany & Co.", "2025-08-01", "2026-12-01"),
    "https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/en.wikipedia/all-access/user/Tiffany_%26_Co./daily/2025080100/2026120100",
  );
  assert.match(pageviewsUrl("AC/DC", "2026-01-01", "2026-01-02"), /\/AC%2FDC\/daily\//);
});

test("parse pageviews: days, sorted, bad rows skipped", () => {
  const rows = parsePageviews({
    items: [
      { timestamp: "2026120100", views: 4860 },
      { timestamp: "2026113000", views: 5000.4 },
      { timestamp: "bad", views: 1 },
      { timestamp: "2026112900", views: "x" },
    ],
  });
  assert.deepEqual(rows, [
    { day: "2026-11-30", views: 5000 },
    { day: "2026-12-01", views: 4860 },
  ]);
  assert.deepEqual(parsePageviews(null), []);
});

test("fill days: a day Wikimedia left out between answers is 0", () => {
  assert.equal(addUtcDays("2026-02-28", 1), "2026-03-01");
  assert.deepEqual(fillDays("2026-11-28", [{ day: "2026-11-29", views: 5 }, { day: "2026-12-01", views: 7 }]), [
    { day: "2026-11-28", views: 0 },
    { day: "2026-11-29", views: 5 },
    { day: "2026-11-30", views: 0 },
    { day: "2026-12-01", views: 7 },
  ]);
  assert.deepEqual(fillDays("2026-11-28", []), []);
});

test("groups: sectors fold into the page's groups, chip makers apart", () => {
  assert.equal(groupForSector("NVDA", "Information Technology", 3674), "semis");
  assert.equal(groupForSector("LRCX", "Industrials", 3559), "semis");
  assert.equal(groupForSector("META", "Information Technology", 7370), "tech");
  assert.equal(groupForSector("NFLX", "Communication Services", 7841), "tech");
  assert.equal(groupForSector("PLD", "Real Estate", 6798), "finance");
  assert.equal(groupForSector("NEE", "Utilities", 4911), "energy");
  assert.equal(groupForSector("KO", "Consumer Staples", 2080), "consumer");
  assert.equal(groupForSector("LMT", "Industrials", 3760), "industry");
  assert.equal(groupForSector("X", null, null), "industry");
});

test("subjects: unique ids, known groups, companies first; --limit leads with the largest and covers every group", () => {
  const all = allSubjects();
  assert.equal(new Set(all.map((s) => s.id)).size, all.length);
  assert.equal(new Set(all.map((s) => s.title)).size, all.length, "one subject per article");
  const groups = new Set(GROUPS.map((g) => g.id));
  for (const s of all) assert.ok(groups.has(s.group), `${s.id} group ${s.group}`);
  assert.ok(all.find((s) => s.id === "AAPL")?.title === "Apple_Inc.");
  const first = limitOrder(all).slice(0, 60);
  assert.equal(first[0]!.id, "AAPL");
  for (const g of GROUPS) assert.ok(first.some((s) => s.group === g.id), `group ${g.id} in the first 60`);
});

test("page moves: parsed from revision comments, the old title's days stitched in before the move", () => {
  const moves = parseMoves([
    { timestamp: "2026-11-07T02:45:30Z", comment: "Jeffrey moved page [[Robinhood Markets]] to [[Robinhood (company)]] without leaving a redirect" },
    { timestamp: "2026-11-01T00:00:00Z", comment: "copyedit" },
  ]);
  assert.deepEqual(moves, [{ from: "Robinhood_Markets", to: "Robinhood_(company)", day: "2026-11-07" }]);
  const merged = mergeMoved(
    [
      { day: "2026-11-06", views: 40 },
      { day: "2026-11-07", views: 200 },
      { day: "2026-11-08", views: 300 },
    ],
    [
      { day: "2026-11-06", views: 900 },
      { day: "2026-11-07", views: 500 },
    ],
    "2026-11-07",
  );
  assert.deepEqual(merged, [
    { day: "2026-11-06", views: 900 },
    { day: "2026-11-07", views: 700 },
    { day: "2026-11-08", views: 300 },
  ]);
});
