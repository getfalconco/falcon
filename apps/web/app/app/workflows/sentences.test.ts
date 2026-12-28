import assert from "node:assert/strict";
import { test } from "node:test";
import { EVENT_TYPES_UNDER_TEST, body } from "./fixtures/bodies";
import { LIMITS, type Body, type Rule } from "./model";
import { verdictOf } from "./words";
import { additions, hintOf, readOut, sentenceOf, titleOf, wordsOf, type Choice, type Num } from "./sentences";

const say = (box: Body) => (box.kind === "note" ? "" : readOut(sentenceOf(box)));
const title = (box: Body) => (box.kind === "note" ? "" : wordsOf(titleOf(box)));
const condition = (join: "and" | "or", ...rules: Rule[]): Body => ({ kind: "condition", join, rules });

test("a sentence for every event", () => {
  assert.deepEqual(
    Object.fromEntries(EVENT_TYPES_UNDER_TEST.map((event) => [event, `${title(body(event))}: ${say(body(event))}`])),
    {
      metric: "Metric stopped being reported: When a company stops reporting a metric",
      contract: "Major contract ended: When a company tells the SEC that a major contract ended",
      impairment: "Impairment: When a company tells the SEC that something it owns lost its value",
      late: "Late filing: When a company tells the SEC that a report will be late",
      officer: "Officer or director change: When a company names or loses an officer or director",
      insider: "Insider bought or sold: When an insider reports that they bought or sold shares. Trades planned long before count",
      earnings: "Earnings released: When a company releases its earnings",
      debt: "Debt accelerated: When a company tells the SEC that a debt must be paid early",
      restate: "Past financials unreliable: When a company tells the SEC that past financials are unreliable",
      delist: "Delisting or listing change: When a company tells the SEC that its listing may end or change",
      offering: "New shares or notes offered: When a company offers new shares or notes",
      buyback: "Buyback announced: When a company announces a buyback",
      upcoming: "Earnings ahead: When a company should release its earnings in 5 trading days",
      jump: "Price move in a day: When a stock falls or rises at least 8% in one day",
      volume: "Unusual volume: When a stock trades at least 3 times its 20-day average",
      month: "First trading day of the month: On the first trading day of a month",
    },
  );
  assert.equal(
    say({ kind: "event", event: "insider", side: "bought", least: 1500, role: "officer", planned: false }),
    "When any officer reports that they bought shares worth at least $1,500,000. Trades planned long before do not count",
  );
  assert.equal(say({ kind: "event", event: "officer", who: "CEO" }), "When a company names or loses an officer or director, counting the CEO only");
  assert.equal(say({ kind: "event", event: "upcoming", days: 1 }), "When a company should release its earnings in 1 trading day");
});

const RULES: [Rule, string][] = [
  [{ rule: "size", is: "small" }, "Does it usually trade under $25 million a day?"],
  [{ rule: "sector", is: "Industrials" }, "Is it in Industrials?"],
  [{ rule: "move", way: "fell", percent: 10, days: 20 }, "Did it fall at least 10% in the 20 trading days before?"],
  [{ rule: "news" }, "Was nothing about it found in the scanned news?"],
  [{ rule: "held", is: false }, "Does the workflow not hold any position in it?"],
  [{ rule: "held", is: true, of: "bought" }, "Does the workflow hold a bought position in it?"],
  [{ rule: "volume", millions: 5 }, "Do shares worth at least $5 million trade a day?"],
  [{ rule: "trend", is: "above" }, "Is the S&P 500 above its 200-day average?"],
  [{ rule: "debt", is: "less", times: 1 }, "Is its debt less than 1 times its cash?"],
];

test("a question for every rule, alone, at a split and joined with others", () => {
  for (const [rule, expected] of RULES) {
    assert.equal(say(condition("and", rule)), expected);
    assert.equal(say({ kind: "logic", do: "split", rule }), expected);
  }
  const [size, , move, , , held] = RULES.map(([rule]) => rule);
  assert.equal(say(condition("or", size, move, held)), "Does it usually trade under $25 million a day, or did it fall at least 10% in the 20 trading days before, or does the workflow hold a bought position in it?");
  assert.equal(title(condition("or", size, move, held)), "3 rules, one is enough");
  assert.equal(title(condition("and", size, move)), "2 rules, all needed");
  assert.equal(say(condition("and")), "It has no rule yet");
});

test("a sentence for every logic box and every action", () => {
  assert.equal(say({ kind: "logic", do: "wait", days: 5 }), "Go on 5 trading days later");
  assert.equal(say({ kind: "logic", do: "both", days: 1 }), "Did both happen at the same company within 1 trading day?");
  assert.equal(say({ kind: "logic", do: "top", keep: 3, by: "move", days: 20 }), "Keep the best 3 of a day, by the largest price move over 20 trading days");
  assert.equal(say({ kind: "logic", do: "once", days: 20 }), "After a signal, leave out others at the same company for 20 trading days");
  const buy: Body = { kind: "action", do: "buy", size: 5, days: 20, lossLimit: null };
  assert.equal(say(buy), "With 5% of the portfolio, for 20 trading days");
  assert.equal(say({ ...buy, lossLimit: 10 }), "With 5% of the portfolio, for 20 trading days, or until a loss of 10%");
  assert.equal(say({ ...buy, profitTarget: 20 }), "With 5% of the portfolio, for 20 trading days, or until a gain of 20%");
  assert.equal(say({ ...buy, do: "short", lossLimit: 10, profitTarget: 20 }), "With 5% of the portfolio, for 20 trading days, or until a loss of 10% or a gain of 20%");
  assert.equal(say({ kind: "action", do: "close" }), "End any position in this stock at the next open");
  assert.equal(say({ kind: "action", do: "notify" }), "Put the event on the list. Nothing is traded");
  assert.equal(hintOf({ kind: "action", do: "close", of: "bought" }), "A shorted one stays");
});

const ALL: Body[] = [
  ...EVENT_TYPES_UNDER_TEST.map(body),
  ...RULES.map(([rule]) => condition("and", rule)),
  condition("and", ...RULES.map(([rule]) => rule)),
  ...RULES.map(([rule]): Body => ({ kind: "logic", do: "split", rule })),
  { kind: "logic", do: "wait", days: 5 },
  { kind: "logic", do: "both", days: 5 },
  { kind: "logic", do: "top", keep: 3, by: "move", days: 20 },
  { kind: "logic", do: "once", days: 20 },
  { kind: "action", do: "buy", size: 5, days: 20, lossLimit: 10, profitTarget: 20 },
  { kind: "action", do: "short", size: 5, days: 20, lossLimit: null },
  { kind: "action", do: "close" },
  { kind: "action", do: "notify" },
];

test("choosing what is chosen changes nothing, every choice can be read, and every number is within its limits", () => {
  for (const box of ALL) {
    if (box.kind === "note") continue;
    for (const part of [titleOf(box), ...sentenceOf(box)]) {
      if (typeof part === "string") continue;
      assert.ok(part.label, JSON.stringify(box));
      if (part.kind === "choice") {
        const { value, options, to } = part as Choice;
        assert.ok(options.some((o) => o.value === value), `${part.label} of ${JSON.stringify(box)}`);
        // Another kind of event or rule starts with its own first values.
        if (!["Event", "What happened", "Rule"].includes(part.label)) assert.deepEqual(to(value), box, part.label);
      } else {
        const { value, limit, to } = part as Num;
        assert.ok(value >= LIMITS[limit].min && value <= LIMITS[limit].max, part.label);
        assert.deepEqual(to(value), box, part.label);
      }
    }
  }
});

test("no em dash, no middle dot, nothing doubled", () => {
  for (const box of ALL) assert.doesNotMatch(`${title(box)} ${say(box)}`, /[—–·]| {2}|undefined|NaN/, JSON.stringify(box));
});

test("what is off can be added, and is then in the sentence with the field to type in", () => {
  const buy: Body = { kind: "action", do: "buy", size: 5, days: 20, lossLimit: null };
  assert.deepEqual(additions(buy).map((a) => a.name), ["Add loss limit", "Add profit target"]);
  for (const { body: next, field } of additions(buy)) {
    const part = sentenceOf(next as Exclude<Body, { kind: "note" }>).find((p) => typeof p !== "string" && p.field === field) as Num;
    // Emptied, it is gone again.
    assert.deepEqual(part.to(null), buy);
  }
  assert.deepEqual(additions({ ...buy, lossLimit: 10, profitTarget: 20 }), []);
  assert.deepEqual(additions({ kind: "logic", do: "wait", days: 5 }), []);
});

test("made or lost money is only said when enough trades stand behind it", () => {
  const verdict = (trades: number, result: number | null) => verdictOf({ trades, result, against: null, through: "2026-12-24" } as Parameters<typeof verdictOf>[0]);
  assert.equal(verdict(0, null), "Too few trades to judge.");
  assert.equal(verdict(29, 0.2), "Too few trades to judge.");
  assert.equal(verdict(80, -0.0131), "This idea lost money.");
  assert.equal(verdict(80, 0.0131), "This idea made money.");
  assert.equal(verdict(80, 0.00001), "This idea broke even.");
});
