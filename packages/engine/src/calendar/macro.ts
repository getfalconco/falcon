/**
 * Macro release schedules, parsed from the agencies' own pages:
 *
 *   FOMC   federalreserve.gov/monetarypolicy/fomccalendars.htm: one panel per
 *          year ("2026 FOMC Meetings"), one row per meeting (month cell,
 *          date cell "8-9*" where * marks a Summary of Economic Projections).
 *          The decision is the statement on the meeting's last day; its time
 *          is read from the latest statement's own "For release at 2:00 p.m."
 *          line, never assumed.
 *   BLS    bls.gov/schedule/news_release/bls.ics: every BLS news release with
 *          its Eastern time (DTSTART;TZID=US-Eastern). Kept: the Consumer
 *          Price Index and the Employment Situation (the jobs report).
 *          The ICS stops at the end of the current year, so each release's
 *          own schedule page (cpi.htm, empsit.htm: a "release-list" table that
 *          already runs through next year) is read too; the ICS wins a date
 *          both list.
 *
 * Pure: no fs, no network, no clock.
 */

import { addDays } from "../study/abnormal.ts";
import { etLabel, timedEvent, allDayEvent, type MarketEvent } from "./events.ts";

export const FOMC_URL = "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm";
export const BLS_ICS_URL = "https://www.bls.gov/schedule/news_release/bls.ics";

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const monthOf = (s: string) => MONTHS.indexOf(s.trim().toLowerCase().slice(0, 3)) + 1;
const ymd = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

/* ------------------------------------------------------------------ FOMC */

export type FomcMeeting = {
  /** First and last (decision) day. */
  start: string;
  end: string;
  /** With a Summary of Economic Projections. */
  sep: boolean;
  /** The statement's press release, once it is out. */
  statementUrl: string | null;
};

const decode = (s: string) => s.replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/<[^>]+>/g, "").trim();

/**
 * Scheduled meetings of the Fed's calendar page, oldest first. Rows with a
 * note in the date cell ("22 (notation vote)", "(unscheduled)", "(cancelled)")
 * are not scheduled policy meetings and are left out. Pure.
 */
export function parseFomcCalendar(html: string): FomcMeeting[] {
  const out: FomcMeeting[] = [];
  const panels = html.split(/<h4[^>]*>\s*<a[^>]*>\s*(?=\d{4}\s+FOMC\s+Meetings)/i).slice(1);
  for (const panel of panels) {
    const year = Number(/^(\d{4})\s+FOMC\s+Meetings/i.exec(panel)?.[1]);
    if (!year) continue;
    const rows = panel.split(/class="[^"]*\bfomc-meeting"\s*"?>/i).slice(1);
    for (const row of rows) {
      const month = decode(/fomc-meeting__month[^"]*"[^>]*>([\s\S]*?)<\/div>/i.exec(row)?.[1] ?? "");
      const dateCell = decode(/fomc-meeting__date[^"]*"[^>]*>([\s\S]*?)<\/div>/i.exec(row)?.[1] ?? "");
      const m = /^(\d{1,2})(?:\s*-\s*(\d{1,2}))?\s*(\*)?$/.exec(dateCell);
      if (!month || !m) continue;
      const months = month.split("/").map(monthOf);
      if (months.some((x) => x < 1)) continue;
      const d1 = Number(m[1]);
      const d2 = m[2] ? Number(m[2]) : d1;
      const m1 = months[0]!;
      // "Apr/May 30-1": the meeting ends in the second month.
      const m2 = months.length > 1 ? months[1]! : m1;
      const startYear = year;
      const endYear = m2 < m1 ? year + 1 : year;
      const start = ymd(startYear, m1, d1);
      const end = ymd(endYear, m2, d2);
      if (end < start || Date.parse(`${end}T12:00:00Z`) - Date.parse(`${start}T12:00:00Z`) > 3 * 86_400_000) continue;
      const stmt = /href="(\/newsevents\/pressreleases\/monetary\d{8}a\.htm)"/i.exec(row)?.[1];
      out.push({ start, end, sep: !!m[3], statementUrl: stmt ? `https://www.federalreserve.gov${stmt}` : null });
    }
  }
  return out.sort((a, b) => (a.end < b.end ? -1 : a.end > b.end ? 1 : 0));
}

/** The latest statement link of the parsed meetings (for its release time). Pure. */
export function latestStatementUrl(meetings: readonly FomcMeeting[]): string | null {
  return [...meetings].reverse().find((m) => m.statementUrl)?.statementUrl ?? null;
}

/** "For release at 2:00 p.m. EDT" in a Fed press release, as minutes after New York midnight; null when absent. Pure. */
export function parseFedReleaseTime(html: string): number | null {
  const m = /For\s+release\s+at\s+(\d{1,2}):(\d{2})\s*([ap])\.?\s*m\.?/i.exec(decode(html));
  if (!m) return null;
  const h = Number(m[1]) % 12 + (m[3]!.toLowerCase() === "p" ? 12 : 0);
  return h * 60 + Number(m[2]);
}

const MONTH_DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const short = (d: string) => MONTH_DAY.format(new Date(`${d}T12:00:00Z`));

/** The decision events of FOMC meetings: on the last day, at `releaseMin` when known, else all-day. Pure. */
export function fomcEvents(meetings: readonly FomcMeeting[], releaseMin: number | null): MarketEvent[] {
  return meetings.map((m) => {
    const base = {
      id: `macro:fomc:${m.end}`,
      type: "macro" as const,
      ticker: null,
      title: m.sep ? "FOMC rate decision, with projections" : "FOMC rate decision",
      date: m.end,
      timeLabel: releaseMin !== null ? etLabel(releaseMin) : null,
      details: {
        release: "fomc",
        meeting: m.start === m.end ? short(m.start) : `${short(m.start)} to ${short(m.end)}`,
        meetingStart: m.start,
        summaryOfEconomicProjections: m.sep,
        ...(releaseMin !== null ? { timeBasis: "Statement time of the Fed's latest policy statement" } : {}),
        ...(m.statementUrl ? { statementUrl: m.statementUrl } : {}),
      },
      source: "Federal Reserve, FOMC meeting calendar",
      sourceUrl: FOMC_URL,
      status: "confirmed" as const,
    };
    return releaseMin !== null ? timedEvent(base, releaseMin, 30) : allDayEvent(base);
  });
}

/* ------------------------------------------------------------------ BLS */

export type BlsRelease = { summary: string; date: string; minutes: number | null };

/** Every VEVENT of a BLS release-schedule ICS (folded lines joined), oldest first. Pure. */
export function parseBlsIcs(ics: string): BlsRelease[] {
  const lines = ics.replace(/\r\n?/g, "\n").replace(/\n[ \t]/g, "").split("\n");
  const out: BlsRelease[] = [];
  let cur: { summary?: string; start?: string } | null = null;
  for (const line of lines) {
    if (line === "BEGIN:VEVENT") cur = {};
    else if (line === "END:VEVENT") {
      if (cur?.summary && cur.start) {
        const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2}))?/.exec(cur.start);
        if (m) out.push({ summary: cur.summary, date: `${m[1]}-${m[2]}-${m[3]}`, minutes: m[4] ? Number(m[4]) * 60 + Number(m[5]) : null });
      }
      cur = null;
    } else if (cur) {
      const i = line.indexOf(":");
      if (i < 0) continue;
      const key = line.slice(0, i);
      const value = line.slice(i + 1).replace(/\\,/g, ",").replace(/\\;/g, ";").trim();
      if (key === "SUMMARY") cur.summary = value;
      // Eastern wall-clock times (TZID=US-Eastern) or a plain date; a UTC "Z" stamp is not what BLS publishes.
      else if (key.startsWith("DTSTART") && !value.endsWith("Z")) cur.start = value;
    }
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/**
 * The rows of a BLS release's schedule page ("Reference Month | Release Date |
 * Release Time": "November 2026 | Dec. 10, 2026 | 08:30 AM"), as releases
 * named `summary` (the ICS summary), oldest first. Pure.
 */
export function parseBlsSchedulePage(html: string, summary: string): BlsRelease[] {
  const out: BlsRelease[] = [];
  for (const table of html.match(/<table[^>]*class="[^"]*\brelease-list\b[^"]*"[^>]*>[\s\S]*?<\/table>/gi) ?? []) {
    for (const row of table.match(/<tr[^>]*>[\s\S]*?<\/tr>/gi) ?? []) {
      const cells = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((c) => decode(c[1]!));
      const d = /^([A-Za-z]+)\.?\s+(\d{1,2}),\s*(\d{4})$/.exec(cells[1] ?? "");
      if (!d || monthOf(d[1]!) < 1) continue;
      const t = /^(\d{1,2}):(\d{2})\s*([AP])\.?\s*M\.?$/i.exec(cells[2] ?? "");
      const minutes = t ? (Number(t[1]) % 12 + (t[3]!.toUpperCase() === "P" ? 12 : 0)) * 60 + Number(t[2]) : null;
      out.push({ summary, date: ymd(Number(d[3]), monthOf(d[1]!), Number(d[2])), minutes });
    }
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/** The BLS releases the calendar shows, by their ICS summary. */
export const BLS_RELEASES: Record<string, { key: string; title: string; url: string }> = {
  "Consumer Price Index": { key: "cpi", title: "CPI inflation report", url: "https://www.bls.gov/schedule/news_release/cpi.htm" },
  "Employment Situation": { key: "jobs", title: "Jobs report (Employment Situation)", url: "https://www.bls.gov/schedule/news_release/empsit.htm" },
};

/** The CPI and jobs-report events of parsed BLS releases, one per release and date (the first listed wins). Pure. */
export function blsEvents(releases: readonly BlsRelease[]): MarketEvent[] {
  const out: MarketEvent[] = [];
  const seen = new Set<string>();
  for (const r of releases) {
    const kind = BLS_RELEASES[r.summary];
    if (!kind || seen.has(`${kind.key}:${r.date}`)) continue;
    seen.add(`${kind.key}:${r.date}`);
    const base = {
      id: `macro:${kind.key}:${r.date}`,
      type: "macro" as const,
      ticker: null,
      title: kind.title,
      date: r.date,
      timeLabel: r.minutes !== null ? etLabel(r.minutes) : null,
      details: { release: kind.key, blsRelease: r.summary, agency: "U.S. Bureau of Labor Statistics" },
      source: "U.S. Bureau of Labor Statistics, release schedule",
      sourceUrl: kind.url,
      status: "confirmed" as const,
    };
    out.push(r.minutes !== null ? timedEvent(base, r.minutes, 30) : allDayEvent(base));
  }
  return out;
}

/** Macro events from `from` (a month back by default, so a month view is complete). Pure. */
export function macroInWindow(events: readonly MarketEvent[], from: string, to = addDays(from, 800)): MarketEvent[] {
  return events.filter((e) => e.date >= from && e.date <= to);
}
