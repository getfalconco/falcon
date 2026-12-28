import assert from "node:assert/strict";
import { mock, test } from "node:test";
import type { Query } from "@/lib/falcon/db";
import type { DemoPortfolio } from "../demo-portfolio";
import { firstDemoPortfolio } from "../sample-trades";
import { secondSample } from "../sample-trades.fixture";
import { dayName, dayOf, newLabel, noneToday, timeOf } from "./days";
import { NO_FILTERS, toggled, type EventFilters } from "./filters";
import { heldSymbols } from "./held";
import { poll } from "./poll";
import { beginningOf } from "./quote";
import { companyPath, isHeld, secPage } from "./types";

test("a day begins at midnight in New York, in winter, in summer and around the clock changes", () => {
  for (const [at, day] of [
    ["2026-12-28T04:59:59Z", "2026-12-27"],
    ["2026-12-28T05:00:00Z", "2026-12-28"],
    ["2026-07-02T03:59:59Z", "2026-07-01"],
    ["2026-07-02T04:00:00Z", "2026-07-02"],
    // Summer time ends on November 1, 2026: that day has 25 hours. On March 8 it began: 23.
    ["2026-11-01T04:00:00Z", "2026-11-01"],
    ["2026-11-02T04:59:59Z", "2026-11-01"],
    ["2026-11-02T05:00:00Z", "2026-11-02"],
    ["2026-03-08T04:59:59Z", "2026-03-07"],
    ["2026-03-09T03:59:59Z", "2026-03-08"],
    ["2026-03-09T04:00:00Z", "2026-03-09"],
    ["2027-01-01T04:59:59Z", "2026-12-31"],
  ])
    assert.equal(dayOf(new Date(at)), day, at);
  assert.equal(timeOf("2026-12-28T05:00:00.000Z"), "00:00");
  assert.equal(timeOf("2026-07-01T20:05:00.000Z"), "16:05");
  assert.equal(dayName("2026-12-28"), "Monday, December 28, 2026");
});

test("a day without events is explained: not yet, a weekend or a holiday", () => {
  const at = (day: string) => new Date(`${day}T15:00:00Z`);
  const none = (day: string, f: Partial<EventFilters> = {}, newest = "2026-12-23") => noneToday({ ...NO_FILTERS, ...f }, newest, at(day));
  assert.equal(none("2026-12-28"), "No strong or medium events yet today, Monday, December 28, 2026.");
  assert.equal(none("2026-12-28", { strengths: ["strong", "medium", "unsorted", "earnings"] }), "No events yet today, Monday, December 28, 2026.");
  assert.match(none("2026-12-27")!, /weekend/);
  assert.match(none("2026-12-25")!, /holiday/);
  assert.equal(none("2026-12-28", {}, "2026-12-28"), null);
  for (const f of [{ q: "MU" }, { page: 2 }, { to: "2026-12-01" }, { type: "buyback" }]) assert.equal(none("2026-12-28", f), null);
  // Half past midnight in New York is a new day there, also for a server that is on another date.
  assert.match(noneToday(NO_FILTERS, "2026-12-28", new Date("2026-12-29T05:30:00Z"))!, /Tuesday, December 29/);
  assert.equal(noneToday(NO_FILTERS, "2026-12-28", new Date("2026-12-29T04:30:00Z")), null);
});

test("the button for new events says where they are", () => {
  assert.equal(newLabel(1, NO_FILTERS), "1 new event");
  assert.equal(newLabel(3, { ...NO_FILTERS, page: 4 }), "3 new events, go to the first page");
  assert.equal(newLabel(3, { ...NO_FILTERS, to: "2026-12-01" }), "3 new events in these dates");
});

test("a strength is switched on and off, and the usual ones need no place in the address", () => {
  const more = toggled(NO_FILTERS, "earnings");
  assert.deepEqual(more.strengths, ["strong", "medium", "earnings"]);
  assert.equal(toggled(more, "earnings").strengths, null);
  assert.deepEqual(toggled(NO_FILTERS, "medium").strengths, ["strong"]);
  assert.equal(toggled({ ...NO_FILTERS, strengths: ["strong"] }, "strong").strengths, null);
  assert.deepEqual(toggled({ ...NO_FILTERS, type: "earnings" }, "strong").strengths, ["medium", "unsorted", "earnings"]);
});

test("a long text is cut after a word near 400 characters, a short one is not", () => {
  assert.equal(beginningOf("word ".repeat(80)), null);
  const long = "words ".repeat(120);
  const cut = beginningOf(long)!;
  assert.ok(cut.length <= 400 && cut.length > 380 && cut.endsWith("words") && long.startsWith(cut));
  assert.equal(beginningOf("x".repeat(900))!.length, 400);
  assert.equal(beginningOf(`${"x".repeat(399)}😀${"x".repeat(400)}`)!.length, 399);
});

test("only SEC's own pages become links", () => {
  assert.ok(secPage("https://www.sec.gov/Archives/a"));
  for (const url of ["http://www.sec.gov/", "https://www.sec.gov.evil.com/", "https://www.sec.gov@evil.com/", "javascript:alert(1)", ""]) assert.equal(secPage(url), null, url);
  assert.equal(companyPath("A/B"), "/company/A%2FB");
});

/** Answers the two questions of `heldSymbols` and keeps what was asked. */
const database = (day: string | null, companies: Record<string, string[]>, asked: string[] = []) =>
  (async (sql: string, params: unknown[] = []) => {
    asked.push(sql);
    return sql.includes("companies") ? (params[0] as string[]).filter((t) => companies[t]).map((ticker) => ({ ticker, symbols: companies[ticker] })) : [{ day }];
  }) as unknown as Query;
const trade = (id: string, ticker: string, lockedAt: string, horizonDays: number, direction: "long" | "short" = "long") => ({ id, ticker, company: ticker, direction, horizonDays, lockedAt, reason: "x" });

test("held is what is open on the last day with prices, under every symbol of the company", async () => {
  const demo: DemoPortfolio = {
    startingCash: 100_000,
    startDate: "2026-12-01",
    signals: [
      trade("1", "BRK.B", "2026-12-02T21:30:00Z", 40),
      trade("2", "ENDED", "2026-12-02T21:30:00Z", 3),
      trade("3", "TURNED", "2026-12-02T21:30:00Z", 40),
      trade("4", "TURNED", "2026-12-09T21:30:00Z", 2, "short"),
      trade("5", "UNKNOWN", "2026-12-02T21:30:00Z", 40),
      trade("6", "LATER", "2026-12-23T21:30:00Z", 40),
    ],
  };
  const companies = { "BRK-B": ["BRK-B", "BRK-A"], ENDED: ["ENDED"], TURNED: ["TURNED"], LATER: ["LATER"] };
  const asked: string[] = [];
  const held = await heldSymbols(database("2026-12-23", companies, asked), demo);
  assert.deepEqual(held, ["BRK-B", "BRK-A"]);
  assert.ok(isHeld("BRK.A", held) && isHeld("brk-b", held) && !isHeld("BRK", held));
  for (const sql of asked) assert.doesNotMatch(sql, /\b(open|close|high|low|volume)\b/);
  assert.deepEqual(await heldSymbols(database("2026-12-24", companies), demo), ["BRK-B", "BRK-A", "LATER"]);
  assert.deepEqual(await heldSymbols(database(null, companies), demo), []);
  assert.deepEqual(await heldSymbols(database("2026-11-01", companies), secondSample()), []);
  assert.deepEqual(await heldSymbols(database("2026-12-24", companies), await firstDemoPortfolio()), []);
});

test("new events are asked for every two minutes, only while the tab is seen, and at once when it is seen again", () => {
  mock.timers.enable({ apis: ["setTimeout", "Date"] });
  let checks = 0;
  let onChange = () => {};
  const page = { hidden: false, addEventListener: (_: string, f: () => void) => (onChange = f), removeEventListener: () => (onChange = () => {}) };
  const see = (visible: boolean) => ((page.hidden = !visible), onChange());
  const stop = poll(() => checks++, 120_000, page as unknown as Document);
  mock.timers.tick(119_999);
  assert.equal(checks, 0);
  mock.timers.tick(1);
  assert.equal(checks, 1);
  see(false);
  mock.timers.tick(600_000);
  assert.equal(checks, 1);
  see(true);
  mock.timers.tick(0);
  assert.equal(checks, 2);
  // A short look elsewhere does not start the two minutes again.
  mock.timers.tick(100_000);
  see(false);
  see(true);
  mock.timers.tick(20_000);
  assert.equal(checks, 3);
  stop();
  mock.timers.tick(600_000);
  assert.equal(checks, 3);
  mock.timers.reset();
});
