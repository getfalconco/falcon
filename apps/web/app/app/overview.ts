/**
 * What the Portfolio page sends to the browser. The licence of the prices allows nobody to pass them on, so of a stock
 * there is only what a position or a trade was worth: no price and no number of shares, from which one could be worked
 * out. The small line of a stock is a finished drawing, and only the owner gets it (lib/auth/owner.ts).
 */
import { lineOf } from "./chart-line";
import type { DayValue } from "./chart-range";
import { RULES } from "./engine";
import { firstNewDay } from "./workflows/follow";
import { plural } from "./workflows/words";
import { isTrade, type Flow } from "./workflows/model";
import { closeOf, known, type Happening, type Pack } from "./workflows/pack";
import { reasonOf, type Reason } from "./workflows/reasons";
import type { Time } from "./workflows/saved";
import { readOut, sentenceOf } from "./workflows/sentences";
import { staleSince, type Placed, type Rate, type Together } from "./workflows/together";

/** The workflow behind a trade, as it is called now, and the version that made it. */
export type By = { id: string; name: string; version: number; deleted?: true };

type Of = { id: string; ticker: string; name: string; short: boolean; by: By; /** The event itself, with its filing. */ reason: Reason };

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
  /** The biggest gain first. */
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
};

const LINE_DAYS = 90;
/** Closed trades that are listed. */
const MOST_CLOSED = 300;

const cents = (n: number) => Math.round(n * 100) / 100;
const tenth = (n: number) => Math.round(n * 1000) / 1000;

/** Before the first workflow is turned on: all the money, and nothing else. */
export const emptyOverview = (now = new Date().toISOString()): Overview => ({
  ...{ value: RULES.startCash, lastDay: 0, cash: RULES.startCash, invested: { long: 0, short: 0 }, days: [], positions: [], lines: false },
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

type Counted = { times: Time[]; pack: Pack; count: Together; rates: Map<Time, Rate | null | undefined>; corrected: string[]; owner: boolean; now: string };

export function overviewOf({ times, pack, count, rates, corrected, owner, now }: Counted): Overview {
  const { days, tickers, names } = pack;
  const sessions = pack.sessions ?? days;
  const { from, end, values } = count;
  const last = end - 1;

  const of = (time: number, event: Happening, short: boolean, id: string): Of => {
    const { workflow, name, version, deleted } = times[time];
    return { id, ticker: tickers[event.company], name: names[event.company], short, by: { id: workflow, name, version, ...(deleted && { deleted }) }, reason: reasonOf(pack, event) };
  };
  const idOf = (p: Placed) => `trade ${count.placed.indexOf(p)}`;
  const held = (p: Placed): Held => {
    const { company, side, box, opened, shares, last: price, profit, invested, due, why } = p.position;
    const planned = opened + box.days;
    const stale = staleSince(pack, p.position, end);
    const line = owner ? smallLine(pack, company, last) : undefined;
    return {
      ...of(p.time, p.event, side === -1, idOf(p)),
      ...{ opened: days[opened], invested: Math.round(invested), value: Math.round(shares * price), profit: Math.round(profit), share: tenth(profit / invested) },
      // Without an opening price it is tried again at every open.
      ...{ ends: sessions[Math.max(end, Math.min(due, planned))] ?? null, day: Math.min(end - opened, box.days), days: box.days },
      ...(due < planned && { early: why }),
      ...(stale !== null && { staleSince: stale }),
      ...(line && { line }),
    };
  };
  const closed = (p: Placed): Closed => {
    const { side, opened, closed, invested, profit, lost, costs, fees, note } = p.position;
    return {
      ...of(p.time, p.event, side === -1, idOf(p)),
      ...{ opened: days[opened], closed: days[closed!], invested: Math.round(invested), profit: lost ? null : Math.round(profit), share: lost ? null : tenth(profit / invested), costs: Math.round(costs + fees) },
      // The words of one that was bought up end with what a share got.
      note: note.replace(/\. Counted at \$.*$/, ""),
    };
  };

  const open = count.placed.filter((p) => p.position.closed === null);
  const ended = count.placed.filter((p) => p.position.closed !== null).sort((a, b) => b.position.closed! - a.position.closed!);
  const on = times.filter((t) => t.until === undefined);
  return {
    ...{ value: cents(values.at(-1)!), lastDay: cents(values.at(-1)! - (values.at(-2) ?? values.at(-1)!)) },
    ...{ cash: Math.round(count.cash), invested: { long: Math.round(count.longs), short: Math.round(count.shorts) } },
    days: values.flatMap((value, i) => (from - 1 + i >= 0 ? [{ date: days[from - 1 + i], value: cents(value) }] : [])),
    positions: open.map(held).sort((a, b) => b.profit - a.profit || a.ticker.localeCompare(b.ticker, "en")),
    lines: owner,
    ...{ closed: ended.slice(0, MOST_CLOSED).map(closed), closedCount: ended.length },
    passed: count.skipped.map((s, i) => ({ ...of(s.time, s.event, s.short, `passed ${i}`), day: sessions[s.day], note: s.holder === undefined ? s.note : `${s.note}: ${times[s.holder].name} opened it` })).reverse(),
    passedCount: count.skippedCount,
    coming: { day: sessions[end] ?? null, signals: count.coming.map((c, i) => of(c.time, c.event, c.short, `coming ${i}`)) },
    waiting: on.map((t) => ({ id: t.workflow, name: t.name, waits: t.flow.boxes.flatMap((b) => (b.kind === "event" ? [readOut(sentenceOf(b, { offer: pack.offer }))] : [])), rate: rateIn(t.flow, rates.get(t)) })),
    next: firstNewDay(now),
    corrected,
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
