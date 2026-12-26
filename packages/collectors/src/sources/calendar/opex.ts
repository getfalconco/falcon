/**
 * Options expiration days, computed (never fetched): the standard monthly
 * expiration is the third Friday of the month; when that Friday is an NYSE
 * holiday (Good Friday, Juneteenth) the options expire on the session before
 * it, normally the Thursday. March, June, September and December are the
 * quarterly expirations. Weekly Fridays only when asked for, with the same
 * holiday rule.
 *
 * Pure: no fs, no network, no clock.
 */

import { addDays, isNyseSession } from "../../shared/abnormal.ts";
import { prevSession } from "../../shared/earnings-events.ts";
import { allDayEvent, type MarketEvent } from "./events.ts";

export const OPEX_SOURCE = "Computed by Falcon: third Friday of the month, the session before when that Friday is an NYSE holiday";

const ymd = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

/** The third Friday of a month. Pure. */
export function thirdFriday(y: number, m: number): string {
  const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  return ymd(y, m, 1 + ((5 - first + 7) % 7) + 14);
}

/** The expiration day of a scheduled Friday: the Friday, or the session before it when it is a holiday. Pure. */
export function expirationFor(friday: string): string {
  return isNyseSession(friday) ? friday : prevSession(friday);
}

export type Expiration = { date: string; friday: string; kind: "monthly" | "quarterly" | "weekly"; moved: boolean };

/** Every expiration from `from` to `to` (New York dates, inclusive); weeklies only when `weeklies`. Pure. */
export function expirations(from: string, to: string, weeklies = false): Expiration[] {
  const out: Expiration[] = [];
  let y = Number(from.slice(0, 4));
  let m = Number(from.slice(5, 7));
  const monthly = new Set<string>();
  // One month before and after, so a moved expiration near the edges is not missed.
  for (let guard = 0; guard < 40; guard++) {
    const f = thirdFriday(y, m);
    monthly.add(f);
    const date = expirationFor(f);
    if (date >= from && date <= to) out.push({ date, friday: f, kind: m % 3 === 0 ? "quarterly" : "monthly", moved: date !== f });
    if (f > addDays(to, 7)) break;
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
  }
  if (weeklies) {
    const start = new Date(`${addDays(from, -1)}T12:00:00Z`);
    let f = addDays(addDays(from, -1), (5 - start.getUTCDay() + 7) % 7);
    for (; f <= addDays(to, 1); f = addDays(f, 7)) {
      if (monthly.has(f)) continue;
      const date = expirationFor(f);
      if (date >= from && date <= to) out.push({ date, friday: f, kind: "weekly", moved: date !== f });
    }
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

const TITLE: Record<Expiration["kind"], string> = { monthly: "Monthly options expiration", quarterly: "Quarterly options expiration", weekly: "Weekly options expiration" };

/** The calendar events of `expirations`. Pure. */
export function opexEvents(from: string, to: string, weeklies = false): MarketEvent[] {
  return expirations(from, to, weeklies).map((x) =>
    allDayEvent({
      id: `opex:${x.date}:${x.kind}`,
      type: "opex",
      ticker: null,
      title: TITLE[x.kind],
      date: x.date,
      timeLabel: null,
      details: {
        kind: x.kind,
        ...(x.moved ? { scheduledFriday: x.friday } : {}),
        notes: [
          ...(x.moved ? [`Moved from Friday ${x.friday}, an NYSE holiday`] : []),
          ...(x.kind === "quarterly" ? ["Quarterly expiration: stock index futures expire the same day"] : []),
        ],
      },
      source: OPEX_SOURCE,
      sourceUrl: null,
      status: "confirmed",
    }),
  );
}
