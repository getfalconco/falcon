/**
 * The prices and events that a run goes by, as the server holds them. The real ones come from pack-files.ts, small ones
 * counted by hand from the tests. No reading of files here, and nothing of this ever goes to the browser.
 *
 * A company is a number, its place in the lists; a day is a number, its place in `days`. A company's prices are one row
 * after the other, a row for each day from its first to its last. NaN is a day without a trade.
 */
import type { Size } from "../engine";
import { fullDate } from "../portfolio";
import { MID_FROM } from "./limits";
import type { Periods } from "./data";
import { LIMITS, type EventBox, type EventType, type Insider, type Offer, type Role } from "./model";

type Numbers = Float32Array | Float64Array;

/** What is known of a recorded event besides its time and company. */
export type Filing = {
  id: string;
  text: string;
  url?: string;
  /** Its day is known, but not its time. */
  dayOnly?: true;
  /** When the news had it, as an instant, or null if never. */
  newsAt?: number | null;
};

/** Debt and cash in whole units of `currency` (left out: dollars), null when not known. After the moment `until` they are too old to go by. */
export type Report = { at: number; debt: number | null; cash: number | null; currency?: string; until?: number };

/** What a box can ask of an event. */
export type About = {
  side?: "bought" | "sold";
  /** Real filings do not tell who left. */
  who?: "CEO" | "CFO";
  /** Of an insider's trade: in dollars, by whom, and whether it was planned long before. */
  value?: number;
  role?: Role;
  planned?: boolean;
  /** Only tells which reports are about the same person. */
  person?: number;
};

export type Pack = {
  /** The trading days in order, and the instants they opened and closed at. */
  days: string[];
  opens: ArrayLike<number>;
  closes: ArrayLike<number>;
  tickers: string[];
  names: string[];
  sectors: string[];
  first: ArrayLike<number>;
  length: ArrayLike<number>;
  start: ArrayLike<number>;
  /** Adjusted for splits: in the shares of the last day. A price times the volume is the dollars of its day all the same. */
  open: Numbers;
  close: Numbers;
  volume: Numbers;
  /** Dollars usually traded a day, known once this day has closed. NaN with too little history. */
  typical: Numbers;
  /** By company: the day, and how many new shares there were for an old one. */
  splits: ArrayLike<readonly [number, number]>[];
  /** By company: days from which on its prices cannot be compared with those before, for a split that nobody recorded. */
  breaks: readonly (readonly number[])[];
  /** Closes that stand for the S&P 500, the last one on the last day. They may begin before the first day. */
  index: ArrayLike<number>;
  /** The company that is not one: the fund behind `index`. */
  benchmark: number | null;
  /** Recorded events, each kind oldest first, and what is known of each. */
  recorded: { type: EventType; company: number; at: number; about?: About }[];
  filing: (n: number) => Filing;
  offer: Offer;
  /** Who comes first of companies at the very same moment: drawn by lot, the same each time. */
  lot: (company: number, day: number) => number;
  /** By company, oldest first: the debt and cash of its reports, and when each came out. The newest takes the place of all before. */
  reports?: Record<number, Report[]>;
  /**
   * Expected earnings days, oldest first, and when each became known: with the release before it. The next one takes its
   * place, also one that names no day (-1). `day` is a place in `sessions`.
   */
  announced?: { company: number; day: number; at: number }[];
  /** `days`, and the trading days after them. Left out: only those. */
  sessions?: string[];
  /** Kinds whose data covers less than the prices. */
  periods?: Periods;
  /** The last day all reports are known of, where that is before the last of the prices. */
  reportsThrough?: string;
  /** By company: when the first report of its people was known, of any kind, or null when there never was one. Before it nobody knows if they report. */
  reportedSince?: readonly (number | null)[];
  /** By company: how it left the market, or null. Only what is sure; a stock that is only halted has not left. */
  ended?: readonly (Ended | null)[];
};

/** `day`: the last one with a price. `value`: what a share got in the end in dollars, or null when that is not known. */
export type Ended = { day: number; why: "cash" | "stock" | "bankrupt" | "delisted" | "other"; value: number | null; url?: string };

export const known = (price: number) => price > 0 && price < Infinity;

const read = (pack: Pack, numbers: Numbers, company: number, day: number) => {
  const row = day - pack.first[company];
  return row >= 0 && row < pack.length[company] ? numbers[pack.start[company] + row] : NaN;
};
export const openOf = (pack: Pack, company: number, day: number) => read(pack, pack.open, company, day);
export const closeOf = (pack: Pack, company: number, day: number) => read(pack, pack.close, company, day);
export const typicalOf = (pack: Pack, company: number, day: number) => read(pack, pack.typical, company, day);
export const sharesOf = (pack: Pack, company: number, day: number) => read(pack, pack.volume, company, day);

/** Whether prices of these two days, the earlier one first, can be compared. */
export const comparable = (pack: Pack, company: number, from: number, to: number) => !pack.breaks[company].some((day) => day > from && day <= to);

/** How many shares of the last day one share of this day has become. */
export function sharesSince(pack: Pack, company: number, day: number) {
  let shares = 1;
  const splits = pack.splits[company];
  for (let i = 0; i < splits.length; i++) if (splits[i][0] > day) shares *= splits[i][1];
  return shares;
}
/**
 * The opening price as it was on that day, before any later split. Rounded as far as single-precision prices go, so that
 * exactly a dollar is a dollar and a split that comes later changes nothing.
 */
export function printedOpen(pack: Pack, company: number, day: number) {
  const price = openOf(pack, company, day) * sharesSince(pack, company, day);
  const digits = price < 100 ? 1e4 : price < 1000 ? 1e3 : 100;
  return Math.round(price * digits) / digits;
}

/** Whether a company had left the market by this open. */
export const hasLeft = (pack: Pack, company: number, day: number) => day > (pack.ended?.[company]?.day ?? Infinity);
/**
 * What a share was worth once its company had left. One that was bought up is counted at the last close if nothing better
 * is known, for its price goes to what is paid. Of all others the last price tells little: null, not known.
 */
export function leftWith(pack: Pack, company: number): number | null {
  const { day, why, value } = pack.ended![company]!;
  if (value !== null) return value;
  if (why !== "cash" && why !== "stock") return null;
  for (let d = day; d >= pack.first[company]; d--) if (known(closeOf(pack, company, d))) return closeOf(pack, company, d);
  return null;
}

/** The size group as it was known once this day had closed, or null with too little history. */
export function sizeOf(pack: Pack, company: number, day: number): Size | null {
  const dollars = typicalOf(pack, company, day);
  return dollars >= MID_FROM ? "mid" : dollars >= 0 ? "small" : null;
}

/** How many of these instants, which are in order, are not after this one. */
function passed(instants: ArrayLike<number>, at: number) {
  let [low, high] = [0, instants.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (instants[middle] <= at) low = middle + 1;
    else high = middle;
  }
  return low;
}
/** The day of the first open after an instant; one at that very moment is missed. The number of days when there is none. */
export const nextOpen = (pack: Pack, at: number) => passed(pack.opens, at);
/** The last day whose close was known at an instant, or -1. */
export const lastClose = (pack: Pack, at: number) => passed(pack.closes, at) - 1;

/** Days whose average is a usual volume. */
export const USUAL = 20;

/**
 * Something that happened to a company. There can be hundreds of thousands, so this holds only what the counting needs;
 * `idOf`, `textOf` and `filingOf` tell the rest.
 */
export type Happening = {
  type: EventType;
  company: number;
  at: number;
  /** The day of the next open. */
  day: number;
  /** Its number among the recorded events, or for one that follows from prices and dates the day it is about. */
  n: number;
  /** What was measured: the move, as a fraction, or how many times the usual volume. */
  value: number;
  lot: number;
};

/** By time. At the very same moment by lot, and at one company in the order they were recorded. */
export const inTime = (a: Happening, b: Happening) => a.at - b.at || a.lot - b.lot || a.n - b.n;

/** Events that nobody has to report: they follow from the calendar, the prices, the volumes and the expected dates. */
const DERIVED = ["month", "upcoming", "jump", "volume"] as const;
type Derived = (typeof DERIVED)[number];
const sessionsOf = (pack: Pack) => pack.sessions ?? pack.days;
const isDerived = (type: EventType): type is Derived => (DERIVED as readonly EventType[]).includes(type);

export const idOf = (pack: Pack, h: Happening) => (isDerived(h.type) ? `${h.type}-${pack.tickers[h.company]}-${sessionsOf(pack)[h.n]}` : pack.filing(h.n).id);
export const filingOf = (pack: Pack, h: Happening): Filing | null => (isDerived(h.type) ? null : pack.filing(h.n));
export const whole = (n: number) => `${Math.abs(Math.round(n * 1000) / 10)}%`;
export function textOf(pack: Pack, h: Happening): string {
  switch (h.type) {
    case "month":
      return "The first trading day of the month.";
    case "upcoming":
      return `Its next earnings were expected on ${fullDate(sessionsOf(pack)[h.n])}.`;
    case "jump":
      return `Its price ${h.value < 0 ? "fell" : "rose"} ${whole(h.value)} in a day.`;
    case "volume":
      return `${h.value.toLocaleString("en-US", { maximumFractionDigits: 1 })} times as many shares as usual changed hands.`;
    default:
      return pack.filing(h.n).text;
  }
}

/** Rounded to a millionth, as far as single-precision prices go, so that a move of exactly the limit counts. */
export const reaches = (share: number, percent: number) => Math.round(share * 1e6) >= Math.round(percent * 1e4);

const HALF_HOUR = 1_800_000;
/** The least a box can ask for, by the limits in model.ts. Smaller ones are not even listed. */
const LEAST = { jump: LIMITS.jumpPercent.min, volume: LIMITS.volumeTimes.min };

/** Calls `add` every time this happened to a company, on days from the second one on, for the first only funds the portfolio. */
function derive(pack: Pack, type: Derived, ahead: number, add: (company: number, at: number, n: number, value: number) => void) {
  const { days, opens, closes, close, volume } = pack;
  // The calendar and an expected date are known in the morning, half an hour before the open.
  if (type === "upcoming") {
    const { from, through } = pack.periods?.upcoming ?? { from: "", through: "9999" };
    const next = new Map<number, number>();
    for (const { company, day, at } of [...(pack.announced ?? [])].reverse()) {
      // A date that became known later than that is no event, and neither is one that the next had replaced by then.
      const d = day - ahead;
      const morning = day >= 0 && d >= 1 && d < days.length ? opens[d] - HALF_HOUR : NaN;
      if (at <= morning && !(next.get(company)! <= morning) && days[d] >= from && days[d] <= through) add(company, morning, day, 0);
      next.set(company, at);
    }
    return;
  }
  const starts = days.map((day, d) => d > 0 && day.slice(0, 7) !== days[d - 1].slice(0, 7));
  for (let company = 0; company < pack.tickers.length; company++) {
    if (company === pack.benchmark) continue;
    const [first, start, length] = [pack.first[company], pack.start[company], pack.length[company]];
    // The sum of the days before, and how many of them had trades: for a usual volume all of them must have.
    let [sum, traded, begin] = [0, 0, 0];
    const breaks = pack.breaks[company];
    for (let i = 0; i < length; i++) {
      const [day, row] = [first + i, start + i];
      // After a break it is as if the company began anew.
      if (breaks.length > 0 && breaks.includes(day)) [sum, traded, begin] = [0, 0, i];
      if (type === "month") {
        // Of companies that had a close the day before.
        if (starts[day] && i > begin && known(close[row - 1])) add(company, opens[day] - HALF_HOUR, day, 0);
      } else if (type === "jump") {
        const change = i > begin && known(close[row]) && known(close[row - 1]) ? close[row] / close[row - 1] - 1 : 0;
        if (reaches(Math.abs(change), LEAST.jump)) add(company, closes[day], day, change);
      } else {
        const shares = volume[row];
        const times = traded === USUAL && shares >= 0 && sum > 0 ? Math.round(((shares * USUAL) / sum) * 1e6) / 1e6 : 0;
        if (times >= LEAST.volume) add(company, closes[day], day, times);
        if (shares >= 0) {
          sum += shares;
          traded++;
        }
        const gone = i - USUAL >= begin ? volume[row - USUAL] : NaN;
        if (gone >= 0) {
          sum -= gone;
          traded--;
        }
      }
    }
  }
}

const kept = new WeakMap<Pack, Map<string, Happening[]>>();
/** Everything of one type, oldest first, worked out once for each pack. `ahead` is only for "upcoming". */
function allOf(pack: Pack, type: EventType, ahead = 0): Happening[] {
  let lists = kept.get(pack);
  if (!lists) kept.set(pack, (lists = new Map()));
  const key = `${type} ${ahead}`;
  const had = lists.get(key);
  if (had) return had;
  const list: Happening[] = [];
  const add = (company: number, at: number, n: number, value: number) => {
    const day = nextOpen(pack, at);
    list.push({ type, company, at, day, n, value, lot: pack.lot(company, day) });
  };
  if (isDerived(type)) derive(pack, type, ahead, add);
  else pack.recorded.forEach((e, n) => e.type === type && e.company !== pack.benchmark && add(e.company, e.at, n, 0));
  lists.set(key, list.sort(inTime));
  return list;
}

/** When this box happened, oldest first. The same event at two boxes is the same object. */
export function happeningsAt(pack: Pack, box: EventBox): Happening[] {
  const all = allOf(pack, box.event, box.days);
  if (box.event === "jump") return all.filter((h) => (!box.way || (box.way === "fell") === h.value < 0) && reaches(Math.abs(h.value), box.percent!));
  if (box.event === "volume") return all.filter((h) => Math.round(h.value * 1e6) >= Math.round(box.times! * 1e6));
  const { side, who, least, role, planned } = box;
  if (!side && !who && !role && least === undefined && planned === undefined) return all;
  return all.filter((h) => {
    const about = pack.recorded[h.n].about ?? {};
    return (!side || about.side === side) && (!who || about.who === who) && (!role || isOne(role, about.role)) && (least === undefined || about.value! >= least * 1000) && (planned === undefined || about.planned === planned);
  });
}
const OFFICERS: (Role | undefined)[] = ["CEO", "CFO", "Officer"];
const isOne = (wanted: Insider, role?: Role) => (wanted === "officer" ? OFFICERS.includes(role) : role === (wanted === "director" ? "Director" : wanted === "owner" ? "10% owner" : wanted));

/** The first and last open for which everything of a kind is known. Before and after the data nothing is, of any kind. */
export function coveredOpens({ days, periods }: Pack, type: EventType): [number, number] {
  const { from, through } = periods?.[type] ?? { from: days[0], through: days[days.length - 1] };
  // What came on a day is traded at the next open at the latest.
  const after = (date: string) => days.filter((d) => d <= date).length;
  return [after(from), after(through)];
}
