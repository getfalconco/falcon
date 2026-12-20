/**
 * The Markets page's "This week": the US calendar's earnings and macro
 * releases for Monday to Friday, plus NYSE holidays and early closes.
 * Earnings of the member's holdings come first on their day, marked "Yours";
 * the rest of a day's reports fold into one line of the biggest few.
 *
 * Pure: the instant and the events are parameters.
 */

import type { MarketEvent } from "../calendar/client";
import { isNyseEarlyClose, isNyseSession, nyInstantMs } from "../../../../packages/engine/src/study/abnormal.ts";
import { nyDate } from "../workspace/market-status";
import type { WeekRow } from "./fixture";

const DAY_MS = 86_400_000;
const addDays = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T12:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

/** Monday to Friday of this New York week; on a weekend, the coming one. */
export function weekDays(nowMs: number): string[] {
  const today = nyDate(nowMs);
  const dow = new Date(`${today}T12:00:00Z`).getUTCDay();
  const monday = dow === 0 ? addDays(today, 1) : dow === 6 ? addDays(today, 2) : addDays(today, 1 - dow);
  return [0, 1, 2, 3, 4].map((i) => addDays(monday, i));
}

/** The holiday's name by its date (NYSE's list), "Holiday" when it is none of them. */
export function holidayName(ymd: string): string {
  const [, m, d] = ymd.split("-").map(Number) as [number, number, number];
  if (m === 1) return d <= 2 ? "New Year's Day" : "MLK Day";
  if (m === 2) return "Presidents' Day";
  if (m === 3 || m === 4) return "Good Friday";
  if (m === 5) return "Memorial Day";
  if (m === 6) return "Juneteenth";
  if (m === 7) return "Independence Day";
  if (m === 9) return "Labor Day";
  if (m === 11) return "Thanksgiving";
  if (m === 12) return d >= 24 ? "Christmas" : "New Year's Day";
  return "Holiday";
}

/** Releases that move the whole market. */
const HIGH_IMPACT = /FOMC|\bCPI\b|\bPCE\b|Employment Situation|payrolls|\bGDP\b|Consumer Price|Personal Income/i;

/** How many other companies' reports a day's line names. */
const OTHERS_SHOWN = 3;

export function sessionRows(days: readonly string[]): WeekRow[] {
  const out: WeekRow[] = [];
  for (const d of days) {
    if (!isNyseSession(d)) out.push({ id: `closed:${d}`, date: d, kind: "closed", text: `Market closed · ${holidayName(d)}`, tickers: [], time: null, high: false, url: null });
    else if (isNyseEarlyClose(d)) out.push({ id: `early:${d}`, date: d, kind: "early", text: "Early close · 1:00 PM ET", tickers: [], time: null, high: false, url: null });
  }
  return out;
}

export function weekRows(events: readonly MarketEvent[], days: readonly string[], held: ReadonlySet<string>): WeekRow[] {
  const inWeek = new Set(days);
  const out: WeekRow[] = [...sessionRows(days)];
  for (const d of days) {
    const today = events.filter((e) => e.date === d && inWeek.has(e.date));
    for (const e of today.filter((x) => x.type === "macro")) {
      out.push({ id: e.id, date: d, kind: "macro", text: e.title, tickers: [], time: e.timeLabel, high: HIGH_IMPACT.test(e.title), url: e.sourceUrl });
    }
    const earnings = today.filter((x) => x.type === "earnings" && x.ticker);
    for (const e of earnings.filter((x) => held.has(x.ticker!))) {
      out.push({ id: e.id, date: d, kind: "earnings", text: "Earnings", tickers: [e.ticker!], time: earningsTime(e.timeLabel), high: false, url: e.sourceUrl });
    }
    const others = earnings.filter((x) => !held.has(x.ticker!)).map((x) => x.ticker!);
    if (others.length) {
      const more = others.length - OTHERS_SHOWN;
      out.push({
        id: `earnings:${d}`,
        date: d,
        kind: "earnings",
        text: more > 0 ? `Earnings (+${more} more)` : "Earnings",
        tickers: others.slice(0, OTHERS_SHOWN),
        time: null,
        high: false,
        url: null,
      });
    }
  }
  return sortRows(out);
}

/** By day; on a day, holidays first, then macro, then earnings. */
export function sortRows(rows: WeekRow[]): WeekRow[] {
  const order = { closed: 0, early: 1, macro: 2, earnings: 3 } as const;
  return [...rows].sort((a, b) => a.date.localeCompare(b.date) || order[a.kind] - order[b.kind]);
}

function earningsTime(label: string | null): string | null {
  if (label === "BMO") return "before open";
  if (label === "AMC") return "after close";
  return label;
}

const ET_TIME = /\b(\d{1,2}):(\d{2}) (AM|PM) ET\b/g;

/**
 * New York times in a row's text ("Early close · 1:00 PM ET", "8:30 AM ET")
 * on the viewer's own clock: `format` turns the instant into their time
 * ("21:00" in Istanbul). Text without one comes back unchanged.
 */
export function etToLocal(ymd: string, text: string, format: (ms: number) => string): string {
  return text.replace(ET_TIME, (_, h: string, m: string, ap: string) => {
    const hour = (Number(h) % 12) + (ap === "PM" ? 12 : 0);
    return format(nyInstantMs(ymd, hour * 60 + Number(m)));
  });
}
