/**
 * The eight readings of a stock on a day, from what was known once that day had closed and nothing later. Prices are
 * adjusted for splits, and after a split that nobody could confirm a stock begins anew. A day without a trade has no
 * close: the closes before it are taken instead, but not from much further back.
 */
import { closeOf, known, sharesOf, type Pack } from "../workflows/pack";
import { KEYS, type Key } from "./file";

/** What a year and a month are here, in trading days. */
const YEAR = 252;
const MONTH = 21;
const RSI = 14;
/** Officers' sales are looked for in so many trading days. */
export const SOLD_IN = 60;

export type Values = Record<Key, number>;
const nothing = () => Object.fromEntries(KEYS.map((k) => [k, NaN])) as Values;

/** The readings of one company on each of these days, which are in order. NaN is not known. */
export function valuesOf(pack: Pack, company: number, days: readonly number[], officers: Officers): Values[] {
  const breaks = pack.breaks[company];
  let closes: number[] = [];
  let shares: number[] = [];
  let at: number[] = [];
  let [up, down] = [0, 0];
  const out: Values[] = [];
  const end = pack.first[company] + pack.length[company];
  let next = 0;
  const past = (day: number) => next < days.length && days[next] < day;
  while (past(pack.first[company])) out.push(nothing()), next++;
  for (let day = pack.first[company]; day < end && next < days.length; day++) {
    if (breaks.length > 0 && breaks.includes(day)) [closes, shares, at, up, down] = [[], [], [], 0, 0];
    const close = closeOf(pack, company, day);
    const here = known(close);
    if (here) {
      const change = closes.length > 0 ? close - closes[closes.length - 1] : 0;
      closes.push(close);
      shares.push(sharesOf(pack, company, day));
      at.push(day);
      // Wilder: the plain average of the first 14 changes, and from then on 13 parts of it and one of the new one.
      const n = closes.length - 1;
      const smooth = (of: number, one: number) => (n <= RSI ? of + one / RSI : (of * (RSI - 1) + one) / RSI);
      if (n > 0) [up, down] = [smooth(up, Math.max(change, 0)), smooth(down, Math.max(-change, 0))];
    }
    if (days[next] !== day) continue;
    next++;
    out.push(here ? { ...fromCloses(closes, shares, at, up, down), officers: officers(company, day) } : nothing());
  }
  while (out.length < days.length) out.push(nothing());
  return out;
}

const mean = (list: number[], from: number) => {
  let sum = 0;
  for (let i = from; i < list.length; i++) sum += list[i];
  return sum / (list.length - from);
};

function fromCloses(closes: number[], shares: number[], at: number[], up: number, down: number): Omit<Values, "officers"> {
  const last = closes.length - 1;
  /** Whether the last so many closes are there and reach back no further than they should: one day in twenty may be missing. */
  const has = (many: number) => many <= closes.length && at[last] - at[last + 1 - many] <= many - 1 + Math.ceil(many / 20);
  const against = (many: number) => (has(many) ? closes[last] / mean(closes, closes.length - many) - 1 : NaN);
  let [volatility, fall] = [NaN, NaN];
  if (has(YEAR + 1)) {
    let [sum, squares] = [0, 0];
    for (let i = last + 1 - YEAR; i <= last; i++) {
      const move = Math.log(closes[i] / closes[i - 1]);
      sum += move;
      squares += move * move;
    }
    volatility = Math.sqrt(Math.max(0, (squares - (sum * sum) / YEAR) / (YEAR - 1)) * YEAR);
  }
  if (has(YEAR + 1)) {
    let highest = 0;
    fall = 0;
    for (let i = last - YEAR; i <= last; i++) {
      highest = Math.max(highest, closes[i]);
      fall = Math.min(fall, closes[i] / highest - 1);
    }
  }
  const usual = has(60) ? mean(shares, shares.length - 60) : NaN;
  return {
    average200: against(200),
    average50: against(50),
    trend: has(YEAR + 1) ? closes[last - MONTH] / closes[last - YEAR] - 1 : NaN,
    rsi: has(RSI + 1) && up + down > 0 ? (100 * up) / (up + down) : NaN,
    volatility,
    volume: usual > 0 ? mean(shares, shares.length - 5) / usual : NaN,
    fall,
  };
}

/** How many officers sold in the days up to this close. NaN when nobody can know it. */
export type Officers = (company: number, day: number) => number;
const DAY = 86_400_000;

/**
 * From the reports of a pack: each officer once, however often they sold, and by the moment it was public. Sales under
 * a plan made long before are left out. Not known before a company's people reported for as long as is looked back, and
 * where the data does not reach.
 */
export function officersOf(pack: Pack): Officers {
  const { recorded, closes, days, reportedSince, periods } = pack;
  const sales = new Map<number, { at: number; person: number }[]>();
  let told = false;
  for (const { type, company, at, about } of recorded) {
    if (type !== "insider" || about?.person === undefined) continue;
    told = true;
    if (about.side !== "sold" || about.planned || !["CEO", "CFO", "Officer"].includes(about.role!)) continue;
    const of = sales.get(company);
    if (of) of.push({ at, person: about.person });
    else sales.set(company, [{ at, person: about.person }]);
  }
  if (!told || !reportedSince) return () => NaN;
  const through = periods?.insider?.through ?? days[days.length - 1];
  return (company, day) => {
    const since = reportedSince[company];
    if (day < SOLD_IN || since === null || since > closes[day - SOLD_IN]) return NaN;
    // The reports of a day are public in the evening, after its close: those up to the day before are asked for.
    if (Date.parse(through) < Date.parse(days[day]) - DAY) return NaN;
    return new Set((sales.get(company) ?? []).filter((s) => s.at > closes[day - SOLD_IN] && s.at <= closes[day]).map((s) => s.person)).size;
  };
}
