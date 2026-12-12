/**
 * Data shaping for the stock page price chart (app/app/_components/stock/StockChart.tsx,
 * fed by GET /api/stock/[symbol]/chart). Pure: no database, no network; the
 * reads are in lib/stock/chart-server.ts.
 *
 *   points    daily split-adjusted closes (lib/prices-api.ts getHistory, Databento
 *             EQUS.SUMMARY in public.prices_daily).
 *   activity  "Company Activity": earnings reports, notable SEC filings and
 *             high impact classified news, one step each on the chart. A step
 *             holds the close of the first session that could react to the event
 *             until the next event.
 *   news      ChartNews: a story row for the Overview News list (lib/stock/news-server.ts).
 *
 * Type-only TypeScript syntax, so node --test can run it through tsx.
 */

/** [date YYYY-MM-DD, split-adjusted close]. */
export type ChartPoint = [string, number];

export type ActivityKind = "earnings" | "filing" | "news";

/** One Company Activity event, snapped to the first trading session that could react to it. */
export type ActivityEvent = {
  /** Trading session (a point's date). */
  date: string;
  kind: ActivityKind;
  /** Short upper case label: "NOV EARNINGS", "8-K", "LEGAL". */
  label: string;
  /** One plain line for the tooltip: the headline, or what the filing is. */
  title: string;
};

/** A story as the stock page lists it (Overview > News). */
export type ChartNews = {
  id: string;
  headline: string;
  source: string;
  /** One or two letters for the round source badge, shown when there is no icon. */
  initials: string;
  /** The publisher's home domain (lib/news/publishers.ts), for GET /api/publisher-icon/[domain]; null when unknown. */
  domain: string | null;
  url: string;
  /** ISO time, corrected (public.news_story_times). */
  at: string;
};

export type StockChartData = {
  ticker: string;
  /** Newest session, null when the ticker has no prices. */
  asOf: string | null;
  /** Prices are split-adjusted (lib/prices-api.ts); dividends are not. */
  adjusted: "splits";
  splits: { date: string; ratio: number }[];
  source: string;
  /** SEC cover page shares outstanding in today's shares (after later splits), null when unknown or multi-class. */
  shares: { count: number; asOf: string } | null;
  points: ChartPoint[];
  activity: ActivityEvent[];
};

export function emptyChartData(ticker: string): StockChartData {
  return { ticker, asOf: null, adjusted: "splits", splits: [], source: "", shares: null, points: [], activity: [] };
}

// ---------------------------------------------------------------- sessions

const NY = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" });

/** New York calendar day and hour of an instant. Pure. */
export function nyDayHour(iso: string): { day: string; hour: number } | null {
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return null;
  const parts = Object.fromEntries(NY.formatToParts(t).map((p) => [p.type, p.value]));
  return { day: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) };
}

/** The calendar day after `day` (YYYY-MM-DD). Pure. */
export function nextDay(day: string): string {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

/** The first day the market could react to something public at `iso`: that New York day before the 16:00 close, else the next. Pure. */
export function reactionDay(iso: string): string | null {
  const ny = nyDayHour(iso);
  if (!ny) return null;
  return ny.hour >= 16 ? nextDay(ny.day) : ny.day;
}

/** Index of the first session on or after `day` in sorted `dates`, or -1 when past the end. Pure. */
export function sessionIndex(dates: readonly string[], day: string): number {
  let lo = 0;
  let hi = dates.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (dates[mid]! < day) lo = mid + 1;
    else hi = mid;
  }
  return lo < dates.length ? lo : -1;
}

// ---------------------------------------------------------------- earnings

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

/** "NOV EARNINGS" for a report on a November day. Pure. */
export function earningsLabel(reportDay: string): string {
  return `${MONTHS[Number(reportDay.slice(5, 7)) - 1] ?? ""} EARNINGS`.trim();
}

/** A report from any store: the first day that could react, and the day it came out (for the label). */
export type EarningsSighting = { reactDay: string; reportDay: string; title: string };

/** Sightings of the same report this many sessions apart or closer are one report. */
const SAME_REPORT_SESSIONS = 5;

/**
 * Earnings reports as activity events: each sighting snapped to a session,
 * sightings of one report (several stores, a press release and its 8-K)
 * merged to the earliest. Sightings after the last session are dropped
 * (an upcoming date is not activity yet). Pure.
 */
export function earningsEvents(dates: readonly string[], sightings: readonly EarningsSighting[]): ActivityEvent[] {
  const snapped = sightings
    .map((s) => ({ s, i: sessionIndex(dates, s.reactDay) }))
    .filter((x) => x.i >= 0)
    .sort((a, b) => a.i - b.i);
  const out: ActivityEvent[] = [];
  let lastIndex = -Infinity;
  for (const { s, i } of snapped) {
    if (i - lastIndex <= SAME_REPORT_SESSIONS) continue;
    lastIndex = i;
    out.push({ date: dates[i]!, kind: "earnings", label: earningsLabel(s.reportDay), title: s.title });
  }
  return out;
}

/** The first session that could react to an earnings_calendar row. Pure. */
export function calendarReactDay(reportDate: string, reportTime: string): string {
  return reportTime === "after_close" ? nextDay(reportDate) : reportDate;
}

// ---------------------------------------------------------------- filings and news

/** 8-K items worth a step, with their labels. Routine items (2.02 results, 7.01, 8.01, 9.01, votes, bylaws) are left out. */
export const FILING_ITEM_LABELS: Record<string, string> = {
  "1.01": "AGREEMENT",
  "1.02": "AGREEMENT ENDED",
  "1.03": "BANKRUPTCY",
  "1.05": "CYBER INCIDENT",
  "2.01": "ACQUISITION",
  "2.03": "DEBT",
  "2.05": "RESTRUCTURING",
  "2.06": "IMPAIRMENT",
  "3.01": "LISTING NOTICE",
  "4.01": "AUDITOR CHANGE",
  "4.02": "RESTATEMENT",
  "5.01": "CONTROL CHANGE",
  "5.02": "LEADERSHIP",
};

/** Item order for picking one label per 8-K: the most serious first. */
const ITEM_PRIORITY = ["1.03", "4.02", "1.05", "5.01", "2.01", "2.06", "2.05", "3.01", "4.01", "1.01", "1.02", "5.02", "2.03"];

/**
 * The step label of a stored filing (news_filings form and 8-K items), or
 * null when it is routine: offerings, 13D stakes, merger communications and
 * tender offers, and 8-Ks with a notable item. Pure.
 */
export function filingLabel(form: string, items: readonly string[]): string | null {
  const f = form.toUpperCase().trim();
  if (f === "8-K") {
    const item = ITEM_PRIORITY.find((i) => items.includes(i));
    return item ? FILING_ITEM_LABELS[item]! : null;
  }
  if (/^(SCHEDULE 13D|SC 13D)$/.test(f)) return "13D";
  if (/^(S-1|S-3|F-1|F-3)$/.test(f) || /^424B[145]$/.test(f)) return "OFFERING";
  if (f === "425") return "MERGER";
  if (f === "SC TO-T") return "TENDER OFFER";
  return null;
}

/** Whether a stored filing is an earnings release (8-K item 2.02). Pure. */
export function isEarningsFiling(form: string, items: readonly string[]): boolean {
  return form.toUpperCase().trim() === "8-K" && items.includes("2.02");
}

/** High impact news event types worth a step, with their labels. Market-wide and opinion types are left out. */
export const NEWS_EVENT_LABELS: Record<string, string> = {
  guidance_change: "GUIDANCE",
  m_and_a: "M&A",
  equity_offering_dilution: "OFFERING",
  debt_financing: "FINANCING",
  buyback_dividend: "BUYBACK",
  executive_change: "LEADERSHIP",
  activist_or_13d: "ACTIVIST",
  regulatory_or_legal: "LEGAL",
  fda_or_clinical: "FDA",
  product_launch: "LAUNCH",
  contract_win_loss: "CONTRACT",
  supply_chain_disruption: "SUPPLY",
  index_change: "INDEX",
  bankruptcy_or_going_concern: "BANKRUPTCY",
  insider_trade: "INSIDER",
};

/** A raw event before snapping: the first day that could react to it. */
export type RawEvent = { reactDay: string; kind: Exclude<ActivityKind, "earnings">; label: string; title: string };

/** The same label again within this many sessions is the same story. */
const SAME_EVENT_SESSIONS = 3;

/**
 * Filing and news events snapped to sessions, in date order, with repeats
 * folded: the same label within SAME_EVENT_SESSIONS sessions of the last kept
 * one (a story covered ten times, a filing and the news about it) keeps only
 * the first. Filings win over news on the same session. Pure.
 */
export function otherEvents(dates: readonly string[], raw: readonly RawEvent[]): ActivityEvent[] {
  const rank = (k: RawEvent["kind"]) => (k === "filing" ? 0 : 1);
  const snapped = raw
    .map((e) => ({ e, i: sessionIndex(dates, e.reactDay) }))
    .filter((x) => x.i >= 0)
    .sort((a, b) => a.i - b.i || rank(a.e.kind) - rank(b.e.kind));
  const lastByLabel = new Map<string, number>();
  const out: ActivityEvent[] = [];
  for (const { e, i } of snapped) {
    const last = lastByLabel.get(e.label);
    if (last !== undefined && i - last <= SAME_EVENT_SESSIONS) continue;
    lastByLabel.set(e.label, i);
    out.push({ date: dates[i]!, kind: e.kind, label: e.label, title: e.title });
  }
  return out;
}

/** All activity in date order; on one session earnings come first, then filings, then news. Pure. */
export function mergeActivity(...lists: ActivityEvent[][]): ActivityEvent[] {
  const rank: Record<ActivityKind, number> = { earnings: 0, filing: 1, news: 2 };
  return lists.flat().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : rank[a.kind] - rank[b.kind]));
}

// ---------------------------------------------------------------- steps

/** One grey step: from point index `from` to `to` (inclusive), at the close of the event session. */
export type ActivityStep = {
  from: number;
  to: number;
  level: number;
  /** The label drawn on the step (the first event of its session). */
  label: string;
  kind: ActivityKind;
  /** Every event of the session, for the tooltip. */
  events: ActivityEvent[];
  /** The step began before the visible range and is carried in from its left edge. */
  carried: boolean;
};

/**
 * The Company Activity steps over points[start..end]: one per session with
 * events, each held at that session's close until the next one (or `end`);
 * the last step before `start` is carried in from the left edge. Pure.
 */
export function activitySteps(points: readonly ChartPoint[], events: readonly ActivityEvent[], start = 0, end = points.length - 1): ActivityStep[] {
  if (!points.length || end < start) return [];
  const dates = points.map((p) => p[0]);
  const bySession = new Map<number, ActivityEvent[]>();
  for (const e of events) {
    const i = sessionIndex(dates, e.date);
    if (i < 0 || dates[i] !== e.date || i > end) continue;
    const list = bySession.get(i) ?? [];
    list.push(e);
    bySession.set(i, list);
  }
  const sessions = [...bySession.keys()].sort((a, b) => a - b);
  const steps: ActivityStep[] = [];
  for (let k = 0; k < sessions.length; k++) {
    const i = sessions[k]!;
    const next = sessions[k + 1];
    const to = next === undefined ? end : next;
    if (to < start) continue;
    const list = bySession.get(i)!;
    steps.push({ from: Math.max(i, start), to, level: points[i]![1], label: list[0]!.label, kind: list[0]!.kind, events: list, carried: i < start });
  }
  return steps;
}

// ---------------------------------------------------------------- news

/** Known publishers' badge letters; anything else takes its capitals or first letter. */
const SOURCE_INITIALS: Record<string, string> = {
  yahoo: "Y",
  benzinga: "BZ",
  seekingalpha: "SA",
  cnbc: "CN",
  reuters: "R",
  bloomberg: "B",
  fintel: "F",
  chartmill: "CM",
  businesswire: "BW",
  marketwatch: "MW",
};

/** One or two letters for a publisher's round badge. Pure. */
export function sourceInitials(source: string): string {
  const s = source.trim();
  const known = SOURCE_INITIALS[s.toLowerCase().replace(/[^a-z]/g, "")];
  if (known) return known;
  const words = s.split(/[\s._-]+/).filter(Boolean);
  if (words.length >= 2) return (words[0]![0]! + words[1]![0]!).toUpperCase();
  const caps = s.replace(/[^A-Z]/g, "");
  if (caps.length >= 2 && caps.length <= 3) return caps.slice(0, 2);
  return (s[0] ?? "?").toUpperCase();
}

// ---------------------------------------------------------------- market cap

/**
 * Shares outstanding in today's shares: an SEC cover page count as of
 * `asOf`, times the ratios of splits after it. Pure.
 */
export function sharesToday(count: number, asOf: string, splits: ReadonlyArray<{ date: string; ratio: number }>): number {
  let f = 1;
  for (const s of splits) if (s.date > asOf && s.ratio > 0) f *= s.ratio;
  return Math.round(count * f);
}

// ---------------------------------------------------------------- ranges, ticks, numbers

export const CHART_RANGES = ["1M", "3M", "6M", "1Y", "All"] as const;
export type ChartRange = (typeof CHART_RANGES)[number];

/** The first day a range covers, counted back from the newest session (null: everything). Pure. */
export function rangeFrom(range: ChartRange, asOf: string): string | null {
  if (range === "All") return null;
  const months = { "1M": 1, "3M": 3, "6M": 6, "1Y": 12 }[range];
  const [y, m, d] = asOf.split("-").map(Number) as [number, number, number];
  const target = new Date(Date.UTC(y, m - 1 - months, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, last));
  return new Date(target.getTime() + 86_400_000).toISOString().slice(0, 10);
}

/** Round axis ticks covering [min, max], about `count` of them: steps of 1, 2, 2.5 or 5 times a power of ten. Pure. */
export function niceTicks(min: number, max: number, count = 5): { ticks: number[]; lo: number; hi: number; step: number } {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return { ticks: [], lo: 0, hi: 1, step: 1 };
  if (max <= min) {
    const pad = Math.abs(min) * 0.05 || 1;
    min -= pad;
    max += pad;
  }
  const raw = (max - min) / Math.max(1, count - 1);
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 2, 2.5, 5, 10].find((m) => m * pow >= raw) ?? 10) * pow;
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Math.round(v / step) * step);
  return { ticks, lo, hi, step };
}

/** "$182.40"; sub-dollar prices keep four decimals. Pure. */
export function formatPrice(v: number): string {
  const digits = Math.abs(v) < 1 ? 4 : 2;
  return `$${v.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

/** "$4.21T", "$92.0B", "$812M": three significant figures. Pure. */
export function formatCap(v: number): string {
  const abs = Math.abs(v);
  const [div, unit] = abs >= 1e12 ? [1e12, "T"] : abs >= 1e9 ? [1e9, "B"] : abs >= 1e6 ? [1e6, "M"] : [1e3, "K"];
  const n = v / div;
  const digits = Math.abs(n) >= 100 ? 0 : Math.abs(n) >= 10 ? 1 : 2;
  return `$${n.toFixed(digits)}${unit}`;
}

/** The fewest decimals (up to 4) that show every multiple of `step` exactly. Pure. */
function stepDecimals(step: number): number {
  for (let d = 0; d < 4; d++) if (Math.abs(step * 10 ** d - Math.round(step * 10 ** d)) < 1e-6) return d;
  return 4;
}

/** An axis label for a tick of a scale stepping by `step`: whole dollars when the step allows, compact for market cap. Pure. */
export function formatTick(v: number, step: number, cap: boolean): string {
  if (cap) {
    const abs = Math.abs(v) || Math.abs(step);
    const [div, unit] = abs >= 1e12 ? [1e12, "T"] : abs >= 1e9 ? [1e9, "B"] : abs >= 1e6 ? [1e6, "M"] : [1e3, "K"];
    return `$${(v / div).toFixed(Math.min(2, stepDecimals(step / div)))}${unit}`;
  }
  const decimals = stepDecimals(step);
  return `$${v.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`;
}

// ---------------------------------------------------------------- step geometry

/**
 * An SVG path through a polyline with each corner rounded by a quadratic
 * curve of radius `r`, clamped to half of either neighbouring segment so a
 * short step never overshoots. Repeated and collinear points are dropped
 * first. Pure.
 */
export function roundedPath(points: ReadonlyArray<readonly [number, number]>, r: number): string {
  const pts: Array<[number, number]> = [];
  for (const [x, y] of points) {
    const last = pts[pts.length - 1];
    if (last && Math.abs(last[0] - x) < 1e-6 && Math.abs(last[1] - y) < 1e-6) continue;
    pts.push([x, y]);
  }
  // Drop a middle point on a straight run (a step at the same level as the one before).
  for (let i = pts.length - 2; i >= 1; i--) {
    const [ax, ay] = pts[i - 1]!;
    const [bx, by] = pts[i]!;
    const [cx, cy] = pts[i + 1]!;
    if (Math.abs((bx - ax) * (cy - by) - (by - ay) * (cx - bx)) < 1e-6) pts.splice(i, 1);
  }
  if (!pts.length) return "";
  const f = (n: number) => Math.round(n * 10) / 10;
  let d = `M${f(pts[0]![0])},${f(pts[0]![1])}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const [ax, ay] = pts[i - 1]!;
    const [bx, by] = pts[i]!;
    const [cx, cy] = pts[i + 1]!;
    const lin = Math.hypot(bx - ax, by - ay);
    const lout = Math.hypot(cx - bx, cy - by);
    const k = Math.max(0, Math.min(r, lin / 2, lout / 2));
    const p1x = bx - ((bx - ax) / lin) * k;
    const p1y = by - ((by - ay) / lin) * k;
    const p2x = bx + ((cx - bx) / lout) * k;
    const p2y = by + ((cy - by) / lout) * k;
    d += `L${f(p1x)},${f(p1y)}Q${f(bx)},${f(by)} ${f(p2x)},${f(p2y)}`;
  }
  if (pts.length > 1) d += `L${f(pts[pts.length - 1]![0])},${f(pts[pts.length - 1]![1])}`;
  return d;
}

/** Steps as runs of joined corners: a step that starts where the last one ended continues its run. Pure. */
export function stepRuns(steps: ReadonlyArray<{ from: number; to: number; level: number }>, x: (i: number) => number, y: (v: number) => number): Array<Array<[number, number]>> {
  const runs: Array<Array<[number, number]>> = [];
  let prev: { to: number } | null = null;
  for (const s of steps) {
    const sy = y(s.level);
    if (prev && prev.to === s.from) runs[runs.length - 1]!.push([x(s.from), sy], [x(s.to), sy]);
    else runs.push([[x(s.from), sy], [x(s.to), sy]]);
    prev = s;
  }
  return runs;
}
