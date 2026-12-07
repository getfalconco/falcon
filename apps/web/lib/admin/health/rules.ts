/**
 * System Health (admin): when each data source counts as fresh, late or
 * broken. One table (SOURCES) holds every source's own normal lag and its
 * amber and red thresholds; evaluate() turns a source's latest timestamp or
 * date into a level. Pure: the instant is always a parameter.
 *
 * Rule kinds:
 *
 *   age       minutes since the last row; `quiet` thresholds apply on days
 *             the NYSE is closed (weekends, holidays), when news slows down
 *   active    minutes since the last row counted only inside a New York
 *             window on NYSE session days (SEC filings: EDGAR is quiet at
 *             night and on weekends, so Monday 07:00 is not "60 hours late")
 *   session   the date of an NYSE session (options, prices): amber when the
 *             latest session closed more than `warnHours` ago is not stored,
 *             red past `redHours`
 *   sessions  sessions behind the latest one due (earnings forecast locks),
 *             fine while nothing was due to be locked
 *   daily     a date per day: day N+1 is due `readyDays` after it (or on the
 *             first weekday after it, for sources that publish on weekdays)
 *             at `readyUtcHour` UTC; amber `warnHours` past that, red past
 *             `redHours`
 *   finra     FINRA's twice-monthly settlement dates (the 15th and the last
 *             business day, a business day earlier when not one): amber when
 *             a settlement `warnDays` old is not stored, red past `redDays`
 */

import { addDays, isNyseEarlyClose, isNyseSession, nyInstantMs } from "../../../../../packages/engine/src/study/abnormal.ts";
import { nyOffsetMs } from "../../../../../packages/engine/src/edgar-time.ts";

export type Level = "ok" | "warn" | "red";

export type Rule =
  | { kind: "age"; warnMin: number; redMin: number; quiet?: { warnMin: number; redMin: number } }
  | { kind: "active"; fromMin: number; toMin: number; warnMin: number; redMin: number }
  | { kind: "session"; warnHours: number; redHours: number }
  | { kind: "sessions"; warn: number; red: number; dueHours: number }
  | { kind: "daily"; readyDays: number; readyUtcHour: number; weekdays?: boolean; warnHours: number; redHours: number }
  | { kind: "finra"; warnDays: number; redDays: number };

export type SourceId =
  | "news"
  | "filings"
  | "classify"
  | "process"
  | "options"
  | "earnings_lock"
  | "portwatch"
  | "ais"
  | "finra"
  | "eia_hourly"
  | "eia_daily"
  | "tsa"
  | "wikimedia"
  | "calendar"
  | "earnings_calendar"
  | "prices";

export type SourceDef = {
  id: SourceId;
  label: string;
  /** Where the timestamp comes from (shown under the name). */
  table: string;
  /** "Expected cadence": how often it normally arrives and its normal lag. */
  cadence: string;
  rule: Rule;
};

const H = 60;

/** Every source's normal lag and thresholds. The one place to change them. */
export const SOURCES: SourceDef[] = [
  {
    id: "news",
    label: "Finnhub news",
    table: "news_items.fetched_at",
    cadence: "Every minute (Netlify news-sweep); quieter on weekends",
    rule: { kind: "age", warnMin: 20, redMin: 60, quiet: { warnMin: 60, redMin: 180 } },
  },
  {
    id: "filings",
    label: "SEC filings",
    table: "news_filings.fetched_at",
    cadence: "Every 2 minutes; EDGAR files on weekdays, 07:00 to 18:00 ET busiest",
    rule: { kind: "active", fromMin: 7 * H, toMin: 18 * H, warnMin: 60, redMin: 150 },
  },
  {
    id: "classify",
    label: "News classification",
    table: "news_classify_runs.started_at",
    cadence: "Every 15 minutes (news-classify)",
    rule: { kind: "age", warnMin: 35, redMin: 75 },
  },
  {
    id: "process",
    label: "Auto Process",
    table: "news_processing (auto).created_at",
    cadence: "After each classification run, only for qualifying stories",
    rule: { kind: "age", warnMin: 24 * H, redMin: 72 * H },
  },
  {
    id: "options",
    label: "Options snapshot",
    table: "options_daily.as_of",
    cadence: "End of each trading day (15:45 ET snapshot), stored the next day",
    rule: { kind: "session", warnHours: 30, redHours: 72 },
  },
  {
    id: "earnings_lock",
    label: "Earnings forecasts lock",
    table: "earnings_forecasts.snapshot_session",
    cadence: "With each options snapshot, on sessions before a confirmed report",
    rule: { kind: "sessions", warn: 2, red: 4, dueHours: 30 },
  },
  {
    id: "portwatch",
    label: "PortWatch",
    table: "IMF PortWatch newest day",
    cadence: "Weekly, ~5 to 9 days lag",
    rule: { kind: "daily", readyDays: 10, readyUtcHour: 0, warnHours: 24, redHours: 5 * 24 },
  },
  {
    id: "ais",
    label: "AIS nowcast",
    table: "chokepoint_ais_runs.window_to",
    cadence: "Hourly at :23 (chokepoint-ais)",
    rule: { kind: "age", warnMin: 100, redMin: 200 },
  },
  {
    id: "finra",
    label: "FINRA short interest",
    table: "short_interest.settlement_date",
    cadence: "Twice a month, ~10 days lag",
    rule: { kind: "finra", warnDays: 15, redDays: 19 },
  },
  {
    id: "eia_hourly",
    label: "EIA power (hourly)",
    table: "power_hourly.hour_utc",
    cadence: "Every 3 hours, EIA trails a few hours",
    rule: { kind: "age", warnMin: 8 * H, redMin: 16 * H },
  },
  {
    id: "eia_daily",
    label: "EIA power (daily)",
    table: "power_daily.day",
    cadence: "Daily (Eastern days), yesterday by midday UTC",
    rule: { kind: "daily", readyDays: 1, readyUtcHour: 12, warnHours: 9, redHours: 33 },
  },
  {
    id: "tsa",
    label: "TSA travelers",
    table: "tsa_daily.day",
    cadence: "Daily, published weekdays (weekend days on Monday)",
    rule: { kind: "daily", readyDays: 1, readyUtcHour: 16, weekdays: true, warnHours: 8, redHours: 32 },
  },
  {
    id: "wikimedia",
    label: "Wikimedia attention",
    table: "attention_daily.day",
    cadence: "Daily, yesterday after 10:15 UTC (calendar-daily)",
    rule: { kind: "daily", readyDays: 1, readyUtcHour: 11, warnHours: 6, redHours: 30 },
  },
  {
    id: "calendar",
    label: "Calendar refresh",
    table: "calendar_refresh.refreshed_at (oldest type)",
    cadence: "Daily at 10:15 UTC (calendar-daily)",
    rule: { kind: "age", warnMin: 26 * H, redMin: 50 * H },
  },
  {
    id: "earnings_calendar",
    label: "Earnings calendar",
    table: "earnings_calendar.fetched_at",
    cadence: "With each new options snapshot (options-daily)",
    rule: { kind: "session", warnHours: 30, redHours: 72 },
  },
  {
    id: "prices",
    label: "Prices",
    table: "prices_daily.date",
    cadence: "Each trading day, stored overnight (options-daily)",
    rule: { kind: "session", warnHours: 20, redHours: 48 },
  },
];

/** What a source's freshness is judged on: a timestamp (ms) or a date (YYYY-MM-DD). */
export type Latest = { at?: number | null; day?: string | null; idle?: boolean };

export type Verdict = { level: Level; reason: string };

const MIN = 60_000;
const HOUR = 3_600_000;

/** The New York date of an instant. */
export function nyDate(ms: number): string {
  return new Date(ms + nyOffsetMs(ms)).toISOString().slice(0, 10);
}

/** "35 min", "2 h 10 min", "3 days". */
export function span(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  if (m < 60) return `${m} min`;
  if (m < 48 * 60) {
    const h = Math.floor(m / 60);
    const r = m % 60;
    return r && h < 10 ? `${h} h ${r} min` : `${h} h`;
  }
  return `${Math.round(m / 1440)} days`;
}

/** The close of a session day (13:00 on early-close days), epoch ms. */
export function sessionCloseMs(day: string): number {
  return nyInstantMs(day, isNyseEarlyClose(day) ? 13 * 60 : 16 * 60);
}

/** The latest NYSE session whose close is at or before `ms` (looks back 20 days). */
export function sessionClosedBy(ms: number): string | null {
  let d = nyDate(ms);
  for (let i = 0; i < 20; i++, d = addDays(d, -1)) if (isNyseSession(d) && sessionCloseMs(d) <= ms) return d;
  return null;
}

/** The latest session whose close is at least `hours` before `nowMs`: the newest one that should be stored. */
export function sessionDue(nowMs: number, hours: number): string | null {
  return sessionClosedBy(nowMs - hours * HOUR);
}

/** NYSE sessions after `from` up to and including `to`. */
export function sessionsBetween(from: string, to: string): number {
  let n = 0;
  for (let d = addDays(from, 1); d <= to && n < 400; d = addDays(d, 1)) if (isNyseSession(d)) n++;
  return n;
}

/** The session an earnings forecast is locked on: the report day after the close, else the session before it. */
export function snapshotSessionOf(reportDate: string, reportTime: string): string {
  if (reportTime === "after_close" && isNyseSession(reportDate)) return reportDate;
  let d = addDays(reportDate, -1);
  for (let i = 0; i < 20 && !isNyseSession(d); i++) d = addDays(d, -1);
  return d;
}

/** Minutes of [fromMs, toMs] inside [fromMin, toMin) New York time on NYSE session days. */
export function activeMinutes(fromMs: number, toMs: number, fromMin: number, toMin: number): number {
  if (toMs <= fromMs) return 0;
  let total = 0;
  const last = nyDate(toMs);
  let d = nyDate(fromMs);
  for (let i = 0; d <= last && i < 60; i++, d = addDays(d, 1)) {
    if (!isNyseSession(d)) continue;
    const a = Math.max(fromMs, nyInstantMs(d, fromMin));
    const b = Math.min(toMs, nyInstantMs(d, toMin));
    if (b > a) total += b - a;
  }
  return total / MIN;
}

const isWeekday = (day: string) => {
  const w = new Date(`${day}T12:00:00Z`).getUTCDay();
  return w !== 0 && w !== 6;
};

/** When a daily source's day `day` is due. */
export function dailyDueMs(rule: Extract<Rule, { kind: "daily" }>, day: string): number {
  let p = addDays(day, rule.readyDays);
  if (rule.weekdays) while (!isWeekday(p)) p = addDays(p, 1);
  return Date.parse(`${p}T00:00:00Z`) + rule.readyUtcHour * HOUR;
}

/** FINRA settlement dates of a month: the 15th and the last business day, each moved back to a business day. */
export function finraSettlements(year: number, month: number): string[] {
  const mm = String(month).padStart(2, "0");
  let mid = `${year}-${mm}-15`;
  while (!isNyseSession(mid)) mid = addDays(mid, -1);
  let end = addDays(`${month === 12 ? year + 1 : year}-${String(month === 12 ? 1 : month + 1).padStart(2, "0")}-01`, -1);
  while (!isNyseSession(end)) end = addDays(end, -1);
  return [mid, end];
}

/** The latest settlement date at least `days` before the UTC date of `nowMs`. */
export function finraDue(nowMs: number, days: number): string {
  const cutoff = addDays(new Date(nowMs).toISOString().slice(0, 10), -days);
  let y = Number(cutoff.slice(0, 4));
  let m = Number(cutoff.slice(5, 7));
  for (let i = 0; i < 3; i++) {
    const hit = finraSettlements(y, m).filter((d) => d <= cutoff).pop();
    if (hit) return hit;
    m -= 1;
    if (m === 0) {
      m = 12;
      y -= 1;
    }
  }
  return cutoff;
}

const levelOf = (value: number, warn: number, red: number): Level => (value > red ? "red" : value > warn ? "warn" : "ok");

/** A source's level from its latest timestamp or date at `nowMs`. */
export function evaluate(rule: Rule, latest: Latest, nowMs: number): Verdict {
  const { at, day } = latest;
  switch (rule.kind) {
    case "age": {
      if (at == null) return { level: "red", reason: "No data found" };
      const t = !isNyseSession(nyDate(nowMs)) && rule.quiet ? rule.quiet : rule;
      const age = (nowMs - at) / MIN;
      const level = levelOf(age, t.warnMin, t.redMin);
      const quiet = t === rule.quiet ? " (market closed today)" : "";
      return { level, reason: level === "ok" ? `${span(age)} old${quiet}` : `${span(age)} old; ${level === "red" ? `red after ${span(t.redMin)}` : `amber after ${span(t.warnMin)}`}${quiet}` };
    }
    case "active": {
      if (at == null) return { level: "red", reason: "No data found" };
      const active = activeMinutes(at, nowMs, rule.fromMin, rule.toMin);
      const level = levelOf(active, rule.warnMin, rule.redMin);
      const base = `${span(active)} old, counting filing hours only`;
      return { level, reason: level === "ok" ? base : `${base}; ${level === "red" ? `red after ${span(rule.redMin)}` : `amber after ${span(rule.warnMin)}`}` };
    }
    case "session": {
      if (!day) return { level: "red", reason: "No data found" };
      const red = sessionDue(nowMs, rule.redHours);
      const warn = sessionDue(nowMs, rule.warnHours);
      if (red && day < red) return { level: "red", reason: `Session ${red} is missing (due ${rule.redHours} h after its close)` };
      if (warn && day < warn) return { level: "warn", reason: `Session ${warn} not stored yet (expected within ${rule.warnHours} h of the close)` };
      return { level: "ok", reason: `Latest session stored` };
    }
    case "sessions": {
      if (!day) return { level: "red", reason: "No data found" };
      const due = sessionDue(nowMs, rule.dueHours);
      const behind = due && due > day ? sessionsBetween(day, due) : 0;
      if (latest.idle) return { level: "ok", reason: behind ? `No confirmed report due a lock since (${behind} session${behind === 1 ? "" : "s"})` : "Up to date" };
      const level: Level = behind >= rule.red ? "red" : behind >= rule.warn ? "warn" : "ok";
      return { level, reason: behind ? `${behind} session${behind === 1 ? "" : "s"} behind with reports due${level === "ok" ? "" : `; ${level === "red" ? `red at ${rule.red}` : `amber at ${rule.warn}`}`}` : "Up to date" };
    }
    case "daily": {
      if (!day) return { level: "red", reason: "No data found" };
      const next = addDays(day, 1);
      const late = (nowMs - dailyDueMs(rule, next)) / HOUR;
      const level = levelOf(late, rule.warnHours, rule.redHours);
      if (late <= 0) return { level, reason: `${next} not due yet` };
      return { level, reason: `${next} due ${span(late * 60)} ago${level === "ok" ? "" : `; ${level === "red" ? `red after ${span(rule.redHours * 60)}` : `amber after ${span(rule.warnHours * 60)}`}`}` };
    }
    case "finra": {
      if (!day) return { level: "red", reason: "No data found" };
      const red = finraDue(nowMs, rule.redDays);
      const warn = finraDue(nowMs, rule.warnDays);
      if (day < red) return { level: "red", reason: `Settlement ${red} is missing (due ${rule.redDays} days after)` };
      if (day < warn) return { level: "warn", reason: `Settlement ${warn} not stored yet (normally ~10 days after)` };
      return { level: "ok", reason: "Latest published settlement stored" };
    }
  }
}

/** The worse of two levels. */
export function worse(a: Level, b: Level): Level {
  const rank = { ok: 0, warn: 1, red: 2 } as const;
  return rank[a] >= rank[b] ? a : b;
}

/** Plain words for a rule's thresholds (the thresholds table and the row's tooltip). */
export function describeRule(rule: Rule): string {
  switch (rule.kind) {
    case "age":
      return `amber > ${span(rule.warnMin)}, red > ${span(rule.redMin)}${rule.quiet ? `; market closed days: amber > ${span(rule.quiet.warnMin)}, red > ${span(rule.quiet.redMin)}` : ""}`;
    case "active":
      return `counting ${String(rule.fromMin / 60).padStart(2, "0")}:00 to ${String(rule.toMin / 60).padStart(2, "0")}:00 ET on session days: amber > ${span(rule.warnMin)}, red > ${span(rule.redMin)}`;
    case "session":
      return `the latest session: amber when not stored ${rule.warnHours} h after its close, red after ${rule.redHours} h`;
    case "sessions":
      return `sessions behind (only while confirmed reports are due a lock): amber at ${rule.warn}, red at ${rule.red}`;
    case "daily":
      return `the next day is due ${rule.weekdays ? "the first weekday after it" : `${rule.readyDays} day${rule.readyDays === 1 ? "" : "s"} after it`} at ${String(rule.readyUtcHour).padStart(2, "0")}:00 UTC: amber ${rule.warnHours} h late, red ${rule.redHours} h late`;
    case "finra":
      return `the latest settlement (15th, month end): amber when one ${rule.warnDays} days old is missing, red at ${rule.redDays} days`;
  }
}
