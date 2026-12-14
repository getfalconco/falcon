/**
 * Data shaping for the stock page price chart (app/app/_components/stock/StockChart.tsx,
 * fed by GET /api/stock/[symbol]/chart). Pure: no database, no network; the
 * reads are in lib/stock/chart-server.ts.
 *
 *   points    daily split-adjusted closes (lib/prices-api.ts getHistory, Databento
 *             EQUS.SUMMARY in public.prices_daily).
 *   activity  "Company Activity": earnings reports, notable SEC filings and
 *             high impact classified news, each a thin vertical marker on the
 *             chart at the first session that could react to it.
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

/** 8-K items worth a marker, with their labels. Routine items (2.02 results, 7.01, 8.01, 9.01, votes, bylaws) are left out. */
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
 * The marker label of a stored filing (news_filings form and 8-K items), or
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

/** High impact news event types worth a marker, with their labels. Market-wide and opinion types are left out. */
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

// ---------------------------------------------------------------- markers

/** One Company Activity marker: a thin vertical line at point index `i` with a label in the strip under the plot. */
export type ActivityMarker = {
  i: number;
  /** The label of the session's first event. */
  label: string;
  kind: ActivityKind;
  /** Every event of the session, for the tooltip. */
  events: ActivityEvent[];
};

/** The Company Activity markers over points[start..end]: one per session with events, in date order. Pure. */
export function activityMarkers(points: readonly ChartPoint[], events: readonly ActivityEvent[], start = 0, end = points.length - 1): ActivityMarker[] {
  if (!points.length || end < start) return [];
  const dates = points.map((p) => p[0]);
  const bySession = new Map<number, ActivityEvent[]>();
  for (const e of events) {
    const i = sessionIndex(dates, e.date);
    if (i < 0 || dates[i] !== e.date || i < start || i > end) continue;
    const list = bySession.get(i) ?? [];
    list.push(e);
    bySession.set(i, list);
  }
  return [...bySession.keys()]
    .sort((a, b) => a - b)
    .map((i) => {
      const list = bySession.get(i)!;
      return { i, label: list[0]!.label, kind: list[0]!.kind, events: list };
    });
}

/** The labels a marker may show, longest first: "NOV EARNINGS" can shorten to "EARNINGS". Pure. */
export function markerLabels(m: { label: string; kind: ActivityKind }): string[] {
  if (m.kind === "earnings" && m.label !== "EARNINGS") return [m.label, "EARNINGS"];
  return [m.label];
}

/** A label box on the strip: centred on `x`, or pinned inside the plot at its edges. */
export type PlacedLabel = { text: string; x0: number; x1: number };

/**
 * Lays the marker labels on one line without overlaps: earnings first, then
 * the rest, each taking its longest label that fits beside those already
 * placed (`gap` px apart, inside [minX, maxX]); a marker with no room gets
 * null and keeps only its tick (the tooltip still names it). `textWidth`
 * measures a label. Pure.
 */
export function placeMarkerLabels(
  markers: ReadonlyArray<{ x: number; label: string; kind: ActivityKind }>,
  minX: number,
  maxX: number,
  textWidth: (text: string) => number,
  gap = 8,
): Array<PlacedLabel | null> {
  const out: Array<PlacedLabel | null> = markers.map(() => null);
  const order = markers.map((_, k) => k).sort((a, b) => Number(markers[a]!.kind !== "earnings") - Number(markers[b]!.kind !== "earnings") || a - b);
  const placed: PlacedLabel[] = [];
  for (const k of order) {
    const m = markers[k]!;
    for (const text of markerLabels(m)) {
      const w = textWidth(text);
      if (w > maxX - minX) continue;
      const x0 = Math.min(maxX - w, Math.max(minX, m.x - w / 2));
      const box = { text, x0, x1: x0 + w };
      if (placed.some((p) => box.x0 < p.x1 + gap && box.x1 > p.x0 - gap)) continue;
      placed.push(box);
      out[k] = box;
      break;
    }
  }
  return out;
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
