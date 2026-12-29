/** Days and times as the Events page says them. A day is always a New York day. Pure. */
import { isFilingDay } from "../data/health";
import { STRENGTHS } from "./types";
import { strengthsOf, type EventFilters } from "./filters";

const NEW_YORK_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", dateStyle: "short" });
const CLOCK = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const HEADING = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric", year: "numeric" });

/** The New York day of a moment, like 2026-12-28. */
export const dayOf = (at: Date) => NEW_YORK_DAY.format(at);
/** The New York time of a moment, like 16:05. */
export const timeOf = (at: string) => CLOCK.format(new Date(at));
/** Monday, December 28, 2026, for a day like 2026-12-28. */
export const dayName = (day: string) => HEADING.format(new Date(day));

const list = (words: string[]) => (words.length > 1 ? `${words.slice(0, -1).join(", ")} or ${words.at(-1)}` : (words[0] ?? ""));

/**
 * Why the newest events are not today's, or null when they are, or when somebody looks for something else than the
 * newest. It names only the strengths that are shown: there may be others today.
 */
export function noneToday(f: EventFilters, newest: string | undefined, now: Date): string | null {
  const today = dayOf(now);
  if (f.q || f.type || f.from || f.to || f.page > 1 || f.mine || newest === today) return null;
  if (new Date(today).getUTCDay() % 6 === 0) return "It is the weekend. SEC takes no filings until the next working day.";
  if (!isFilingDay(today)) return "It is a holiday. SEC takes no filings today.";
  const shown = strengthsOf(f);
  return `No ${shown.length < STRENGTHS.length ? `${list([...shown])} ` : ""}events yet today, ${dayName(today)}.`;
}

/** What the button says that adds what has come in. */
export const newLabel = (count: number, f: EventFilters) =>
  `${count.toLocaleString("en-US")} new ${count === 1 ? "event" : "events"}${f.from || f.to ? " in these dates" : ""}${f.page > 1 ? ", go to the first page" : ""}`;
