/**
 * What a box says about itself: one sentence, in which the parts that can be changed are marked. All of the wording is
 * here. No drawing, and nothing of what a rule means: that is known.ts and evidence.ts.
 */
import { hasEvent, hasRanking, hasRule, RULES_OFFERED, eventsOffered, newEvent, newRule } from "./flow";
import { EVENTS, INSIDERS, RANKINGS, SECTORS, SIZES, isTrade, type ActionBox, type Body, type EventBox, type EventType, type Insider, type Limit, type LogicBox, type Offer, type PositionKind, type Rule, type RuleType, type Sector, type TradeBox } from "./model";

/** `field` names what is changed, so that undo takes a whole number back and not a digit. */
type Of = { label: string; field: string };
export type Choice = Of & { kind: "choice"; /** As the sentence says it. */ text: string; value: string; options: { value: string; name: string; /** Shown, but it cannot be chosen. */ off?: boolean }[]; to: (value: string) => Body };
export type Num = Of & { kind: "number"; limit: Limit; value: number; /** Around the number, while it is typed as well. */ before?: string; after: string; /** Can be emptied, and is gone then. */ optional?: true; /** Said while it is typed. */ note?: string; to: (value: number | null) => Body };
export type Part = string | Choice | Num;

const thousands = (n: number) => n.toLocaleString("en-US");
/** The words of a number, as they stand in the sentence. */
export const sayNumber = ({ before = "", value, after, limit }: Num) => (limit === "thousands" ? `$${thousands(value * 1000)}` : `${before}${thousands(value)}${value === 1 ? after.replace(/days\b/, "day") : after}`);
export const wordsOf = (part: Part) => (typeof part === "string" ? part : part.kind === "choice" ? part.text : sayNumber(part));
export const readOut = (parts: Part[]) => parts.map(wordsOf).join("");

type Named = Record<string, string>;
const choice = (label: string, field: string, value: string, names: Named, to: Choice["to"], list = names): Choice => ({ kind: "choice", label, field, value, text: names[value], options: Object.entries(list).map(([value, name]) => ({ value, name })), to });
const DAYS = " trading days";

/* Events */

/** What happened, at the end of the words before it. */
const HAPPENED: Partial<Record<EventType, [string, string]>> = {
  metric: ["When a company ", "stops reporting a metric"],
  contract: ["When a company tells the SEC that ", "a major contract ended"],
  impairment: ["When a company tells the SEC that something it owns ", "lost its value"],
  late: ["When a company tells the SEC that ", "a report will be late"],
  officer: ["When a company names or loses ", "an officer or director"],
  earnings: ["When a company ", "releases its earnings"],
  debt: ["When a company tells the SEC that ", "a debt must be paid early"],
  restate: ["When a company tells the SEC that ", "past financials are unreliable"],
  delist: ["When a company tells the SEC that ", "its listing may end or change"],
  offering: ["When a company ", "offers new shares or notes"],
  buyback: ["When a company ", "announces a buyback"],
  month: ["On the ", "first trading day of a month"],
};
/** Those whose name has an X have the number in their sentence. */
const TITLES: Partial<Record<EventType, string>> = { upcoming: "Earnings ahead", jump: "Price move in a day" };
const titleOfEvent = (event: EventType) => TITLES[event] ?? EVENTS[event].name;

const eventChoice = (box: EventBox, offer: Offer | null, label: string, text: string): Choice => ({
  kind: "choice",
  label,
  field: "event",
  value: box.event,
  text,
  options: eventsOffered(box.event).map((value) => ({ value, name: EVENTS[value].name, off: !hasEvent(offer, value) })),
  to: (event) => newEvent(event as EventType),
});

/** What is not asked for is left out of the saved box, and the order is that of reading it, so that the same question always has the same mark. */
function insider(box: EventBox, field: "side" | "least" | "role" | "planned", value: EventBox[typeof field] | null): Body {
  const { side, least, role, planned }: Partial<EventBox> = { ...box, [field]: value ?? undefined };
  return { kind: "event", event: "insider", ...(side && { side }), ...(least !== undefined && { least }), ...(role && { role }), ...(planned !== undefined && { planned }) };
}

function eventSentence(box: EventBox, offer: Offer | null): Part[] {
  switch (box.event) {
    case "insider":
      return [
        "When ",
        choice("Who", "role", box.role ?? "anyone", { anyone: "an insider", ...INSIDERS, director: "a director who is no officer", owner: "an owner of 10% who is no officer or director" }, (role) => insider(box, "role", role === "anyone" ? null : (role as Insider)), { anyone: "anyone", ...INSIDERS }),
        " reports that they ",
        choice("Side", "side", box.side ?? "both", { both: "bought or sold", bought: "bought", sold: "sold" }, (side) => insider(box, "side", side === "both" ? null : (side as "bought"))),
        " shares",
        ...(box.least === undefined ? [] : [" worth at least ", { kind: "number", label: "At least", field: "least", limit: "thousands", value: box.least, before: "$", after: " thousand", optional: true, to: (least) => insider(box, "least", least) } satisfies Num]),
        ". Trades planned long before ",
        choice("Planned trades", "planned", box.planned === false ? "out" : "in", { in: "count", out: "do not count" }, (planned) => insider(box, "planned", planned === "out" ? false : null)),
      ];
    case "upcoming":
      return ["When a company should release its earnings in ", { kind: "number", label: "Expected in", field: "days", limit: "aheadDays", value: box.days!, after: DAYS, to: (days) => ({ ...box, days: days! }) }];
    case "jump":
      return [
        "When a stock ",
        choice("Direction", "way", box.way ?? "both", { both: "falls or rises", fell: "falls", rose: "rises" }, (way) => ({ kind: "event", event: "jump", percent: box.percent, ...(way !== "both" && { way: way as "fell" }) })),
        " at least ",
        { kind: "number", label: "Price move", field: "percent", limit: "jumpPercent", value: box.percent!, after: "%", to: (percent) => ({ ...box, percent: percent! }) },
        " in one day",
      ];
    case "volume":
      return ["When a stock trades at least ", { kind: "number", label: "At least", field: "times", limit: "volumeTimes", value: box.times!, after: " times", to: (times) => ({ ...box, times: times! }) }, " its 20-day average"];
    default: {
      const [before, happened] = HAPPENED[box.event]!;
      return [
        before,
        eventChoice(box, offer, "What happened", happened),
        // Filings do not tell who it was. Only workflows from the invented companies still ask.
        ...(box.event === "officer" && box.who
          ? [", counting ", { ...choice("Who", "who", box.who, { any: "anyone", [box.who]: `the ${box.who} only` }, (who) => (who === "any" ? { kind: "event", event: "officer" } : box)), options: [{ value: "any", name: "anyone" }, { value: box.who, name: `the ${box.who} only`, off: offer !== null && !offer.details }] }]
          : []),
      ];
    }
  }
}

/* Rules */

const RULE_TITLES: Record<RuleType, string> = { ...(Object.fromEntries(RULES_OFFERED.map((r) => [r.rule, r.name])) as Record<RuleType, string>), move: "Price before the event" };

const HELD = { any: "any position", bought: "a bought position", shorted: "a shorted position" };

/** Those of real companies, and the one chosen when it is not among them. */
const sectorsWith = (now: Sector): Sector[] => ((SECTORS as readonly Sector[]).includes(now) ? [...SECTORS] : [...SECTORS, now]);

/** A question with a small first letter and no question mark: several can be joined. */
function question(rule: Rule, offer: Offer | null, field: string, put: (rule: Rule) => Body): Part[] {
  switch (rule.rule) {
    case "size":
      return ["does it usually trade ", choice("Dollars traded a day", field, rule.is, SIZES, (is) => put({ ...rule, is: is as "small" })), " a day"];
    case "sector":
      return ["is it in ", { kind: "choice", label: "Sector", field, value: rule.is, text: rule.is, options: sectorsWith(rule.is).map((value) => ({ value, name: value, off: offer !== null && !offer.sectors.includes(value) })), to: (is) => put({ ...rule, is: is as Sector }) }];
    case "move":
      return [
        "did it ",
        choice("Direction", field, rule.way, { fell: "fall", rose: "rise" }, (way) => put({ ...rule, way: way as "fell" })),
        " at least ",
        { kind: "number", label: "Price move", field: `${field} percent`, limit: "movePercent", value: rule.percent, after: "%", to: (percent) => put({ ...rule, percent: percent! }) },
        " in the ",
        { kind: "number", label: "Over", field: `${field} days`, limit: "moveDays", value: rule.days, after: DAYS, to: (days) => put({ ...rule, days: days! }) },
        " before",
      ];
    case "news":
      return ["was nothing about it found in the scanned news"];
    case "held":
      return [
        "does the workflow ",
        choice("In portfolio", field, rule.is ? "yes" : "no", { yes: "hold", no: "not hold" }, (is) => put({ ...rule, is: is === "yes" })),
        " ",
        choice("Which positions", field, rule.of ?? "any", HELD, (of) => put({ rule: "held", is: rule.is, ...(of !== "any" && { of: of as PositionKind }) })),
        " in it",
      ];
    case "volume":
      return ["do shares worth at least ", { kind: "number", label: "At least", field: `${field} millions`, limit: "millions", value: rule.millions, before: "$", after: " million", to: (millions) => put({ ...rule, millions: millions! }) }, " trade a day"];
    case "trend":
      return ["is the S&P 500 ", choice("Market trend", field, rule.is, { above: "above", below: "below" }, (is) => put({ ...rule, is: is as "above" })), " its 200-day average"];
    case "debt":
      return [
        "is its debt ",
        choice("Debt is", field, rule.is, { more: "more than", less: "less than" }, (is) => put({ ...rule, is: is as "more" })),
        " ",
        { kind: "number", label: "Times the cash", field: `${field} times`, limit: "debtTimes", value: rule.times, after: " times", to: (times) => put({ ...rule, times: times! }) },
        " its cash",
      ];
  }
}

const capital = ([first, ...rest]: Part[]): Part[] => [(first as string).replace(/^./, (c) => c.toUpperCase()), ...rest];

/** Which rule a box or a part of its question goes by. */
export const ruleChoice = (rule: Rule, offer: Offer | null, field: string, put: (rule: Rule) => Body): Choice => ({
  kind: "choice",
  label: "Rule",
  field,
  value: rule.rule,
  text: RULE_TITLES[rule.rule],
  options: RULES_OFFERED.map((r) => ({ value: r.rule, name: r.name, off: !hasRule(offer, r.rule) })),
  to: (next) => put(newRule(next as RuleType)),
});

/* Logic */

function logicSentence(box: LogicBox, offer: Offer | null): Part[] {
  if (box.do === "split") return [...capital(question(box.rule, offer, "values", (rule) => ({ ...box, rule }))), "?"];
  const days = (label: string): Num => ({ kind: "number", label, field: "days", limit: "logicDays", value: box.days, after: DAYS, to: (days) => ({ ...box, days: days! }) });
  switch (box.do) {
    case "wait":
      return ["Go on ", days("Wait for"), " later"];
    case "both":
      return ["Did both happen at the same company within ", days("Within"), "?"];
    case "once":
      return ["After a signal, leave out others at the same company for ", days("Once per company in")];
    case "top":
      return [
        "Keep the best ",
        { kind: "number", label: "Keep the best", field: "keep", limit: "keep", value: box.keep, after: "", to: (keep) => ({ ...box, keep: keep! }) },
        " of a day, by the ",
        { ...choice("By", "by", box.by, RANKINGS, (by) => ({ ...box, by: by as keyof typeof RANKINGS })), options: Object.entries(RANKINGS).map(([value, name]) => ({ value, name, off: !hasRanking(offer, value as keyof typeof RANKINGS) })) },
        " over ",
        days("Over"),
      ];
  }
}
const LOGIC_TITLES = { wait: "Wait before going on", both: "Two signals at one company", top: "Only the best signals", once: "One signal per company" };

/* Actions */

const ACTS = { buy: "Buy the stock", short: "Short the stock", close: "Close the position", notify: "Only notify me" };

const withTarget = ({ profitTarget: _, ...box }: TradeBox, target: number | null): TradeBox => ({ ...box, ...(target !== null && { profitTarget: target }) });

function actionSentence(box: ActionBox, several: boolean): Part[] {
  if (box.do === "notify") return ["Put the event on the list. Nothing is traded"];
  if (box.do === "close") return ["End ", choice("Closes", "of", box.of ?? "any", HELD, (of) => ({ kind: "action", do: "close", ...(of !== "any" && { of: of as PositionKind }) })), " in this stock at the next open"];
  const loss: Part[] = box.lossLimit === null ? [] : ["a loss of ", { kind: "number", label: "Loss limit", field: "lossLimit", limit: "lossLimit", value: box.lossLimit, after: "%", optional: true, to: (lossLimit) => ({ ...box, lossLimit }) }];
  const gain: Part[] = box.profitTarget === undefined ? [] : ["a gain of ", { kind: "number", label: "Profit target", field: "profitTarget", limit: "profitTarget", value: box.profitTarget, after: "%", optional: true, to: (target) => withTarget(box, target) }];
  return [
    "With ",
    { kind: "number", label: "Size", field: "size", limit: "size", value: box.size, after: "%", ...(several && { note: "All trades of a workflow have the same size" }), to: (size) => ({ ...box, size: size! }) },
    " of the portfolio, for ",
    { kind: "number", label: "Hold for", field: "days", limit: "days", value: box.days, after: DAYS, to: (days) => ({ ...box, days: days! }) },
    ...(loss.length + gain.length > 0 ? [", or until "] : []),
    ...loss,
    ...(loss.length > 0 && gain.length > 0 ? [" or "] : []),
    ...gain,
  ];
}

/* A whole box */

export function sentenceOf(box: Exclude<Body, { kind: "note" }>, { offer = null, several = false }: { offer?: Offer | null; /** More than one box trades. */ several?: boolean } = {}): Part[] {
  if (box.kind === "event") return eventSentence(box, offer);
  if (box.kind === "logic") return logicSentence(box, offer);
  if (box.kind === "action") return actionSentence(box, several);
  const { rules } = box;
  if (rules.length === 0) return ["It has no rule yet"];
  const all = rules.flatMap((rule, i): Part[] => [
    ...(i > 0 ? [", ", choice("Rules joined by", "join", box.join, { and: "and", or: "or" }, (join) => ({ ...box, join: join as "and" })), " "] : []),
    ...question(rule, offer, `values ${i}`, (next) => ({ ...box, rules: rules.with(i, next) })),
  ]);
  return [...capital(all), "?"];
}

/** Its heading. Where a box can become another one of its kind, this is where. */
export function titleOf(box: Exclude<Body, { kind: "note" }>, offer: Offer | null = null): string | Choice {
  if (box.kind === "event") return eventChoice(box, offer, "Event", titleOfEvent(box.event));
  if (box.kind === "action") {
    return choice("Action", "do", box.do, ACTS, (act) => (act === "close" || act === "notify" ? { kind: "action", do: act } : { size: 5, days: 20, lossLimit: null, ...box, do: act as "buy", kind: "action" }));
  }
  if (box.kind === "logic") return box.do === "split" ? ruleChoice(box.rule, offer, "rule", (rule) => ({ ...box, rule })) : LOGIC_TITLES[box.do];
  const { rules, join } = box;
  if (rules.length === 1) return ruleChoice(rules[0], offer, "rule 0", (rule) => ({ ...box, rules: [rule] }));
  return rules.length === 0 ? "No rule yet" : `${rules.length} rules, ${join === "and" ? "all needed" : "one is enough"}`;
}

/** What is off and could be said as well: what it is called, the box with it, and the field that can be typed in then. */
export function additions(box: Body): { name: string; body: Body; field: string }[] {
  if (box.kind === "event" && box.event === "insider" && box.least === undefined) return [{ name: "Add least amount", body: insider(box, "least", 100), field: "least" }];
  if (!isTrade(box)) return [];
  return [...(box.lossLimit === null ? [{ name: "Add loss limit", body: { ...box, lossLimit: 10 }, field: "lossLimit" }] : []), ...(box.profitTarget === undefined ? [{ name: "Add profit target", body: withTarget(box, 20), field: "profitTarget" }] : [])];
}

/** What one should know about a box, where there is something. */
export function hintOf(box: Body, { offer = null }: { offer?: Offer | null } = {}): string | null {
  if (box.kind === "event") {
    if (box.event === "upcoming") return "Worked out from earlier releases, can be days off";
    return box.event === "buyback" && hasEvent(offer, "buyback") ? "Often announced together with earnings" : null;
  }
  if (box.kind !== "action") return null;
  return box.do === "close" && box.of ? `A ${box.of === "bought" ? "shorted" : "bought"} one stays` : null;
}
