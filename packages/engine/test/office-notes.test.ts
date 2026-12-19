/**
 * The member-facing office work's code parts (handlers/notes.ts, thesis.ts,
 * morning.ts): settings, delivery times, quiet hours, alert levels, the copy
 * and figure checks, the thesis confirmation and the morning note's text.
 * No database, no model calls, nothing paid.
 *
 *   cd packages/engine && node --import tsx --test test/office-notes.test.ts
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { FactBook } from "../src/fund/facts.ts";
import { composeNote, pickLines, tokenizeLine, type PortfolioLine, type PortfolioNote } from "../src/office/handlers/morning.ts";
import { alertReaches, digitsIn, inQuietHours, localDay, memberTextProblems, morningDeliverAt, noteSettingsOf, zonedInstant } from "../src/office/handlers/notes.ts";
import { confirmLine, proposalData, proposalFromData, proposalProblems, savedLine, type ThesisProposal } from "../src/office/handlers/thesis.ts";

test("noteSettingsOf: defaults without a setup (08:30 New York, app, important, short, every topic)", () => {
  const s = noteSettingsOf({});
  assert.equal(s.saved, false);
  assert.equal(s.morningNote, "08:30");
  assert.equal(s.timeZone, "America/New_York");
  assert.deepEqual(s.channels, ["app"]);
  assert.equal(s.alerts, "important");
  assert.equal(s.length, "short");
  assert.equal(s.language, "en");
  assert.equal(s.topics.length, 6);
  assert.equal(s.quietFrom, "23:00");
  assert.equal(s.quietTo, "08:00");
});

test("noteSettingsOf: the wizard's setup wins; bad values fall back", () => {
  const s = noteSettingsOf({
    analyst_setup_v1: {
      notes: { morningNote: "07:15", timeZone: "Europe/Istanbul", channels: ["app", "push", "fax"], alerts: "critical", quietHours: { from: "22:00", to: "25:00" }, language: "tr", length: "detailed" },
      watching: { topics: ["earnings", "nonsense"], explainTerms: true },
    },
    notifications_v1: { morningNote: "06:00" },
  });
  assert.equal(s.saved, true);
  assert.equal(s.morningNote, "07:15");
  assert.equal(s.timeZone, "Europe/Istanbul");
  assert.deepEqual(s.channels, ["app", "push"]);
  assert.equal(s.alerts, "critical");
  assert.equal(s.quietFrom, "22:00");
  assert.equal(s.quietTo, "08:00");
  assert.equal(s.language, "tr");
  assert.equal(s.length, "detailed");
  assert.deepEqual(s.topics, ["earnings"]);
  assert.equal(s.explainTerms, true);
});

test("noteSettingsOf: a zone without a saved time keeps the New York default", () => {
  const s = noteSettingsOf({ notifications_v1: { timeZone: "Asia/Dubai" } });
  assert.equal(s.morningNote, "08:30");
  assert.equal(s.timeZone, "America/New_York");
});

test("zonedInstant and morningDeliverAt: local wall time, daylight saving, a late run posts now", () => {
  // 08:30 in New York in winter (UTC-5) and summer (UTC-4).
  assert.equal(new Date(zonedInstant("2026-12-19", "08:30", "America/New_York")).toISOString(), "2026-12-19T13:30:00.000Z");
  assert.equal(new Date(zonedInstant("2026-07-01", "08:30", "America/New_York")).toISOString(), "2026-07-01T12:30:00.000Z");
  assert.equal(localDay(Date.parse("2026-12-19T03:00:00Z"), "America/New_York"), "2026-12-18");
  const s = { morningNote: "08:30", timeZone: "America/New_York" };
  assert.equal(morningDeliverAt(Date.parse("2026-12-19T12:00:00Z"), s), "2026-12-19T13:30:00.000Z");
  assert.equal(morningDeliverAt(Date.parse("2026-12-19T15:00:00Z"), s), "2026-12-19T15:00:00.000Z");
});

test("inQuietHours: across midnight, same-day windows, none when from equals to", () => {
  const night = { quietFrom: "23:00", quietTo: "08:00", timeZone: "UTC" };
  assert.equal(inQuietHours(Date.parse("2026-12-19T23:30:00Z"), night), true);
  assert.equal(inQuietHours(Date.parse("2026-12-19T07:59:00Z"), night), true);
  assert.equal(inQuietHours(Date.parse("2026-12-19T08:00:00Z"), night), false);
  assert.equal(inQuietHours(Date.parse("2026-12-19T13:00:00Z"), { quietFrom: "12:00", quietTo: "14:00", timeZone: "UTC" }), true);
  assert.equal(inQuietHours(Date.parse("2026-12-19T13:00:00Z"), { quietFrom: "12:00", quietTo: "12:00", timeZone: "UTC" }), false);
});

test("alertReaches: the member's setting is a floor", () => {
  assert.equal(alertReaches("critical", "critical"), true);
  assert.equal(alertReaches("important", "critical"), false);
  assert.equal(alertReaches("important", "important"), true);
  assert.equal(alertReaches("info", "important"), false);
  assert.equal(alertReaches("info", "everything"), true);
});

test("memberTextProblems: figures only from facts or the member's words, no advice, no unknown facts", () => {
  assert.deepEqual(digitsIn("{F1} and 12.5 then 3"), ["12.5", "3"]);
  assert.deepEqual(memberTextProblems("Your portfolio {F1} this week.", { facts: [{ id: "F1" } as never] }), []);
  assert.ok(memberTextProblems("Revenue grew 12% last year.").some((p) => p.startsWith("figures")));
  assert.deepEqual(memberTextProblems("if revenue falls 12% in a quarter", { ownWords: "I'd sell if revenue falls 12% in a quarter" }), []);
  assert.ok(memberTextProblems("You should sell AAPL now.").some((p) => p.startsWith("advice")));
  assert.ok(memberTextProblems("Look at {F9}.", { facts: [] }).some((p) => /F9/.test(p)));
  assert.ok(memberTextProblems("A · B").includes("middle dot"));
});

test("proposalProblems: the condition starts with if, keeps the member's numbers, adds none", () => {
  const answer = "Data center demand keeps growing. I'd sell if data center revenue falls two quarters in a row.";
  assert.deepEqual(proposalProblems({ thesis: "Data center demand keeps growing.", condition: "if data center revenue falls two quarters in a row" }, answer), []);
  assert.ok(proposalProblems({ thesis: "Demand grows.", condition: "data center revenue falls" }, answer).some((p) => /start/.test(p)));
  assert.ok(proposalProblems({ thesis: "Demand grows.", condition: "if revenue falls 15%" }, answer).some((p) => /figures/.test(p)));
  assert.ok(proposalProblems({ thesis: "", condition: "" }, answer).includes("no thesis"));
  assert.ok(proposalProblems({ thesis: "Demand grows.", condition: "if I see revenue fall" }, answer).includes("condition speaks as Falcon"));
});

test("confirmLine and savedLine: one sentence each, English and Turkish", () => {
  assert.equal(confirmLine({ ticker: "NVDA", condition: "if data center revenue falls two quarters in a row." }), "I'll watch this: if data center revenue falls two quarters in a row, I'll tell you. Right?");
  assert.match(confirmLine({ ticker: "MP", condition: null }), /What would make you sell it\?/);
  assert.equal(savedLine({ ticker: "MP", condition: "if x" }), "Saved. I'm watching this for MP from now on.");
  assert.match(confirmLine({ ticker: "MP", condition: "eğer anlaşma biterse" }, "tr"), /^Şunu izleyeceğim: /);
});

test("proposalData round-trips through a feed reply's data", () => {
  const p: ThesisProposal = { ticker: "MP", thesis: "Only US rare earth miner.", condition: "if the DoD deal is lost", from: "member", confirm: "x", written: "model" };
  const back = proposalFromData(proposalData(p, "a1"));
  assert.equal(back?.ticker, "MP");
  assert.equal(back?.condition, "if the DoD deal is lost");
  assert.equal(back?.answerItemId, "a1");
  assert.equal(proposalFromData({}), null);
});

const line = (kind: PortfolioLine["kind"], text: string, ticker?: string): PortfolioLine => ({ key: `${kind}:${ticker ?? ""}`, kind, parts: [{ text }], ...(ticker ? { ticker } : {}), written: "template" });

test("pickLines: short keeps two holdings and drops the rest; topics gate macro and calendar lines", () => {
  const lines = [line("perf", "p"), line("holding", "a", "A"), line("holding", "b", "B"), line("holding", "c", "C"), line("rest", "r"), line("context", "m"), line("next", "n")];
  assert.deepEqual(pickLines(lines, { length: "short", topics: ["earnings"] }).map((l) => l.parts[0]!.text), ["p", "a", "b", "n"]);
  assert.deepEqual(pickLines(lines, { length: "detailed", topics: ["macro"] }).map((l) => l.parts[0]!.text), ["p", "a", "b", "c", "r", "m"]);
});

test("tokenizeLine: every part with a figure or a source becomes a fact", () => {
  const book = new FactBook();
  const l: PortfolioLine = { key: "h", kind: "holding", ticker: "VOOG", written: "model", parts: [{ text: "VOOG " }, { text: "rose 5.2%", source: "Yahoo" }, { text: ", most of the gain." }] };
  assert.equal(tokenizeLine(l, book, "2026-12-19T00:00:00Z"), "VOOG {F1}, most of the gain.");
  assert.equal(book.facts[0]!.value, "rose 5.2%");
});

test("composeNote: saved theses first, then the portfolio lines; an empty night says so", () => {
  const portfolio: PortfolioNote = { lines: [line("perf", "Your portfolio rose 1.5% this week.")], asOf: "2026-12-19T00:00:00Z", tickers: ["AAPL"], model: null, usage: null, inputs: [] };
  const n = composeNote("en", { length: "short", topics: ["earnings"] }, portfolio, { theses: [{ ticker: "MP", rule: "if the DoD deal is lost", at: "2026-12-19T00:00:00Z" }], checks: [], held: [] }, "2026-12-19T12:00:00Z");
  const paras = n.text.split("\n\n");
  assert.equal(paras[0], "I saved your reason for MP and I'm now watching this: {F1}.");
  assert.equal(paras[1], "{F2}");
  assert.equal(n.facts.length, 2);
  assert.deepEqual(memberTextProblems(n.text, { facts: n.facts }), []);
  assert.equal(composeNote("tr", { length: "short", topics: [] }, null, { theses: [], checks: [], held: [] }, "x").text, "Gece boyunca hisselerinde yeni bir şey yok.");
});
