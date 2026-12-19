// Run: cd packages/engine && node --import tsx --test ../../apps/web/lib/today/brief.test.ts
// No network, no database, no model: the writer is a mock.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  assembleBrief,
  briefSignature,
  buildFacts,
  compareRelease,
  fill,
  SHOWN,
  groupStories,
  macroResultClause,
  nextFor,
  modelFacts,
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
import { epsPair, moveReason, periodOf, revenuePair, statedVerdict } from "./brief-events.ts";
import { isMarketWrap, marketDriver } from "./brief.ts";
import { storyHref, storyTarget } from "../workspace/ticker-link.ts";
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
  consensus: { epsActual: 1.2, epsEstimate: 1.1 },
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
  assert.match(next, /COST after the close \(Expected move: 2\.4% either direction; options imply 3\.2%\)/);
  assert.match(next, /ZZZ after the close \(no options data\)/);
  assert.doesNotMatch(next, /largest|biggest/);
  assert.equal(b.source, "template");
});

test("assembly: model text is used when valid and falls back per section when not", () => {
  const f = buildFacts(inputs([story({ storyId: "news:1", primary: "AAA", moves: { AAA: 0.03 } }), story({ storyId: "news:2", primary: "BBB", moves: { BBB: -0.02 } })]));
  assert.equal(f.stories.length, 2);
  // Mock writer output: story a valid, story b uses a digit, the market line valid.
  const output = {
    market: "The {spx} {spx_move} {market_basis}, and the {other} {other_move}.",
    stories: [
      { id: "a", text: "{a_event}. {a_reaction}." },
      { id: "b", text: "{b_event} after selling 3 units." },
    ],
  };
  const b = assembleBrief(f, output, at("2026-12-10T16:30:00Z"));
  assert.equal(b.source, "mixed");
  assert.equal(b.stories[0]!.source, "model");
  assert.equal(b.stories[1]!.source, "template");
  assert.ok(b.problems.some((p) => p.startsWith("story b")));
  assert.match(partsText(b.stories[0]!.parts), /^Aaa \(AAA\) reported quarterly EPS of \$1\.20, above the \$1\.10 consensus\. AAA \+3\.0% against its sector\.$/);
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

test("word range: related companies are trimmed first; the figures, the move and the reason never", () => {
  const stories = ["AAA", "BBB", "CCC"].map((tk, i) => story({ storyId: `news:${i + 1}`, primary: tk, moves: { [tk]: 0.05 - i * 0.01 } }));
  const related = Object.fromEntries(stories.map((s) => [s.storyId, [{ ticker: "PEER1", role: "peer", stock: 0.04, etf: 0.01 }, { ticker: "PEER2", role: "supplier", stock: -0.03, etf: 0.01 }]]));
  const f = buildFacts(inputs(stories, { sharedUniverse: new Set(["AAA", "BBB", "CCC"]), related }));
  const pad = Array.from({ length: 40 }, () => "and").join(" ").replace(/^/, "after a long quarter with a busy call ");
  const long = `{x_event} ${pad} parts. {x_reaction}. Also affected: {x_also}.`;
  const output = { market: "The {spx} {spx_move} {market_basis}. {market_driver}.", stories: ["a", "b", "c"].map((id) => ({ id, text: long.replaceAll("x_", `${id}_`) })) };
  const b = assembleBrief(f, output, at("2026-12-10T16:30:00Z"));
  assert.ok(b.problems.some((p) => p.startsWith("trimmed")), b.problems.join("; "));
  for (const s of b.stories.slice(0, 3)) {
    const x = partsText(s.parts);
    assert.ok(!(x.includes("PEER1") && x.includes("PEER2")), x);
    assert.match(x, /[A-Z]{3} \+\d\.\d% against its sector\./, x);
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

/* ------------------------------------------------------------ what happened (brief-events.ts) */

type F = { kind?: "number" | "text"; label: string; value: string };
const facts = (...xs: F[]) => xs.map((x) => ({ kind: x.kind ?? (/\d/.test(x.value) ? ("number" as const) : ("text" as const)), label: x.label, value: x.value }));

/** One story through the whole brief: its text, or null when it is left out. */
function storyText(o: Partial<ProcessedStory>, reaction = true): string | null {
  const primary = o.primary === undefined ? "AAA" : o.primary;
  const st = story({ storyId: "news:9", moves: primary && reaction ? { [primary]: 0.031 } : {}, consensus: null, verdict: "no_expectation", ...o, primary });
  const f = buildFacts(inputs([st], { sharedUniverse: new Set(primary ? [primary] : []) }));
  if (!f.stories.length) {
    assert.equal(f.dropped.length, 1);
    return null;
  }
  return partsText(assembleBrief(f, null, at("2026-12-10T16:30:00Z")).stories[0]!.parts);
}

/** Each event type: a stored story and the sentence it must give (null: left out for lack of specifics). */
const CASES: { name: string; o: Partial<ProcessedStory>; want: string | null }[] = [
  {
    name: "downgrade",
    o: { primary: "KBH", primaryName: "KB Home", eventType: "analyst_rating", headline: "Barclays cuts KB Home rating, cites waning catalysts", whatIsNew: "Barclays downgraded KB Home to Equal Weight and cut its price target to $43.00 from $49.00.", facts: facts({ label: "New rating", value: "Equal Weight from Overweight" }, { label: "New price target", value: "$43.00" }, { label: "Prior price target", value: "$49.00" }) },
    want: "Barclays downgraded KB Home (KBH) to Equal Weight from Overweight and cut its price target to $43.00",
  },
  {
    name: "upgrade",
    o: { primary: "APP", primaryName: "AppLovin Corp", eventType: "analyst_rating", headline: "Jefferies Upgrades AppLovin to Buy", facts: facts({ label: "New rating", value: "Buy" }) },
    want: "Jefferies upgraded AppLovin (APP) to Buy",
  },
  {
    name: "initiation",
    o: { primary: "FNB", primaryName: "F N B Corp", eventType: "analyst_rating", headline: "Barclays Initiates Coverage On F N B with Overweight Rating, Announces Price Target of $22", facts: facts({ label: "Barclays price target", value: "$22" }, { label: "Initiation rating", value: "Overweight" }) },
    want: "Barclays started coverage of F N B (FNB) at Overweight with a price target of $22",
  },
  {
    name: "price target only",
    o: { primary: "DNTH", primaryName: "Dianthus Therapeutics", eventType: "analyst_rating", headline: "Baird Maintains Outperform on Dianthus Therapeutics, Raises Price Target to $156", facts: facts({ label: "Baird new price target", value: "$156" }, { label: "Baird prior price target", value: "$132" }, { label: "Baird rating", value: "Outperform" }) },
    want: "Baird reiterated Outperform on Dianthus Therapeutics (DNTH) and raised its price target to $156",
  },
  { name: "rating story without an action", o: { primary: "APP", eventType: "analyst_rating", headline: "Stifel's $550 Target Says AppLovin's Selloff Went Too Far", facts: facts({ label: "Stifel price target", value: "$550" }) }, want: null },
  { name: "earnings against the consensus", o: { primary: "AVGO", primaryName: "Broadcom Inc.", eventType: "earnings_result", verdict: "above", consensus: { epsActual: 3.91, epsEstimate: 3.828 } }, want: "Broadcom (AVGO) reported quarterly EPS of $3.91, above the $3.83 consensus" },
  { name: "earnings loss", o: { primary: "AAA", eventType: "earnings_result", consensus: { epsActual: -0.5, epsEstimate: -0.62 } }, want: "Aaa (AAA) reported a quarterly loss of $0.50 per share against the $0.62 loss expected" },
  {
    name: "earnings with a verdict, no consensus",
    o: { primary: "SNPS", primaryName: "Synopsys Inc", eventType: "earnings_result", verdict: "above", facts: facts({ label: "Q4 revenue", value: "$2.612 billion" }, { label: "Q1 FY2027 revenue outlook midpoint", value: "$2.850 billion" }) },
    want: "Synopsys (SNPS) reported Q4 revenue of $2.612 billion, and results beat expectations",
  },
  { name: "earnings without a verdict or consensus", o: { primary: "FDX", eventType: "earnings_result", facts: facts({ label: "Adjusted operating income growth", value: "16%" }) }, want: null },
  {
    name: "guidance cut",
    o: { primary: "LOVE", primaryName: "Lovesac Co", eventType: "guidance_change", verdict: "below", headline: "Lovesac cuts full-year sales outlook", facts: facts({ label: "New full-year sales outlook", value: "$625 million to $650 million" }, { label: "Prior full-year sales outlook", value: "$690 million to $710 million" }) },
    want: "Lovesac (LOVE) cut its full-year sales outlook to a range of $625 million to $650 million, which missed expectations",
  },
  {
    name: "guidance issued",
    o: { primary: "HUM", primaryName: "Humana Inc", eventType: "guidance_change", headline: "Humana guides 2027 adjusted EPS", facts: facts({ label: "2027 adjusted EPS outlook", value: "At Least $20" }) },
    want: "Humana (HUM) guided to 2027 adjusted EPS of at least $20",
  },
  { name: "guidance without the new figure", o: { primary: "BR", eventType: "guidance_change", headline: "Broadridge Raises Fiscal 2027 Revenue Guidance", facts: facts({ label: "FY27 adjusted operating income margin guidance", value: "approximately 21%" }) }, want: null },
  {
    name: "merger talks",
    o: { primary: "LION", primaryName: "Lionsgate", eventType: "m_and_a", headline: "Lionsgate shares jump 4% on Mediawan merger talks", facts: facts({ label: "Merger counterparty", value: "Mediawan" }, { label: "Rival bidder", value: "Apollo-backed Legendary" }) },
    want: "Lionsgate (LION) is in merger talks with Mediawan",
  },
  {
    name: "licensing deal",
    o: { primary: "ACIU", primaryName: "AC Immune SA", eventType: "m_and_a", headline: "AC Immune stock jumps on $818M Kiniksa licensing deal", facts: facts({ label: "Total deal value", value: "up to $818M" }, { label: "Licensee", value: "Kiniksa Pharmaceuticals" }) },
    want: "AC Immune SA (ACIU) signed a licensing deal with Kiniksa Pharmaceuticals worth up to $818 million",
  },
  {
    name: "asset purchase: the value of that seller only",
    o: { primary: "VZ", primaryName: "Verizon Communications", eventType: "m_and_a", headline: "Verizon acquires Fidium and Array Digital Infrastructure spectrum", facts: facts({ label: "Fidium purchase price", value: "$6.5 billion" }, { label: "Array Digital spectrum price", value: "$1.5 billion" }, { label: "Spectrum seller", value: "Array Digital Infrastructure" }) },
    want: "Verizon Communications (VZ) agreed to buy spectrum from Array Digital Infrastructure for $1.5 billion",
  },
  {
    name: "talks called off, counterparty named in the text",
    o: { primary: "TSLA", primaryName: "Tesla, Inc.", eventType: "m_and_a", headline: "Tesla, SpaceX call off merger discussions, regulatory filing says", affected: [{ ticker: "SPCX", name: "SPACE EXPLORATION TECHNOLOGIES CORP", link: "candidate", role: "partner", direction: "unclear", measured: false }] },
    want: "Tesla (TSLA) called off merger talks with Space Exploration Technologies (SPCX)",
  },
  { name: "deal without a counterparty", o: { primary: "HCAC", eventType: "m_and_a", headline: "Shareholders approve business combination", facts: facts({ label: "REEcycle equity valuation", value: "$400 million" }) }, want: null },
  {
    name: "partnership",
    o: { primary: "SKYD", primaryName: "Skydance Corp", eventType: "contract_win_loss", headline: "Skydance strikes exclusive partnership with James Cameron's Lightstorm", facts: facts({ label: "Partnership counterparty", value: "James Cameron and his production business Lightstorm" }) },
    want: "Skydance (SKYD) signed a partnership with James Cameron and his production business Lightstorm",
  },
  {
    name: "contract with a size",
    o: { primary: "EFOR", primaryName: "Everforth", eventType: "contract_win_loss", headline: "Everforth wins SEC CyberWatch recompete", facts: facts({ label: "CyberWatch contract value", value: "more than US$11 million over five years" }, { label: "Contract counterparty", value: "SEC" }) },
    want: "Everforth (EFOR) won a contract with SEC worth more than $11 million over five years",
  },
  {
    name: "FDA approval",
    o: { primary: "JNJ", primaryName: "Johnson & Johnson", eventType: "fda_or_clinical", headline: "Johnson & Johnson receives FDA approval for TALVEY (talquetamab-tgvs) plus DARZALEX FASPRO" },
    want: "Johnson & Johnson (JNJ) won FDA approval for TALVEY",
  },
  {
    name: "new CEO",
    o: { primary: "THG", primaryName: "Hanover Insurance Group, Inc.", eventType: "executive_change", headline: "THG 8-K: Director or Officer Change", facts: facts({ label: "New CEO", value: "Richard W. Lavey" }, { label: "Departing CEO", value: "John C. Roche" }, { label: "Base salary", value: "$1.1 million" }) },
    want: "Hanover Insurance Group (THG) named Richard W. Lavey CEO, succeeding John C. Roche",
  },
  {
    name: "share offering",
    o: { primary: "CLDX", primaryName: "Celldex Therapeutics", eventType: "equity_offering_dilution", headline: "Celldex Announces Pricing of $250 Million Underwritten Offering", facts: facts({ label: "Shares offered", value: "8,950,000 shares" }, { label: "Expected gross proceeds", value: "$250.6 million" }) },
    want: "Celldex Therapeutics (CLDX) priced a share offering of $250.6 million",
  },
  {
    name: "at-the-market offering in shares",
    o: { primary: "GME", primaryName: "GameStop Corp.", eventType: "equity_offering_dilution", headline: "GameStop Files Prospectus Supplement for At-The-Market Offering of Up to 600,000,000 Shares", facts: facts({ label: "ATM program size", value: "600,000,000 shares" }, { label: "Shares already sold under agreement", value: "140,000,000 shares" }) },
    want: "GameStop (GME) filed for an at-the-market offering of 600,000,000 shares",
  },
  { name: "notes offering", o: { primary: "AAA", eventType: "debt_financing", headline: "Aaa prices senior notes", facts: facts({ label: "Senior notes principal", value: "$1.5 billion" }) }, want: "Aaa (AAA) priced a notes offering of $1.5 billion" },
  {
    name: "dividend raise",
    o: { primary: "EIX", primaryName: "EDISON INTERNATIONAL", eventType: "buyback_dividend", headline: "Edison International Raises Common Stock Dividend 6%", facts: facts({ label: "Quarterly dividend", value: "$0.93 per share" }, { label: "Prior annual dividend rate", value: "$3.51 per share" }) },
    want: "Edison International (EIX) raised its quarterly dividend to $0.93 per share",
  },
  { name: "buyback", o: { primary: "AAA", eventType: "buyback_dividend", headline: "Aaa authorizes buyback", facts: facts({ label: "Share repurchase authorization", value: "$5 billion" }) }, want: "Aaa (AAA) authorized a share buyback of $5 billion" },
  { name: "activist stake", o: { primary: "AAA", eventType: "activist_or_13d", headline: "Elliott takes stake in Aaa", facts: facts({ label: "Activist investor", value: "Elliott Management" }, { label: "Stake size", value: "5.1%" }) }, want: "Elliott Management disclosed a stake of 5.1% in Aaa (AAA)" },
  { name: "index change", o: { primary: "AAA", eventType: "index_change", headline: "Aaa to Join the Russell Microcap(R) Index", facts: facts({ label: "Index joined", value: "Russell Microcap® Index" }) }, want: "Aaa (AAA) is set to join the Russell Microcap Index" },
  { name: "bankruptcy", o: { primary: "LVWR", primaryName: "LiveWire Group, Inc.", eventType: "bankruptcy_or_going_concern", headline: "Electric motorcycle maker LiveWire files for bankruptcy", facts: facts({ label: "Bankruptcy filing", value: "Chapter 11" }) }, want: "LiveWire Group (LVWR) filed for Chapter 11 bankruptcy protection" },
  { name: "product launch", o: { primary: "HOOD", primaryName: "Robinhood Markets", eventType: "product_launch", headline: "Robinhood brings crypto perpetual futures to US users", facts: facts({ label: "Product launched", value: "crypto perpetual futures" }) }, want: "Robinhood Markets (HOOD) launched crypto perpetual futures" },
  { name: "settlement", o: { primary: "AAA", eventType: "regulatory_or_legal", headline: "Aaa settles", facts: facts({ label: "Settlement amount", value: "$1.2 billion" }) }, want: "Aaa (AAA) agreed to a settlement of $1.2 billion" },
  { name: "Fed decision story", o: { primary: null, primaryName: null, eventType: "macro_policy", headline: "Fed holds rates steady", facts: facts({ label: "Federal funds target range", value: "3.50%-3.75%" }) }, want: "The Fed held rates at a range of 3.50% to 3.75%" },
  { name: "other news", o: { primary: "AVGO", eventType: "other", headline: "Broadcom is propping up two AI startups" }, want: null },
  { name: "geopolitical", o: { primary: "AAA", eventType: "geopolitical", headline: "Tariffs hit Aaa" }, want: null },
];

test("what happened: every event type names the change from stored facts, or the story is left out", () => {
  for (const c of CASES) {
    const text = storyText(c.o);
    if (c.want === null) assert.equal(text, null, c.name);
    else {
      assert.ok(text, `${c.name}: left out`);
      assert.equal(text!.split(/(?<=\.) (?=[A-Z]{2,5} (?:[+\u2212]|has not)|Also affected)/)[0], `${c.want}.`, c.name);
    }
  }
});

test("what happened: the model must write around the clause, never its parts", () => {
  const st = story({ storyId: "news:1", primary: "KBH", primaryName: "KB Home", eventType: "analyst_rating", consensus: null, headline: "Barclays Downgrades KB Home to Equal Weight", facts: facts({ label: "New rating", value: "Equal Weight" }), moves: { KBH: -0.03 } });
  const f = buildFacts(inputs([st], { sharedUniverse: new Set(["KBH"]) }));
  const ok = assembleBrief(f, { market: "The {spx} {spx_move} {market_basis}.", stories: [{ id: "a", text: "{a_event}. {a_reaction}." }] }, at("2026-12-10T16:30:00Z"));
  assert.equal(ok.stories[0]!.source, "model");
  assert.equal(partsText(ok.stories[0]!.parts), "Barclays downgraded KB Home (KBH) to Equal Weight. KBH \u22123.0% against its sector.");
  // Only the clause's parts are bold, never its connecting words.
  assert.deepEqual(ok.stories[0]!.parts.filter((p) => p.bold).map((p) => p.text).slice(0, 3), ["Barclays", "KB Home", "Equal Weight"]);
  for (const text of ["{a_company} (KBH) was downgraded. {a_reaction}.", "{a_firm} cut {a_company}. {a_reaction}.", "{a_reaction}.", "{a_event}. The stock {a_reaction}.", "{a_event}."]) {
    const b = assembleBrief(f, { market: "The {spx} {spx_move} {market_basis}.", stories: [{ id: "a", text }] }, at("2026-12-10T16:30:00Z"));
    assert.equal(b.stories[0]!.source, "template", text);
  }
  // The model reads the clause with its numbers masked, and no company or rating placeholder of its own.
  const story0 = (modelFacts(f).stories as { placeholders: Record<string, string> }[])[0]!;
  assert.deepEqual(Object.keys(story0.placeholders).sort(), ["{a_event}", "{a_reaction}"]);
  assert.equal(story0.placeholders["{a_event}"], "Barclays downgraded KB Home (KBH) to Equal Weight");
});

/* ------------------------------------------------------------ macro results */

test("macro: a released report states its result; one without a result is left out; an upcoming one is scheduled", () => {
  const fomc = (o: Partial<MacroRelease>) => release({ name: "FOMC rate decision, with projections", release: "fomc", date: "2026-12-09", timeLabel: "2:00 PM ET", ...o });
  assert.equal(macroResultClause(fomc({ actual: 3.75, prior: 3.75 }), null), "the Fed held rates at 3.75%");
  assert.equal(macroResultClause(fomc({ actual: 3.5, prior: 3.75 }), null, " on Wednesday"), "the Fed cut rates by 0.25 points to 3.50% on Wednesday");
  const cpi = release({ actual: 0.3, consensus: 0.2 });
  assert.equal(macroResultClause(cpi, compareRelease(cpi), " on Wednesday"), "the CPI inflation report came in at 0.3% on Wednesday, above the 0.2% consensus");
  const jobs = release({ name: "Jobs report (Employment Situation)", release: "jobs", unit: "", actual: 150, consensus: 120, unemployment: 4.2 });
  assert.equal(macroResultClause(jobs, compareRelease(jobs)), "the jobs report showed 150,000 jobs added against 120,000 added expected, with unemployment at 4.2%");
  assert.equal(macroResultClause(release({}), null), null);

  const line = (macro: MacroRelease[], nowIso = "2026-12-10T16:30:00Z") => {
    const nowMs = at(nowIso);
    const f = buildFacts(inputs([], { edition: resolveEdition(nowMs), nowMs, macro }));
    return { text: partsText(assembleBrief(f, null, nowMs).market!), f };
  };
  // Out, no actual in Falcon's data: not mentioned at all.
  const out = line([release({ atMs: at("2026-12-10T13:30:00Z") })]);
  assert.doesNotMatch(out.text, /CPI|came out|out today/);
  assert.equal(out.f.macro, null);
  assert.ok(out.f.notes.some((n) => /no result/.test(n)));
  // Out with a result: the result is the reason.
  assert.match(line([release({ atMs: at("2026-12-10T13:30:00Z"), actual: 0.3, consensus: 0.2 })]).text, /, after the CPI inflation report came in at 0\.3%, above the 0\.2% consensus\.$/);
  assert.match(line([fomc({ date: "2026-12-10", atMs: at("2026-12-10T19:00:00Z"), actual: 3.5, prior: 3.75 })], "2026-12-10T21:30:00Z").text, /, after the Fed cut rates by 0\.25 points to 3\.50%\.$/);
  // Still ahead: described as scheduled.
  assert.match(line([release({ atMs: at("2026-12-10T13:30:00Z") })], "2026-12-10T13:00:00Z").text, /, with the CPI inflation report due today at 8:30 AM ET\.$/);
});

/* ------------------------------------------------------------ grammar of every variant */

/** Copy faults the brief must never show. */
function grammarProblems(text: string): string[] {
  const p: string[] = [];
  if (/\bgo an\b/i.test(text)) p.push("go an");
  const dbl = /\b([A-Za-z]+)\s+\1\b/i.exec(text);
  if (dbl) p.push(`doubled word "${dbl[0]}"`);
  if (/\ba\s+(?:[aeio]|u(?!ni|s[eu]|ti|r[aeiou]|biq))/i.test(text)) p.push("a before a vowel sound");
  if (/\ba\s+[$€£]?\d/.test(text)) p.push("a before a number");
  if (/\ban\s+(?:[bcdfgjklmnpqrstvwxz][a-z]|u(?:ni|s[eu]))/.test(text)) p.push("an before a consonant sound");
  if (/[{}]/.test(text)) p.push("unfilled placeholder");
  if (/\s{2,}|\s[,.;:]|\(\s*\)|\b(?:of|to|at|with|for|by|and|from)\s*[.,;]|,\s*,|\.\s*\./.test(text)) p.push("empty placeholder or stray spacing");
  if (/\bundefined\b|\bnull\b|NaN/.test(text)) p.push("missing value");
  if (/·/.test(text)) p.push("middle dot");
  if (/[‒–—―]/.test(text)) p.push("em or en dash");
  if (/(?:^|[.?]\s+)[a-z]/.test(text)) p.push("sentence starts lowercase");
  return p;
}

test("grammar: the problems the check catches", () => {
  assert.ok(grammarProblems("Aaa (AAA) go an analyst rating change.").includes("go an"));
  assert.ok(grammarProblems("set its outlook at at least $20.").some((x) => x.startsWith("doubled")));
  assert.ok(grammarProblems("Aaa signed a exclusive deal.").includes("a before a vowel sound"));
  assert.ok(grammarProblems("Aaa signed a $818 million deal.").includes("a before a number"));
  assert.ok(grammarProblems("Aaa reported  of.").includes("empty placeholder or stray spacing"));
  assert.ok(grammarProblems("Aaa · Bbb.").includes("middle dot"));
  assert.ok(grammarProblems("Aaa — Bbb.").includes("em or en dash"));
  assert.deepEqual(grammarProblems("Johnson & Johnson (JNJ) won FDA approval for TALVEY. It received an FDA letter and a unit."), []);
});

test("grammar: every story, market and calendar variant reads cleanly", () => {
  const texts: string[] = [];
  // Every event clause, with and without the reaction and the affected companies.
  const aff = [{ ticker: "PEER", role: "peer", direction: "positive", measured: true }];
  for (const c of CASES) {
    for (const reaction of [true, false]) {
      for (const affected of [c.o.affected ?? [], [...(c.o.affected ?? []), ...aff]]) {
        const x = storyText({ ...c.o, affected }, reaction);
        if (x) texts.push(x);
      }
    }
  }
  // Every rating action word and every earnings verdict.
  for (const verdict of ["above", "below", "in_line", "mixed"]) texts.push(storyText({ eventType: "earnings_result", verdict, facts: facts({ label: "Q3 net sales", value: "$131.5 million" }) })!);
  for (const verdict of ["above", "below", "in_line", "mixed", "no_expectation"]) texts.push(storyText({ eventType: "guidance_change", verdict, headline: "Aaa raises outlook", facts: facts({ label: "New FY revenue outlook", value: "$1.2 billion" }) })!);
  for (const [a, e] of [[1, 1], [1, 2], [-1, 2], [1, -2], [-1, -2]] as const) texts.push(storyText({ eventType: "earnings_result", consensus: { epsActual: a, epsEstimate: e } })!);
  // Market lines: each basis, each mover, with and without a macro result or a scheduled report.
  const bases = ["previous_close", "live", "close", "week"] as const;
  for (const basis of bases) {
    for (const spx of [true, false]) {
      for (const macro of [[], [release({ atMs: at("2026-12-10T13:30:00Z"), actual: 0.3, consensus: 0.3 })], [release({ atMs: at("2026-12-10T23:30:00Z") })]]) {
        const nowMs = basis === "week" ? at("2026-12-12T15:00:00Z") : at("2026-12-10T16:30:00Z");
        const f = buildFacts(
          inputs([], {
            edition: resolveEdition(nowMs),
            nowMs,
            macro: basis === "week" ? macro.map((m) => ({ ...m, atMs: at("2026-12-10T13:30:00Z") })) : macro,
            market: { basis, asOfMs: at("2026-12-09T21:00:00Z"), indexes: { ...(spx ? { spx: { level: 1, changePct: 0.04 } } : {}), rut: { level: 1, changePct: -2.1 } }, tenYear: { level: 4.18, changeBp: 1 }, vix: { level: 15.9, change: 1 }, source: "test" },
          }),
        );
        const b = assembleBrief(f, null, nowMs);
        if (b.market) texts.push(partsText(b.market));
        texts.push(...b.next.map(partsText));
        if (b.quiet) texts.push(b.quietText);
      }
    }
  }
  // The calendar: unknown times, no options data, several days, lock-ups and index changes.
  const sat = at("2026-12-12T15:00:00Z");
  const cal = buildFacts(
    inputs([], {
      edition: resolveEdition(sat),
      nowMs: sat,
      calendar: [
        { type: "earnings", ticker: "ORCL", title: "", date: "2026-12-14", start: "2026-12-14", allDay: true, timeLabel: null, details: { time: "after_close", expectedMove: { expected: 0.082, optionsImplied: 0.128 } } },
        { type: "earnings", ticker: "XYZ", title: "", date: "2026-12-15", start: "2026-12-15", allDay: true, timeLabel: null, details: {} },
        { type: "macro", ticker: null, title: "CPI inflation report", date: "2026-12-16", start: "2026-12-16T13:30:00Z", allDay: false, timeLabel: "8:30 AM ET", details: { release: "cpi" } },
        { type: "lockup", ticker: "ANT", title: "", date: "2026-12-15", start: "2026-12-15", allDay: true, timeLabel: null, details: {} },
        { type: "index", ticker: "OGN", title: "OGN leaves S&P SmallCap 600", date: "2026-12-16", start: "2026-12-16", allDay: true, timeLabel: "Before the open", details: {} },
      ],
    }),
  );
  texts.push(...assembleBrief(cal, null, sat).next.map(partsText));
  // The portfolio line.
  for (const positions of [[], [{ ticker: "COST", kind: "stock", value: 10_000, currency: "USD" }]]) {
    for (const tickerStories of [[], [{ ticker: "COST", storyId: "news:1", headline: "x" }, { ticker: "MSFT", storyId: "news:2", headline: "y" }]]) {
      const line = portfolioLine({ today: "2026-12-10", tickers: ["COST", "MSFT"], positions, events: [{ type: "earnings", ticker: "COST", date: "2026-12-10", details: { time: "after_close", expectedMove: { expected: 0.024 } } }], tickerStories });
      if (line) texts.push(partsText(line));
    }
  }
  assert.ok(texts.length > 150, String(texts.length));
  for (const x of texts) assert.deepEqual(grammarProblems(x), [], x);
});

/* ------------------------------------------------------------ the 2026-12-17 summary fixes */

const F = (...xs: [string, string][]) => xs.map(([label, value]) => ({ kind: "number" as const, label, value }));

test("move: the stock's own move first, then its sector's; not traded says so", () => {
  const st = story({ storyId: "news:1", primary: "LEN", primaryName: "Lennar Corp", moves: { LEN: -0.061 }, returns: { LEN: { stock: -0.0493, etf: 0.0117 } }, consensus: { epsActual: 0.79, epsEstimate: 1.434 }, facts: F(["Q4 adjusted EPS", "$0.79"]) });
  const f = buildFacts(inputs([st], { sharedUniverse: new Set(["LEN"]) }));
  assert.equal(f.values.a_reaction, "LEN \u22124.9% (sector +1.2%)");
  const text = partsText(assembleBrief(f, null, at("2026-12-10T16:30:00Z")).stories[0]!.parts);
  // Adjusted against the consensus, the basis named; a miss that fell needs no reason.
  assert.equal(text, "Lennar (LEN) reported Q4 adjusted EPS of $0.79, below the $1.43 consensus. LEN \u22124.9% (sector +1.2%).");
  const m = buildMetrics(f).find((x) => x.id === "story:a")!;
  assert.equal(m.value, "\u22124.9%");
  assert.equal(m.label, "LEN earnings, sector +1.2%");
  const pre = story({ storyId: "news:2", primary: "BBB", sessionsSinceNews: 0, eventAtMs: at("2026-12-10T21:30:00Z"), finishedAtMs: at("2026-12-10T21:40:00Z"), impact: "high" });
  const after = at("2026-12-10T21:50:00Z");
  const g = buildFacts(inputs([pre], { edition: resolveEdition(after), nowMs: after, sharedUniverse: new Set(["BBB"]) }));
  assert.equal(g.values.a_reaction, "BBB has not traded since the news");
});

test("reason: a beat that fell gives the reason from verified figures, else says it is not clear", () => {
  const acn = F(["Q1 GAAP diluted EPS", "$4.06"], ["Q2 revenue outlook", "$17.850 billion-$18.500 billion"], ["Q2 revenue analyst estimate", "$18.661 billion"], ["Q1 new bookings", "$21.45 billion"]);
  const mk = (facts: ReturnType<typeof F>, stock: number) =>
    buildFacts(inputs([story({ storyId: "news:1", primary: "ACN", primaryName: "Accenture plc", moves: { ACN: stock - 0.0127 }, returns: { ACN: { stock, etf: 0.0127 } }, consensus: { epsActual: 4.06, epsEstimate: 3.933 }, facts })], { sharedUniverse: new Set(["ACN"]) }));
  const f = mk(acn, -0.0409);
  assert.equal(f.values.a_reason, "the stock fell despite the beat: Q2 revenue outlook of $17.850 billion to $18.500 billion, below the $18.661 billion estimate");
  const text = partsText(assembleBrief(f, null, at("2026-12-10T16:30:00Z")).stories[0]!.parts);
  assert.match(text, /^Accenture \(ACN\) reported Q1 EPS of \$4\.06, above the \$3\.93 consensus\. ACN \u22124\.1% \(sector \+1\.3%\)\. The stock fell despite the beat: Q2 revenue outlook/);
  // No such figure: said, never guessed.
  assert.equal(mk(F(["Q1 GAAP diluted EPS", "$4.06"]), -0.0409).values.a_reason, "the stock fell despite the beat; reason not clear yet");
  // A beat that rose: nothing to explain.
  assert.equal(mk(acn, 0.02).values.a_reason, undefined);
  // A miss that rose: the side that explains a rise.
  assert.equal(moveReason({ facts: F(["FY revenue guidance", "$2.0 billion"], ["Prior FY revenue guidance", "$1.8 billion"]) }, "above"), "FY revenue guidance of $2.0 billion, above the $1.8 billion prior guidance");
  // The model must keep the reason.
  const b = assembleBrief(f, { market: "The {spx} {spx_move} {market_basis}. {market_driver}.", stories: [{ id: "a", text: "{a_event}. {a_reaction}." }] }, at("2026-12-10T16:30:00Z"));
  assert.equal(b.stories[0]!.source, "template");
  assert.ok(b.problems.includes("story a: must use {a_reason} once"));
});

test("EPS: actual and estimate on one basis, revenue when the data has it, rounding respected", () => {
  // The repeats of one event are read together: the wire story has the estimate the release lacks.
  const gis = [
    story({ storyId: "news:1", primary: "GIS", primaryName: "General Mills, Inc.", consensus: null, verdict: "mixed", moves: { GIS: 0.012 }, facts: F(["Q2 adjusted diluted EPS", "$1.06"], ["Q2 revenue", "$4.7 billion"]) }),
    story({ storyId: "news:2", primary: "GIS", primaryName: "General Mills, Inc.", consensus: null, verdict: "mixed", eventAtMs: at("2026-12-10T12:00:00Z"), facts: F(["Q2 EPS estimate cited by article", "$0.94"], ["Q2 revenue estimate cited by article", "$4.71 billion"]) }),
  ];
  const f = buildFacts(inputs(gis, { sharedUniverse: new Set(["GIS"]) }));
  assert.equal(partsText(fill("{a_event}", f.values)), "General Mills (GIS) reported Q2 adjusted EPS of $1.06, above the $0.94 estimate, and Q2 revenue of $4.7 billion, compared with the $4.71 billion estimate");
  // GAAP against an adjusted estimate is never compared.
  assert.equal(epsPair({ facts: F(["Q4 GAAP EPS", "$0.06"], ["Q4 adjusted EPS estimate", "$1.43"]), consensus: null }), null);
  // Yahoo's actual equal to the GAAP figure while the release gives another adjusted one: not compared on Yahoo's numbers.
  assert.equal(epsPair({ facts: F(["Q4 GAAP EPS", "$0.06"], ["Q4 adjusted EPS", "$0.79"]), consensus: { epsActual: 0.06, epsEstimate: 1.43 } }), null);
  // "$0.06 ($0.79 excluding ...)": the adjusted figure is the one Yahoo matched.
  const len = epsPair({ facts: F(["Q4 diluted EPS (adjusted in parentheses)", "$0.06 ($0.79 excluding mark-to-market losses)"]), consensus: { epsActual: 0.79, epsEstimate: 1.434 } })!;
  assert.equal(len.actual.basis, "adjusted");
});

test("EPS: Micron FQ1 2027, an analyst's hope for next quarter's revenue is no estimate of this quarter's", () => {
  // The stored facts of 2026-12-18: the release's figures and a wire story's "some analysts had hoped for ... beyond $70 billion" (FQ2).
  const release = F(["FQ1 2027 revenue", "$63.61 billion"], ["FQ1 non-GAAP diluted EPS", "$39.93"], ["FQ1 GAAP diluted EPS", "$41.19"], ["FQ2 revenue outlook", "$68.0 billion ± $1.5 billion"]);
  const mu = [
    story({ storyId: "news:1", primary: "MU", primaryName: "Micron Technology, Inc.", verdict: "above", moves: { MU: -0.065 }, consensus: { epsActual: 39.93, epsEstimate: 38.444 }, facts: release }),
    story({ storyId: "news:2", primary: "MU", primaryName: "Micron Technology, Inc.", verdict: "mixed", eventAtMs: at("2026-12-10T12:00:00Z"), consensus: { epsActual: 39.93, epsEstimate: 38.444 }, facts: [...release, ...F(["Analyst hopes for FQ2 revenue", "$70 billion"])] }),
  ];
  const f = buildFacts(inputs(mu, { sharedUniverse: new Set(["MU"]) }));
  assert.equal(partsText(fill("{a_event}", f.values)), "Micron Technology (MU) reported Q1 adjusted EPS of $39.93, above the $38.44 consensus");
  // FQ1 and FQ2 are different quarters; an unlabelled hope pairs with nothing either.
  assert.equal(periodOf("FQ1 2027 revenue"), "Q1");
  assert.equal(periodOf("Analyst hopes for FQ2 revenue"), "Q2");
  assert.equal(periodOf("2Q26 revenue estimate"), "Q2");
  assert.equal(periodOf("fiscal second-quarter revenue"), "Q2");
  assert.equal(periodOf("FY2027 revenue"), "FY27");
  assert.equal(revenuePair({ facts: F(["FQ1 2027 revenue", "$63.61 billion"], ["FQ2 revenue estimate", "$70 billion"]) }), null);
  assert.equal(revenuePair({ facts: F(["Revenue", "$63.61 billion"], ["Revenue analysts had hoped for", "$70 billion"]) }), null);
  assert.equal(revenuePair({ facts: F(["FQ1 revenue", "$63.61 billion"], ["FQ1 revenue consensus", "$62.9 billion"]) })?.estimate.value, "$62.9 billion");
});

test("related: only companies that moved at least 1% more than their sector, with their moves", () => {
  const st = story({ storyId: "news:1", primary: "LEN", primaryName: "Lennar Corp", moves: { LEN: -0.06 }, returns: { LEN: { stock: -0.049, etf: 0.012 } }, consensus: { epsActual: 0.79, epsEstimate: 1.434 } });
  const related = { "news:1": [
    { ticker: "DHI", role: "peer", stock: -0.023, etf: 0.012 },
    { ticker: "IBP", role: "supplier", stock: -0.031, etf: 0.012 },
    { ticker: "PHM", role: "peer", stock: 0.015, etf: 0.012 },
    { ticker: "TOL", role: "peer", stock: -0.012, etf: 0.012 },
  ] };
  const f = buildFacts(inputs([st], { sharedUniverse: new Set(["LEN"]), related }));
  assert.equal(f.values.a_also, "IBP (supplier) \u22123.1% (sector +1.2%) and DHI (peer) \u22122.3% (sector +1.2%)");
  const none = buildFacts(inputs([st], { sharedUniverse: new Set(["LEN"]), related: { "news:1": [{ ticker: "PHM", role: "peer", stock: 0.015, etf: 0.012 }] } }));
  assert.equal(none.values.a_also, undefined);
});

test("market driver: a move of 1% or more names the story the market wraps cite most, else says it is not clear", () => {
  assert.ok(isMarketWrap("Stock Futures Rise Amid Tech Rebound as Traders Await Micron Earnings"));
  assert.ok(isMarketWrap("Chipmakers Pull Wall Street Off the Mat as Micron Lands an $8.5 Billion Apple Deal"));
  assert.ok(!isMarketWrap("Delta Air Lines (DAL) Stock Declines While Market Improves: Some Information for Investors"));
  assert.ok(!isMarketWrap("Micron and SK Hynix Stocks Are Cheap Now"));
  const mu = story({ storyId: "news:7", primary: "MU", primaryName: "MICRON TECHNOLOGY INC", eventType: "contract_win_loss", headline: "Apple and Micron agree $8.5bn deal for US-made memory chips", impact: "high", eventAtMs: at("2026-12-09T09:00:00Z") });
  const wraps = [
    "Stock Futures Rise Amid Tech Rebound as Traders Await Micron Earnings",
    "Chipmakers Pull Wall Street Off the Mat as Micron Lands an $8.5 Billion Apple Deal",
    "Stock Market Today: Dow Jones, S&P 500, Nasdaq 100 Futures Rise as Trump Expands White House AI Accord, MU, LEN, NKE in Focus",
  ].map((headline) => ({ headline, atMs: at("2026-12-10T13:00:00Z") }));
  assert.equal(marketDriver([mu], wraps, window)?.cites, 3);
  const f = buildFacts(inputs([mu], { wraps }));
  assert.equal(f.driver?.ticker, "MU");
  const line = partsText(assembleBrief(f, null, at("2026-12-10T16:30:00Z")).market!);
  assert.equal(line.split(". ")[1], 'The main driver named in market wrap headlines is Micron Technology (MU): "Apple and Micron agree $8.5bn deal for US-made memory chips".');
  assert.match(partsText(assembleBrief(buildFacts(inputs([])), null, at("2026-12-10T16:30:00Z")).market!), /\. The main driver is not clear yet\.$/);
  // A small move names none.
  const calm = inputs([mu], { wraps });
  calm.market = { ...calm.market!, indexes: { spx: { level: 6800, changePct: 0.4 } } };
  assert.equal(buildFacts(calm).values.market_driver, undefined);
});

test("next: the expected move either direction, the straddle's own implied move, its snapshot day when stale", () => {
  const f = buildFacts(
    inputs([], {
      calendar: [
        { type: "earnings", ticker: "MU", title: "", date: "2026-12-10", start: "2026-12-10", allDay: true, timeLabel: null, details: { time: "after_close", expectedMove: { expected: 0.0367, optionsImplied: 0.0306, straddleImplied: 0.0924, optionsExpiry: "2026-12-11", optionsSnapshot: "2026-12-08" } } },
        { type: "earnings", ticker: "NKE", title: "", date: "2026-12-10", start: "2026-12-10", allDay: true, timeLabel: null, details: { time: "after_close", expectedMove: { expected: 0.0505, optionsImplied: 0.072, straddleImplied: 0.08, optionsSnapshot: "2026-12-09" } } },
      ],
    }),
  );
  const next = assembleBrief(f, null, at("2026-12-10T16:30:00Z")).next.map(partsText).join("\n");
  assert.match(next, /MU after the close \(Expected move: 3\.7% either direction; options imply 9\.2%, priced Dec 8\)/);
  assert.match(next, /NKE after the close \(Expected move: 5\.1% either direction; options imply 8\.0%\)/);
  assert.doesNotMatch(next, /Falcon expects/);
});

test("links: a story leads to the member app with a relative URL, never the admin or a host", () => {
  assert.equal(storyHref("filing:1162828026079770"), "/app?story=filing%3A1162828026079770");
  assert.deepEqual(storyTarget("filing:1162828026079770"), { kind: "filing", id: 1162828026079770 });
  assert.deepEqual(storyTarget("news:144690515"), { kind: "news", id: 144690515 });
  assert.equal(storyTarget("admin:1"), null);
  assert.doesNotMatch(storyHref("news:1"), /admin|localhost|https?:/);
});

/* ------------------------------------------------------------ length on real data */

/** Real inputs read from the database (lib/today/fixtures: the ranked stories' groups, the calendar, the quotes). */
function fixture(name: string): BriefInputs {
  const j = JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), "utf8")) as Omit<BriefInputs, "edition" | "sharedUniverse"> & { sharedUniverse: string[] };
  return { ...j, edition: resolveEdition(j.nowMs), sharedUniverse: new Set(j.sharedUniverse) };
}

test("length: the real weekend and weekday briefs fit the word range, reactions kept", () => {
  for (const name of ["weekend-2026-12-12", "afterclose-2026-12-10"]) {
    const inp = fixture(name);
    const b = assembleBrief(buildFacts(inp), null, inp.nowMs);
    assert.ok(b.words >= WORD_RANGE[0] && b.words <= WORD_RANGE[1], `${name}: ${b.words} words`);
    // Every shown story keeps its move.
    for (const s of b.stories.slice(0, SHOWN)) if (s.ticker) assert.match(partsText(s.parts), new RegExp(`\\b${s.ticker} (?:[+\u2212]\\d|has not traded)`), `${name}: ${partsText(s.parts)}`);
    for (const x of [b.market, ...b.stories.map((s) => s.parts), ...b.next]) if (x) assert.deepEqual(grammarProblems(partsText(x)), [], partsText(x));
  }
});

test("calendar: at most three earnings over a week; lock-ups only for holders, at most two; index changes for everyone", () => {
  const inp = fixture("weekend-2026-12-12");
  const b = assembleBrief(buildFacts(inp), null, inp.nowMs);
  const shared = b.next.map(partsText).join("\n");
  assert.equal((shared.match(/\(Expected move: |\(no options data\)/g) ?? []).length, 3);
  assert.match(shared, /among others\./);
  assert.doesNotMatch(shared, /lock-up/);
  assert.match(shared, /OGN leaves the S&P SmallCap 600 Wed/);
  const held = nextFor(b, new Set(["ANT", "FCBM", "KARD"])).map(partsText).join("\n");
  assert.equal((held.match(/lock-up expires/g) ?? []).length, 2);
  assert.match(held, /^Also: \S+ lock-up expires \w+, \S+ lock-up expires \w+, OGN leaves/m);
  // A brief stored before the pieces existed keeps its own lines.
  assert.deepEqual(nextFor({ next: b.next }, new Set(["ANT"])), b.next);
});

/* ------------------------------------------------------------ verdict conflicts */

test("verdict: a stored verdict the story contradicts is not stated", () => {
  const ciena = { primary: "CIEN", primaryName: "Ciena Corp", eventType: "earnings_result", verdict: "in_line", headline: "Ciena Q4 Adj. EPS $1.89 Misses $2.09 Estimate, Sales $1.798B Beat $1.759B Estimate", facts: facts({ label: "Q4 adjusted EPS", value: "$1.89" }, { label: "Q4 sales", value: "$1.798B" }) };
  assert.equal(storyText(ciena, false), "Ciena (CIEN) reported Q4 adjusted EPS of $1.89.");
  // Both a beat and a miss verified in the facts: "mixed".
  const both = { ...ciena, facts: facts({ label: "Q4 adjusted EPS", value: "$1.89" }, { label: "EPS versus estimate", value: "missed by $0.20" }, { label: "Sales versus estimate", value: "beat by $39 million" }) };
  assert.equal(storyText(both, false), "Ciena (CIEN) reported Q4 adjusted EPS of $1.89, and results were mixed against expectations.");
  assert.equal(statedVerdict({ verdict: "above", headline: "Aaa misses estimates", whatIsNew: null, facts: [] }), null);
  assert.equal(statedVerdict({ verdict: "below", headline: "Aaa tops estimates", whatIsNew: null, facts: [] }), null);
  assert.equal(statedVerdict({ verdict: "above", headline: "Aaa tops estimates", whatIsNew: null, facts: [] }), "above");
  assert.equal(statedVerdict({ verdict: "above", headline: "Aaa posts results", whatIsNew: null, facts: [] }), "above");
  // Guidance: a contradicted verdict is left off too.
  assert.equal(storyText({ eventType: "guidance_change", verdict: "above", headline: "Aaa raises outlook but misses estimates", facts: facts({ label: "New FY revenue outlook", value: "$1.2 billion" }) }, false), "Aaa (AAA) raised its FY revenue outlook to $1.2 billion.");
});
