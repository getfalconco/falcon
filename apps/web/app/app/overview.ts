/**
 * What the Portfolio page sends to the browser. The licence of the prices allows nobody to pass them on, so of a stock
 * there is only what a position or a trade was worth, in whole dollars: no price and no number of shares, from which one
 * could be worked out.
 */
import type { DayValue, Range } from "./chart-range";
import { RULES } from "./engine";
import { dayOf } from "./events/days";
import { resultsFrom } from "./expected";
import { companyName, shortName } from "./names";
import { notesFor, type Note } from "./notes";
import { LARGE_SALE, sentencesOf, type Sentence } from "./telling";
import { endsAt, type Position } from "./workflows/account";
import type { Role } from "./workflows/model";
import { nextOpen, type Pack } from "./workflows/pack";
import { reasonOf, type Reason } from "./workflows/reasons";
import type { Time } from "./workflows/saved";
import { staleSince, type Placed, type Together } from "./workflows/together";

/** The workflow behind a trade, as it is called now, and the version that made it. `hand`: no workflow, the user decided on it. */
export type By = { id: string; name: string; version: number; deleted?: true; hand?: true };

type Of = { id: string; ticker: string; name: string; short: boolean; by: By; /** The event itself, with its filing, or what the user wrote. */ reason: Reason };

/** Money in whole dollars, and shares of what was paid to a tenth of a percent: as they are shown. */
export type Held = Of & {
  opened: string;
  /** What was paid, or what a short brought in. */
  invested: number;
  /** What its shares are worth now. For a short that is what buying them back would cost. */
  value: number;
  /** Its part of the portfolio's value: all of them and `cash` are that value (partsOf). */
  part: number;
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

export type Overview = {
  value: number;
  lastDay: number;
  /** What is in no position: the value is this and the `part` of each position. In whole dollars, as those. */
  cash: number;
  /** Every trading day at its close, oldest first, from the one before the first on. None before the first workflow. */
  days: DayValue[];
  /** What was made of these numbers in words (telling.ts): the sentences beside the value. */
  said: Sentence[];
  /** Results and officers' trades at companies on days they were held, a few for each range of the chart. */
  notes: Record<Range, Note[]>;
  /** The one with the largest part first. */
  positions: Held[];
  /** The newest first, and how many there are in all. */
  closed: Closed[];
  closedCount: number;
  /** Signals for the open after the last day that was counted. */
  coming: { day: string | null; signals: Of[] };
  /** Whether a workflow is on. */
  waiting: boolean;
  /** The day it is in New York. */
  today: string;
  /** What was shown before and is different now, in words. */
  corrected?: string;
};

/** Closed trades that are listed. */
const MOST_CLOSED = 300;

const cents = (n: number) => Math.round(n * 100) / 100;
export const tenth = (n: number) => Math.round(n * 1000) / 1000;

/** Before the first workflow is turned on: all the money, and nothing else. */
export const emptyOverview = (now = new Date().toISOString()): Overview => ({
  ...{ value: RULES.startCash, lastDay: 0, cash: RULES.startCash, days: [], said: [], notes: notesFor([], []) },
  ...{ positions: [], closed: [], closedCount: 0, coming: { day: null, signals: [] }, waiting: false, today: dayOf(new Date(now)) },
});

/**
 * What each open position is of the portfolio's value, so that all of them and the cash add up to it. A stock that was
 * bought is what its shares are worth. A short has no such worth: the cash holds what it brought in, and its shares have
 * to be bought back. It counts here as the money that is put aside for it, as much as was shorted, and what it has gained
 * or lost so far. When there is less cash than that, the shorts share what there is. So the cash that is left is never
 * below nothing because of a short. A short that lost more than was put aside for it is below nothing itself.
 */
export function partsOf({ placed, cash }: Pick<Together, "placed" | "cash">): Map<Position, number> {
  const open = placed.map((p) => p.position).filter((p) => p.closed === null);
  const shorted = open.reduce((sum, { side, shares, entry }) => (side === -1 ? sum + shares * entry : sum), 0);
  const aside = shorted > 0 ? Math.max(0, Math.min(1, (cash - shorted) / shorted)) : 0;
  return new Map(open.map((p) => [p, p.side === 1 ? p.shares * p.last : p.shares * (p.entry - p.last) + aside * p.shares * p.entry]));
}

type Counted = { times: Time[]; pack: Pack; count: Together; corrected?: string; now: string };

/** What is told of a position and of a trade that has ended: whole dollars, and shares of what was paid to a tenth of a percent. */
export const worthOf = ({ shares, last, profit, invested }: Position) => ({ invested: Math.round(invested), value: Math.round(shares * last), profit: Math.round(profit), share: tenth(profit / invested) });
export const resultOf = ({ lost, profit, invested }: Position) => (lost ? { profit: null, share: null } : { profit: Math.round(profit), share: tenth(profit / invested) });
/** The words of one that was bought up end with what a share got. */
export const endOf = ({ note }: Position) => note.replace(/\. Counted at \$.*$/, "");

export function overviewOf({ times, pack, count, corrected, now }: Counted): Overview {
  const { days, tickers, names } = pack;
  const sessions = pack.sessions ?? days;
  const { from, end, values } = count;

  const nameOf = (company: number) => companyName(names[company], tickers[company]);
  const of = (time: number, event: Placed["event"], short: boolean, id: string): Of => {
    const { workflow, name, version, deleted, hand } = times[time];
    return { id, ticker: tickers[event.company], name: nameOf(event.company), short, by: { id: workflow, name, version, ...(deleted && { deleted }), ...(hand && { hand: true }) }, reason: event.type === "hand" ? { text: hand!.reason } : reasonOf(pack, event) };
  };
  const idOf = (p: Placed) => `trade ${count.placed.indexOf(p)}`;
  const today = dayOf(new Date(now));
  const results = resultsFrom(pack, today);
  const parts = partsOf(count);
  const held = (p: Placed): Held => {
    const { company, side, box, opened, due, why } = p.position;
    const stale = staleSince(pack, p.position, end);
    const expected = results(company);
    return {
      ...of(p.time, p.event, side === -1, idOf(p)),
      ...{ opened: days[opened], ...worthOf(p.position), part: Math.round(parts.get(p.position)!) },
      ...{ ends: sessions[endsAt(p.position, end)] ?? null, day: Math.min(end - opened, box.days), days: box.days },
      ...(due < opened + box.days && { early: why }),
      ...(expected !== null && { results: expected }),
      ...(stale !== null && { staleSince: stale }),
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
  const positions = open.map(held).sort((a, b) => b.part - a.part || a.ticker.localeCompare(b.ticker, "en"));
  const value = cents(values.at(-1)!);
  // Every part is rounded, so what is left is counted from them. Some dollars of that alone are no debt.
  const left = Math.round(value) - positions.reduce((sum, p) => sum + p.part, 0);
  const cash = Math.max(left, Math.min(0, Math.round(values.at(-1)! - [...parts.values()].reduce((sum, n) => sum + n, 0))));
  // Together with the open ones it is the whole profit, to the dollar.
  const brought = Math.round(values.at(-1)! - RULES.startCash) - positions.reduce((sum, p) => sum + p.profit, 0);
  const shown = values.flatMap((value, i) => (from - 1 + i >= 0 ? [{ date: days[from - 1 + i], value: cents(value) }] : []));
  return {
    ...{ value, lastDay: cents(values.at(-1)! - (values.at(-2) ?? values.at(-1)!)), cash, days: shown },
    said: sentencesOf(positions.map(({ name, short, profit }) => ({ name: shortName(name), short, profit })), { count: ended.length, profit: brought }),
    notes: notesFor(notesOf(pack, count.placed, end), shown),
    ...{ positions, closed: ended.slice(0, MOST_CLOSED).map(closed), closedCount: ended.length },
    coming: { day: sessions[end] ?? null, signals: count.coming.map((c, i) => of(c.time, c.event, c.short, `coming ${i}`)) },
    ...{ waiting: times.some((t) => t.until === undefined && !t.hand), today, ...(corrected && { corrected }) },
  };
}

export const OFFICERS: (Role | undefined)[] = ["CEO", "CFO", "Officer"];
/** An officer's trade that is large and not marked as planned. The amount is the filing's own: its shares at its prices. */
const isLarge = ({ type, about }: Pack["recorded"][number]) => type === "insider" && OFFICERS.includes(about?.role) && about!.value! >= LARGE_SALE && about!.planned === false;

const NIGHT = 9.5 * 3_600_000;
/** The place of the trading day that this moment is on in New York, or -1 on any other day. */
function dayAt({ opens }: Pack, open: number, at: number): number {
  if (open < opens.length && at >= opens[open] - NIGHT) return open;
  return open > 0 && at < opens[open - 1] + 24 * 3_600_000 - NIGHT ? open - 1 : -1;
}

/** The results of companies and the large trades of their officers, on days they were held. */
function notesOf(pack: Pack, placed: Placed[], end: number): Note[] {
  const events = new Map(placed.map((p): [number, Pack["recorded"]] => [p.position.company, []]));
  for (const e of pack.recorded) if (e.type === "earnings" || isLarge(e)) events.get(e.company)?.push(e);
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
