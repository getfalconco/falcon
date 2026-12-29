/**
 * What all workflows of one user did together: one portfolio of 100,000 of virtual money, from the moment the first of
 * them was turned on. Like a single one (follow.ts) it is counted anew whenever somebody looks, from the times the
 * database keeps, so nothing has to run in between and looking more often changes nothing.
 *
 * There are no rules here. Every time a version of a workflow was on is followed through the days as on the Workflows
 * page (`follower` in evidence.ts), and all of them trade in one account (account.ts), which says who gets a stock that
 * several want. A trade that somebody decided on by hand is one more of them: it asks once, at the first open after the
 * decision, by the same rules for the money, the places and the costs.
 *
 * - Turned off: that time opens nothing after its last moment, and what it has open runs to its planned end.
 * - Changed or turned on again: that is another time. The trades of the one before stay with it, and neither closes or
 *   counts as its own what the other opened.
 * - Deleted: its times are still in the database, and so are its trades here.
 */
import { Account, type Ask, type Position, type StopCode } from "./account";
import { follower, newest, offBy, settledDays, type Outcome } from "./evidence";
import { MOST } from "./limits";
import { isTrade, type Box, type Flow, type Seen } from "./model";
import { Tally, type Stops } from "./stops";
import { closeOf, coveredOpens, known, nextOpen, type Happening, type Pack } from "./pack";

/**
 * A flow and when it was on. They come in the order they were turned on in, and that is their order at a stock.
 * `hand`: a trade by hand in this company. Its flow is only the one box, `since` the moment it was decided and `until`
 * the one it was decided to end it early.
 */
export type On = { flow: Flow; since: string; until?: string; hand?: { company: number } };

/** What a trade by hand has in the place of an event. */
export type ByHand = { type: "hand"; company: number; at: number };
/** What became of an event that asked for a trade. `time`: the place of its time in the list. */
export type Placed = { time: number; event: Happening | ByHand; position: Position };
export type Skipped = { time: number; event: Happening | ByHand; short: boolean; /** The open it was for. */ day: number; note: string; code: StopCode; /** The time that had the stock, when it was another one. */ holder?: number };
export type Coming = { time: number; event: Happening | ByHand; short: boolean };

export type Together = {
  /** The first open that counted, and how many days there were up to the last. Equal when there was none yet. */
  from: number;
  end: number;
  /** The value at the close of every day from the one before the first on. */
  values: number[];
  /** The value is `cash` + `longs` - `shorts`. */
  cash: number;
  longs: number;
  shorts: number;
  maxDrawdown: number;
  /** In the order they were opened. */
  placed: Placed[];
  /** The newest, oldest first, and how many there were. */
  skipped: Skipped[];
  skippedCount: number;
  /** Of the trades by hand all of them, however old. */
  refused: Skipped[];
  /** What waits for the open after the last day. */
  coming: Coming[];
  /** What is shown, to compare the next look with, and the same for the day that was asked for. */
  seen?: Seen;
  then?: Seen;
};

const SKIPPED = 100;

type Became = Omit<Outcome, "h" | "node"> & { h: Happening | ByHand; node: { box: Box } };
type Acts = { asks: (Ask & { outcome: Became })[]; outcomes: Became[] };

/** What `follower` is for a flow. */
function byHand({ flow, since, until }: On, company: number, pack: Pack, account: Account, end: number, by: number) {
  const box = flow.boxes.find(isTrade)!;
  const event: ByHand = { type: "hand", company, at: Date.parse(since) };
  const from = nextOpen(pack, event.at);
  const last = until === undefined ? Infinity : nextOpen(pack, Date.parse(until));
  return {
    ask(day: number): Acts {
      if (day === last && account.held(company, by)) account.end(company, day, "You closed it early");
      if (day !== from) return { asks: [], outcomes: [] };
      const outcome: Became = { h: event, node: { box }, status: "skipped", note: "" };
      if (last <= from) Object.assign(outcome, { code: "off", note: "You closed it before it was opened" });
      else if (day >= end) outcome.status = "waiting";
      else if (day === 0) Object.assign(outcome, { code: "first-day", note: "It came before the first day" });
      else return { asks: [{ company, at: event.at, box, event, by, hand: true, outcome }], outcomes: [outcome] };
      return { asks: [], outcomes: [outcome] };
    },
    book(_: number, { asks }: Acts) {
      for (const { outcome, skipped, code, position } of asks) Object.assign(outcome, { position, note: skipped ?? "", code });
    },
  };
}

/** The last open at which something of a time can still happen, as far as its boxes say it. */
function endsBy({ flow, until }: On, pack: Pack): number {
  if (until === undefined) return Infinity;
  // Without a "close" only the prices matter once it is off.
  const closes = flow.boxes.some((b) => b.kind === "action" && b.do === "close");
  return nextOpen(pack, Date.parse(until)) + (closes ? Math.max(0, ...flow.boxes.filter(isTrade).map((b) => b.days)) : 0);
}

/** Of how many days everything is known that any of them still asks for. */
export function daysOfAll(times: On[], pack: Pack): number {
  return Math.min(pack.days.length, ...times.map((t) => ({ settled: settledDays(t.flow, pack), needed: endsBy(t, pack) })).flatMap(({ settled, needed }) => (needed <= settled ? [] : [settled])));
}

/** For the emails (lib/emails): from the open `from` on, what reached "Only notify me" and all that was skipped. */
export type Heard = { from: number; notices: { time: number; event: Happening; day: number }[]; skipped: Skipped[] };

/**
 * Stops at each day, like `counting`. `shown`: the day up to which it was shown last. `stops`: gets what became of every
 * signal, by the place of its time. `heard` is filled on the way.
 */
export function* together(times: On[], pack: Pack, shown?: string, stops?: Map<number, Stops>, heard?: Heard): Generator<void, Together> {
  const { days, tickers } = pack;
  const account = new Account(pack, null, true);
  const end = daysOfAll(times, pack);
  const from = Math.min(end, ...times.map((t) => nextOpen(pack, Date.parse(t.since))));
  const then = days.indexOf(shown ?? "");
  const result: Together = { from, end, values: [account.value], cash: 0, longs: 0, shorts: 0, maxDrawdown: 0, placed: [], skipped: [], skippedCount: 0, refused: [], coming: [] };

  const seenNow = (day: number): Seen => {
    const { positions } = account;
    const closed = positions.flatMap((p) => (p.closed !== null && !p.lost ? [p.profit / p.invested] : []));
    return {
      ...{ through: days[day], signals: 0, coming: 0, closed: closed.length, open: positions.filter((p) => p.closed === null).length },
      ...{ result: closed.length > 0 ? closed.reduce((a, b) => a + b, 0) / closed.length : null, against: null },
      trades: newest(positions, MOST.trades).map((p) => [tickers[p.company], days[p.opened], p.closed === null ? null : days[p.closed], p.lost ? null : p.profit / p.invested]),
    };
  };

  const waiting = times.map((t, time) => ({ ...t, time, from: nextOpen(pack, Date.parse(t.since)), last: t.until === undefined ? Infinity : nextOpen(pack, Date.parse(t.until)) }));
  type Following = (typeof waiting)[number] & { ask: (day: number) => Acts; book: (day: number, acts: Acts) => void };
  let on: Following[] = [];
  const tallies = new Map<number, Tally>();
  for (let day = from; day <= end; day++) {
    for (const t of waiting) {
      if (t.from !== day) continue;
      if (t.hand) {
        on.push({ ...t, ...byHand(t, t.hand.company, pack, account, end, t.time) });
        continue;
      }
      const part = { after: Date.parse(t.since), to: end, ...(t.until !== undefined && { until: Date.parse(t.until) }) };
      const tally = stops && new Tally(t.flow, part.until);
      if (tally) tallies.set(t.time, tally);
      const { ask, book } = follower(t.flow, pack, account, new Set(), 0, part, t.time, tally);
      // It gets back what it asked itself.
      on.push({ ...t, ask, book: book as Following["book"] });
      yield;
    }
    // Once it is off only a "close" can do something, and only as long as it has a position.
    on = on.filter((t) => day <= t.last || (account.holds(t.time) && t.flow.boxes.some((b) => b.kind === "action" && b.do === "close")));
    const acted = on.map((t) => ({ t, acts: t.ask(day) }));
    // At the first of all days there is no day before it to know a stock by.
    if (day > 0 && day < end) account.trade(day, acted.flatMap(({ acts }) => acts.asks));
    for (const { t, acts } of acted) {
      t.book(day, acts);
      for (const o of acts.outcomes) note(o, t.time, day);
    }
    if (day < end) {
      account.settle(day);
      result.values.push(account.value);
      if (day === then && day < end - 1) result.then = seenNow(day);
    }
    yield;
  }

  function note({ h: event, node, status, note, code, position }: Became, time: number, day: number) {
    if (heard && day >= heard.from && status === "done" && event.type !== "hand" && node.box.kind === "action" && node.box.do === "notify") heard.notices.push({ time, event, day });
    if (!isTrade(node.box)) return;
    const short = node.box.do === "short";
    if (position) result.placed.push({ time, event, position });
    else if (status === "waiting") result.coming.push({ time, event, short });
    else {
      const holder = code === "held" ? account.ownerOf(event.company) : undefined;
      const skipped = { time, event, short, day, note, code: code!, ...(holder !== undefined && holder !== time && { holder }) };
      result.skipped.push(skipped);
      if (heard && day >= heard.from) heard.skipped.push(skipped);
      if (event.type === "hand") result.refused.push(skipped);
      result.skippedCount++;
      if (result.skipped.length > 2 * SKIPPED) result.skipped = newest(result.skipped, SKIPPED);
    }
  }

  for (const [time, tally] of tallies) stops!.set(time, tally.end(offBy(pack, times[time].until === undefined ? undefined : Date.parse(times[time].until!), end)));

  const seen = end > from ? seenNow(end - 1) : undefined;
  // By time turned on within one open; the account has the order they were opened in.
  const order = new Map(account.positions.map((p, i) => [p, i]));
  result.placed.sort((a, b) => order.get(a.position)! - order.get(b.position)!);
  return { ...result, ...account.parts(), maxDrawdown: account.maxDrawdown, skipped: newest(result.skipped, SKIPPED), ...(seen && { seen, ...(then === end - 1 && { then: seen }) }) };
}

/** Trading days in a year and in a month. */
const [YEAR, MONTH] = [252, 21];

/** How many trades a flow alone would have opened over the last year, or over as much of it as its events are known for. */
export type Rate = { trades: number; /** Whole or part of one. */ months: number };

export function* rateOf(flow: Flow, pack: Pack): Generator<void, Rate | null> {
  const end = settledDays(flow, pack);
  const covered = flow.boxes.flatMap((b) => (b.kind === "event" ? [coveredOpens(pack, b.event)[0]] : []));
  // A stock needs a day before the first one to be known by.
  const from = Math.max(1, end - YEAR, ...covered);
  if (!flow.boxes.some(isTrade) || end - from < MONTH) return null;
  const { placed } = yield* together([{ flow, since: new Date(pack.closes[from - 1]).toISOString() }], pack);
  return { trades: placed.length, months: (end - from) / MONTH };
}

/** The last close of a position, for the day since which it has none: null when the last day has one. */
export function staleSince(pack: Pack, { company }: Position, end: number): string | null {
  if (known(closeOf(pack, company, end - 1))) return null;
  for (let day = end - 1; day >= pack.first[company]; day--) if (known(closeOf(pack, company, day))) return pack.days[day];
  return pack.days[pack.first[company]];
}
