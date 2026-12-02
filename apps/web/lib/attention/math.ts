/**
 * The Attention page's numbers (GET /api/attention, Database > Attention):
 * how far above its normal each subject's Wikipedia readership was on a day.
 *
 *   multiple  readers that day / the median of the BASELINE_DAYS days before
 *             it (that day left out), capped at CAP. No multiple until a
 *             subject has MIN_BASELINE days of history before the day; a
 *             median under 1 reader counts as 1.
 *
 * Multiples travel as whole tenths (1.3x -> 13, the cap 8x -> 80, none -> -1)
 * and readers as whole numbers (none -> -1), so a 400-day window of ~600
 * subjects stays small. Pure; shared by the API and the page (the page
 * recomputes the day summary as the cursor moves).
 */

export const BASELINE_DAYS = 90;
export const CAP = 8;
export const MIN_BASELINE = 30;
/** "At one and a half times their normal or more." */
export const HIGH = 1.5;
export const WINDOWS = [90, 180, 400] as const;
export type AttentionWindow = (typeof WINDOWS)[number];

export type GroupCount = { id: string; label: string; count: number };

export type AttentionSubject = {
  id: string;
  label: string;
  /** English Wikipedia article title, underscores for spaces. */
  title: string;
  group: string;
  kind: "company" | "topic";
  ticker: string | null;
  sector: string | null;
  /** Multiples in tenths per day of the window, -1 where none. */
  m: number[];
  /** Readers per day of the window, -1 where none. */
  v: number[];
  /** Index of the highest multiple in the window (the latest on a tie), -1 when none. */
  peak: number;
  /** Readers over the whole window. */
  total: number;
};

export type TopRow = { id: string; label: string; group: string; readers: number; multiple: number };

export type DaySummary = {
  day: string;
  index: number;
  /** Subjects with a multiple that day. */
  counted: number;
  /** Of those, at HIGH or more. */
  high: number;
  /** Readers that day over every subject with data. */
  readers: number;
  /** Most above normal first (ties: more readers first). */
  top: TopRow[];
  /** The summary as one or two sentences. */
  text: string;
};

export type AttentionResponse = {
  window: AttentionWindow;
  /** First and last day of the window (UTC), `days` long. */
  start: string;
  end: string;
  days: number;
  /** The day the summary is for. */
  day: string;
  group: string | null;
  groups: GroupCount[];
  subjects: AttentionSubject[];
  summary: DaySummary;
  /** Where the views came from: the stored table, the local JSON cache (development) or Wikimedia live (a limited set). */
  source: "stored" | "cache" | "live";
  /** Subjects in the full list; fewer are in `subjects` when read live or filtered. */
  listed: number;
  notes: string[];
  fetchedAt: string;
};

/** The median of the values, null for none. Pure. */
export function median(xs: readonly number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** Index of the first element >= x in a sorted array. */
function lowerBound(a: number[], x: number): number {
  let lo = 0;
  let hi = a.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (a[mid]! < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * The multiple for every day: views / median of the `baseline` days before
 * (nulls skipped), capped, null without `minBaseline` days of history or
 * without views that day. A sorted sliding window keeps it O(n * baseline).
 * Pure.
 */
export function multiples(views: readonly (number | null)[], baseline = BASELINE_DAYS, cap = CAP, minBaseline = MIN_BASELINE): (number | null)[] {
  const out: (number | null)[] = new Array(views.length).fill(null);
  const win: number[] = [];
  for (let i = 0; i < views.length; i++) {
    const v = views[i];
    if (win.length >= minBaseline && v !== null && v !== undefined) {
      const n = win.length;
      const med = n % 2 ? win[n >> 1]! : (win[(n >> 1) - 1]! + win[n >> 1]!) / 2;
      out[i] = Math.min(cap, v / Math.max(1, med));
    }
    // Slide: add today, drop the day leaving the window.
    if (v !== null && v !== undefined) win.splice(lowerBound(win, v), 0, v);
    const gone = i - baseline >= 0 ? views[i - baseline] : null;
    if (gone !== null && gone !== undefined) win.splice(lowerBound(win, gone), 1);
  }
  return out;
}

/** 1.34 -> 13, null -> -1. Pure. */
export const toTenths = (m: number | null): number => (m === null || !Number.isFinite(m) ? -1 : Math.round(m * 10));
/** 13 -> 1.3, -1 -> null. Pure. */
export const fromTenths = (t: number | undefined): number | null => (t === undefined || t < 0 ? null : t / 10);

/** Index of the highest multiple (the latest on a tie), -1 when none. Pure. */
export function peakIndex(m: readonly number[]): number {
  let best = -1;
  for (let i = 0; i < m.length; i++) if (m[i]! >= 0 && (best < 0 || m[i]! >= m[best]!)) best = i;
  return best;
}

/** 577_512 -> "577.5K", 1_240_000 -> "1.24M", 977 -> "977". Pure. */
export function formatReaders(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e4) return `${(n / 1e3).toFixed(1)}K`;
  return Math.round(n).toLocaleString("en-US");
}

/** 1.3 -> "1.3x"; the cap reads "8x+". Pure. */
export function formatMultiple(m: number | null): string {
  if (m === null) return "";
  return m >= CAP ? `${CAP}x+` : `${m.toFixed(1)}x`;
}

const num = (n: number) => n.toLocaleString("en-US");

/** The summary sentence for a day. Pure. */
export function summaryText(s: Pick<DaySummary, "counted" | "high" | "readers" | "top">): string {
  if (!s.counted) return "No readership data for this day.";
  const lead = s.top[0];
  let first: string;
  if (!lead || lead.multiple < 2) first = "No subject stood far above its normal.";
  else if (lead.multiple >= CAP) first = `${lead.label} drew ${CAP} times its normal or more.`;
  else if (lead.multiple >= 3) first = `${lead.label} stood far above its normal, at ${lead.multiple.toFixed(1)} times.`;
  else first = `${lead.label} led at ${lead.multiple.toFixed(1)} times its normal.`;
  const high = s.high === 1 ? "1 of" : `${num(s.high)} of`;
  const verb = s.high === 1 ? "was" : "were";
  return `${first} ${high} ${num(s.counted)} subjects ${verb} at one and a half times their normal or more. ${formatReaders(s.readers)} readers in all.`;
}

/** Day `index` of the window over `subjects`: counts, readers and the top `topN` above normal. Pure. */
export function daySummary(subjects: readonly AttentionSubject[], index: number, day: string, topN = 10): DaySummary {
  let counted = 0;
  let high = 0;
  let readers = 0;
  const rows: TopRow[] = [];
  for (const s of subjects) {
    const v = s.v[index] ?? -1;
    if (v >= 0) readers += v;
    const m = fromTenths(s.m[index]);
    if (m === null) continue;
    counted++;
    if (m >= HIGH) high++;
    rows.push({ id: s.id, label: s.label, group: s.group, readers: Math.max(0, v), multiple: m });
  }
  rows.sort((a, b) => b.multiple - a.multiple || b.readers - a.readers || a.label.localeCompare(b.label));
  const top = rows.slice(0, topN);
  return { day, index, counted, high, readers, top, text: summaryText({ counted, high, readers, top }) };
}
