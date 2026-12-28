/** Entry dates and holding-period returns. Pure. */
/** One close: `raw` as quoted that day, `adj` on one split-adjusted (and, where the source has them, dividend-adjusted) basis. */
export type Px = { date: string; raw: number; adj: number };

/** Index of the first trading day on or after `date`; calendar.length when there is none. */
export function firstAtOrAfter(calendar: readonly string[], date: string): number {
  let lo = 0, hi = calendar.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (calendar[m]! < date) lo = m + 1; else hi = m; }
  return lo;
}
/**
 * The first full trading day after the release, as an index in the calendar.
 * `accepted` is New York time, YYYY-MM-DDTHH:MM:SS. Before 09:30 on a trading
 * day the whole session is still to come, so it is that day; later it is the next one.
 */
export function entryIndex(calendar: readonly string[], accepted: string): number {
  const day = accepted.slice(0, 10), time = accepted.slice(11, 19);
  const i = firstAtOrAfter(calendar, day);
  if (calendar[i] !== day) return i;
  return time < "09:30:00" ? i : i + 1;
}
export type Held = { status: "ok" | "ended early" | "no entry price" | "no later price"; ret: number | null; entryDate: string; exitDate: string; entryRaw: number | null; entryAdj: number | null };
/**
 * Return from the close of calendar[entry] to the close of calendar[exit].
 * Entry: the close of that day, or of one of the next `slack` trading days if
 * the source has no price for it, never an earlier one. Exit: the last price
 * at most `slack` trading days before the exit day; if trading stopped sooner,
 * the last price there is, and the money then stays in cash ("ended early").
 */
export function hold(px: readonly Px[], calendar: readonly string[], entry: number, exit: number, slack = 3): Held {
  const none = (status: Held["status"]): Held => ({ status, ret: null, entryDate: calendar[entry] ?? "", exitDate: calendar[exit] ?? "", entryRaw: null, entryAdj: null });
  const from = calendar[entry], to = calendar[exit], latest = calendar[Math.min(entry + slack, calendar.length - 1)];
  if (!from || !to || !latest) return none("no entry price");
  const a = px.find((p) => p.date >= from);
  if (!a || a.date > latest) return none("no entry price");
  let b: Px | undefined;
  for (const p of px) if (p.date > a.date && p.date <= to) b = p;
  if (!b) return none("no later price");
  const early = b.date < calendar[exit - slack]!;
  return { status: early ? "ended early" : "ok", ret: b.adj / a.adj - 1, entryDate: a.date, exitDate: b.date, entryRaw: a.raw, entryAdj: a.adj };
}
/** The last raw close strictly before calendar[entry], at most 5 trading days old: the price known when the decision is made. */
export function rawBefore(px: readonly Px[], calendar: readonly string[], entry: number, back = 5): Px | null {
  const oldest = calendar[Math.max(0, entry - back)]!, now = calendar[entry]!;
  let last: Px | null = null;
  for (const p of px) { if (p.date >= now) break; if (p.date >= oldest) last = p; }
  return last;
}
/** Shares outstanding known on `date`: the newest count filed on or before it, moved by splits between the count's date and the price's date. */
export type ShareCount = { end: string; filed: string; val: number };
export type Split = { date: string; ratio: number };
export function sharesAsOf(counts: readonly ShareCount[], splits: readonly Split[], date: string): { shares: number; end: string; filed: string } | null {
  let best: ShareCount | null = null;
  for (const c of counts) if (c.filed <= date && c.end <= date && c.val > 0 && (!best || c.end > best.end || (c.end === best.end && c.filed > best.filed))) best = c;
  if (!best) return null;
  let f = 1;
  for (const s of splits) if (s.date > best.end && s.date <= date) f *= s.ratio;
  return { shares: best.val * f, end: best.end, filed: best.filed };
}
/** Abnormal return: own return minus the plain average of the peers'. */
export const abnormal = (own: number, peers: readonly number[]): number => own - peers.reduce((a, b) => a + b, 0) / peers.length;
