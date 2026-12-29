/**
 * What the page of a company shows of its prices. Everything in this file is for those alone who may see prices: load.ts
 * asks once (lib/auth/price-views.ts), and for anybody else none of it runs.
 */
import { inSharesOf, known, type Financials } from "@/lib/falcon/financials";
import { monthsBefore } from "../chart-range";
import { comparable } from "../workflows/pack";
import type { FilesPack } from "../workflows/pack-files";
import { moveAfter, type Release } from "./results";
import type { Looked } from "./stands-out";
import { multiplesOn, pastOf, splitsOf } from "./valuation";

/** Daily closes of one company, null where it did not trade. `cuts`: places from which the closes cannot be compared with those before. */
export type Closes = { days: string[]; closes: (number | null)[]; cuts: number[]; marks: Mark[] };
/** A day with filings. `at`: its place among the days. */
export type Mark = { at: number; filed: { type: string; text: string; url: string; on: string }[] };

/** Marked by its kind, unless one kind would cover the line: some banks file hundreds of prospectuses a year. */
const MOST_OF_A_KIND = 12;
const YEAR = 365 * 86_400_000;
const inNewYork = (at: number) => new Date(at).toLocaleDateString("en-CA", { timeZone: "America/New_York" });

/** Null when it has no closes. An event of a day without trading is marked on the next day with it. `left`: kinds with too many to mark. */
export function closesOf(pack: Pick<FilesPack, "days" | "first" | "length" | "start" | "close" | "closes" | "breaks" | "recorded" | "filing">, place: number): (Closes & { left: string[] }) | null {
  const [first, start] = [pack.first[place], pack.start[place]];
  const all = Array.from(pack.close.subarray(start, start + pack.length[place]), (n) => (Number.isFinite(n) ? Number(n.toPrecision(7)) : null));
  const closes = all.slice(0, all.findLastIndex((n) => n !== null) + 1);
  if (closes.length < 2) return null;
  const days = pack.days.slice(first, first + closes.length);
  // What insiders trade has its own list and would cover everything.
  const own = pack.recorded.flatMap(({ type, company, at }, n) => (company === place && type !== "insider" ? [{ type, at, n }] : []));
  const recent = pack.closes[pack.days.length - 1] - YEAR;
  const left = [...new Set(own.map((e) => e.type))].filter((type) => own.filter((e) => e.type === type && e.at >= recent).length > MOST_OF_A_KIND);
  const marks = new Map<number, Mark["filed"]>();
  for (const { type, at, n } of own) {
    if (left.includes(type)) continue;
    const on = inNewYork(at);
    const day = on < days[0] ? -1 : days.findIndex((d) => d >= on);
    const { text, url } = pack.filing(n);
    if (day >= 0 && url) marks.set(day, [...(marks.get(day) ?? []), { type, text, url, on }]);
  }
  return { days, closes, cuts: pack.breaks[place].map((d) => d - first).filter((i) => i > 0 && i < closes.length), marks: [...marks].map(([at, filed]) => ({ at, filed })).sort((a, b) => a.at - b.at), left };
}

export type Change = { name: "1 day" | "1 month" | "1 year"; /** A fraction, or null with `why`. */ change: number | null; why?: string };
export type LastClose = { day: string; close: number; /** The last day of all prices, when this one is older. */ behind: string | null; changes: Change[] };

/** The close on a day or the last one before it, among closes that can be compared with the last. */
function changeSince({ days, closes, cuts }: Closes, from: string | null): number | string {
  const last = closes.length - 1;
  const at = from === null ? closes.slice(0, last).findLastIndex((n) => n !== null) : days.findLastIndex((d, i) => d <= from && closes[i] !== null);
  if (at < 0) return "Not traded then";
  return cuts.some((c) => c > at && c <= last) ? "Not known" : closes[last]! / closes[at]! - 1;
}

export function lastCloseOf(all: Closes, newest: string): LastClose {
  const last = all.closes.length - 1;
  const day = all.days[last];
  const change = (name: Change["name"], from: string | null): Change => {
    const n = changeSince(all, from);
    return typeof n === "number" ? { name, change: n } : { name, change: null, why: n };
  };
  return { day, close: all.closes[last]!, behind: day < newest ? newest : null, changes: [change("1 day", null), change("1 month", monthsBefore(day, 1)), change("1 year", monthsBefore(day, 12))] };
}

/** What the rules of stands-out.ts look at besides the filings. */
export function pricedFacts(pack: FilesPack, place: number, f: Financials | null, closes: Closes | null, releases: Release[]): NonNullable<Looked["prices"]> {
  const last = pack.days.length - 1;
  const from = closes && closes.days[closes.days.length - 1] === pack.days[last] ? closes.days.findLastIndex((d, i) => d <= monthsBefore(pack.days[last], 12) && closes.closes[i] !== null) : -1;
  const year = from >= 0 ? closes!.closes.slice(from).filter((n): n is number => n !== null) : [];
  const whole = year.length > 1 && comparable(pack, place, pack.first[place] + from, last);
  const counted = f && !f.foreign ? known(f.rows, "shares", 0, pack.closes[last]) : [];
  const now = counted.at(-1);
  const before = now && counted.findLast((r) => r.end <= monthsBefore(now.end, 11) && r.end >= monthsBefore(now.end, 14));
  const [is, was] = [now, before].map((r) => (r ? inSharesOf(r, pack.days[last], splitsOf(pack, place), counted) : null));
  return {
    year: whole ? { change: year[year.length - 1] / year[0] - 1, closes: year } : null,
    moves: releases.map(({ at }) => moveAfter(pack, place, at)).flatMap((m) => (m ? [m.move] : [])),
    shares: is && was ? { now: is, before: was } : null,
    now: f && multiplesOn(pack, place, f, last),
    past: f && pastOf(pack, place, f).profit,
  };
}
