/**
 * Day arithmetic and run planning for the Attention refresh
 * (cli/attention-refresh.ts). Pure.
 */

import { GROUPS, LIVE_FIRST } from "./curated.ts";
import type { Subject } from "./subjects.ts";
import type { DayViews } from "./wikimedia.ts";

const DAY_MS = 86_400_000;
export const addUtcDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

/** Subjects in --limit order: the largest companies, one subject of each group, then the rest. Pure. */
export function limitOrder(subjects: readonly Subject[]): Subject[] {
  const byId = new Map(subjects.map((s) => [s.id, s]));
  const out: Subject[] = [];
  const seen = new Set<string>();
  const add = (s: Subject | undefined) => {
    if (s && !seen.has(s.id)) {
      seen.add(s.id);
      out.push(s);
    }
  };
  for (const t of LIVE_FIRST) add(byId.get(t));
  // Round-robin through the groups so a small --limit still shows every chip.
  const queues = GROUPS.map((g) => subjects.filter((s) => s.group === g.id && !seen.has(s.id)));
  while (queues.some((q) => q.length)) for (const q of queues) add(q.shift());
  return out;
}

/**
 * The days to store from one fetch: every day from `from` to the last day
 * returned, a day Wikimedia left out counted as 0 views (it omits days with
 * none). Pure.
 */
export function fillDays(from: string, rows: readonly DayViews[]): DayViews[] {
  if (!rows.length) return [];
  const have = new Map(rows.map((r) => [r.day, r.views]));
  const last = rows[rows.length - 1]!.day;
  const out: DayViews[] = [];
  for (let d = from; d <= last; d = addUtcDays(d, 1)) out.push({ day: d, views: have.get(d) ?? 0 });
  return out;
}
