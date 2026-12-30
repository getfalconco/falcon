/**
 * What the page of a company shows of its prices. Everything in this file is for those alone who may see prices: load.ts
 * asks once (lib/auth/price-views.ts), and for anybody else none of it runs.
 */
import { comparableCounts, inSharesOf, known, type Financials } from "@/lib/falcon/financials";
import { monthsBefore } from "../chart-range";
import { comparable } from "../workflows/pack";
import type { FilesPack } from "../workflows/pack-files";
import { moveAfter, type Release } from "./results";
import type { Looked } from "./stands-out";
import { multiplesOn, pastOf, splitsOf } from "./valuation";

/** Daily closes of one company, null where it did not trade. `cuts`: places from which the closes cannot be compared with those before. */
export type Closes = { days: string[]; closes: (number | null)[]; cuts: number[] };

/** Null when it has no close. A stock has one on the evening of its first day. */
export function closesOf(pack: Pick<FilesPack, "days" | "first" | "length" | "start" | "close" | "breaks">, place: number): Closes | null {
  const [first, start] = [pack.first[place], pack.start[place]];
  const all = Array.from(pack.close.subarray(start, start + pack.length[place]), (n) => (Number.isFinite(n) ? Number(n.toPrecision(7)) : null));
  const closes = all.slice(0, all.findLastIndex((n) => n !== null) + 1);
  if (closes.length === 0) return null;
  return { days: pack.days.slice(first, first + closes.length), closes, cuts: pack.breaks[place].map((d) => d - first).filter((i) => i > 0 && i < closes.length) };
}

export type Change = { name: "1 day" | "1 year"; /** A fraction, or null with `why`. */ change: number | null; why?: string };
export type LastClose = { day: string; close: number; /** The last day of all prices, when this one is older. */ behind: string | null; changes: Change[] };

/** So many days before the day a year ago a close still stands for it: holidays and a short halt, not a stock that did not trade for months. */
const NEAR = 10 * 86_400_000;
/** The place of the close a year before the last one, or -1 when it did not trade then. */
function yearBefore({ days, closes }: Closes): number {
  const from = monthsBefore(days[days.length - 1], 12);
  const at = days.findLastIndex((d, i) => d <= from && closes[i] !== null);
  return at >= 0 && Date.parse(from) - Date.parse(days[at]) <= NEAR ? at : -1;
}
/** From an earlier close to the last one, or why that is not known. Prices that begin later do not say that it was not traded before. */
function changeSince({ days, closes, cuts }: Closes, at: number): number | string {
  const last = closes.length - 1;
  if (at < 0) return days[0] <= monthsBefore(days[last], 12) ? "not traded a year ago" : "1 year not known";
  return cuts.some((c) => c > at && c <= last) ? "not known, split" : closes[last]! / closes[at]! - 1;
}

export function lastCloseOf(all: Closes, newest: string): LastClose {
  const last = all.closes.length - 1;
  const day = all.days[last];
  const change = (name: Change["name"], at: number): Change => {
    const n = changeSince(all, at);
    return typeof n === "number" ? { name, change: n } : { name, change: null, why: n };
  };
  return { day, close: all.closes[last]!, behind: day < newest ? newest : null, changes: [change("1 day", all.closes.slice(0, last).findLastIndex((n) => n !== null)), change("1 year", yearBefore(all))] };
}

/** What the rules of stands-out.ts look at besides the filings. */
export function pricedFacts(pack: FilesPack, place: number, f: Financials | null, closes: Closes | null, releases: Release[]): NonNullable<Looked["prices"]> {
  const last = pack.days.length - 1;
  const from = closes && closes.days[closes.days.length - 1] === pack.days[last] ? yearBefore(closes) : -1;
  const year = from >= 0 ? closes!.closes.slice(from).filter((n): n is number => n !== null) : [];
  const whole = year.length > 1 && comparable(pack, place, pack.first[place] + from, last);
  const counted = f && !f.foreign ? known(f.rows, "shares", 0, pack.closes[last]) : [];
  const now = counted.at(-1);
  const before = now && counted.findLast((r) => r.end <= monthsBefore(now.end, 11) && r.end >= monthsBefore(now.end, 14));
  const splits = splitsOf(pack, place);
  const [is, was] = now && before && comparableCounts(before, now, splits, f!.rows) ? [now, before].map((r) => inSharesOf(r, pack.days[last], splits, f!.rows)) : [];
  const multiples = f && multiplesOn(pack, place, f, last);
  return {
    year: whole ? { change: year[year.length - 1] / year[0] - 1, closes: year } : null,
    moves: releases.map(({ at }) => moveAfter(pack, place, at)).flatMap((m) => (m ? [m.move] : [])),
    // More than a year ago stays true when it issued others since. Fewer does not, so today's number has to be sure.
    shares: is && was && (is > was || multiples) ? { now: is, before: was } : null,
    now: multiples,
    past: f && pastOf(pack, place, f).profit,
  };
}
