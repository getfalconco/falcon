/**
 * What the Portfolio page sends to the browser. The licence of the prices allows nobody to pass them on, so of a stock
 * there is only what a position or a trade was worth: no price and no number of shares, from which one could be worked
 * out. The small line of a stock is a finished drawing, and only the owner gets it (lib/auth/owner.ts).
 */
import { lineOf } from "./chart-line";
import type { DayValue, Range } from "./chart-range";
import { RULES } from "./engine";
import { expectedOf } from "./expected";
import { companyName, shortName } from "./names";
import { notesFor, type Note } from "./notes";
import { RULE, cardsOf, partsOf, sentencesOf, withoutOf, type Card, type Facts, type Part, type Proof, type Sale, type Sentence } from "./telling";
import type { Position } from "./workflows/account";
import { firstNewDay } from "./workflows/follow";
import { plural } from "./workflows/words";
import { isTrade, type Flow, type Role } from "./workflows/model";
import { closeOf, known, nextOpen, type Pack } from "./workflows/pack";
import { WHO, reasonOf, urlOf, type Reason } from "./workflows/reasons";
import type { Time } from "./workflows/saved";
import { readOut, sentenceOf } from "./workflows/sentences";
import { staleSince, type Placed, type Rate, type Together } from "./workflows/together";

/** The workflow behind a trade, as it is called now, and the version that made it. `hand`: no workflow, the user decided on it. */
export type By = { id: string; name: string; version: number; deleted?: true; hand?: true };

type Of = { id: string; ticker: string; name: string; short: boolean; by: By; /** The event itself, with its filing, or what the user wrote. */ reason: Reason };

/** Money in whole dollars, and shares of what was paid to a tenth of a percent: as they are shown. */
export type Held = Of & {
  opened: string;
  /** What was paid, or what a short brought in. */
  invested: number;
  value: number;
  /** After costs and borrow fees so far. */
  profit: number;
  share: number;
  /** The day at whose open it should end: after its last trading day, or sooner when its limit was reached. Null when the calendar does not reach that far. */
  ends: string | null;
  /** Today is its `day`th trading day of `days`. */
  day: number;
  days: number;
  /** Why it ends sooner. */
  early?: string;
  /** The day its company's next results are expected on: an estimate from the releases before, that nobody announced. */
  results?: string;
  /** The day of its last known price, when that is not the last day. */
  staleSince?: string;
  /** An SVG path in LINE_BOX (chart-line.ts). */
  line?: string;
};

export type Closed = Of & {
  opened: string;
  closed: string;
  invested: number;
  /** After all costs. Null when nobody knows what remained: the company left the market, or a split is missing. */
  profit: number | null;
  share: number | null;
  costs: number;
  /** Why it ended. */
  note: string;
};

/** A signal that led to no trade, and why. */
export type Passed = Of & { day: string; note: string };

/** A workflow that is on. */
export type Waiting = { id: string; name: string; /** What it waits for, one sentence for each event. */ waits: string[]; /** How often it traded in the last year. */ rate: string | null };

export type Overview = {
  value: number;
  lastDay: number;
  /** With what the shorts brought in: `value` is `cash` + `invested.long` - `invested.short`. */
  cash: number;
  invested: { long: number; short: number };
  /** Every trading day at its close, oldest first, from the one before the first on. None before the first workflow. */
  days: DayValue[];
  /** What was made of these numbers and events in words (telling.ts): the sentences beside the value, and what to look at first. */
  said: Sentence[];
  cards: Card[];
  /** Results and officers' trades at companies on days they were held, a few for each range of the chart. */
  notes: Record<Range, Note[]>;
  /** Where the profit came from. */
  sources: { total: number; parts: Part[]; without: string | null };
  /** By what comes next: the planned end or the expected results. */
  positions: Held[];
  /** For the owner alone: whether the positions have their small lines. */
  lines: boolean;
  /** The newest first, and how many there are in all. */
  closed: Closed[];
  closedCount: number;
  passed: Passed[];
  passedCount: number;
  /** Signals for the open after the last day that was counted. */
  coming: { day: string | null; signals: Of[] };
  waiting: Waiting[];
  /** The next day the market opens. */
  next: string | null;
  /** What was shown before and is different now, in words, the newest first. */
  corrected: string[];
  /** Trades by hand that have ended and still ask whether their reason held, when there are any. */
  unanswered?: number;
};

const LINE_DAYS = 90;
/** Closed trades that are listed. */
const MOST_CLOSED = 300;

const cents = (n: number) => Math.round(n * 100) / 100;
export const tenth = (n: number) => Math.round(n * 1000) / 1000;

/** Before the first workflow is turned on: all the money, and nothing else. */
export const emptyOverview = (now = new Date().toISOString()): Overview => ({
  ...{ value: RULES.startCash, lastDay: 0, cash: RULES.startCash, invested: { long: 0, short: 0 }, days: [], positions: [], lines: false },
  ...{ said: [], cards: [], notes: notesFor([], []), sources: { total: 0, parts: [], without: null } },
  ...{ closed: [], closedCount: 0, passed: [], passedCount: 0, coming: { day: null, signals: [] }, waiting: [], next: firstNewDay(now), corrected: [] },
});

/** "It would have opened about 3 trades a month in the last year": from its own count on past days, never a promise. */
export function rateIn(flow: Flow, rate: Rate | null | undefined): string | null {
  if (!flow.boxes.some(isTrade)) return "It only notifies, so it never trades.";
  if (rate === undefined) return null;
  if (rate === null) return "There is too little data to say how often it trades.";
  const { trades, months } = rate;
  const when = months > 11.5 ? "in the last year" : `in the last ${plural(Math.round(months), "month")}`;
  const often = Math.round(trades / months);
  return trades === 0 ? `It would have opened no trade ${when}.` : often > 0 && months >= 2 ? `It would have opened about ${plural(often, "trade")} a month ${when}.` : `It would have opened ${plural(trades, "trade")} ${when}.`;
}

/** `proofs`: of trades by hand, by their decision, what their user said would prove them wrong and has happened. */
type Counted = { times: Time[]; pack: Pack; count: Together; rates: Map<Time, Rate | null | undefined>; corrected: string[]; owner: boolean; now: string; proofs?: Map<string, Proof>; unanswered?: number };

/** What is told of a position and of a trade that has ended: whole dollars, and shares of what was paid to a tenth of a percent. */
export const worthOf = ({ shares, last, profit, invested }: Position) => ({ invested: Math.round(invested), value: Math.round(shares * last), profit: Math.round(profit), share: tenth(profit / invested) });
export const resultOf = ({ lost, profit, invested }: Position) => (lost ? { profit: null, share: null } : { profit: Math.round(profit), share: tenth(profit / invested) });
/** The words of one that was bought up end with what a share got. */
export const endOf = ({ note }: Position) => note.replace(/\. Counted at \$.*$/, "");
/** The open at which it should end: sooner when something ends it, and at the next one when there was no opening price. */
export const endsAt = ({ opened, box, due }: Position, end: number) => Math.max(end, Math.min(due, opened + box.days));

export function overviewOf({ times, pack, count, rates, corrected, owner, now, proofs = new Map(), unanswered }: Counted): Overview {
  const { days, tickers, names } = pack;
  const sessions = pack.sessions ?? days;
  const { from, end, values } = count;
  const last = end - 1;

  const nameOf = (company: number) => companyName(names[company], tickers[company]);
  const of = (time: number, event: Placed["event"], short: boolean, id: string): Of => {
    const { workflow, name, version, deleted, hand } = times[time];
    return { id, ticker: tickers[event.company], name: nameOf(event.company), short, by: { id: workflow, name, version, ...(deleted && { deleted }), ...(hand && { hand: true }) }, reason: event.type === "hand" ? { text: hand!.reason } : reasonOf(pack, event) };
  };
  const idOf = (p: Placed) => `trade ${count.placed.indexOf(p)}`;
  const expected = expectedOf(pack, end);
  const held = (p: Placed): Held => {
    const { company, side, box, opened, due, why } = p.position;
    const stale = staleSince(pack, p.position, end);
    const line = owner ? smallLine(pack, company, last) : undefined;
    return {
      ...of(p.time, p.event, side === -1, idOf(p)),
      ...{ opened: days[opened], ...worthOf(p.position) },
      ...{ ends: sessions[endsAt(p.position, end)] ?? null, day: Math.min(end - opened, box.days), days: box.days },
      ...(due < opened + box.days && { early: why }),
      ...(expected.has(company) && { results: sessions[expected.get(company)!] }),
      ...(stale !== null && { staleSince: stale }),
      ...(line && { line }),
    };
  };
  const closed = (p: Placed): Closed => {
    const { side, opened, closed, invested, costs, fees } = p.position;
    return {
      ...of(p.time, p.event, side === -1, idOf(p)),
      ...{ opened: days[opened], closed: days[closed!], invested: Math.round(invested), ...resultOf(p.position), costs: Math.round(costs + fees) },
      note: endOf(p.position),
    };
  };

  const open = count.placed.filter((p) => p.position.closed === null);
  const ended = count.placed.filter((p) => p.position.closed !== null).sort((a, b) => b.position.closed! - a.position.closed!);
  const on = times.filter((t) => t.until === undefined && !t.hand);
  const place = (day: string | null | undefined) => (day ? sessions.indexOf(day) : Infinity);
  const next = (p: Held) => Math.min(place(p.ends), place(p.results));
  const events = eventsOf(pack, count.placed);
  const all = open.map((p) => ({ p, held: held(p) })).sort((a, b) => next(a.held) - next(b.held) || a.held.ticker.localeCompare(b.held.ticker, "en"));
  const positions = all.map((x) => x.held);
  const facts = all.map(({ p, held }): Facts => {
    const { id, name, short, profit, share, ends, results = null } = held;
    return { id, name: shortName(name), short, profit, share, ends, results, endsAt: place(ends), resultsAt: place(results), sales: salesAt(pack, p, events), proof: proofs.get(times[p.time].workflow) ?? null };
  });
  const total = Math.round(values.at(-1)! - RULES.startCash);
  const gone = ended.map((p) => ({ id: idOf(p), ticker: tickers[p.position.company], name: nameOf(p.position.company), profit: p.position.lost ? 0 : Math.round(p.position.profit) }));
  // As the bar has it: together with the open ones it is the total, to the dollar.
  const brought = total - positions.reduce((sum, p) => sum + p.profit, 0);
  return {
    ...{ value: cents(values.at(-1)!), lastDay: cents(values.at(-1)! - (values.at(-2) ?? values.at(-1)!)) },
    ...{ cash: Math.round(count.cash), invested: { long: Math.round(count.longs), short: Math.round(count.shorts) } },
    days: values.flatMap((value, i) => (from - 1 + i >= 0 ? [{ date: days[from - 1 + i], value: cents(value) }] : [])),
    ...{ said: sentencesOf(facts, { count: ended.length, profit: brought }), cards: cardsOf(facts, last) },
    notes: notesFor(notesOf(pack, count.placed, events, end), values.flatMap((value, i) => (from - 1 + i >= 0 ? [{ date: days[from - 1 + i], value }] : []))),
    sources: { total, parts: partsOf(total, positions, gone, ended.length), without: withoutOf(total, facts, ended.length) },
    positions,
    lines: owner,
    ...{ closed: ended.slice(0, MOST_CLOSED).map(closed), closedCount: ended.length },
    passed: count.skipped.map((s, i) => ({ ...of(s.time, s.event, s.short, `passed ${i}`), day: sessions[s.day], note: s.holder === undefined ? s.note : `${s.note}: ${times[s.holder].hand ? "you" : times[s.holder].name} opened it` })).reverse(),
    passedCount: count.skippedCount,
    coming: { day: sessions[end] ?? null, signals: count.coming.map((c, i) => of(c.time, c.event, c.short, `coming ${i}`)) },
    waiting: on.map((t) => ({ id: t.workflow, name: t.name, waits: t.flow.boxes.flatMap((b) => (b.kind === "event" ? [readOut(sentenceOf(b, { offer: pack.offer }))] : [])), rate: rateIn(t.flow, rates.get(t)) })),
    next: firstNewDay(now),
    ...{ corrected, ...(unanswered && { unanswered }) },
  };
}

/** The last closes of a stock as a drawing: only those that can be compared with the last one. */
function smallLine(pack: Pack, company: number, last: number): string | undefined {
  const from = new Date(pack.days[last]);
  from.setUTCDate(from.getUTCDate() - LINE_DAYS);
  const first = Math.max(pack.first[company], pack.breaks[company].filter((d) => d <= last).at(-1) ?? 0, pack.days.findIndex((d) => d >= from.toISOString().slice(0, 10)));
  const closes: number[] = [];
  for (let day = first; day <= last; day++) if (known(closeOf(pack, company, day))) closes.push(closeOf(pack, company, day));
  return lineOf(closes);
}

export const OFFICERS: (Role | undefined)[] = ["CEO", "CFO", "Officer"];
/** An officer's trade that is large and not marked as planned. The amount is the filing's own: its shares at its prices. */
const isLarge = ({ type, about }: Pack["recorded"][number]) => type === "insider" && OFFICERS.includes(about?.role) && about!.value! >= RULE.sale && about!.planned === false;

const NIGHT = 9.5 * 3_600_000;
/** The place of the trading day that this moment is on in New York, or -1 on any other day. */
function dayAt({ opens }: Pack, open: number, at: number): number {
  if (open < opens.length && at >= opens[open] - NIGHT) return open;
  return open > 0 && at < opens[open - 1] + 24 * 3_600_000 - NIGHT ? open - 1 : -1;
}

type Recorded = Pack["recorded"][number] & { n: number };
/** The results of every company that was held and the large trades of its officers, in the order they are recorded. */
function eventsOf(pack: Pack, placed: Placed[]): Map<number, Recorded[]> {
  const events = new Map(placed.map((p): [number, Recorded[]] => [p.position.company, []]));
  pack.recorded.forEach((e, n) => {
    if (e.type === "earnings" || isLarge(e)) events.get(e.company)?.push({ ...e, n });
  });
  return events;
}

/** Those of them that were on days the company was held. */
function notesOf(pack: Pack, placed: Placed[], events: Map<number, Recorded[]>, end: number): Note[] {
  const notes = new Map<string, Note>();
  for (const { position: p } of placed)
    for (const { type, company, at, about } of events.get(p.company)!) {
      const day = dayAt(pack, nextOpen(pack, at), at);
      if (day < p.opened || day >= (p.closed ?? end)) continue;
      const name = shortName(companyName(pack.names[company], pack.tickers[company]));
      const text = type === "earnings" ? `${name} results` : `${name} ${about!.role === "Officer" ? "officer" : about!.role} ${about!.side === "sold" ? "sale" : "purchase"} filed`;
      notes.set(`${day} ${text}`, { date: pack.days[day], text });
    }
  return [...notes.values()];
}

/** The large sales of a company's officers since shortly before this position was opened, oldest first, without the one it was opened for. */
function salesAt(pack: Pack, { event: reason, position: { company, opened } }: Placed, events: Map<number, Recorded[]>): Sale[] {
  const [from, start] = [pack.opens[Math.max(0, opened - RULE.before)], pack.opens[opened]];
  return events
    .get(company)!
    .filter(({ type, n, at, about }) => type === "insider" && about!.side === "sold" && at >= from && !(reason.type === "insider" && reason.n === n))
    .map(({ n, at, about }) => ({
      ...{ who: WHO[about!.role!], amount: about!.value!, day: new Date(at).toLocaleDateString("en-CA", { timeZone: "America/New_York" }), before: at < start },
      ...urlOf(pack.filing(n).url),
    }));
}
