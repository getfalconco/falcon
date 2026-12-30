import assert from "node:assert/strict";
import { test } from "node:test";
import { nyInstant, sessions } from "../src/calendar.ts";
import { expectations, guess, sessionPlaces, withComing } from "../src/expected.ts";
import { upcomingFile } from "../src/pack.ts";

const place = sessionPlaces(sessions("2024-01-01", "2027-06-30"));
const at = (day: string) => ({ accession: day, at: `${day}T21:05:00.000Z` });

test("the release after last year's, 52 weeks on, moved by a third of the company's own shift", () => {
  const year = ["2025-02-06", "2025-05-08", "2025-07-31", "2025-10-30"];
  assert.equal(guess([...year, "2026-02-05"], 4), "2026-05-07");
  assert.equal(guess([...year, "2026-02-12"], 4), "2026-05-09", "a week later than its match: two days later");
  assert.equal(guess(["2025-05-08", "2025-07-31"], 1), null, "no release a year before");
  assert.equal(guess(["2025-02-06", "2025-12-20", "2026-02-05"], 2), null, "the next one a year ago was too far away");
});

test("nothing after a release changes what was expected at it", () => {
  const days = ["2024-02-08", "2024-05-09", "2024-08-01", "2024-10-31", "2025-02-06", "2025-05-08", "2025-07-31"];
  const early = expectations(days.slice(0, 5).map(at), place);
  const late = expectations([...days, "2025-09-15"].map(at), place).slice(0, 5);
  assert.deepEqual(late, early);
  assert.equal(early.at(-1)!.day, "2025-05-08");
});

test("after a guess that was more than five sessions off no day is given, every release still has a row", () => {
  const rows = expectations(["2024-02-08", "2024-05-09", "2024-08-01", "2025-02-06", "2025-05-28", "2025-05-28"].map((d, i) => ({ ...at(d), accession: String(i) })), place);
  assert.deepEqual(rows.map((r) => r.day), [null, null, null, "2025-05-08", null, null]);
});

test("a day without trading counts as the next session, and the list goes on after the last price", () => {
  const all = withComing(["2026-12-23", "2026-12-24"]);
  assert.deepEqual(all.slice(0, 4), ["2026-12-23", "2026-12-24", "2026-12-28", "2026-12-29"]);
  assert.equal(sessionPlaces(all)("2026-12-25"), 2);
  assert.ok(all.at(-1)! > "2028-01-01");
});

test("the pack's file has a row for every release, days as places, and nothing from after `through`", () => {
  const days = sessions("2024-07-01", "2025-05-30");
  const opens = days.map((d) => nyInstant(d, 570) / 1000);
  const company = (cik: number, first: number) => ({ cik, first, length: 9, start: 0, splits: [], breaks: [], ticker: "A", name: "A", sector: null, benchmark: false });
  const list = ["2023-08-03", "2024-02-08", "2024-05-02", "2024-08-01", "2025-05-08", "2025-06-10"].map(at);
  const f = upcomingFile(new Map([[7, list]]), [company(7, 0)], opens, days, "2025-05-31");
  assert.equal(f.at.length, 4, "from January 2024 to `through`");
  assert.ok(f.at.every((t, i) => i === 0 || t >= f.at[i - 1]!));
  assert.deepEqual(f.day.map((d) => (d < 0 ? null : f.sessions[d])), [null, null, "2025-02-06", null], "no match in May 2024; in May 2025 the last expected day was far off");
  assert.deepEqual(f.sessions.slice(0, days.length), days);
  const late = upcomingFile(new Map([[7, list]]), [company(7, days.indexOf("2025-05-01"))], opens, days, "2025-05-31");
  assert.equal(late.at.length, 1, "a company listed later has no rows from before its first price");
});
