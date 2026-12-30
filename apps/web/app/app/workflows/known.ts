/**
 * What was known at a moment. A rule or a ranking only sees what was there by then: closes and volumes of days that had
 * closed, reports and news that were out. Whatever looks at prices for a box goes through here or through pack.ts, so
 * this is where looking ahead would have to be kept out, and is.
 *
 * The words that explain a check are only put together for the few events the page shows, so they come as functions.
 */
import { fullTime } from "../portfolio";
import { SIZES, type PositionKind, type Ranking, type Rule } from "./model";
import { USUAL, closeOf, comparable, filingOf, known, lastClose, reaches, sharesOf, sizeOf, whole, type Happening, type Pack } from "./pack";

/**
 * `unknown`: there is no telling whether the rule holds, so `ok` is false but it did not fail either. `noData`: it counts
 * as failed, and only because a figure is missing. `plain`: the same words without what was measured on prices, for lists
 * of whoever may not see that (stops.ts).
 */
export type Check = { ok: boolean; unknown?: true; noData?: true; say: () => string; plain?: () => string };

/** Closes whose average is the market's trend. */
const TREND = 200;

/** The change over so many trading days up to this close, as a fraction. NaN without both prices. */
function changeAt(pack: Pack, company: number, end: number, days: number) {
  const [now, then] = [closeOf(pack, company, end), closeOf(pack, company, end - days)];
  return known(now) && known(then) && comparable(pack, company, end - days, end) ? now / then - 1 : NaN;
}

/** Dollars traded a day, on average over the `days` days up to this close. NaN unless it traded on every one of them. */
function dollarsAt(pack: Pack, company: number, end: number, days: number) {
  let sum = 0;
  for (let day = end - days + 1; day <= end; day++) sum += closeOf(pack, company, day) * sharesOf(pack, company, day);
  return comparable(pack, company, end - days + 1, end) ? sum / days : NaN;
}

/** The date in New York of an instant, which late in the evening is not the one of its ISO string. */
export const dateOf = (instant: number) => fullTime(new Date(instant).toISOString()).replace(/, [\d:]+$/, "");
const count = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;
export const tradingDaysIn = (n: number) => count(n, "trading day");
const tidy = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: n < 1 ? 2 : 1 });
/** "$1.2 million", "$45,300", "EUR 1.2 million" */
export function money(n: number, currency = "USD") {
  const [by, word] = n >= 1e9 ? [1e9, " billion"] : n >= 1e6 ? [1e6, " million"] : [1, ""];
  return `${currency === "USD" ? "$" : `${currency} `}${(n / by).toLocaleString("en-US", { maximumFractionDigits: by === 1 ? 0 : 1 })}${word}`;
}
/** In million dollars. */
const millions = (n: number) => `$${tidy(n)} million`;

/** `at` is the moment the rule looks: that of the event, or a later one after a "wait". `holds`: the position in its stock then. */
export function checkRule(rule: Rule, h: Happening, at: number, pack: Pack, holds: PositionKind | null): Check {
  const { company } = h;
  switch (rule.rule) {
    case "size": {
      const size = sizeOf(pack, company, lastClose(pack, at));
      return { ok: size === rule.is, ...(size === null && { noData: true as const }), say: () => (size === null ? "Not enough history: its size needs 60 trading days" : `The dollars traded in it a day were ${SIZES[size]}${size === rule.is ? "" : `, not ${SIZES[rule.is]}`}`) };
    }
    case "sector": {
      const sector = pack.sectors[company];
      return { ok: sector === rule.is, ...(sector === "Unknown" && { noData: true as const }), say: () => `Its sector is ${sector === "Unknown" ? "not known" : sector}${sector === rule.is ? "" : `, not ${rule.is}`}` };
    }
    case "news": {
      const newsAt = filingOf(pack, h)?.newsAt;
      if (newsAt === undefined) return { ok: true, say: () => "This is a date, a price or a volume, so there is no news to find" };
      const found = newsAt !== null && newsAt <= at;
      return { ok: !found, say: () => (found ? `The scanned news already had it on ${dateOf(newsAt)}` : "The scanned news did not have it by then") };
    }
    case "held": {
      const holding = holds !== null && (!rule.of || rule.of === holds);
      const here = holds === null ? "It was not in the portfolio" : rule.of && !holding ? `It was in the portfolio, but ${holds} and not ${rule.of}` : rule.of ? `A ${holds} position in it was in the portfolio` : "It was already in the portfolio";
      return { ok: holding === rule.is, say: () => here };
    }
    case "move": {
      const change = changeAt(pack, company, lastClose(pack, at), rule.days);
      if (Number.isNaN(change)) return { ok: false, noData: true, say: () => `There is no price from ${rule.days} trading days before to compare with` };
      const ok = reaches(rule.way === "fell" ? -change : change, rule.percent);
      const had = `had to ${rule.way === "fell" ? "fall" : "rise"} at least ${rule.percent}%`;
      return { ok, say: () => `Its price ${change < 0 ? "fell" : "rose"} ${whole(change)} in ${tradingDaysIn(rule.days)}${ok ? "" : `, and ${had}`}`, plain: () => `Its price ${ok ? rule.way : had}${ok ? ` at least ${rule.percent}%` : ""} in ${tradingDaysIn(rule.days)}` };
    }
    case "volume": {
      const dollars = dollarsAt(pack, company, lastClose(pack, at), USUAL);
      if (Number.isNaN(dollars)) return { ok: false, noData: true, say: () => `Not enough history: it needs ${USUAL} days of trading before` };
      const ok = Math.round(dollars) >= Math.round(rule.millions * 1e6);
      return { ok, say: () => `${millions(dollars / 1e6)} of its shares traded a day${ok ? "" : `, and it had to be at least ${millions(rule.millions)}`}`, plain: () => `${ok ? "At" : "The dollars traded in it a day had to be at"} least ${millions(rule.millions)}${ok ? " of its shares traded a day" : ""}` };
    }
    case "trend": {
      const { last, mean, closes } = trendAt(pack, lastClose(pack, at));
      if (closes < TREND) return { ok: false, noData: true, say: () => `Not enough history: only ${count(closes, "close")} of the S&P 500, and it needs ${TREND}` };
      const is = last > mean ? "above" : last < mean ? "below" : "at";
      return { ok: is === rule.is, say: () => `${pack.benchmark === null ? "The S&P 500" : `${pack.tickers[pack.benchmark]}, a fund that follows the S&P 500,`} was ${is} its ${TREND}-day average` };
    }
    case "debt": {
      const report = pack.reports?.[company]?.findLast((r) => r.at <= at);
      const { debt, cash, currency, until = Infinity } = report ?? { debt: null, cash: null };
      const not = (what: string) => ({ ok: false, unknown: true as const, say: () => what });
      if (!report || (debt === null && cash === null)) return not("Its debt and cash are not known");
      if (debt === null || cash === null) return not(`Its ${debt === null ? "debt" : "cash"} is not known`);
      if (at > until) return not("Its last report is too old to tell its debt and cash");
      const limit = rule.times * cash;
      return { ok: rule.is === "more" ? debt > limit : debt < limit, say: () => `Its last report had ${money(debt, currency)} of debt and ${money(cash, currency)} of cash` };
    }
  }
}

const trends = new WeakMap<Pack, Map<number, { last: number; mean: number; closes: number }>>();
/** The S&P 500 at this close, and its average. Worked out once a day, not once an event. */
function trendAt(pack: Pack, day: number) {
  let days = trends.get(pack);
  if (!days) trends.set(pack, (days = new Map()));
  let trend = days.get(day);
  if (!trend) {
    const { index } = pack;
    const end = index.length - pack.days.length + day + 1;
    let sum = 0;
    for (let i = Math.max(0, end - TREND); i < end; i++) sum += index[i];
    trend = { last: index[end - 1], mean: sum / TREND, closes: Math.max(0, end) };
    days.set(day, trend);
  }
  return trend;
}

/** What "top signals" ranks by: higher is better. NaN when there is not enough history. */
export function valueOf(by: Ranking, days: number, company: number, pack: Pack, at: number): number {
  const end = lastClose(pack, at);
  if (by === "volume") return dollarsAt(pack, company, end, days);
  const change = changeAt(pack, company, end, days);
  return by === "move" ? Math.abs(change) : by === "fell" ? -change : change;
}
export const valueText = (by: Ranking, value: number) => (by === "volume" ? `${millions(value / 1e6)} a day` : by === "move" ? `a move of ${whole(value)}` : `${value < 0 === (by === "fell") ? "a rise" : "a fall"} of ${whole(value)}`);
