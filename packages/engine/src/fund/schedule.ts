/**
 * The fund's day, in New York time. GitHub Actions runs on UTC cron, so the
 * workflow ticks often and this module decides, from the instant alone, which
 * slots are due: daylight saving is handled here (nyOffsetMs), never in cron.
 *
 *   08:00  Data pack; Macro summarizes the overnight
 *   08:30  Research scans the sectors and writes idea notes
 *   09:00  Quant tests the new ideas
 *   09:15  PM proposes, Risk approves or rejects, Compliance checks
 *   09:30  Market opens; Trading places the approved orders
 *   16:00  Close (13:00 on early-close days): Operations values the fund
 *   weekly 30 minutes after the close on the week's last session (Friday,
 *          or the day before a Friday holiday): Investment Committee, then
 *          Investor Relations writes the weekly letter (and the monthly one
 *          on the month's last session)
 *
 * Pure.
 */

import { nyOffsetMs } from "../edgar-time.ts";
import { addDays, CLOSE_MIN, EARLY_CLOSE_MIN, isNyseEarlyClose, isNyseSession, nyInstantMs, OPEN_MIN } from "../study/abnormal.ts";
import type { SlotId } from "./types.ts";

export type SlotSpec = { id: SlotId; label: string; departments: string[]; preOpen: boolean };

export const SLOTS: readonly SlotSpec[] = [
  { id: "0800", label: "Data pack and overnight macro summary", departments: ["data", "macro"], preOpen: true },
  { id: "0830", label: "Analysts scan their sectors and write idea notes", departments: ["research"], preOpen: true },
  { id: "0900", label: "Quant tests the new ideas", departments: ["quant"], preOpen: true },
  { id: "0915", label: "PM proposes trades, Risk reviews, Compliance checks", departments: ["pm", "risk", "compliance"], preOpen: true },
  { id: "0930", label: "Market opens, Trading places the approved orders", departments: ["trading", "compliance"], preOpen: true },
  { id: "1600", label: "Close: Operations values the fund and reports", departments: ["operations"], preOpen: false },
  { id: "weekly", label: "Investment Committee meets, Investor Relations writes the letter", departments: ["committee", "ir"], preOpen: false },
];

/** Morning slots not started by this New York minute are skipped for the day (the desk does not trade on a stale plan after 15:30). */
export const PRE_OPEN_DEADLINE_MIN = 15 * 60 + 30;

/** New York date and minutes after midnight of an instant. */
export function nyClock(ms: number): { ymd: string; minutes: number; weekday: number } {
  const wall = new Date(ms + nyOffsetMs(ms));
  return {
    ymd: wall.toISOString().slice(0, 10),
    minutes: wall.getUTCHours() * 60 + wall.getUTCMinutes(),
    weekday: wall.getUTCDay(),
  };
}

export function closeMinutes(ymd: string): number {
  return isNyseEarlyClose(ymd) ? EARLY_CLOSE_MIN : CLOSE_MIN;
}

/** The next NYSE session strictly after a date. */
export function nextSession(ymd: string): string {
  let d = addDays(ymd, 1);
  while (!isNyseSession(d)) d = addDays(d, 1);
  return d;
}

/** The previous NYSE session strictly before a date. */
export function previousSession(ymd: string): string {
  let d = addDays(ymd, -1);
  while (!isNyseSession(d)) d = addDays(d, -1);
  return d;
}

/** The Monday of a date's week (weeks run Monday to Sunday). */
export function weekOf(ymd: string): string {
  const dow = new Date(`${ymd}T12:00:00Z`).getUTCDay();
  return addDays(ymd, -((dow + 6) % 7));
}

function isoWeek(ymd: string): string {
  return weekOf(ymd);
}

/** Whether a session is the last of its week (the weekly slot's day). */
export function isLastSessionOfWeek(ymd: string): boolean {
  return isNyseSession(ymd) && isoWeek(nextSession(ymd)) !== isoWeek(ymd);
}

/** Whether a session is the last of its month (the monthly letter's day). */
export function isLastSessionOfMonth(ymd: string): boolean {
  return isNyseSession(ymd) && nextSession(ymd).slice(0, 7) !== ymd.slice(0, 7);
}

/** A slot's scheduled New York minute on a session (null when the slot does not run that day). */
export function slotMinutes(slot: SlotId, ymd: string): number | null {
  if (!isNyseSession(ymd)) return null;
  switch (slot) {
    case "0800":
      return 8 * 60;
    case "0830":
      return 8 * 60 + 30;
    case "0900":
      return 9 * 60;
    case "0915":
      return 9 * 60 + 15;
    case "0930":
      return OPEN_MIN;
    case "1600":
      return closeMinutes(ymd);
    case "weekly":
      return isLastSessionOfWeek(ymd) ? closeMinutes(ymd) + 30 : null;
  }
}

/** A slot's scheduled instant on a session (null when it does not run that day). */
export function slotInstantMs(slot: SlotId, ymd: string): number | null {
  const m = slotMinutes(slot, ymd);
  return m === null ? null : nyInstantMs(ymd, m);
}

export type DueSlot = { slot: SlotId; day: string; lateMinutes: number };
export type MissedSlot = { slot: SlotId; day: string; reason: string };

/**
 * The slots to run at an instant, in schedule order: today's slots whose
 * time has come and that are not in `done` (keys `${day}|${slot}`), and the
 * morning slots past PRE_OPEN_DEADLINE_MIN, which are missed instead.
 * Nothing runs on a day the NYSE is closed.
 */
export function dueSlots(nowMs: number, done: ReadonlySet<string>): { due: DueSlot[]; missed: MissedSlot[] } {
  const { ymd, minutes } = nyClock(nowMs);
  const due: DueSlot[] = [];
  const missed: MissedSlot[] = [];
  if (!isNyseSession(ymd)) return { due, missed };
  for (const s of SLOTS) {
    const at = slotMinutes(s.id, ymd);
    if (at === null || at > minutes || done.has(`${ymd}|${s.id}`)) continue;
    if (s.preOpen && minutes >= PRE_OPEN_DEADLINE_MIN) missed.push({ slot: s.id, day: ymd, reason: `not started by ${fmtMinutes(PRE_OPEN_DEADLINE_MIN)} New York time` });
    else due.push({ slot: s.id, day: ymd, lateMinutes: minutes - at });
  }
  return { due, missed };
}

export type MarketStatus = { state: "open" | "pre" | "after" | "closed"; day: string; nextOpenMs: number; closeMs: number | null };

/** Whether the NYSE is open at an instant, and when it next opens. */
export function marketStatus(nowMs: number): MarketStatus {
  const { ymd, minutes } = nyClock(nowMs);
  const session = isNyseSession(ymd);
  const close = session ? closeMinutes(ymd) : null;
  if (session && minutes < OPEN_MIN) return { state: "pre", day: ymd, nextOpenMs: nyInstantMs(ymd, OPEN_MIN), closeMs: nyInstantMs(ymd, close!) };
  if (session && close !== null && minutes < close) return { state: "open", day: ymd, nextOpenMs: nyInstantMs(nextSession(ymd), OPEN_MIN), closeMs: nyInstantMs(ymd, close) };
  const next = nextSession(ymd);
  return { state: session ? "after" : "closed", day: ymd, nextOpenMs: nyInstantMs(next, OPEN_MIN), closeMs: close === null ? null : nyInstantMs(ymd, close) };
}

/** Whether a High story at this instant wakes the desk (trading day, 07:00 to 16:00 New York). */
export function inWakeHours(nowMs: number, hours: { from: number; to: number }): boolean {
  const { ymd, minutes } = nyClock(nowMs);
  return isNyseSession(ymd) && minutes >= hours.from && minutes < Math.min(hours.to, closeMinutes(ymd));
}

/** The next scheduled slot after an instant (today or a later session). */
export function nextSlot(nowMs: number): { slot: SlotId; day: string; atMs: number } {
  let { ymd } = nyClock(nowMs);
  for (let i = 0; i < 10; i++) {
    for (const s of SLOTS) {
      const at = slotInstantMs(s.id, ymd);
      if (at !== null && at > nowMs) return { slot: s.id, day: ymd, atMs: at };
    }
    ymd = addDays(ymd, 1);
  }
  throw new Error("no slot in the next ten days");
}

export function fmtMinutes(m: number): string {
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

/** The New York trading day a record belongs to: the date in New York. */
export function nyDay(ms: number): string {
  return nyClock(ms).ymd;
}
