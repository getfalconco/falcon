/**
 * "What stands out": at most three sentences about a company, from the fixed rules below and nothing else. Each says the
 * number that made it true. No model writes here and nothing is advice.
 *
 * Good and bad count the same: every rule for one side has one for the other, with a limit chosen so that about as many
 * companies reach it. Which three are shown is decided by `share` alone, how many companies of all it was true for when
 * the rules were made (4,970 companies, data up to 24 December 2026): the rarest first, one of each topic.
 *
 * What is not known breaks a rule, and so does a quarter that Falcon worked out where a rule goes from quarter to quarter.
 */
import type { Financials, Row } from "@/lib/falcon/financials";
import { monthsBefore } from "../chart-range";
import { fullDate } from "../portfolio";
import { money } from "../workflows/known";
import type { CompanyRecords } from "../workflows/pack-files";
import { endName } from "./bars";
import { currencyOf, isOld, lastOf, newestEnd, twelveMonths } from "./figures";
import { insidersOf } from "./insiders";
import type { Sheet } from "./sheet";
import type { Multiples, Past } from "./valuation";

/** What a rule can look at. `prices` is only there for those who may see what comes from prices. */
export type Looked = {
  today: string;
  f: Financials | null;
  records: CompanyRecords | null;
  sheet: Sheet | null;
  /** Its filings of the last months, by the Workflows page's kinds. */
  filed: { type: string; at: number }[];
  prices?: {
    /** The change of the close over a year, and the closes of that year, the newest last. */
    year: { change: number; closes: number[] } | null;
    /** After each of the last results, the newest first. */
    moves: (number | null)[];
    /** Shares today and a year before, in shares of today. */
    shares: { now: number; before: number } | null;
    now: Multiples | null;
    past: Past | null;
  };
};

type Rule = {
  id: string;
  /** Only one sentence for each. */
  topic: "sales" | "profit" | "money" | "insiders" | "filings" | "shares" | "price" | "results" | "valuation";
  side: "good" | "bad";
  /** Whether it needs prices. */
  prices: boolean;
  /** In percent, how many companies it was true for. */
  share: number;
  say: (k: Looked) => string | null;
};

const pct = (n: number) => `${(Math.abs(n) * 100).toLocaleString("en-US", { maximumFractionDigits: Math.abs(n) < 0.1 ? 1 : 0 })}%`;
const isFiled = (r: Row | null | undefined): r is Row => !!r && !r.worked;
const reports = (k: Looked) => (k.f && !isOld(k.f, k.today) ? k.f : null);

/** The quarter that the newest report is about, for a sentence: there can be a newer one that SEC's data does not have yet. */
const quarter = (k: Looked) => endName(newestEnd(k.f!)!);

/** Each of the last quarters against the same one a year before, the newest first, up to the first that was not filed as such. */
function salesByQuarter(k: Looked): number[] {
  const f = reports(k);
  const rows = f ? lastOf(f, "revenue", 3, 12) : [];
  const changes: number[] = [];
  for (let i = rows.length - 1; i >= 4; i--) {
    const [now, before] = [rows[i], rows[i - 4]];
    if (!isFiled(now) || !isFiled(before) || before.value <= 0) break;
    changes.push(now.value / before.value - 1);
  }
  return changes;
}
/** How many of the newest entries in a row are so. */
const run = <T>(all: T[], is: (one: T) => boolean) => {
  const end = all.findIndex((one) => !is(one));
  return end < 0 ? all.length : end;
};
const years = (k: Looked, figure: "revenue" | "netIncome" | "freeCash") => (reports(k) ? lastOf(k.f!, figure, 12, 7).toReversed() : []);
/** How many years in a row sales went one way. */
const salesYears = (k: Looked, up: boolean) => {
  const all = years(k, "revenue");
  return run(all.slice(0, -1).map((now, i) => [now, all[i + 1]] as const), ([now, before]) => !!now && !!before && before.value > 0 && (up ? now.value > before.value : now.value < before.value));
};
const profitYears = (k: Looked, made: boolean) => run(years(k, "netIncome"), (r) => !!r && (made ? r.value > 0 : r.value < 0));
/** The last quarter's profit and the one a year before, both filed as such. */
function profits(k: Looked): [now: Row, before: Row] | null {
  const rows = reports(k) ? lastOf(k.f!, "netIncome", 3, 5) : [];
  const [before, now] = [rows[0], rows[4]];
  return isFiled(now) && isFiled(before) ? [now, before] : null;
}
/** The last year's profit in one unit of sales, and the year before's. */
function margins(k: Looked): [now: number, before: number, end: string] | null {
  const [sales, profit] = [years(k, "revenue"), years(k, "netIncome")];
  const of = (i: number) => (sales[i] && profit[i] && sales[i]!.value > 0 ? profit[i]!.value / sales[i]!.value : null);
  const [now, before] = [of(0), of(1)];
  return now === null || before === null || Math.abs(now) > 1 || Math.abs(before) > 1 ? null : [now, before, sales[0]!.end];
}
function sheet(k: Looked) {
  const s = k.sheet;
  return s && !s.old && s.debt !== null && s.cash !== null ? { debt: s.debt, cash: s.cash, currency: s.currency } : null;
}
const insiders = (k: Looked) => (k.records?.through.insider ? insidersOf(k.records.insider, k.records.through.insider) : null);
const filedLately = (k: Looked, types: string[]) => k.filed.findLast((e) => types.includes(e.type) && e.at >= Date.parse(monthsBefore(k.today, 3)));

const BAD_FILINGS: Record<string, string> = {
  restate: "it told SEC that earlier financial statements should no longer be relied on",
  late: "it told SEC that a report will be late",
  delist: "it filed a notice about its listing",
  debt: "it told SEC that a debt became due early or grew",
};
const day = (at: number) => fullDate(new Date(at).toLocaleDateString("en-CA", { timeZone: "America/New_York" }));

export const RULES: Rule[] = [
  { id: "sales far up", topic: "sales", side: "good", prices: false, share: 7.5, say: (k) => over(salesByQuarter(k)[0], 0.5, (n) => `Sales of the quarter to ${quarter(k)} were ${pct(n)} higher than a year before.`) },
  { id: "sales far down", topic: "sales", side: "bad", prices: false, share: 5.5, say: (k) => over(-salesByQuarter(k)[0], 0.15, (n) => `Sales of the quarter to ${quarter(k)} were ${pct(n)} lower than a year before.`) },
  { id: "sales up each quarter", topic: "sales", side: "good", prices: false, share: 6.9, say: (k) => many(salesByQuarter(k), (n) => n >= 0.2, 3, (all) => `Sales were at least ${pct(Math.floor(Math.min(...all) * 100) / 100)} higher than a year before in each of the last ${all.length} quarters up to ${quarter(k)}.`) },
  { id: "sales down each quarter", topic: "sales", side: "bad", prices: false, share: 3.9, say: (k) => many(salesByQuarter(k), (n) => n <= -0.03, 3, (all) => `Sales were at least ${pct(Math.floor(-Math.max(...all) * 100) / 100)} lower than a year before in each of the last ${all.length} quarters up to ${quarter(k)}.`) },
  { id: "sales up each year", topic: "sales", side: "good", prices: false, share: 10.0, say: (k) => over(salesYears(k, true), 6, (n) => `Sales have grown in each of the last ${n} years.`) },
  { id: "sales down each year", topic: "sales", side: "bad", prices: false, share: 7.1, say: (k) => over(salesYears(k, false), 3, (n) => `Sales have fallen in each of the last ${n} years.`) },
  { id: "from loss to profit", topic: "profit", side: "good", prices: false, share: 7.5, say: (k) => turned(k, true) },
  { id: "from profit to loss", topic: "profit", side: "bad", prices: false, share: 5.1, say: (k) => turned(k, false) },
  { id: "margin up", topic: "profit", side: "good", prices: false, share: 9.6, say: (k) => margin(k, (n) => n >= 0.1) },
  { id: "margin down", topic: "profit", side: "bad", prices: false, share: 7.9, say: (k) => margin(k, (n) => n <= -0.1) },
  { id: "profit each year", topic: "profit", side: "good", prices: false, share: 26.3, say: (k) => over(profitYears(k, true), 6, (n) => `It has made a profit in each of the last ${n} years.`) },
  { id: "loss each year", topic: "profit", side: "bad", prices: false, share: 20.1, say: (k) => over(profitYears(k, false), 5, (n) => `It has made a loss in each of the last ${n} years.`) },
  { id: "far more cash than debt", topic: "money", side: "good", prices: false, share: 6.6, say: (k) => against(k, "cash") },
  { id: "far more debt than cash", topic: "money", side: "bad", prices: false, share: 9.1, say: (k) => against(k, "debt") },
  { id: "much free cash", topic: "money", side: "good", prices: false, share: 7.8, say: (k) => {
    const [free, sales] = sums(k);
    return free && sales && sales.value > 0 ? over(free.value / sales.value, FREE_SHARE, (n) => `${pct(n)} of the sales in the 12 months to ${endName(sales.end)} were left over as free cash flow.`) : null;
  } },
  { id: "cash for less than a year", topic: "money", side: "bad", prices: false, share: 10.5, say: (k) => {
    const [free, , currency] = sums(k);
    const has = sheet(k);
    return free && has && has.currency === currency && free.value < 0 && has.cash < -free.value ? `In the 12 months to ${endName(free.end)}, ${money(-free.value, currency)} more went out than came in. It has ${money(has.cash, currency)} of cash.` : null;
  } },
  { id: "insiders bought", topic: "insiders", side: "good", prices: false, share: 6.2, say: (k) => {
    const all = insiders(k);
    return all && all.bought.reports >= 3 && all.bought.value >= INSIDERS.bought && all.bought.value > all.sold.value ? `Insiders reported buying shares for ${money(all.bought.value)} in the last 6 months, in ${all.bought.reports} reports.` : null;
  } },
  { id: "insiders sold", topic: "insiders", side: "bad", prices: false, share: 6.2, say: (k) => {
    const all = insiders(k);
    return all && all.sold.reports >= 3 && all.sold.value >= INSIDERS.sold && all.sold.value > all.bought.value ? `Insiders reported selling shares for ${money(all.sold.value)} in the last 6 months, in ${all.sold.reports} reports. Sales planned long before are not in it.` : null;
  } },
  { id: "buyback", topic: "filings", side: "good", prices: false, share: 3.0, say: (k) => {
    const last = k.records?.buybacks[0];
    return last && last.amount !== null && last.at >= Date.parse(monthsBefore(k.today, 3)) ? `It announced ${last.kind === "new" ? "a buyback" : "more money for its buyback"} of ${money(last.amount)} on ${day(last.at)}.` : null;
  } },
  { id: "bad notice", topic: "filings", side: "bad", prices: false, share: 6.3, say: (k) => {
    const last = filedLately(k, Object.keys(BAD_FILINGS));
    return last ? `On ${day(last.at)} ${BAD_FILINGS[last.type]}.` : null;
  } },
  { id: "fewer shares", topic: "shares", side: "good", prices: true, share: 7.6, say: (k) => shares(k, (n) => -n, 0.04, "fewer") },
  { id: "more shares", topic: "shares", side: "bad", prices: true, share: 9.7, say: (k) => shares(k, (n) => n, 0.3, "more") },
  { id: "price far up", topic: "price", side: "good", prices: true, share: 9.0, say: (k) => over(k.prices?.year?.change ?? NaN, 0.5, (n) => `Its price is ${pct(n)} higher than a year ago.`) },
  { id: "price far down", topic: "price", side: "bad", prices: true, share: 12.8, say: (k) => over(-(k.prices?.year?.change ?? NaN), 0.7, (n) => `Its price is ${pct(n)} lower than a year ago.`) },
  { id: "highest close", topic: "price", side: "good", prices: true, share: 1.7, say: (k) => (extreme(k, Math.max) ? "The last close is the highest of the last 12 months." : null) },
  { id: "lowest close", topic: "price", side: "bad", prices: true, share: 2.5, say: (k) => (extreme(k, Math.min) ? "The last close is the lowest of the last 12 months." : null) },
  { id: "up after results", topic: "results", side: "good", prices: true, share: 1.8, say: (k) => over(moves(k, 1), 5, (n) => `Its price rose after each of the last ${n} results.`) },
  { id: "down after results", topic: "results", side: "bad", prices: true, share: 2.9, say: (k) => over(moves(k, -1), 5, (n) => `Its price fell after each of the last ${n} results.`) },
  { id: "cheaper than before", topic: "valuation", side: "good", prices: true, share: 4.4, say: (k) => valued(k, false) },
  { id: "dearer than before", topic: "valuation", side: "bad", prices: true, share: 2.2, say: (k) => valued(k, true) },
];

const FREE_SHARE = 0.2;
/** Dollars in six months. Insiders are often paid in shares and sell them, so far more is needed on that side to stand out. */
const INSIDERS = { bought: 250_000, sold: 8_000_000 };
const TIMES = { cash: 20, debt: 20 };
/** Quarter ends that a price has to be outside of. */
const PAST_ENDS = 6;

const over = (n: number, least: number, say: (n: number) => string) => (n >= least ? say(n) : null);
const many = (all: number[], is: (n: number) => boolean, least: number, say: (all: number[]) => string) => {
  const n = run(all, is);
  return n >= least ? say(all.slice(0, n)) : null;
};
function turned(k: Looked, up: boolean) {
  const [now, before] = profits(k) ?? [];
  if (!now || !before || now.currency !== before.currency) return null;
  const say = (r: Row) => money(Math.abs(r.value), r.currency);
  if (up && before.value < 0 && now.value > 0) return `The last quarter made a profit of ${say(now)}. The same quarter a year before made a loss of ${say(before)}.`;
  return !up && before.value > 0 && now.value < 0 ? `The last quarter made a loss of ${say(now)}. The same quarter a year before made a profit of ${say(before)}.` : null;
}
function margin(k: Looked, is: (change: number) => boolean) {
  const [now, before, end] = margins(k) ?? [];
  if (now === undefined || before === undefined || !is(now - before)) return null;
  const of = (n: number) => `a ${n < 0 ? "loss" : "profit"} of ${pct(n)} of sales`;
  return `The year to ${endName(end!)} had ${of(now)}, the year before ${of(before)}.`;
}
function against(k: Looked, more: "cash" | "debt") {
  const has = sheet(k);
  if (!has) return null;
  const less = more === "cash" ? "debt" : "cash";
  // Cash that is being used up is not what this is about.
  if (more === "cash" && !((sums(k)[0]?.value ?? -1) >= 0)) return null;
  if (more === "cash" && has.debt === 0 && has.cash > 0) return `It has ${money(has.cash, has.currency)} of cash and no debt.`;
  if (has[less] <= 0) return null;
  return over(has[more] / has[less], TIMES[more], (n) => `Its ${more} of ${money(has[more], has.currency)} is ${Math.floor(n).toLocaleString("en-US")} times its ${less} of ${money(has[less], has.currency)}.`);
}
const sums = (k: Looked) => {
  const f = reports(k);
  return [f && twelveMonths(f, "freeCash"), f && twelveMonths(f, "revenue"), f ? currencyOf(f) : ""] as const;
};
const shares = ({ prices }: Looked, way: (n: number) => number, least: number, word: string) => (prices?.shares ? over(way(prices.shares.now / prices.shares.before - 1), least, (n) => `There are ${pct(n)} ${word} shares than a year before.`) : null);
const extreme = ({ prices }: Looked, of: (...n: number[]) => number) => {
  const all = prices?.year?.closes;
  return !!all && all.length > 1 && all[all.length - 1] === of(...all) && all[0] !== all[all.length - 1];
};
const moves = ({ prices }: Looked, way: 1 | -1) => run(prices?.moves ?? [], (n) => n !== null && n * way > 0);
function valued({ prices }: Looked, above: boolean) {
  const [now, past] = [prices?.now?.profit, prices?.past];
  if (typeof now !== "number" || !past || past.count < PAST_ENDS || !(above ? now > past.high : now < past.low / 1.1)) return null;
  const n = (x: number) => Math.round(x).toLocaleString("en-US");
  return `Its price is ${n(now)} times its yearly profit. At the last ${past.count} quarter ends it was between ${n(past.low)} and ${n(past.high)} times.`;
}

export const MOST = 3;
/** The rarest rules that are true, one of each topic. Empty when nothing stands out. */
export function standsOut(k: Looked): { id: string; text: string }[] {
  const topics = new Set<string>();
  return RULES.filter((r) => !r.prices || k.prices)
    .toSorted((a, b) => a.share - b.share)
    .flatMap((r) => {
      const text = topics.size < MOST && !topics.has(r.topic) ? r.say(k) : null;
      if (text) topics.add(r.topic);
      return text ? [{ id: r.id, text }] : [];
    });
}
