/**
 * Runs a flow over the events of a pack and counts what happens at every box. The trades are made by the rules of the
 * demo portfolio (account.ts): 100,000 of virtual money, at most 20 positions, costs, borrow fees and all.
 *
 * It goes from one open to the next, once. For each open it takes the events since the one before through the boxes,
 * trades at it, and closes the day. So whatever a box asks has been settled by then, and nothing later exists yet.
 *
 * - An event goes along every line. One that comes to a box by two ways is still one event there, at the earlier of the
 *   two moments, and one signal at an action. One that comes to two actions is a signal for each; if both would trade
 *   at the same open, the last one is taken, for a stock can have one view at a time, and the other is skipped.
 * - On its way an event has a moment, at first its own time. A box knows what was known at that moment and nothing
 *   later (known.ts), and an action trades at the next open after it. Two logic boxes move it forward: "wait" to just
 *   before the open so many trading days later, and "top signals" to just before the next open, for only then have all
 *   the signals of that day come in.
 * - "Both happen" lets the later of two signals through, never the earlier one: when that came, the other had not
 *   happened. Of two at the same moment the one later in the order of events is the later one.
 * - "Top signals" keeps, among equal values, the signal that came first. Without enough history for a value a signal
 *   comes last.
 * - Who comes first of signals at the very same moment is drawn by lot, the same way each time (Pack.lot). By the
 *   alphabet a portfolio with room for 20 would only ever hold companies that begin with A.
 * - A loss limit and a profit target are looked for in the closes from the entry on. They, the holding period and a
 *   "close" all end a position at an open. When several fall on the same one, a limit or target counts before the
 *   holding period, for it was reached at the close before, and both count before a "close".
 *
 * Results are averages of closed trades only. Trades still open are counted on their own.
 *
 * It can also count only a part of the time (Part). What a workflow did since it was turned on is counted from an empty
 * portfolio, and nothing that was known before that moment is an event in it. So it comes out the same whether somebody
 * looked every day or only once at the end. Its last day is the last one of which everything it asks for is known: an
 * event that turns up later could otherwise change days that were shown already.
 *
 * "Similar companies" are the others of the same sector and size group, as the group was before the trade, that could
 * have been traded then. A trade is compared with their average move over the same days, from the open it was opened at
 * to the open it was closed at, in the same direction. They pay no costs.
 */
import { RULES } from "../engine";
import { openAt } from "../market";
import { fullDate } from "../portfolio";
import { Account, type Ask, type Position, type StopCode } from "./account";
import { inOrder, withoutData } from "./flow";
import { checkRule, dateOf, tradingDaysIn, valueOf, valueText, type Check } from "./known";
import { MOST, TOO_CHEAP, TOO_THIN } from "./limits";
import { EVENTS, isTrade, type ActionBox, type Box, type EventType, type Flow, type Output, type Results, type Rule, type Seen } from "./model";
import { OFF, Tally, type Stops, type Why } from "./stops";
import { coveredOpens, closeOf, comparable, filingOf, happeningsAt, hasLeft, idOf, inTime, known, lastClose, leftWith, nextOpen, openOf, printedOpen, sharesSince, sizeOf, textOf, typicalOf, type Happening, type Pack } from "./pack";

/** An event as the page shows it. */
export type Event = { id: string; type: EventType; ticker: string; /** The UTC instant from which it was known. */ lockedAt: string; text: string; /** The filing. */ url?: string; /** Its time is not known. */ dayOnly?: true };

/** What is told of a trade. `profit` is after costs; `result` and `similar` are fractions. */
export type Trade = { opened: string; closed?: string; profit: number; result: number; similar: number | null };
/** The same with prices and shares, which never leave the server: run/answer.ts sends only a `Trade`. */
export type Priced = Trade & { shares: number; entry: number; last: number; invested: number; costs: number };

/** What an event did at an action. */
export type Entry<T = Trade> = {
  id: string;
  event: Event;
  company: string;
  box: string;
  act: ActionBox["do"];
  /** "waiting": its open is still to come. "done": a close or a notice. "unknown": there is no telling what came of it. */
  status: "closed" | "open" | "skipped" | "waiting" | "done" | "unknown";
  /** Why it closed or was skipped. */
  note: string;
  /** Only of trades that were made. */
  trade?: T;
};

export type BoxCount = {
  /** Events that came here; for an event box, how often it happened. */
  arrived: number;
  /** Conditions and logic: how many went on. */
  passed: number;
  /** Actions. Every event that arrived is one of these. `trades` are closed ones. */
  trades: number;
  open: number;
  /** Also at a condition or "split": how many it could not decide, for a figure is not known. They go nowhere. */
  unknown: number;
  skipped: number;
  /** Also at a "wait" or "top signals": what the last day leaves undecided. */
  waiting: number;
  done: number;
  /** For a "close", of the positions it closed. */
  results: Results;
  /** "Split": how many went each way. */
  went?: Record<Output, number>;
  /** "Both happen": of what came from each input, how many had one from the other near enough, before or after. */
  inputs?: { from: string; output?: Output; arrived: number; matched: number; /** Without one, but there was no data to find it in. */ unknown: number }[];
  /** "Top signals": on how many days there were too many. */
  crowded?: number;
};

export type Reason = { ok: boolean; /** Neither met nor failed. */ unknown?: true; text: string };
/** One event's way: for each box it came to, whether it went on, and why. */
export type Step<T = Trade> = { box: string; /** The moment at this box. */ at: number; passed: boolean; checks: Reason[]; output?: Output; entry?: Entry<T> };
export type Way<T = Trade> = { event: Event; company: string; steps: Step<T>[] };

export type Run<T = Trade> = {
  first: string;
  last: string;
  /** Boxes without real data, and those behind them, are not here: nothing was counted. */
  boxes: Record<string, BoxCount>;
  /** Oldest first. There can be hundreds of thousands, so these are only the newest; `listed` says of how many. */
  entries: Entry<T>[];
  listed: { trades: number; others: number };
  /** Of closed trades. */
  total: Results;
  /** Trades still open at the end. */
  open: number;
  /** Trades whose result cannot be known: a split is missing in the data, or their company left the market and nobody knows what remained. In no average. */
  unknown: number;
  /** How many of them ended because the company left. The portfolio has them at their last price. */
  left: number;
  skipped: number;
  /** Why buys and shorts were skipped, the most frequent reason first. */
  reasons: { note: string; count: number }[];
  /** Of the whole portfolio, as fractions. */
  portfolioReturn: number;
  maxDrawdown: number;
  /** The ways of the listed entries' events, and of the newest that reached no action, oldest first. */
  ways: Way<T>[];
  /** Only of a workflow that was turned on, once a day has closed since. */
  seen?: Seen;
  /** The same by today's data for an earlier day that was asked for. What was shown then should be equal to it. */
  then?: Seen;
  /** It is off and nothing is open any more, so nothing will change. */
  done?: true;
};

/**
 * Which part of the time is counted, by instants. `before`: only events up to then, and the days that had closed by
 * then. `after`: only events later than that, with a portfolio that starts empty. `until`: nothing is opened later than
 * that, and what is open ends by its own rules. `to`: only so many days.
 */
export type Part = { before?: number; after?: number; until?: number; to?: number };

/** Of how many days everything is known that a flow asks for. */
export function settledDays(flow: Flow, pack: Pack): number {
  const { days, periods, reportsThrough } = pack;
  const rules = flow.boxes.flatMap((b) => (b.kind === "condition" ? b.rules : b.kind === "logic" && b.do === "split" ? [b.rule] : []));
  const ends = [...flow.boxes.map((b) => (b.kind === "event" ? periods?.[b.event]?.through : undefined)), rules.some((r) => r.rule === "debt") ? reportsThrough : undefined];
  return Math.min(days.length, ...ends.flatMap((end) => (end === undefined ? [] : [days.filter((d) => d <= end).length])));
}

export type Most = typeof MOST;
export { MOST };
const ALL: Most = { trades: Infinity, others: Infinity, stopped: Infinity };

/** An event on its way: its moment at the box it has come to. */
type Token = { h: Happening; at: number };
const inTurn = (a: Token, b: Token) => a.at - b.at || inTime(a.h, b.h);

/** What the actions of a flow did at one open, and what they ask of the account. */
type Acted = { asks: (Ask & { outcome: Outcome })[]; outcomes: Outcome[] };

/** What an action did with one event. */
export type Outcome = { h: Happening; node: Node; status: Entry["status"]; note: string; /** Of a buy or short that was skipped: the one rule that stopped it. */ code?: StopCode; /** For a close, the position it ended. */ position?: Position };

type Node = {
  box: Box;
  inputs: { from: Node; output: Output | "all"; id: string; arrived: number; matched: number; unknown: number }[];
  /** The first and last open for which all that leaves this box is known: some events have data for a part of the time. */
  covered: [number, number];
  /** What leaves the box for the open being worked on. */
  out: Record<Output | "all", Token[]>;
  count: BoxCount;
  /** An event box: all its events, and how far they have been taken. */
  events: Happening[];
  next: number;
  /** A box with several inputs: the events that have come, and whether they went on. */
  seen: Map<Happening, boolean>;
  /** "Wait": by open. */
  later: Map<number, Token[]>;
  /** "No repeats": the open for which one last went on, by company. */
  last: Map<number, number>;
  /** "Both happen": what came along each line, by company, oldest first. */
  sides: Map<number, { t: Token; day: number; matched: boolean }[]>[];
};

const NOTHING: Token[] = [];
const noCount = (): BoxCount => ({ arrived: 0, passed: 0, trades: 0, open: 0, unknown: 0, skipped: 0, waiting: 0, done: 0, results: { trades: 0, result: null, against: null } });
const LATER = "The prices end before this is decided";
const average = (values: number[]) => (values.length > 0 ? values.reduce((sum, v) => sum + v, 0) / values.length : null);
export const newest = <T>(list: T[], n: number) => (list.length > n ? list.slice(list.length - n) : list);

/** With several boxes before it, only where all of them are covered. What waits comes so much later. */
function coveredBy(box: Box, inputs: Node["inputs"], pack: Pack): Node["covered"] {
  if (box.kind === "event") return coveredOpens(pack, box.event);
  const later = box.kind === "logic" && box.do === "wait" ? box.days : 0;
  const before = box.kind === "logic" && box.do === "both" ? box.days : 0;
  return [Math.max(-Infinity, ...inputs.map((i) => i.from.covered[0])) + later + before, Math.min(Infinity, ...inputs.map((i) => i.from.covered[1])) + later];
}

const within = (events: Happening[], { after, before }: Part) => (after === undefined && before === undefined ? events : events.filter(({ at }) => at > (after ?? -Infinity) && at <= (before ?? Infinity)));

function nodesOf(flow: Flow, pack: Pack, part: Part): Node[] {
  const nodes = new Map<string, Node>();
  const uncounted = withoutData(flow, pack.offer);
  for (const box of inOrder(flow)) {
    if (box.kind === "note" || uncounted.has(box.id)) continue;
    const inputs = flow.lines.filter((l) => l.to === box.id).map((l) => ({ from: nodes.get(l.from)!, output: l.output ?? ("all" as const), id: l.from, arrived: 0, matched: 0, unknown: 0 }));
    nodes.set(box.id, { box, inputs, covered: coveredBy(box, inputs, pack), out: { all: [], yes: [], no: [] }, count: noCount(), events: box.kind === "event" ? within(happeningsAt(pack, box), part) : [], next: 0, seen: new Map(), later: new Map(), last: new Map(), sides: inputs.map(() => new Map()) });
  }
  return [...nodes.values()];
}

/** Everything that happened in one go through all days. */
type Walk = {
  nodes: Node[];
  account: Account;
  /** What the actions did: every trade, and every close of one; of the rest only the newest. */
  made: Outcome[];
  others: Outcome[];
  otherCount: number;
  reasons: Map<string, number>;
  /** Every event that reached an action. */
  acted: Set<Happening>;
  /** The first open that counted, and how many days there were up to the last. */
  from: number;
  end: number;
  /** How many events came to an action for an open that has been, and for the one after the last day. */
  signals: number;
  coming: number;
  /** Of the events asked for. */
  steps: Map<Happening, (Step<Priced> & { outcome?: Outcome })[]>;
};

/**
 * One flow on its way through the days, with an account that others may use as well (together.ts). For every day, in
 * this order: `ask` says what it wants to trade at the open, the account trades, and `book` notes what became of it.
 * `wanted`: the events whose way is to be written down with every reason. `by`: its number in the account. `tally`: is
 * told what becomes of every signal (stops.ts), for whoever asks why there was no trade.
 */
export function follower(flow: Flow, pack: Pack, account: Account, wanted: Set<Happening>, others: number, part: Part, by = 0, tally?: Tally) {
  const { days, opens, sessions = days } = pack;
  const { after, before, until = Infinity } = part;
  const nodes = nodesOf(flow, pack, part);
  const end = Math.min(part.to ?? days.length, before === undefined ? days.length : lastClose(pack, before) + 1);
  const from = after === undefined ? 0 : Math.min(end, nextOpen(pack, after));
  // What was public by then waits for its open, also when a session was running.
  const lastOpen = before === undefined ? end : Math.max(end, nextOpen(pack, before));
  const opensAt = (day: number) => opens[day] ?? (sessions[day] ? openAt(sessions[day]) : Infinity);
  const result: Walk = { nodes, account, made: [], others: [], otherCount: 0, reasons: new Map(), acted: new Set(), from, end, signals: 0, coming: 0, steps: new Map([...wanted].map((h) => [h, []])) };

  /** Counts an event at a box, and writes it down if it is one of the wanted. */
  const note = ({ box, count }: Node, t: Token, passed: boolean, why: () => Reason[], output?: Output) => {
    count.arrived++;
    if (passed) count.passed++;
    if (output) (count.went ??= { yes: 0, no: 0 })[output]++;
    if (wanted.has(t.h)) result.steps.get(t.h)!.push({ box: box.id, at: t.at, passed, checks: why(), ...(output && { output }) });
  };

  /** The ways out of the boxes that lead on. */
  const led = new Set(nodes.flatMap((n) => n.inputs.map((i) => `${i.id} ${i.output}`)));
  const stopAt = (box: Box, t: Token, day: number, why: Why, text: string) => tally?.stop(t.h, day, why, box, () => text);
  /** A condition that did not let it through: the first rule that stopped it, or with "or" all of them. */
  const stopBy = (box: Box, t: Token, day: number, rules: Rule[], checks: Check[], join: "and" | "or", output?: Output) => {
    if (!tally) return;
    const failed = checks.flatMap((check, i) => (check.ok ? [] : [{ check, rule: rules[i] }]));
    const undecided = failed.filter(({ check }) => check.unknown);
    // As it is counted: what could still have let it through decides nothing with "or", and with "and" one that failed does.
    const those = join === "or" ? (undecided.length > 0 ? undecided : failed) : failed.filter((f) => undecided.length === failed.length || !f.check.unknown).slice(0, 1);
    const words = (of: (c: Check) => string) => () => those.map(({ check }) => of(check)).join(". ");
    const missing = those.length > 0 && those.every(({ check }) => check.unknown || check.noData);
    tally.stop(t.h, day, missing ? "data" : "rule", box, words((c) => c.say()), { rules: those.map((f) => f.rule), ...(those.some((f) => f.check.plain) && { plain: words((c) => (c.plain ?? c.say)()) }), ...(output && { output }) });
  };

  /** Takes what has come to a box since the last open through it. */
  const pass = (node: Node, day: number, reached: { node: Node; t: Token }[]) => {
    const { box, inputs, out, count } = node;
    out.all = out.yes = out.no = NOTHING;

    if (box.kind === "event") {
      const { events } = node;
      const from = node.next;
      while (node.next < events.length && events[node.next].day <= day) node.next++;
      out.all = events.slice(from, node.next).map((h) => ({ h, at: h.at }));
      for (const t of out.all) {
        note(node, t, true, () => []);
        tally?.signal(t.h);
      }
      return;
    }
    if (box.kind === "logic" && box.do === "both") return both(node, box.days, day);

    let came = inputs.length === 1 ? inputs[0].from.out[inputs[0].output] : NOTHING;
    if (inputs.length > 1) {
      came = [];
      for (const t of inputs.flatMap(({ from, output }) => from.out[output]).sort(inTurn)) {
        if (node.seen.has(t.h)) continue;
        node.seen.set(t.h, true);
        came.push(t);
      }
    }
    if (came.length === 0 && node.later.size === 0) return;

    if (box.kind === "action") {
      for (const t of came) {
        // Once it is off only a close of a position it has can still do something.
        if (t.at > until) {
          const kind = box.do === "close" ? kindOf(account.held(t.h.company, by)) : null;
          if (kind === null || (box.do === "close" && box.of && box.of !== kind)) {
            stopAt(box, t, day, "off", OFF);
            continue;
          }
        }
        note(node, t, true, () => []);
        result.acted.add(t.h);
        reached.push({ node, t });
      }
      return;
    }

    if (box.kind === "condition") {
      out.all = came.filter((t) => {
        const holds = kindOf(account.held(t.h.company, by));
        const checks = box.rules.map((r) => checkRule(r, t.h, t.at, pack, holds));
        const ok = checks.length > 0 && (box.join === "and" ? checks.every((c) => c.ok) : checks.some((c) => c.ok));
        // Rules that are decided can settle it alone: a failed one with "and", a passed one with "or".
        if (!ok && checks.some((c) => c.unknown) && (box.join === "or" || checks.every((c) => c.ok || c.unknown))) count.unknown++;
        note(node, t, ok, () => checks.map(inWords));
        if (!ok) stopBy(box, t, day, box.rules, checks, box.join);
        return ok;
      });
      return;
    }
    if (box.kind !== "logic") return;

    switch (box.do) {
      case "split":
        [out.yes, out.no] = [[], []];
        for (const t of came) {
          const check = checkRule(box.rule, t.h, t.at, pack, kindOf(account.held(t.h.company, by)));
          if (check.unknown) {
            count.unknown++;
            note(node, t, false, () => [inWords(check)]);
            stopBy(box, t, day, [box.rule], [check], "and");
            continue;
          }
          const output = check.ok ? "yes" : "no";
          note(node, t, true, () => [inWords(check)], output);
          if (tally && !led.has(`${box.id} ${output}`)) stopBy(box, t, day, [box.rule], [{ ...check, ok: false }], "and", output === "yes" ? "no" : "yes");
          out[output].push(t);
        }
        return;

      case "wait": {
        const then = day + box.days;
        if (then < end && came.length > 0) node.later.set(then, came.map((t) => ({ h: t.h, at: opens[then] - 1 })).sort(inTurn));
        for (const t of came) {
          if (then >= end) {
            count.waiting++;
            tally?.wait(t.h);
          }
          note(node, t, then < end, () => [then < end ? { ok: true, text: `Waited ${tradingDaysIn(box.days)}, until the open on ${fullDate(days[then])}` } : { ok: false, text: LATER }]);
        }
        out.all = node.later.get(day) ?? NOTHING;
        node.later.delete(day);
        return;
      }

      case "once":
        out.all = came.filter((t) => {
          const since = day - (node.last.get(t.h.company) ?? -Infinity);
          const ok = since >= box.days;
          if (ok) node.last.set(t.h.company, day);
          const before = () => (since === 0 ? "One at this company already went on for that open" : `One at this company went on ${tradingDaysIn(since)} before`);
          note(node, t, ok, () => [{ ok, text: ok ? `None at this company went on in the ${tradingDaysIn(box.days)} before` : before() }]);
          if (!ok) tally?.stop(t.h, day, "once", box, before);
          return ok;
        });
        return;

      case "top": {
        if (day >= end) {
          count.waiting += came.length;
          for (const t of came) {
            note(node, t, false, () => [{ ok: false, text: LATER }]);
            tally?.wait(t.h);
          }
          return;
        }
        const moment = opens[day] - 1;
        const many = came.length > box.keep;
        count.crowded = (count.crowded ?? 0) + (many ? 1 : 0);
        const ranked = came.map((t) => ({ t, value: valueOf(box.by, box.days, t.h.company, pack, moment) }));
        const rank = (value: number) => (Number.isNaN(value) ? -Infinity : value);
        // The order they came in decides among equals.
        ranked.sort((a, b) => rank(b.value) - rank(a.value) || 0);
        ranked.forEach(({ t, value }, i) => {
          const ok = i < box.keep;
          const place = (measured = true) => `Number ${i + 1} of ${came.length.toLocaleString("en-US")} for that open${Number.isNaN(value) ? ", with too little history to rank it" : measured ? `, with ${valueText(box.by, value)}` : ""}. ${box.keep === 1 ? "Only the best goes on" : `The best ${box.keep} go on`}`;
          note(node, t, ok, () => [{ ok, text: many ? place() : `${came.length === 1 ? "The only one" : `One of ${came.length}`} for that open, and up to ${box.keep} go on` }]);
          if (!ok) tally?.stop(t.h, day, "top", box, place, { plain: () => place(false) });
        });
        out.all = ranked.slice(0, box.keep).map(({ t }) => ({ h: t.h, at: moment })).sort(inTurn);
      }
    }
  };

  /** Whether there is data from the other input for all of these opens. */
  const known = ({ inputs }: Node, side: number, from: number, to: number) => {
    const covered = inputs[1 - side]?.from.covered;
    return !covered || (from >= covered[0] && to <= covered[1]);
  };
  /** One that will not find any more: without data that does not mean there was none. */
  const alone = (node: Node, side: number, within: number, { day, matched }: { day: number; matched: boolean }) => {
    if (!matched && !known(node, side, day - within, day + within)) node.inputs[side].unknown++;
  };

  /** "Both happen": the later of two signals at one company goes on. */
  const both = (node: Node, within: number, day: number) => {
    const came = node.inputs.flatMap(({ from, output }, side) => from.out[output].map((t) => ({ t, side }))).sort((a, b) => inTurn(a.t, b.t));
    const on: Token[] = [];
    for (const { t, side } of came) {
      const { company } = t.h;
      const [mine, before] = [side, 1 - side].map((s) => {
        const list = node.sides[s]?.get(company) ?? [];
        // What is too long ago will not match anything any more.
        while (list.length > 0 && day - list[0].day > within) alone(node, s, within, list.shift()!);
        node.sides[s]?.set(company, list);
        return list;
      });
      const other = before.at(-1)?.t;
      for (const b of before) {
        if (!b.matched) node.inputs[1 - side].matched++;
        b.matched = true;
      }
      mine.push({ t, day, matched: !!other });
      node.inputs[side].arrived++;
      if (other) node.inputs[side].matched++;

      const why = () => {
        const here = other && (other.h === t.h ? "It came from both inputs" : `The other input had one here on ${dateOf(other.at)}: ${lower(textOf(pack, other.h)).replace(/\.$/, "")}`);
        return [{ ok: !!other, text: here ?? `The other input had nothing at this company in the ${tradingDaysIn(within)} before${after !== undefined && day - within < from ? ", counted from when it was turned on" : known(node, side, day - within, day) ? "" : ", but there is no data for all of them"}` }];
      };
      const had = node.seen.get(t.h);
      if (!other && !had) tally?.stop(t.h, day, "both", node.box, () => why()[0].text);
      if (had) continue;
      if (had === undefined) note(node, t, !!other, why);
      else if (other) {
        // It had come from one input before and stopped; now that it has come from both, it goes on from here.
        node.count.passed++;
        if (wanted.has(t.h)) Object.assign(result.steps.get(t.h)!.find((s) => s.box === node.box.id)!, { at: t.at, passed: true, checks: why() });
      }
      node.seen.set(t.h, !!other);
      if (other) on.push(t);
    }
    node.out.all = on;
  };

  /** What the actions do with the events that reached them for one open. */
  const act = (day: number, reached: { node: Node; t: Token }[]): Acted => {
    // Stable: at one moment and for one event in the order of the boxes.
    reached.sort((a, b) => inTurn(a.t, b.t));
    const asks: Acted["asks"] = [];
    const outcomes = reached.map(({ node, t }): Outcome => {
      const box = node.box as Box & ActionBox;
      const outcome: Outcome = { h: t.h, node, status: "skipped", note: "" };
      if (isTrade(box)) {
        if (opensAt(day) > until) Object.assign(outcome, { code: "off", note: OFF });
        else if (day >= end) outcome.status = "waiting";
        else if (day === 0) Object.assign(outcome, { code: "first-day", note: "It came before the first day" });
        else asks.push({ company: t.h.company, at: t.at, box, event: t.h, by, outcome });
      } else if (box.do === "notify") outcome.status = "done";
      else {
        const held = account.held(t.h.company, by);
        const kind = kindOf(held);
        if (!held) outcome.note = "It was not in the portfolio";
        else if (box.of && box.of !== kind) outcome.note = `Its position was ${kind}, and this box only closes ${box.of} ones`;
        else if (day < end) outcome.note = account.end(t.h.company, day, `Closed after a later event: ${lower(EVENTS[t.h.type].short)}`) ?? "";
        if (!outcome.note) outcome.position = held;
      }
      return outcome;
    });
    return { asks, outcomes };
  };

  /** What became of it once the account has traded. */
  const book = (day: number, { asks, outcomes }: Acted) => {
    result[day < end ? "signals" : "coming"] += new Set(outcomes.map((o) => o.h)).size;
    for (const { outcome, skipped, code, position } of asks) Object.assign(outcome, { position, note: skipped ?? "", ...(code && { code }) });
    for (const o of outcomes) {
      if (wanted.has(o.h)) result.steps.get(o.h)!.find((s) => s.box === o.node.box.id)!.outcome = o;
      if (tally) tell(o, day);
      if (o.position) result.made.push(o);
      else {
        result.otherCount++;
        result.others.push(o);
        o.node.count[o.status as "skipped" | "waiting" | "done"]++;
        if (o.status === "skipped" && isTrade(o.node.box)) result.reasons.set(o.note, (result.reasons.get(o.note) ?? 0) + 1);
      }
    }
    if (result.others.length > 2 * others) result.others = newest(result.others, others);
  };

  const tell = ({ h, node, status, note, code, position }: Outcome, day: number) => {
    const box = node.box as Box & ActionBox;
    if (status === "waiting") tally!.wait(h);
    else if (!isTrade(box)) tally!.stop(h, day, box.do === "close" ? "close" : "notice", box, () => (box.do === "notify" ? "It was put on the list. This box trades nothing" : position ? "It closed the position in this stock. This box opens none" : `${note}. This box only closes positions`));
    else if (position) tally!.trade(h, day, box);
    else {
      const holder = code === "held" ? account.ownerOf(h.company) : undefined;
      tally!.stop(h, day, code!, box, () => note, holder !== undefined && holder !== by ? { holder } : {});
    }
  };

  const ask = (day: number) => {
    const reached: { node: Node; t: Token }[] = [];
    for (const node of nodes) {
      pass(node, day, reached);
      const { box, out } = node;
      if (tally && box.kind !== "action" && !(box.kind === "logic" && box.do === "split") && !led.has(`${box.id} all`)) for (const t of out.all) stopAt(box, t, day, "end", "Nothing that can be counted comes after this box");
    }
    return act(day, reached);
  };
  /** After the last day: what "both happen" still waited for will not come any more. */
  const finish = () => {
    for (const node of nodes) {
      const { box, sides } = node;
      if (box.kind === "logic" && box.do === "both") sides.forEach((lists, s) => lists.forEach((list) => list.forEach((t) => alone(node, s, box.days, t))));
    }
  };
  return { result, lastOpen, ask, book, finish };
}

/** Whether a workflow that was on until then does nothing at the open after the last day that is counted. */
export const offBy = ({ days, opens, sessions = days }: Pack, until: number | undefined, end: number) => until !== undefined && (opens[end] ?? (sessions[end] ? openAt(sessions[end]) : Infinity)) > until;

/** One open after the other, with an account of its own. */
function* walk(flow: Flow, pack: Pack, wanted: Set<Happening>, others: number, part: Part, tally?: Tally): Generator<void, Walk> {
  // Boxes with different sizes cannot run together; the list of what is missing says so.
  const sizes = new Set(flow.boxes.filter(isTrade).map((b) => b.size));
  const account = new Account(pack, sizes.size === 1 ? [...sizes][0] / 100 : 0, part.after !== undefined);
  const { result, lastOpen, ask, book, finish } = follower(flow, pack, account, wanted, others, part, 0, tally);
  const { from, end } = result;
  for (let day = from; day <= lastOpen; day++) {
    const acted = ask(day);
    if (day > 0 && day < end) account.trade(day, acted.asks);
    book(day, acted);
    if (day < end) account.settle(day);
    yield;
  }
  finish();
  return result;
}

/** The same count once more, for whoever asks what became of every signal. */
export function* stopsOf(flow: Flow, pack: Pack, part: Part = {}): Generator<void, Stops> {
  const tally = new Tally(flow, part.until);
  const { end } = yield* walk(flow, pack, new Set(), 0, part, tally);
  return tally.end(offBy(pack, part.until, end));
}

/** The run, and for whoever wants more of it than the page: its positions, and the moves of the companies similar to one of them. */
export type Counted = { run: Run<Priced>; positions: Position[]; movesOf: (p: Position) => number[] };

/**
 * Does it all, one open after the other, and stops at each: whoever drives it can do something else in between, or
 * leave it at that.
 */
export function* counting(flow: Flow, pack: Pack, most = MOST, part: Part = {}): Generator<void, Counted> {
  const { days } = pack;
  const followed = part.after !== undefined;
  const { nodes, account, made, others, otherCount, reasons, acted, from, end, signals, coming } = yield* walk(flow, pack, new Set(), most.others, part);
  const { positions } = account;

  const movesOf = moves(pack, end - 1);
  const similarMove = similarTo(movesOf);
  const against = new Map<Position, number | null>();
  for (const p of positions) {
    if (p.closed === null || p.lost) continue;
    against.set(p, similarMove(p));
    if (against.size % 100 === 0) yield;
  }
  const resultsOf = (positions: Position[]): Results => {
    const closed = positions.filter((p) => p.closed !== null && !p.lost);
    const compared = closed.flatMap((p) => (against.get(p) === null ? [] : [p.profit / p.invested - against.get(p)!]));
    return { trades: closed.length, result: average(closed.map((p) => p.profit / p.invested)), against: average(compared), through: days[end - 1] };
  };

  // Only now is it known what became of the positions.
  const settle = (o: Outcome) => {
    const { closed, lost, note } = o.position!;
    if (isTrade(o.node.box)) Object.assign(o, { status: lost ? "unknown" : closed === null ? "open" : "closed", note });
    else if (lost) Object.assign(o, { status: "skipped", note });
    else o.status = closed === null ? "waiting" : "done";
  };
  const ended = new Map<Node, Position[]>(nodes.map((n) => [n, []]));
  for (const o of made) {
    settle(o);
    o.node.count[o.status === "closed" ? "trades" : o.status]++;
    ended.get(o.node)!.push(o.position!);
  }
  const boxes: Run["boxes"] = {};
  for (const node of nodes) {
    const { box, count, inputs } = node;
    boxes[box.id] = count;
    if (box.kind === "action") count.results = resultsOf(ended.get(node)!);
    if (box.kind !== "logic") continue;
    if (box.do === "both") count.inputs = inputs.map(({ id, output, arrived, matched, unknown }) => ({ from: id, ...(output !== "all" && { output }), arrived, matched, unknown }));
    if (box.do === "split") count.went ??= { yes: 0, no: 0 };
    if (box.do === "top") count.crowded ??= 0;
  }

  /* What is shown of it: the newest, with their ways */

  const listed = new Set([...newest(made, most.trades), ...newest(others, most.others)].map((o) => o.h));
  const starting = nodes.flatMap((n) => {
    const found: Happening[] = [];
    for (let i = n.events.length - 1; i >= 0 && found.length < most.stopped; i--) if (!acted.has(n.events[i])) found.push(n.events[i]);
    return found;
  });
  const chosen = new Set([...listed, ...newest([...new Set(starting)].sort(inTime), most.stopped)]);
  yield;
  const { steps } = yield* walk(flow, pack, chosen, 0, part);

  const eventOf = (h: Happening): Event => {
    const { url, dayOnly } = filingOf(pack, h) ?? {};
    return { id: idOf(pack, h), type: h.type, ticker: pack.tickers[h.company], lockedAt: new Date(h.at).toISOString(), text: textOf(pack, h), ...(url && { url }), ...(dayOnly && { dayOnly }) };
  };
  const entryOf = (o: Outcome, event: Event): Entry<Priced> => {
    const { node, position: p } = o;
    if (p) settle(o);
    const box = node.box as Box & ActionBox;
    const entry: Entry<Priced> = { id: `${event.id}:${box.id}`, event, company: pack.names[o.h.company], box: box.id, act: box.do, status: o.status, note: o.note };
    if (!p || p.lost || o.status === "waiting") return entry;
    // In the shares it was opened with, where those are what was counted.
    const one = followed ? sharesSince(pack, p.company, p.opened) : 1;
    return {
      ...entry,
      trade: { shares: p.bought / one, opened: days[p.opened], entry: p.entry * one, ...(p.closed !== null && { closed: days[p.closed] }), last: p.last * one, invested: p.invested, costs: p.costs + p.fees, profit: p.profit, result: p.profit / p.invested, similar: similarMove(p) },
    };
  };
  const inOrderOfTime = [...chosen].sort(inTime);
  const ways = inOrderOfTime.map((h): Way<Priced> => {
    const event = eventOf(h);
    return { event, company: pack.names[h.company], steps: steps.get(h)!.map(({ outcome, ...step }) => (outcome ? { ...step, entry: entryOf(outcome, event) } : step)) };
  });

  const total = resultsOf(positions);
  const open = positions.filter((p) => p.closed === null).length;
  const seen: Seen | undefined =
    followed && end > from
      ? {
          ...{ through: days[end - 1], signals, coming, closed: total.trades, open, result: total.result, against: total.against },
          trades: newest(positions, MOST.trades).map((p) => [pack.tickers[p.company], days[p.opened], p.closed === null ? null : days[p.closed], p.lost ? null : p.profit / p.invested]),
        }
      : undefined;
  const run: Run<Priced> = {
    first: days[followed ? Math.min(from, days.length - 1) : 0],
    last: days[Math.max(0, end - 1)],
    boxes,
    entries: ways.flatMap(({ steps }, i) => (listed.has(inOrderOfTime[i]) ? steps.flatMap((s) => s.entry ?? []) : [])),
    listed: { trades: made.length, others: otherCount },
    total,
    open,
    unknown: positions.filter((p) => p.lost).length,
    left: positions.filter((p) => p.lost && hasLeft(pack, p.company, p.closed!)).length,
    skipped: nodes.reduce((sum, n) => sum + n.count.skipped, 0),
    reasons: [...reasons].map(([note, count]) => ({ note, count })).sort((a, b) => b.count - a.count),
    portfolioReturn: account.value / RULES.startCash - 1,
    maxDrawdown: account.maxDrawdown,
    ways,
    ...(seen && { seen }),
    // There was an open after it was turned off, so nothing can be on its way any more either.
    ...(part.until !== undefined && end > 0 && pack.opens[end - 1] > part.until && open === 0 && { done: true as const }),
  };
  return { run, positions, movesOf };
}

/** All of it at once, with every entry and every way. The positions are for whoever wants to check the counts. */
export function evaluate(flow: Flow, pack: Pack, most = ALL, part: Part = {}): Counted {
  const work = counting(flow, pack, most, part);
  for (;;) {
    const { done, value } = work.next();
    if (done) return value;
  }
}

/* The middle one, for "after events like this" (../after) */

/**
 * The middle one of many closed trades, after costs and against the middle one of its similar companies. Not against
 * their average, which the results of a workflow go by: a few companies rise by a multiple, so most are behind the
 * average of their group on any day, whatever happened to them. The trades and the similar companies are the same.
 */
export type Middle = {
  /** Trades with similar companies to compare them with. */
  cases: number;
  middle: number;
  /** Half of them ended between these. */
  low: number;
  high: number;
  /** What buying and selling cost on average, as a fraction. It is taken off above. */
  costs: number;
  /** Null when chance could have done it, or the costs alone: ahead is ahead after costs, behind is behind also without them. */
  clear: "ahead" | "behind" | null;
};

/** The value at this share of a list in order, between two of them where it falls between. */
function quantile(ordered: ArrayLike<number>, share: number) {
  const place = (ordered.length - 1) * share;
  const [low, high] = [ordered[Math.floor(place)], ordered[Math.ceil(place)]];
  return low + (high - low) * (place % 1);
}
const inSize = (values: number[]) => Float64Array.from(values).sort();

const WEEK = 7;
/** A Monday, for weeks that begin on one. */
const MONDAY = Date.parse("2024-01-01");
export const weekOf = (day: string) => Math.floor((Date.parse(day) - MONDAY) / (WEEK * 86_400_000));

/** One closed trade: the week it was opened in, its result less that of the middle similar company, and for how many days it was meant. */
export type Compared = { week: number; difference: number; costs: number; held: number };

/** Null while it is open, when nobody knows what came of it, and without similar companies. */
export function comparedOf(p: Position, movesOf: Counted["movesOf"], days: string[]): Compared | null {
  if (p.closed === null || p.lost) return null;
  const all = movesOf(p);
  return all.length === 0 ? null : { week: weekOf(days[p.opened]), difference: p.profit / p.invested - p.side * quantile(inSize(all), 0.5), costs: (p.costs + p.fees) / p.invested, held: p.box.days };
}

export function* middleOf({ positions, movesOf }: Pick<Counted, "positions" | "movesOf">, { days }: Pack): Generator<void, Middle | null> {
  const compared: Compared[] = [];
  for (const [i, p] of positions.entries()) {
    if (i % 100 === 99) yield;
    const one = comparedOf(p, movesOf, days);
    if (one) compared.push(one);
  }
  if (compared.length === 0) return null;
  const differences = inSize(compared.map((c) => c.difference));
  const enough = weeksOf(compared) >= FEWEST_WEEKS;
  const clear = !enough ? null : byChance(compared)[0] > 0 ? "ahead" : byChance(compared.map((c) => ({ ...c, difference: c.difference + c.costs })))[1] < 0 ? "behind" : null;
  return { cases: compared.length, middle: quantile(differences, 0.5), low: quantile(differences, 0.25), high: quantile(differences, 0.75), costs: average(compared.map((c) => c.costs))!, clear };
}

/** How often the weeks are drawn, and the share of the draws that has to agree. */
const DRAWS = 2_000;
const SURE = 0.99;
/** Trades from fewer different weeks than this are never clear: there is too little to draw from. */
const FEWEST_WEEKS = 10;
const weeksOf = (cases: Compared[]) => new Set(cases.map((c) => c.week)).size;

/**
 * Between which two values the middle one would lie if other weeks had come. Companies announce in the same weeks and
 * then move together, so whole weeks are drawn again and never single trades; and as a trade held for 60 days shares
 * most of its days with one opened a week later, as many weeks in a row as a trade is held. The seed is fixed: the same
 * data always gives the same answer.
 */
const byChance = (cases: Compared[]) => surely(cases, [cases], ([middle]) => middle);

/**
 * How far the middle one of some trades is ahead of the middle one of others, by the same weeks for both: null when
 * chance could have done it. The costs are taken off both, so they need no second look.
 */
export function aheadOf(some: Compared[], others: Compared[]): number | null {
  if (weeksOf(some) < FEWEST_WEEKS || weeksOf(others) < FEWEST_WEEKS) return null;
  const [low, high] = surely([...some, ...others], [some, others], ([a, b]) => a - b);
  const middle = (all: Compared[]) => quantile(inSize(all.map((c) => c.difference)), 0.5);
  return low > 0 || high < 0 ? middle(some) - middle(others) : null;
}

/** Between which two values what follows from the middle ones of these groups would lie. A draw that leaves one of them without a trade says nothing. */
function surely(cases: Compared[], groups: Compared[][], of: (middles: number[]) => number): [number, number] {
  const all = inSize(draws(cases, groups, of, heldFor(cases)));
  return [quantile(all, (1 - SURE) / 2), quantile(all, (1 + SURE) / 2)];
}

/** In weeks, the longest of them. */
const heldFor = (cases: Compared[]) => Math.ceil(cases.reduce((most, c) => Math.max(most, c.held), 0) / 5);
/** The first week of these cases, and how many there are up to the last. */
function spanOf(cases: Compared[]) {
  let [first, last] = [Infinity, -Infinity];
  for (const { week } of cases) [first, last] = [Math.min(first, week), Math.max(last, week)];
  return { first, weeks: last - first + 1 };
}

/** What follows from the middle ones of these groups, once for each draw of whole weeks, so many in a row. */
export function draws(cases: Compared[], groups: Compared[][], of: (middles: number[]) => number, inARow: number): number[] {
  const { first, weeks } = spanOf(cases);
  const middleOne = groups.map((group) => finder(group, first, weeks));
  const random = seeded(1);
  const results: number[] = [];
  const drawn = new Uint16Array(weeks);
  for (let draw = 0; draw < DRAWS; draw++) {
    drawn.fill(0);
    for (let n = 0; n < weeks; n += inARow) {
      const from = Math.floor(random() * weeks);
      for (let w = 0; w < Math.min(inARow, weeks - n); w++) drawn[(from + w) % weeks]++;
    }
    const middles = middleOne.flatMap((find) => find(drawn) ?? []);
    if (middles.length === groups.length) results.push(of(middles));
  }
  return results;
}

/** Cases between two places at which it is known how many of each week come before. */
const STRETCH = 256;
/**
 * Finds the middle one of a group when every week is there as often as it was drawn: the first at which half of them
 * are reached, or null when none was drawn. Only a stretch is gone through one by one, for there can be 400,000 cases.
 */
function finder(group: Compared[], first: number, weeks: number): (drawn: Uint16Array) => number | null {
  const ordered = [...group].sort((a, b) => a.difference - b.difference);
  const differences = Float64Array.from(ordered, (c) => c.difference);
  const week = Uint16Array.from(ordered, (c) => c.week - first);
  const stretches = Math.ceil(ordered.length / STRETCH);
  /** By place, a row of all weeks: how many cases came before. */
  const before = new Uint32Array((stretches + 1) * weeks);
  const sofar = new Uint32Array(weeks);
  for (let i = 0; i <= ordered.length; i++) {
    if (i % STRETCH === 0) before.set(sofar, (i / STRETCH) * weeks);
    if (i < ordered.length) sofar[week[i]]++;
  }
  before.set(sofar, stretches * weeks);
  return (drawn) => {
    const upTo = (place: number) => {
      let sum = 0;
      for (let w = 0; w < weeks; w++) sum += before[place * weeks + w] * drawn[w];
      return sum;
    };
    const half = upTo(stretches) / 2;
    if (half === 0) return null;
    let [low, high] = [0, stretches];
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      if (upTo(middle) < half) low = middle;
      else high = middle;
    }
    let left = half - upTo(low);
    for (let i = low * STRETCH; ; i++) {
      left -= drawn[week[i]];
      if (left <= 0) return differences[i];
    }
  };
}

/* Many cases that nobody had to choose from, for "The numbers" (../numbers) */

/** The interval of one test: 95 of 100. */
const CERTAIN = 0.95;
/**
 * The middle one of many cases, after costs, and whether it is ahead or behind when so many of these are looked at
 * together: then chance alone calls one of all of them clear in about 5 of 100 looks (Bonferroni).
 *
 * `byChance` is not enough here. The same stocks are in such a group week after week, so whatever moves them lasts, and
 * with a hundred weeks its draws lie too close together: of invented cases without any effect it called 4 to 6 in 100
 * clear where 0.6 was meant. So here:
 * - twice as many weeks in a row are drawn as a case is held;
 * - what the ends of such a stretch still cut off of the overlap is put back (`cut`);
 * - the range is the spread of the draws times Student's t for as many stretches as there are, and not the draws' own
 *   ends: with nine stretches nobody knows the spread well.
 */
export function clearOf(cases: Compared[], tests: number): Pick<Middle, "cases" | "middle" | "costs" | "clear"> {
  const middle = quantile(inSize(cases.map((c) => c.difference)), 0.5);
  const costs = average(cases.map((c) => c.costs))!;
  const range = (all: Compared[]): [number, number] => {
    const held = heldFor(all);
    const inARow = 2 * held;
    const stretches = spanOf(all).weeks / inARow;
    if (weeksOf(all) < FEWEST_WEEKS || stretches < 2) return [-Infinity, Infinity];
    const shared = Array.from({ length: held - 1 }, (_, i) => 1 - (i + 1) / held);
    const cut = held / (1 + 2 * shared.reduce((sum, s, i) => sum + s * (1 - (i + 1) / inARow), 0));
    const drawn = draws(all, [all], ([m]) => m, inARow);
    const mean = average(drawn)!;
    const spread = Math.sqrt(average(drawn.map((d) => (d - mean) ** 2))! * cut);
    const wide = spread * studentsT(1 - (1 - CERTAIN) / tests / 2, stretches - 1);
    const at = quantile(inSize(all.map((c) => c.difference)), 0.5);
    return [at - wide, at + wide];
  };
  const clear = range(cases)[0] > 0 ? "ahead" : range(cases.map((c) => ({ ...c, difference: c.difference + c.costs })))[1] < 0 ? "behind" : null;
  return { cases: cases.length, middle, costs, clear };
}

/** How many spreads from the middle this share of Student's t lies below, for a share above a half. */
export function studentsT(share: number, freedom: number): number {
  // With t = sqrt(freedom) * tan(a) the density is cos(a) ** (freedom - 1), over angles from -90 to 90 degrees.
  const steps = 4_000;
  const width = Math.PI / 2 / steps;
  const parts = Array.from({ length: steps }, (_, i) => Math.cos((i + 0.5) * width) ** (freedom - 1));
  const half = parts.reduce((sum, p) => sum + p, 0);
  let left = (2 * share - 1) * half;
  const i = parts.findIndex((p) => (left -= p) <= 0);
  return Math.sqrt(freedom) * Math.tan((i + 1 + left / parts[i]) * width);
}

/** Numbers from 0 to 1 that look like chance and are the same every time (mulberry32). */
function seeded(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const inWords = ({ ok, unknown, say }: Check): Reason => ({ ok, ...(unknown && { unknown }), text: say() });
const kindOf = (p: Position | undefined) => (p ? (p.side === 1 ? "bought" : "shorted") : null);
const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

/** What a trade is compared with: the average of those moves in its own direction, or null when there is no such company. */
export const similarTo = (movesOf: (p: Position) => number[]) => (p: Position): number | null => {
  const all = movesOf(p);
  return all.length > 0 ? p.side * average(all)! : null;
};

/** How far each of the companies like the one of a trade moved over the days of the trade, up or down. */
export function moves(pack: Pack, last: number) {
  const bySector = new Map<string, number[]>();
  pack.sectors.forEach((sector, company) => {
    if (sector === "Unknown" || company === pack.benchmark) return;
    const of = bySector.get(sector);
    if (of) of.push(company);
    else bySector.set(sector, [company]);
  });
  /** Those of one sector that could have been traded at an open, by size. */
  const groups = new Map<string, number[]>();
  const groupOf = (sector: string, size: string, day: number) => {
    const key = `${sector} ${size} ${day}`;
    let group = groups.get(key);
    if (!group) {
      group = (bySector.get(sector) ?? []).filter((c) => sizeOf(pack, c, day - 1) === size && typicalOf(pack, c, day - 1) >= TOO_THIN && known(openOf(pack, c, day)) && printedOpen(pack, c, day) >= TOO_CHEAP);
      groups.set(key, group);
    }
    return group;
  };
  /** What a group did over the same days, kept while trades of one open are asked about: of every tenth of all stocks there are hundreds. */
  let kept = { opened: -1, moved: new Map<string, { of: number[]; all: number[] }>() };
  const movedOf = (sector: string, size: string, opened: number, closed: number | null) => {
    if (kept.opened !== opened) kept = { opened, moved: new Map() };
    const key = `${sector} ${size} ${closed}`;
    let moved = kept.moved.get(key);
    if (moved) return moved;
    kept.moved.set(key, (moved = { of: [], all: [] }));
    for (const other of groupOf(sector, size, opened)) {
      const left = hasLeft(pack, other, closed ?? last);
      const to = left ? leftWith(pack, other) : closed === null ? closeOf(pack, other, last) : openOf(pack, other, closed);
      if (to === null || !(left || known(to)) || !comparable(pack, other, opened, closed ?? last)) continue;
      moved.of.push(other);
      moved.all.push(to / openOf(pack, other, opened) - 1);
    }
    return moved;
  };
  return ({ company, opened, closed }: Position): number[] => {
    const { of, all } = movedOf(pack.sectors[company], sizeOf(pack, company, opened - 1)!, opened, closed);
    return all.filter((_, i) => of[i] !== company);
  };
}
