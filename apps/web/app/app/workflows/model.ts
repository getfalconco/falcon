/**
 * A workflow as it is saved: one JSON object. This file is its description. Whoever writes one, a person's clicks today
 * or a program later, only has to follow the types here; `readWorkflow` checks it and says what is wrong.
 *
 * The smallest useful one:
 *
 *   {
 *     "schema": 5, "id": "a1", "name": "Late filings", "on": false, "version": 1, "ran": null,
 *     "flow": {
 *       "boxes": [
 *         { "id": "e1", "kind": "event", "event": "late" },
 *         { "id": "c1", "kind": "condition", "join": "and", "rules": [{ "rule": "size", "is": "small" }] },
 *         { "id": "a1", "kind": "action", "do": "short", "size": 5, "days": 20, "lossLimit": null }
 *       ],
 *       "lines": [{ "from": "e1", "to": "c1" }, { "from": "c1", "to": "a1" }]
 *     },
 *     "history": [], "tested": []
 *   }
 *
 * A box without a place (`at`) gets one when the workflow is opened. A line that leaves a "split" also says which way:
 * { "from": "s1", "to": "a1", "output": "yes" }.
 *
 * Format 2 added the logic boxes, notes, `output`, `profitTarget`, and more events and rules. It took nothing away, so
 * files of format 1 are read as they are. Format 3 added `through` to results, `of` to "held" and "close", and the sectors
 * of real companies. Files of formats 1 and 2 are read as they are too, and their results are known by the missing
 * `through`: they came from invented prices. Format 4 added `least`, `role` and `planned` to "insider". Format 5 added
 * `followed`: when a version was on, and what was last shown of that time. Whoever writes a workflow leaves it out.
 */
import type { Size } from "../engine";

export const SCHEMA = 5;

export const EVENTS = {
  // Not offered any more, see `eventsOffered`. Saved workflows can still have it.
  metric: { name: "Metric stopped being reported", short: "Metric dropped" },
  contract: { name: "Major contract ended", short: "Contract ended" },
  impairment: { name: "Impairment", short: "Impairment" },
  late: { name: "Late filing", short: "Late filing" },
  officer: { name: "Officer or director change", short: "Officer change" },
  insider: { name: "Insider bought or sold", short: "Insider trade" },
  earnings: { name: "Earnings released", short: "Earnings" },
  debt: { name: "Debt accelerated", short: "Debt accelerated" },
  restate: { name: "Past financials unreliable", short: "Unreliable past" },
  delist: { name: "Delisting or listing change", short: "Listing change" },
  offering: { name: "New shares or notes offered", short: "Offering" },
  buyback: { name: "Buyback announced", short: "Buyback" },
  upcoming: { name: "Earnings in X days", short: "Earnings ahead" },
  jump: { name: "Price moved X% in a day", short: "Price move" },
  volume: { name: "Unusual volume", short: "Unusual volume" },
  month: { name: "First trading day of the month", short: "Month start" },
} as const;
export type EventType = keyof typeof EVENTS;

export const SECTORS = ["Communication Services", "Consumer Discretionary", "Consumer Staples", "Energy", "Financials", "Health Care", "Industrials", "Information Technology", "Materials", "Real Estate", "Utilities"] as const;
/** Of the invented companies this page began with. Workflows from then may still name them. */
export const OLD_SECTORS = ["Biotechnology", "Homebuilding", "Retail", "Semiconductors", "Software", "Transportation"] as const;
export type Sector = (typeof SECTORS)[number] | (typeof OLD_SECTORS)[number];

/** By the dollars usually traded a day (limits.ts), not by market value: that is only known for today. */
export const SIZES: Record<Size, string> = { small: "under $25 million", mid: "$25 million or more" };

/** What a box may count: for each event ("event:late"), rule ("rule:size") and ranking ("ranking:move") whether there is real data. */
export type Offer = {
  boxes: Record<string, "real" | "coarse" | "missing">;
  sectors: readonly string[];
  /** Whether "officer" events tell who it was. */
  details: boolean;
};

/** Where every number has to stay. Size is a share of the portfolio's value in percent, days are trading days. */
export const LIMITS = {
  size: { min: 0.5, max: 5, whole: false },
  days: { min: 1, max: 120, whole: true },
  lossLimit: { min: 1, max: 50, whole: false },
  profitTarget: { min: 1, max: 200, whole: false },
  movePercent: { min: 0, max: 90, whole: false },
  moveDays: { min: 1, max: 120, whole: true },
  millions: { min: 0.01, max: 1000, whole: false },
  debtTimes: { min: 0, max: 100, whole: false },
  aheadDays: { min: 1, max: 30, whole: true },
  /** Dollars, in thousands. */
  thousands: { min: 1, max: 1_000_000, whole: false },
  jumpPercent: { min: 4, max: 50, whole: false },
  volumeTimes: { min: 1.5, max: 20, whole: false },
  /** Of every logic box that has days. */
  logicDays: { min: 1, max: 120, whole: true },
  keep: { min: 1, max: 20, whole: true },
} as const;
export type Limit = keyof typeof LIMITS;

export type Rule =
  /** By the dollars usually traded a day: "small" under 25 million, "mid" from there on. */
  | { rule: "size"; is: Size }
  | { rule: "sector"; is: Sector }
  /**
   * The price moved at least so many percent this way over the trading days before the event. After a "wait" this rule
   * and all others go by what is known then.
   */
  | { rule: "move"; way: "fell" | "rose"; percent: number; days: number }
  /** Nothing about it was found in the scanned news by the time of the event. */
  | { rule: "news" }
  /** Whether the workflow holds a position in it, of any kind or, with `of`, of this one. */
  | { rule: "held"; is: boolean; of?: PositionKind }
  /** At least so many million dollars of its shares traded a day, on average over the last 20 trading days. */
  | { rule: "volume"; millions: number }
  /** The last close of the S&P 500 against the average of its last 200. */
  | { rule: "trend"; is: "above" | "below" }
  /** The debt in its last report against so many times the cash in it. */
  | { rule: "debt"; is: "more" | "less"; times: number };
export type RuleType = Rule["rule"];
export type PositionKind = "bought" | "shorted";

/** Whoever has several has the first of them: a chief executive who is a director as well is a "CEO". */
export const ROLES = ["CEO", "CFO", "Officer", "Director", "10% owner"] as const;
export type Role = (typeof ROLES)[number];
/** What an "insider" box can ask for. "officer" is any of them, the CEO and CFO included. */
export const INSIDERS = { CEO: "the CEO", CFO: "the CFO", officer: "any officer", director: "a director, no officer", owner: "a 10% owner, neither" } as const;
export type Insider = keyof typeof INSIDERS;

export type EventBox = {
  kind: "event";
  event: EventType;
  /** Only for "insider". Left out: both. */
  side?: "bought" | "sold";
  /** Only for "insider": trades of at least so many thousand dollars. Left out: of any amount. */
  least?: number;
  /** Only for "insider". Left out: anyone. */
  role?: Insider;
  /** Only for "insider": false leaves out trades planned long before (rule 10b5-1). Left out: they count. */
  planned?: false;
  /** Only for "officer". Left out: both. */
  who?: "CEO" | "CFO";
  /** For "upcoming", which needs it: how many trading days ahead the expected date is. */
  days?: number;
  /** For "jump", which needs it: how far the close was from the one before, in percent. */
  percent?: number;
  /** Only for "jump". Left out: either way. */
  way?: "fell" | "rose";
  /** For "volume", which needs it: how many times the average of the 20 trading days before. */
  times?: number;
};
export type ConditionBox = { kind: "condition"; /** How its rules are joined. */ join: "and" | "or"; rules: Rule[] };
export type LogicBox = { kind: "logic" } & (
  | /** Goes on just before the open so many trading days later than it would have traded. */ { do: "wait"; days: number }
  /** Takes exactly two lines. The later of two signals at one company, at most so many trading days apart, goes on. */
  | { do: "both"; days: number }
  /** Lines that leave it have an `output`. */
  | { do: "split"; rule: Rule }
  /** Of the signals for the same open only the best `keep` go on. `days`: over how many the value is taken. */
  | { do: "top"; keep: number; by: Ranking; days: number }
  /** After a signal at a company goes on, others there stop for so many trading days. */
  | { do: "once"; days: number }
);
export const RANKINGS = { move: "largest price move", fell: "largest fall", rose: "largest rise", volume: "most dollars traded" } as const;
export type Ranking = keyof typeof RANKINGS;
/**
 * All with virtual money. `lossLimit` and `profitTarget` in percent of the entry price; null, or for the target left
 * out, is none. The target is a gain of the position: a short reaches it when the price has fallen that much.
 */
export type TradeBox = { kind: "action"; do: "buy" | "short"; size: number; days: number; lossLimit: number | null; profitTarget?: number };
/** Ends the position it finds, of any kind or, with `of`, only one of this kind. */
export type CloseBox = { kind: "action"; do: "close"; of?: PositionKind };
export type ActionBox = TradeBox | CloseBox | { kind: "action"; do: "notify" };

export type Spot = { x: number; y: number };
/** Words for the reader. No lines, and no effect on anything. */
export type NoteBox = { kind: "note"; text: string };
export type Body = EventBox | ConditionBox | LogicBox | ActionBox | NoteBox;
export type Box = Body & { id: string; at?: Spot };
export type Kind = Body["kind"];
export type Output = "yes" | "no";
export type Line = { from: string; to: string; /** Only and always on lines that leave a "split". */ output?: Output };
export type Flow = { boxes: Box[]; lines: Line[] };

/** What came out of the trades that are closed: `result` and `against` are averages per trade, as fractions, or null without trades. `through`: the last day of the prices they come from. Without it those were invented. */
export type Results = { trades: number; result: number | null; against: number | null; through?: string };

/** A trade as it was shown: the stock, the days it was opened and closed, and its result so far, null when not known. */
export type SeenTrade = [ticker: string, opened: string, closed: string | null, result: number | null];
/** What a workflow had done since it was turned on, up to the close of `through`. */
export type Seen = {
  through: string;
  /** Events that came to an action for an open up to that day, and those that wait for the next one. */
  signals: number;
  coming: number;
  /** Closed trades and those still open. `result` and `against` are averages of the closed ones. */
  closed: number;
  open: number;
  result: number | null;
  against: number | null;
  /** The newest trades, oldest first. */
  trades: SeenTrade[];
};
/** The data for days that had been shown was changed later. */
export type Correction = {
  /** When it was noticed, and up to which day it had been shown. */
  at: string;
  through: string;
  was: Omit<Seen, "through" | "coming" | "trades">;
  is: Omit<Seen, "through" | "coming" | "trades">;
  /** The trades that are different, as they were shown and as they are now. Null: not there. */
  trades: [was: SeenTrade | null, is: SeenTrade | null][];
  /** Older trades than those that are kept one by one changed as well. */
  older?: true;
};
/** A time a version was on. Only what became known after `since` counts, and nothing is opened after `until`. */
export type Period = {
  since: string;
  until?: string;
  /** Its last trade has ended, so newer days change nothing. */
  done?: true;
  seen?: Seen;
  corrected?: Correction[];
};

export type Workflow = {
  schema: typeof SCHEMA;
  id: string;
  name: string;
  on: boolean;
  version: number;
  /** The results this version had when it was turned on, or null while it never was. Once it was on it stays as it is: a change makes the next version. */
  ran: Results | null;
  flow: Flow;
  /** The times this version was on, oldest first. While it is on the last one has no `until`. */
  followed?: Period[];
  /** Earlier versions that have been on, oldest first, with the results they had. */
  history: { version: number; flow: Flow; results: Results; until: string; followed?: Period[] }[];
  /** One mark for every different flow whose results the user has seen. Their number is what the page counts. */
  tested: string[];
};

export const newWorkflow = (id: string, name = "New workflow", flow: Flow = { boxes: [], lines: [] }): Workflow => ({ schema: SCHEMA, id, name, on: false, version: 1, ran: null, flow, history: [], tested: [] });

export const NAME_LENGTH = 80;
export const NOTE_LENGTH = 500;

export const isTrade = <T extends Body>(box: T): box is T & TradeBox => box.kind === "action" && (box.do === "buy" || box.do === "short");

export type Reading = { workflow: Workflow } | { problem: string; newer?: boolean };

type Fields = Record<string, unknown>;

class Wrong extends Error {}
const wrong = (what: string): never => {
  throw new Wrong(what);
};
const object = (value: unknown, what: string): Fields => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Fields) : wrong(`${what} is not an object`));
const list = (value: unknown, what: string): unknown[] => (Array.isArray(value) ? value : wrong(`${what} is not a list`));
const text = (value: unknown, what: string): string => (typeof value === "string" && value !== "" ? value : wrong(`${what} is missing`));
const flag = (value: unknown, what: string): boolean => (typeof value === "boolean" ? value : wrong(`${what} is not yes or no`));
const finite = (value: unknown, what: string): number => (typeof value === "number" && Number.isFinite(value) ? value : wrong(`${what} is not a number`));
const oneOf = <T extends string>(value: unknown, options: readonly T[], what: string): T => (options.includes(value as T) ? (value as T) : wrong(`${what} is not one of ${options.join(", ")}`));
const within = (value: unknown, limit: Limit, what: string): number => {
  const { min, max, whole } = LIMITS[limit];
  const n = finite(value, what);
  if (n < min || n > max) wrong(`${what} is not between ${min} and ${max}`);
  return whole && !Number.isInteger(n) ? wrong(`${what} is not a whole number`) : n;
};

const readKind = (of: unknown, what: string): { of?: PositionKind } => (of === undefined ? {} : { of: oneOf<PositionKind>(of, ["bought", "shorted"], `${what}: the kind of position`) });

function readRule(value: unknown, what: string): Rule {
  const r = object(value, what);
  switch (r.rule) {
    case "size":
      return { rule: "size", is: oneOf(r.is, ["small", "mid"], `${what}: the size`) };
    case "sector":
      return { rule: "sector", is: oneOf<Sector>(r.is, [...SECTORS, ...OLD_SECTORS], `${what}: the sector`) };
    case "move":
      return { rule: "move", way: oneOf(r.way, ["fell", "rose"], `${what}: the direction`), percent: within(r.percent, "movePercent", `${what}: the percentage`), days: within(r.days, "moveDays", `${what}: the number of days`) };
    case "news":
      return { rule: "news" };
    case "held":
      return { rule: "held", is: flag(r.is, `${what}: in portfolio`), ...readKind(r.of, what) };
    case "volume":
      return { rule: "volume", millions: within(r.millions, "millions", `${what}: the volume`) };
    case "trend":
      return { rule: "trend", is: oneOf(r.is, ["above", "below"], `${what}: the trend`) };
    case "debt":
      return { rule: "debt", is: oneOf(r.is, ["more", "less"], `${what}: the comparison`), times: within(r.times, "debtTimes", `${what}: the multiple`) };
    default:
      return wrong(`${what} is of an unknown type`);
  }
}

function readBody(b: Fields, what: string): Body {
  if (b.kind === "event") {
    const event = oneOf(b.event, Object.keys(EVENTS) as EventType[], `${what}: the event`);
    return {
      kind: "event",
      event,
      ...(event === "insider" && b.side !== undefined && { side: oneOf(b.side, ["bought", "sold"] as const, `${what}: the side`) }),
      ...(event === "insider" && b.least !== undefined && { least: within(b.least, "thousands", `${what}: the amount`) }),
      ...(event === "insider" && b.role !== undefined && { role: oneOf(b.role, Object.keys(INSIDERS) as Insider[], `${what}: the insider`) }),
      ...(event === "insider" && b.planned !== undefined && { planned: b.planned === false ? (false as const) : wrong(`${what}: planned trades can only be left out`) }),
      ...(event === "officer" && b.who !== undefined && { who: oneOf(b.who, ["CEO", "CFO"] as const, `${what}: the officer`) }),
      ...(event === "upcoming" && { days: within(b.days, "aheadDays", `${what}: the number of days`) }),
      ...(event === "jump" && { percent: within(b.percent, "jumpPercent", `${what}: the percentage`) }),
      ...(event === "jump" && b.way !== undefined && { way: oneOf(b.way, ["fell", "rose"] as const, `${what}: the direction`) }),
      ...(event === "volume" && { times: within(b.times, "volumeTimes", `${what}: the multiple`) }),
    };
  }
  if (b.kind === "note") return { kind: "note", text: typeof b.text === "string" ? b.text.slice(0, NOTE_LENGTH) : wrong(`${what}: the text is missing`) };
  if (b.kind === "logic") {
    const act = oneOf(b.do, ["wait", "both", "split", "top", "once"], `${what}: the logic`);
    if (act === "split") return { kind: "logic", do: act, rule: readRule(b.rule, `${what}: the rule`) };
    const days = within(b.days, "logicDays", `${what}: the number of days`);
    if (act !== "top") return { kind: "logic", do: act, days };
    return { kind: "logic", do: act, keep: within(b.keep, "keep", `${what}: how many it keeps`), by: oneOf(b.by, Object.keys(RANKINGS) as Ranking[], `${what}: the value`), days };
  }
  if (b.kind === "condition") return { kind: "condition", join: oneOf(b.join, ["and", "or"], `${what}: the join`), rules: list(b.rules, `${what}: the rules`).map((r, i) => readRule(r, `${what}, rule ${i + 1}`)) };
  if (b.kind !== "action") return wrong(`${what} is of an unknown kind`);
  const act = oneOf(b.do, ["buy", "short", "close", "notify"], `${what}: the action`);
  if (act === "close") return { kind: "action", do: act, ...readKind(b.of, what) };
  if (act === "notify") return { kind: "action", do: act };
  return {
    kind: "action",
    do: act,
    size: within(b.size, "size", `${what}: the size`),
    days: within(b.days, "days", `${what}: the horizon`),
    lossLimit: b.lossLimit === null || b.lossLimit === undefined ? null : within(b.lossLimit, "lossLimit", `${what}: the loss limit`),
    ...(b.profitTarget !== null && b.profitTarget !== undefined && { profitTarget: within(b.profitTarget, "profitTarget", `${what}: the profit target`) }),
  };
}

/** `connects` is flow.ts's check of a line, handed in so that the types here depend on nothing. */
function readFlow(value: unknown, connects: Connects, what: string): Flow {
  const f = object(value, what);
  const boxes = list(f.boxes, `${what}: the list of boxes`).map((value, i): Box => {
    const b = object(value, `Box ${i + 1}`);
    const id = text(b.id, `The id of box ${i + 1}`);
    const at = b.at === undefined ? undefined : object(b.at, `The place of box ${i + 1}`);
    return { id, ...(at && { at: { x: finite(at.x, `The place of box ${i + 1}`), y: finite(at.y, `The place of box ${i + 1}`) } }), ...readBody(b, `Box ${i + 1}`) };
  });
  if (new Set(boxes.map((b) => b.id)).size < boxes.length) wrong("Two boxes have the same id");
  // One line after the other, so that each is checked against those before it.
  const flow: Flow = { boxes, lines: [] };
  list(f.lines, `${what}: the list of lines`).forEach((value, i) => {
    const l = object(value, `Line ${i + 1}`);
    const line: Line = { from: text(l.from, `The start of line ${i + 1}`), to: text(l.to, `The end of line ${i + 1}`) };
    const start = boxes.find((b) => b.id === line.from);
    if (start?.kind === "logic" && start.do === "split") line.output = oneOf<Output>(l.output, ["yes", "no"], `Line ${i + 1}: the output`);
    const problem = connects(flow, line.from, line.to);
    if (problem) wrong(`Line ${i + 1}: ${problem}`);
    flow.lines.push(line);
  });
  return flow;
}

export type Connects = (flow: Flow, from: string, to: string) => string | null;

const count = (value: unknown, what: string) => (Number.isInteger(value) && (value as number) >= 0 ? (value as number) : wrong(`${what} is not a whole number`));
const orNull = (value: unknown, what: string) => (value === null ? null : finite(value, what));

function readResults(value: unknown, what: string): Results {
  const r = object(value, what);
  return {
    trades: count(r.trades, `${what}: the trades`),
    result: orNull(r.result, `${what}: the average`),
    against: orNull(r.against, `${what}: the comparison`),
    ...(r.through !== undefined && { through: text(r.through, `${what}: the last day`) }),
  };
}

export const isDay = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d\d-\d\d$/.test(value);
const day = (value: unknown, what: string) => (isDay(value) ? value : wrong(`${what} is not a day`));
export const isMoment = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(value) && !Number.isNaN(Date.parse(value));
const moment = (value: unknown, what: string) => (isMoment(value) ? value : wrong(`${what} is not a moment`));

function readSums(value: unknown, what: string) {
  const s = object(value, what);
  return { signals: count(s.signals, `${what}: the signals`), closed: count(s.closed, `${what}: the closed trades`), open: count(s.open, `${what}: the open trades`), result: orNull(s.result, `${what}: the average`), against: orNull(s.against, `${what}: the comparison`) };
}
function readTrade(value: unknown, what: string): SeenTrade {
  const [ticker, opened, closed, result] = list(value, `${what}: a trade`);
  return [text(ticker, `${what}: a stock`), day(opened, `${what}: the start of a trade`), closed === null ? null : day(closed, `${what}: the end of a trade`), orNull(result, `${what}: a result`)];
}
function readPeriod(value: unknown, what: string): Period {
  const p = object(value, what);
  const seen = p.seen === undefined ? undefined : object(p.seen, `${what}: what was shown`);
  const since = moment(p.since, `${what}: its start`);
  const until = p.until === undefined ? undefined : moment(p.until, `${what}: its end`);
  if (until !== undefined && Date.parse(until) < Date.parse(since)) wrong(`${what} ends before it starts`);
  return {
    since,
    ...(until !== undefined && { until }),
    ...(p.done !== undefined && until !== undefined && flag(p.done, `${what}: whether it is over`) && { done: true as const }),
    ...(seen && {
      seen: {
        through: day(seen.through, `${what}: the last day`),
        ...readSums(seen, what),
        coming: count(seen.coming, `${what}: the signals for the next open`),
        trades: list(seen.trades, `${what}: the trades`).map((t) => readTrade(t, what)),
      },
    }),
    ...(p.corrected !== undefined && {
      corrected: list(p.corrected, `${what}: the corrections`).map((value) => {
        const c = object(value, `${what}: a correction`);
        const trades = list(c.trades, `${what}: the changed trades`).map((pair): Correction["trades"][number] => {
          const [was, is] = list(pair, `${what}: a changed trade`).map((t) => (t === null ? null : readTrade(t, what)));
          return [was ?? null, is ?? null];
        });
        return { at: moment(c.at, `${what}: the time of a correction`), through: day(c.through, `${what}: the day of a correction`), was: readSums(c.was, what), is: readSums(c.is, what), trades, ...(c.older !== undefined && flag(c.older, `${what}: whether older trades changed`) && { older: true as const }) };
      }),
    }),
  };
}
/** Only the last one may still run. */
function readFollowed(value: unknown, what: string): { followed?: Period[] } {
  if (value === undefined) return {};
  const followed = list(value, what).map((p, i) => readPeriod(p, `${what}, entry ${i + 1}`));
  if (followed.slice(0, -1).some((p) => p.until === undefined)) wrong(`${what}: an earlier one has no end`);
  return { followed };
}

/** The same check for a single time on, or null when it is not one. Never throws. */
export function readPeriodOnly(value: unknown): Period | null {
  try {
    return readPeriod(value, "The time");
  } catch (e) {
    if (e instanceof Wrong) return null;
    throw e;
  }
}

/** Checks boxes and lines that come without a workflow around them, by the same rules. Never throws. */
export function readFlowOnly(value: unknown, connects: Connects): { flow: Flow } | { problem: string } {
  try {
    return { flow: readFlow(value, connects, "The flow") };
  } catch (e) {
    if (e instanceof Wrong) return { problem: e.message };
    throw e;
  }
}

/** Checks a saved workflow and rebuilds it from the known fields only. Never throws. */
export function readWorkflow(raw: string, connects: Connects): Reading {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return { problem: "It is not complete JSON" };
  }
  try {
    const w = object(value, "The workflow");
    if (typeof w.schema === "number" && w.schema > SCHEMA) return { problem: "It was saved by a newer version of Falcon", newer: true };
    if (!Number.isInteger(w.schema) || (w.schema as number) < 1) wrong("The format number is unknown");
    const workflow: Workflow = {
      schema: SCHEMA,
      id: text(w.id, "The id"),
      name: text(w.name, "The name").slice(0, NAME_LENGTH),
      on: flag(w.on, "The switch"),
      version: count(w.version, "The version"),
      ran: w.ran === null ? null : readResults(w.ran, "The results"),
      flow: readFlow(w.flow, connects, "The flow"),
      ...readFollowed(w.followed, "The times it was on"),
      history: list(w.history, "The history").map((value, i) => {
        const what = `Entry ${i + 1} of the history`;
        const h = object(value, what);
        const until = text(h.until, `${what}: the date`);
        if (Number.isNaN(Date.parse(until))) wrong(`${what}: the date is not one`);
        return {
          version: count(h.version, `${what}: the version`),
          flow: readFlow(h.flow, connects, `${what}: the flow`),
          results: readResults(h.results, `${what}: the results`),
          until,
          ...readFollowed(h.followed, `${what}: the times it was on`),
        };
      }),
      tested: [...new Set(list(w.tested, "The list of tested versions").map((t) => text(t, "A tested version")))],
    };
    return { workflow };
  } catch (e) {
    if (e instanceof Wrong) return { problem: e.message };
    throw e;
  }
}
