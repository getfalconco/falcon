// Run: cd packages/engine && node --import tsx --test ../../apps/web/lib/today/brief.test.ts
// No network, no database, no model: the writer is a mock.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  assembleBrief,
  briefSignature,
  buildFacts,
  compareRelease,
  fill,
  groupStories,
  notableMover,
  buildMetrics,
  METRICS_MAX,
  WORD_RANGE,
  maskNumbers,
  partsText,
  rankStories,
  releaseResult,
  storiesFor,
  templateProblems,
  type BriefInputs,
  type MacroRelease,
  type ProcessedStory,
} from "./brief.ts";
import { portfolioLine, weekWindow } from "./brief-portfolio.ts";
import { resolveEdition, tradedSince } from "./market-session.ts";

const at = (iso: string) => Date.parse(iso);

/* ------------------------------------------------------------ market state */

test("edition: pre-market, open, after the close on a regular day", () => {
  const pre = resolveEdition(at("2026-12-10T13:45:00Z")); // 8:45 ET
  assert.equal(pre.edition, "premarket");
  assert.equal(pre.key, "premarket:2026-12-10");
  assert.equal(pre.prevSession, "2026-12-09");
  assert.equal(pre.nextHeading, "Today");
  const open = resolveEdition(at("2026-12-10T16:30:00Z"));
  assert.equal(open.edition, "open");
  assert.equal(open.nextHeading, "Rest of today");
  const after = resolveEdition(at("2026-12-10T21:30:00Z"));
  assert.equal(after.edition, "afterclose");
  assert.equal(after.nextSession, "2026-12-11");
  assert.equal(after.nextHeading, "Tomorrow");
  // Friday after the close looks to Monday.
  const fri = resolveEdition(at("2026-12-11T21:30:00Z"));
  assert.equal(fri.nextSession, "2026-12-14");
  assert.equal(fri.nextHeading, "Next session, Monday");
});

test("edition: weekend recaps the week and looks to the next one", () => {
  const sat = resolveEdition(at("2026-12-12T15:00:00Z"));
  assert.equal(sat.edition, "weekend");
  assert.equal(sat.session, "2026-12-11");
  assert.equal(sat.nextSession, "2026-12-14");
  assert.equal(sat.prevSession, "2026-12-04");
  assert.equal(sat.calendarTo, "2026-12-18");
  assert.equal(sat.nextHeading, "Next week");
  assert.equal(sat.key, "weekend:2026-12-14");
});

test("edition: holidays and half days", () => {
  const thanksgiving = resolveEdition(at("2026-11-26T17:00:00Z"));
  assert.equal(thanksgiving.edition, "holiday");
  assert.equal(thanksgiving.session, "2026-11-25");
  assert.equal(thanksgiving.nextSession, "2026-11-27");
  assert.equal(thanksgiving.nextHeading, "Rest of the week");
  // Black Friday closes at 1:00 PM ET: 1:30 PM is after the close.
  const half = resolveEdition(at("2026-11-27T18:30:00Z"));
  assert.equal(half.edition, "afterclose");
  assert.equal(half.earlyClose, true);
  assert.equal(half.nextSession, "2026-11-30");
  assert.equal(resolveEdition(at("2026-11-27T17:30:00Z")).edition, "open");
  const christmas = resolveEdition(at("2026-12-25T16:00:00Z"));
  assert.equal(christmas.edition, "holiday");
  assert.equal(christmas.nextSession, "2026-12-28");
  // The day before Christmas closes early too.
  assert.equal(resolveEdition(at("2026-12-24T19:00:00Z")).edition, "afterclose");
});

test("tradedSince: overnight news trades at the next open", () => {
  const ev = at("2026-12-09T22:00:00Z"); // after Wednesday's close
  assert.equal(tradedSince(ev, at("2026-12-10T14:00:00Z")), false);
  assert.equal(tradedSince(ev, at("2026-12-10T15:00:00Z")), true);
});

/* ------------------------------------------------------------ validator */

const allowed = new Set(["a_company", "a_vs", "a_reaction"]);

test("validator: digits, unknown placeholders, advice and comparisons are rejected", () => {
  assert.deepEqual(templateProblems("{a_company} (ADBE) reported results that {a_vs}.", allowed, 2), []);
  assert.ok(templateProblems("{a_company} grew 12 percent.", allowed, 2).includes("has a digit"));
  assert.ok(templateProblems("{a_company} {a_guidance}.", allowed, 2).some((p) => p.startsWith("unknown placeholder")));
  assert.ok(templateProblems("Investors should buy {a_company}.", allowed, 2).some((p) => p.startsWith("advice")));
  assert.ok(templateProblems("Time to sell {a_company}.", allowed, 2).some((p) => p.startsWith("advice")));
  assert.ok(templateProblems("{a_company} beat estimates.", allowed, 2).some((p) => p.startsWith("comparison")));
  assert.ok(templateProblems("{a_company} posted [number] revenue.", allowed, 2).includes("has a bracket"));
  assert.ok(templateProblems("One. Two. Three {a_company}.", allowed, 2).some((p) => p.includes("sentences")));
  // Not advice: a sell-off, buying back notes.
  assert.deepEqual(templateProblems("{a_company} bought back notes after a sell-off.", allowed, 2), []);
  assert.deepEqual(templateProblems("{a_company} is buying back notes.", allowed, 2), []);
});

test("fill: values bold, sentence starts capitalized, numbers only from code", () => {
  const parts = fill("{a_company} (ADBE) {a_reaction}. {a_reaction}.", { a_company: "Adobe", a_reaction: "outperformed its sector by 2.1%" });
  assert.equal(partsText(parts), "Adobe (ADBE) outperformed its sector by 2.1%. Outperformed its sector by 2.1%.");
  assert.ok(parts.filter((p) => p.bold).every((p) => /Adobe|sector/.test(p.text)));
  assert.equal(maskNumbers("EPS $1.23 vs 1,100 bn, up 4.5%"), "EPS [number] vs [number], up [number]");
});

/* ------------------------------------------------------------ macro */

const release = (o: Partial<MacroRelease>): MacroRelease => ({ id: "m", name: "CPI inflation report", release: "cpi", date: "2026-12-10", atMs: null, timeLabel: "8:30 AM ET", actual: null, consensus: null, prior: null, unit: "%", ...o });

test("macro: consensus when it exists, else the prior; never invented", () => {
  assert.deepEqual(compareRelease({ actual: 0.4, consensus: 0.3, prior: 0.2 }), { basis: "consensus", flag: "above" });
  assert.deepEqual(compareRelease({ actual: 0.4, consensus: null, prior: 0.5 }), { basis: "prior", flag: "below" });
  assert.equal(compareRelease({ actual: 0.4, consensus: null, prior: null }), null);
  assert.equal(compareRelease({ actual: null, consensus: 0.3, prior: 0.2 }), null);
  const r1 = release({ actual: 0.4, consensus: 0.3 });
  assert.equal(releaseResult(r1, compareRelease(r1)), "came in at 0.4%, above the 0.3% consensus");
  const r2 = release({ actual: 0.3, prior: 0.3 });
  assert.equal(releaseResult(r2, compareRelease(r2)), "came in at 0.3%, the same as 0.3% in the prior reading");
  assert.equal(releaseResult(release({}), null), null);
});

/* ------------------------------------------------------------ ranking and dedup */

const story = (o: Partial<ProcessedStory> & { storyId: string }): ProcessedStory => ({
  finishedAtMs: at("2026-12-10T14:00:00Z"),
  eventAtMs: at("2026-12-09T21:10:00Z"),
  headline: "Headline",
  primary: "AAA",
  primaryName: "Aaa Inc.",
  eventType: "earnings_result",
  whatIsNew: null,
  verdict: "above",
  followUp: null,
  sessionsSinceNews: 1,
  moves: {},
  etf: "XLK",
  affected: [],
  impact: "high",
  ...o,
});

const window = { fromMs: at("2026-12-09T21:00:00Z"), nowMs: at("2026-12-10T17:00:00Z"), eligible: () => true };

test("ranking: macro policy first, then the larger measured move", () => {
  const ranked = rankStories(
    [
      story({ storyId: "news:1", primary: "AAA", moves: { AAA: 0.02 } }),
      story({ storyId: "news:2", primary: "BBB", moves: { BBB: -0.06 } }),
      story({ storyId: "news:3", primary: null, eventType: "macro_policy", moves: {} }),
      story({ storyId: "news:4", primary: "CCC", moves: { CCC: 0.004 } }), // too small: not market-moving
    ],
    window,
  );
  assert.deepEqual(
    ranked.map((r) => r.storyId),
    ["news:3", "news:2", "news:1"],
  );
});

test("ranking: a ripple counts, and a fresh reaction replaces the one at processing", () => {
  const ranked = rankStories(
    [
      story({ storyId: "news:1", primary: "AAA", moves: { AAA: 0.012, PEER: 0.05 }, affected: [{ ticker: "PEER", role: "peer", direction: "up", measured: true }] }),
      story({ storyId: "news:2", primary: "BBB", sessionsSinceNews: 0, moves: {} }),
    ],
    { ...window, reactions: { "news:2": 0.08 } },
  );
  assert.deepEqual(
    ranked.map((r) => [r.storyId, r.score]),
    [
      ["news:2", 0.08],
      ["news:1", 0.05],
    ],
  );
});

test("dedup: repeats of one event and follow-ups are one story (the original)", () => {
  const groups = groupStories(
    [
      story({ storyId: "news:10", primary: "AAA", eventAtMs: at("2026-12-09T21:10:00Z") }),
      story({ storyId: "news:11", primary: "AAA", eventAtMs: at("2026-12-10T12:00:00Z") }),
      story({ storyId: "news:12", primary: "AAA", followUp: { storyId: "news:10", atMs: at("2026-12-09T21:10:00Z") } }),
      // A follow-up of an event before the window is old news.
      story({ storyId: "news:13", primary: "BBB", followUp: { storyId: "news:1", atMs: at("2026-12-01T21:10:00Z") } }),
    ],
    window,
  );
  assert.equal(groups.length, 1);
  assert.equal(groups[0]!.rep.storyId, "news:10");
  assert.deepEqual(groups[0]!.members.map((m) => m.storyId).sort(), ["news:10", "news:11", "news:12"]);
});

/* ------------------------------------------------------------ facts and assembly */

function inputs(stories: ProcessedStory[], over: Partial<BriefInputs> = {}): BriefInputs {
  const nowMs = at("2026-12-10T16:30:00Z");
  return {
    edition: resolveEdition(nowMs),
    nowMs,
    market: {
      basis: "live",
      asOfMs: nowMs,
      indexes: { spx: { level: 6800, changePct: -1.82 }, ndx: { level: 25000, changePct: -1.8 }, rut: { level: 2500, changePct: 0.02 } },
      tenYear: { level: 4.94, changeBp: 0 },
      vix: { level: 23.5, change: 2.8 },
      source: "test",
    },
    macro: [release({ atMs: at("2026-12-10T13:30:00Z") })],
    stories,
    calendar: [
      { type: "earnings", ticker: "COST", title: "COST earnings", date: "2026-12-10", start: "2026-12-10T21:05:00Z", allDay: true, timeLabel: null, details: { time: "after_close", expectedMove: { expected: 0.024, optionsImplied: 0.032 } } },
      { type: "earnings", ticker: "ZZZ", title: "ZZZ earnings", date: "2026-12-10", start: "2026-12-10T21:05:00Z", allDay: true, timeLabel: null, details: { time: "after_close", expectedMove: { expected: 0.05 } } },
    ],
    sharedUniverse: new Set(["AAA", "BBB"]),
    notes: [],
    ...over,
  };
}

test("quiet day: no stories, the market line and the calendar stay", () => {
  const f = buildFacts(inputs([]));
  assert.equal(f.quiet, true);
  const b = assembleBrief(f, null, at("2026-12-10T16:30:00Z"));
  assert.equal(b.quiet, true);
  assert.equal(b.quietText, "No major market-moving news today.");
  assert.ok(b.market && /S&P 500/.test(partsText(b.market)));
  const next = b.next.map(partsText).join("\n");
  assert.match(next, /COST after the close \(Falcon expects 2\.4%, options imply 3\.2%\)/);
  assert.match(next, /ZZZ after the close \(no options data\)/);
  assert.doesNotMatch(next, /largest|biggest/);
  assert.equal(b.source, "template");
});

test("assembly: model text is used when valid and falls back per section when not", () => {
  const f = buildFacts(inputs([story({ storyId: "news:1", primary: "AAA", moves: { AAA: 0.03 } }), story({ storyId: "news:2", primary: "BBB", moves: { BBB: -0.02 } })]));
  assert.equal(f.stories.length, 2);
  // Mock writer output: story a valid, story b uses a digit, the market line valid.
  const output = {
    market: "The {spx} {spx_move} and the {ndx} {ndx_move} {market_basis}, after {macro} came {macro_when}.",
    stories: [
      { id: "a", text: "{a_company} (AAA) reported results that {a_vs}. The stock {a_reaction}." },
      { id: "b", text: "{b_company} (BBB) sold 3 units." },
    ],
  };
  const b = assembleBrief(f, output, at("2026-12-10T16:30:00Z"));
  assert.equal(b.source, "mixed");
  assert.equal(b.stories[0]!.source, "model");
  assert.equal(b.stories[1]!.source, "template");
  assert.ok(b.problems.some((p) => p.startsWith("story b")));
  assert.match(partsText(b.stories[0]!.parts), /^Aaa \(AAA\) reported results that beat expectations\. The stock outperformed its sector by 3\.0%\.$/);
  assert.match(partsText(b.market!), /fell 1\.8%/);
  // No digit in any model-written text: every digit shown is in a bold (code-filled) part.
  for (const s of b.stories.filter((x) => x.source === "model")) for (const p of s.parts) if (!p.bold) assert.doesNotMatch(p.text, /\d/);
  // The signature changes only with the version or the top stories.
  assert.equal(briefSignature(f), briefSignature(buildFacts(inputs([story({ storyId: "news:1", primary: "AAA", moves: { AAA: 0.03 } }), story({ storyId: "news:2", primary: "BBB", moves: { BBB: -0.02 } })]))));
});

test("storiesFor: the reader's holdings lead, at most three", () => {
  const s = (id: string, tickers: string[]) => ({ id, storyId: id, ticker: tickers[0]!, tickers, parts: [], source: "template" as const });
  const list = [s("a", ["AAA"]), s("b", ["BBB"]), s("c", ["CCC"]), s("d", ["DDD", "MINE"])];
  assert.deepEqual(
    storiesFor(list, new Set(["MINE"])).map((x) => x.id),
    ["d", "a", "b"],
  );
});

/* ------------------------------------------------------------ portfolio */

test("portfolio line: earnings this week with a dollar move; none without positions", () => {
  assert.deepEqual(weekWindow("2026-12-12"), { from: "2026-12-14", to: "2026-12-18" });
  const line = portfolioLine({
    today: "2026-12-10",
    tickers: ["COST", "MSFT"],
    positions: [{ ticker: "COST", kind: "stock", value: 10_000, currency: "USD" }],
    events: [{ type: "earnings", ticker: "COST", date: "2026-12-10", details: { time: "after_close", expectedMove: { expected: 0.024, optionsImplied: 0.032 } } }],
    tickerStories: [],
  });
  assert.ok(line);
  const text = partsText(line!);
  assert.match(text, /COST/);
  assert.match(text, /\$240/);
  assert.doesNotMatch(text, /largest|should|buy|sell|no options data/i);
  const noOpt = partsText(portfolioLine({ today: "2026-12-10", tickers: ["ZZZ"], positions: [], events: [{ type: "earnings", ticker: "ZZZ", date: "2026-12-11", details: { time: "before_open", expectedMove: { expected: 0.05 } } }], tickerStories: [] })!);
  assert.match(noOpt, /ZZZ reports Friday before the open \(Falcon expects a move of about 5\.0%; no options data\)/);
  const empty = portfolioLine({ today: "2026-12-10", tickers: ["MSFT"], positions: [], events: [], tickerStories: [] });
  assert.ok(empty && /Nothing on Falcon's calendar/.test(partsText(empty)));
});

/* ------------------------------------------------------------ length */

test("market line: the S&P 500 and at most one notable other mover", () => {
  assert.equal(notableMover({ indexes: { ndx: { level: 1, changePct: -1.8 }, rut: { level: 1, changePct: -2 } }, tenYear: { level: 4.9, changeBp: 0 }, vix: { level: 23.5, change: 2.8 } }), "vix");
  assert.equal(notableMover({ indexes: { ndx: { level: 1, changePct: 0.2 } }, tenYear: { level: 4.9, changeBp: 1 }, vix: { level: 20, change: 0.1 } }), null);
  const f = buildFacts(inputs([]));
  const b = assembleBrief(f, null, at("2026-12-10T16:30:00Z"));
  const line = partsText(b.market!);
  assert.match(line, /^The S&P 500 fell 1\.8% as of 11:30 AM ET, and the (Nasdaq-100|VIX) /);
  assert.doesNotMatch(line, /Russell/);
  // The full numbers stay in the facts.
  assert.equal(f.values.rut, "Russell 2000");
});

test("word range is hard: affected names go first, then second sentences", () => {
  const aff = [
    { ticker: "PEER1", role: "peer", direction: "up", measured: true },
    { ticker: "PEER2", role: "supplier", direction: "up", measured: true },
  ];
  const stories = ["AAA", "BBB", "CCC"].map((tk, i) => story({ storyId: `news:${i + 1}`, primary: tk, moves: { [tk]: 0.05 - i * 0.01 }, affected: aff }));
  const f = buildFacts(inputs(stories, { sharedUniverse: new Set(["AAA", "BBB", "CCC"]) }));
  const long = "{x_company} (TKR) reported results that {x_vs} after a long and detailed quarter with many moving parts. The stock {x_reaction}, and {x_also} are also exposed.";
  const output = { market: "The {spx} {spx_move} {market_basis}.", stories: ["a", "b", "c"].map((id) => ({ id, text: long.replaceAll("x_", `${id}_`).replace("TKR", f.stories.find((s) => s.id === id)!.ticker!) })) };
  const b = assembleBrief(f, output, at("2026-12-10T16:30:00Z"));
  assert.ok(b.words <= WORD_RANGE[1], `${b.words} words`);
  assert.ok(b.problems.some((p) => p.startsWith("trimmed")));
  for (const s of b.stories.slice(0, 3)) {
    const x = partsText(s.parts);
    assert.ok(!(x.includes("PEER1") && x.includes("PEER2")), x);
    assert.doesNotMatch(x, /\) are also/);
  }
});

/* ------------------------------------------------------------ metrics row */

test("metrics: summary order (market, stories, next), changes coloured, levels plain", () => {
  const stories = ["AAA", "BBB", "CCC"].map((tk, i) => story({ storyId: `news:${i + 1}`, primary: tk, moves: { [tk]: i === 1 ? -0.04 : 0.05 - i * 0.01 } }));
  const f = buildFacts(inputs(stories, { sharedUniverse: new Set(["AAA", "BBB", "CCC"]) }));
  const m = buildMetrics(f);
  assert.ok(m.length >= 2 && m.length <= METRICS_MAX);
  const ids = m.map((x) => x.id);
  assert.equal(ids[0], "spx");
  const firstStory = ids.findIndex((x) => x.startsWith("story:"));
  const firstNext = ids.findIndex((x) => x.startsWith("earnings:"));
  assert.ok(firstStory > 0 && firstNext > firstStory, ids.join(","));
  const spx = m.find((x) => x.id === "spx")!;
  assert.equal(spx.value, "\u22121.8%");
  assert.equal(spx.tone, "down");
  assert.equal(spx.label, "S&P 500 today");
  const bbb = m.find((x) => x.label.startsWith("BBB"))!;
  assert.equal(bbb.tone, "down");
  assert.equal(m.find((x) => x.label.startsWith("AAA"))!.tone, "up");
  const cost = m.find((x) => x.id === "earnings:COST")!;
  assert.equal(cost.value, "\u00b12.4%");
  assert.equal(cost.tone, "level");
  assert.deepEqual(cost.link, { kind: "ticker", ticker: "COST" });
  assert.deepEqual(m.find((x) => x.label.startsWith("AAA"))!.link, { kind: "story", storyId: "news:1", ticker: "AAA" });
  // Never a count, never a middle dot.
  for (const x of m) {
    assert.doesNotMatch(`${x.value} ${x.label}`, /\u00b7/);
    assert.doesNotMatch(x.label, /\b\d+ (stories|items|events|names)\b/);
  }
});

test("metrics: at most five; a quiet day has fewer", () => {
  const many = ["AAA", "BBB", "CCC", "DDD"].map((tk, i) => story({ storyId: `news:${i + 1}`, primary: tk, moves: { [tk]: 0.05 } }));
  const full = buildMetrics(buildFacts(inputs(many, { sharedUniverse: new Set(["AAA", "BBB", "CCC", "DDD"]) })));
  assert.equal(full.length, METRICS_MAX);
  const quiet = buildMetrics(buildFacts(inputs([], { calendar: [] })));
  assert.ok(quiet.length >= 1 && quiet.length <= 2, String(quiet.length));
});

test("metrics: end-of-day numbers say so; a macro reading shows its consensus", () => {
  const pre = at("2026-12-10T13:45:00Z");
  const f = buildFacts(
    inputs([], {
      edition: resolveEdition(pre),
      nowMs: pre,
      market: { basis: "previous_close", asOfMs: at("2026-12-09T21:00:00Z"), indexes: { spx: { level: 6800, changePct: 0.4 } }, tenYear: { level: 4.9, changeBp: -7 }, vix: null, source: "test" },
      macro: [release({ atMs: at("2026-12-10T13:30:00Z"), actual: 0.2, consensus: 0.3 })],
    }),
  );
  const m = buildMetrics(f);
  assert.equal(m.find((x) => x.id === "spx")!.label, "S&P 500, prior close");
  assert.equal(m.find((x) => x.id === "ten_year")!.label, "10-year yield, prior close");
  const cpi = m.find((x) => x.id === "macro")!;
  assert.equal(cpi.value, "+0.2%");
  assert.equal(cpi.label, "CPI, expected +0.3%");
  assert.equal(cpi.tone, "level");
  // The brief and its row carry no middle dot.
  const b = assembleBrief(f, null, pre);
  assert.doesNotMatch(JSON.stringify(b), /\u00b7/);
});
