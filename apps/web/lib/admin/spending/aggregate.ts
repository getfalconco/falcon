/**
 * The admin's Spending page: the cost lines, the date ranges and the sums the
 * page shows. Pure (no I/O, no clock): server.ts reads Postgres into a
 * SpendingResponse, the page (app/admin/_components/AdminSpending.tsx) sums
 * it here for the chosen source and range. Days are New York calendar days.
 */

export type Source = "anthropic" | "databento";

export type LineId =
  | "news-classify"
  | "news-process-auto"
  | "news-process-manual"
  | "news-origin"
  | "falcon-ai"
  | "sightings-judge"
  | "help-chat"
  | "portfolio-import"
  | "db-options-daily"
  | "db-prices-daily"
  | "db-straddle"
  | "db-sightings-options"
  | "db-desk"
  | "db-other";

export type LineDef = {
  id: LineId;
  source: Source;
  label: string;
  /** Model or dataset, shown under the label. */
  detail: string;
  /** What the count column counts. */
  unit: string;
  /** Where the dollars come from; for a line that is not tracked, why. */
  from: string;
  tracked: boolean;
};

/** Every cost line, in table order. A line that is not tracked shows "Not tracked", never a number. */
export const LINES: readonly LineDef[] = [
  { id: "news-classify", source: "anthropic", label: "News classification", detail: "Claude Haiku 5.5", unit: "stories", from: "news_classifications.cost_usd", tracked: true },
  { id: "news-process-auto", source: "anthropic", label: "News Process, auto", detail: "Claude Opus 5.5, mid and high impact", unit: "stories", from: "news_processing.cost_usd (trigger auto) less its origin check", tracked: true },
  { id: "news-process-manual", source: "anthropic", label: "News Process, manual", detail: "Claude Opus 5.5, on request", unit: "stories", from: "news_processing.cost_usd (trigger manual) less its origin check", tracked: true },
  { id: "news-origin", source: "anthropic", label: "Origin and follow-up checks", detail: "Claude Haiku 5.5, before each News Process", unit: "checks", from: "news_processing.result origin usage", tracked: true },
  { id: "falcon-ai", source: "anthropic", label: "Falcon AI chat", detail: "Chat, titles and tool calls", unit: "requests", from: "desk_usage.usd (per member and New York day; not counted under next dev)", tracked: true },
  { id: "sightings-judge", source: "anthropic", label: "Sightings judge", detail: "Claude Sonnet 5.5, Ripple Engine", unit: "judgments", from: "ripple_judgments.cost_usd", tracked: true },
  { id: "help-chat", source: "anthropic", label: "Help chat", detail: "Claude Haiku 5.5", unit: "requests", from: "/api/help does not store its token usage", tracked: false },
  { id: "portfolio-import", source: "anthropic", label: "Portfolio screenshot import", detail: "Claude Haiku 5.5", unit: "requests", from: "lib/portfolio-server.ts does not store its token usage", tracked: false },
  { id: "db-options-daily", source: "databento", label: "Options daily snapshot", detail: "OPRA cbbo-1m, XNAS ohlcv-1m", unit: "runs", from: "options_spend, caller options-daily", tracked: true },
  { id: "db-prices-daily", source: "databento", label: "Daily prices", detail: "EQUS.SUMMARY ohlcv-1d", unit: "runs", from: "options_spend, caller prices-daily", tracked: true },
  { id: "db-straddle", source: "databento", label: "Earnings straddle backfill", detail: "OPRA cbbo-1m", unit: "runs", from: "options_spend, caller backfill-straddle", tracked: true },
  { id: "db-sightings-options", source: "databento", label: "Sightings options pulls", detail: "OPRA", unit: "runs", from: "options_spend, caller sightings-options", tracked: true },
  { id: "db-desk", source: "databento", label: "Falcon AI options and flow tools", detail: "IV, put/call, volume delta", unit: "pulls", from: "options_spend, callers desk-*", tracked: true },
  { id: "db-other", source: "databento", label: "Backfills, probes and checks", detail: "One-off pulls", unit: "runs", from: "options_spend, every other caller", tracked: true },
];

export const SOURCE_LABEL: Record<Source, string> = { anthropic: "Anthropic", databento: "Databento" };

/** The Databento line of an options_spend caller (the part before "@"). */
export function databentoLine(caller: string): LineId {
  const p = caller.split("@")[0]!.trim();
  if (p === "options-daily") return "db-options-daily";
  if (p === "prices-daily") return "db-prices-daily";
  if (p.startsWith("backfill-straddle")) return "db-straddle";
  if (p === "sightings-options") return "db-sightings-options";
  if (p.startsWith("desk-")) return "db-desk";
  return "db-other";
}

export type DayRow = { day: string; line: LineId; usd: number; count: number };
export type WindowRow = { line: LineId; usd: number; count: number };
export type SpendEvent = { day: string; label: string; source: Source };

export type SpendingResponse = {
  generatedAt: string;
  /** Today, New York. */
  today: string;
  /** Share of today (New York) elapsed, 0 to 1. */
  todayElapsed: number;
  days: DayRow[];
  last24h: WindowRow[];
  prev24h: WindowRow[];
  /** Lines whose read failed, with the reason. */
  errors: { line: LineId; message: string }[];
  events: SpendEvent[];
  notes: string[];
};

/** Notable changes, drawn as markers on the chart. */
export const EVENTS: readonly SpendEvent[] = [
  // GitHub repo variable NEWS_PROCESS_AUTO_DAILY_CAP_USD set to 50 (default 40, lib/news/process/auto.ts).
  { day: "2026-12-09", label: "Auto cap raised to $50", source: "anthropic" },
];

/* ------------------------------------------------------------------ days */

const DAY_MS = 86_400_000;
const toMs = (day: string) => Date.parse(`${day}T12:00:00Z`);
const fromMs = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export const addDays = (day: string, n: number) => fromMs(toMs(day) + n * DAY_MS);
export const daysBetween = (a: string, b: string) => Math.round((toMs(b) - toMs(a)) / DAY_MS);
export const monthStart = (day: string) => `${day.slice(0, 7)}-01`;
export function monthEnd(day: string): string {
  const y = Number(day.slice(0, 4));
  const m = Number(day.slice(5, 7));
  return fromMs(Date.UTC(y, m, 0, 12));
}

/** Every day from `from` to `to`, both included. */
export function dayList(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/** The New York calendar day of an instant, "YYYY-MM-DD". */
export function nyDay(ms: number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(ms);
}

/** Share of the New York day of `ms` that has passed, 0 to 1. */
export function nyDayElapsed(ms: number): number {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(ms);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return Math.min(1, Math.max(0, (get("hour") * 3600 + get("minute") * 60 + get("second")) / 86_400));
}

/**
 * A line kept per day only (desk_usage): its spend in the 24 hours before
 * now, spread evenly over each day. Today's part counts whole, yesterday's
 * for the share of it inside the window. `back` = 1 gives the 24 hours
 * before those.
 */
export function dayLineWindow(byDay: Map<string, number>, today: string, elapsed: number, back = 0): number {
  const at = (n: number) => byDay.get(addDays(today, -n)) ?? 0;
  if (back === 0) return at(0) * 1 + at(1) * (1 - elapsed);
  return at(1) * elapsed + at(2) * (1 - elapsed);
}

/* ----------------------------------------------------------------- ranges */

export type RangeId = "month" | "last-month" | "30d" | "90d";
export const RANGES: { id: RangeId; label: string }[] = [
  { id: "month", label: "This month" },
  { id: "last-month", label: "Last month" },
  { id: "30d", label: "Last 30 days" },
  { id: "90d", label: "Last 90 days" },
];

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const shortDay = (day: string) => `${MONTHS[Number(day.slice(5, 7)) - 1]} ${Number(day.slice(8, 10))}`;
export const monthName = (day: string) => MONTHS[Number(day.slice(5, 7)) - 1]!;

/** "Dec 1 - Dec 31, 2026", or "Nov 10, 2025 - Jan 8, 2026" across years. */
export function rangeLabel(from: string, to: string): string {
  return from.slice(0, 4) === to.slice(0, 4) ? `${shortDay(from)} - ${shortDay(to)}, ${to.slice(0, 4)}` : `${shortDay(from)}, ${from.slice(0, 4)} - ${shortDay(to)}, ${to.slice(0, 4)}`;
}

export function rangeFor(id: RangeId, today: string): { from: string; to: string; label: string } {
  let from: string;
  let to: string;
  if (id === "month") [from, to] = [monthStart(today), monthEnd(today)];
  else if (id === "last-month") {
    const prev = addDays(monthStart(today), -1);
    [from, to] = [monthStart(prev), prev];
  } else [from, to] = [addDays(today, id === "30d" ? -29 : -89), today];
  return { from, to, label: rangeLabel(from, to) };
}

/* -------------------------------------------------------------- summaries */

const lineSource = new Map(LINES.map((l) => [l.id, l.source]));
export const sourceOf = (line: LineId): Source => lineSource.get(line) ?? "anthropic";
const inSource = (line: LineId, source: Source | "all") => source === "all" || sourceOf(line) === source;

/**
 * Projected spend for the month of `today`: what was spent before today,
 * today at least at the run rate, and the run rate for every day left. The
 * run rate adds each line's average day over the last 7 whole days, counted
 * from the line's first day when it is newer (a line that started 2 days ago
 * runs at its 2 day average, not diluted over 7).
 */
export function projectMonthEnd(rows: DayRow[], today: string): { projected: number; runRate: number; mtd: number } {
  const start = monthStart(today);
  const first = new Map<LineId, string>();
  for (const r of rows) if (r.usd !== 0 && (!first.has(r.line) || r.day < first.get(r.line)!)) first.set(r.line, r.day);
  let before = 0;
  let todayUsd = 0;
  const recent = new Map<LineId, number>();
  const windowFrom = addDays(today, -7);
  for (const r of rows) {
    if (r.day >= start && r.day < today) before += r.usd;
    if (r.day === today) todayUsd += r.usd;
    if (r.day >= windowFrom && r.day < today) recent.set(r.line, (recent.get(r.line) ?? 0) + r.usd);
  }
  let runRate = 0;
  for (const [line, f] of first) {
    const days = Math.min(7, daysBetween(f > windowFrom ? f : windowFrom, today));
    if (days > 0) runRate += (recent.get(line) ?? 0) / days;
  }
  const left = daysBetween(today, monthEnd(today));
  return { projected: before + Math.max(todayUsd, runRate) + runRate * left, runRate, mtd: before + todayUsd };
}

export type LineTotal = { line: LineDef; usd: number; count: number; share: number; error: string | null };

export type Summary = {
  total: number;
  lines: LineTotal[];
  mtd: number;
  projected: number;
  runRate: number;
  last24h: number;
  prev24h: number;
  /** Average day in the range, from its first day with spend (or its start) to today. */
  dailyAvg: number;
  avgDays: number;
  /** Per day of the range: spend by source. */
  daily: { day: string; anthropic: number; databento: number }[];
};

export function summarize(data: SpendingResponse, source: Source | "all", from: string, to: string): Summary {
  const rows = data.days.filter((r) => inSource(r.line, source));
  const byLine = new Map<LineId, { usd: number; count: number }>();
  const byDay = new Map<string, { anthropic: number; databento: number }>();
  let firstInRange: string | null = null;
  for (const r of rows) {
    if (r.day < from || r.day > to) continue;
    const t = byLine.get(r.line) ?? { usd: 0, count: 0 };
    t.usd += r.usd;
    t.count += r.count;
    byLine.set(r.line, t);
    const d = byDay.get(r.day) ?? { anthropic: 0, databento: 0 };
    d[sourceOf(r.line)] += r.usd;
    byDay.set(r.day, d);
    if (r.usd !== 0 && (!firstInRange || r.day < firstInRange)) firstInRange = r.day;
  }
  const total = [...byLine.values()].reduce((s, t) => s + t.usd, 0);
  const errors = new Map(data.errors.map((e) => [e.line, e.message]));
  const lines = LINES.filter((l) => inSource(l.id, source)).map((line) => {
    const t = byLine.get(line.id) ?? { usd: 0, count: 0 };
    return { line, usd: t.usd, count: t.count, share: total > 0 ? t.usd / total : 0, error: errors.get(line.id) ?? null };
  });
  const sum = (w: WindowRow[]) => w.filter((r) => inSource(r.line, source)).reduce((s, r) => s + r.usd, 0);
  const p = projectMonthEnd(rows, data.today);
  const end = to < data.today ? to : data.today;
  const avgFrom = firstInRange && firstInRange > from ? firstInRange : from;
  const avgDays = end >= avgFrom ? daysBetween(avgFrom, end) + 1 : 0;
  return {
    total,
    lines,
    mtd: p.mtd,
    projected: p.projected,
    runRate: p.runRate,
    last24h: sum(data.last24h),
    prev24h: sum(data.prev24h),
    dailyAvg: avgDays > 0 ? total / avgDays : 0,
    avgDays,
    daily: dayList(from, to).map((day) => ({ day, ...(byDay.get(day) ?? { anthropic: 0, databento: 0 }) })),
  };
}

/* ------------------------------------------------------------------ chart */

/** A round axis top at or above `v`: 1, 2, 2.5 or 5 times a power of ten. */
export function niceMax(v: number): number {
  if (!(v > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v - 1e-12) return m * p;
  return 10 * p;
}

/**
 * The filled cells of one day's column: `rows` cells stand for `max`
 * dollars; any spend fills at least one. Databento's part sits at the
 * bottom, Anthropic's above it, split by their dollars.
 */
export function heatCells(anthropic: number, databento: number, max: number, rows: number): { databento: number; anthropic: number } {
  const total = Math.max(0, anthropic) + Math.max(0, databento);
  if (total <= 0 || max <= 0) return { databento: 0, anthropic: 0 };
  const n = Math.min(rows, Math.max(1, Math.round((total / max) * rows)));
  let db = Math.round((Math.max(0, databento) / total) * n);
  if (databento > 0 && db === 0) db = 1;
  if (anthropic > 0 && db === n && n > 1) db = n - 1;
  if (anthropic > 0 && n === 1) db = databento >= anthropic ? 1 : 0;
  return { databento: db, anthropic: n - db };
}

/** Which day columns get an axis label: every month's first day, and every `every`th day not crowding one. */
export function axisLabels(days: string[], every: number): Set<number> {
  const out = new Set<number>();
  days.forEach((d, i) => d.endsWith("-01") && out.add(i));
  const room = Math.max(1, Math.ceil(every * 0.7));
  for (let i = 0; i < days.length; i += every) if (![...out].some((j) => Math.abs(i - j) < room)) out.add(i);
  return out;
}

/* ----------------------------------------------------------------- format */

/** "$12.41", "$1,204.00"; under a dollar four decimals ("$0.0832"). */
export function fmtUsd(n: number): string {
  const a = Math.abs(n);
  const sign = n < 0 ? "-" : "";
  if (a === 0) return "$0.00";
  if (a < 0.0001) return `${sign}<$0.0001`;
  if (a < 1) return `${sign}$${a.toFixed(4)}`;
  return `${sign}$${a.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function fmtPct(share: number): string {
  if (!(share > 0)) return "0%";
  const p = share * 100;
  return p < 1 ? "<1%" : `${Math.round(p)}%`;
}

/** The range's days and lines as CSV: day, source, line, count, unit, usd. */
export function toCsv(data: SpendingResponse, source: Source | "all", from: string, to: string): string {
  const defs = new Map(LINES.map((l) => [l.id, l]));
  const out = ["day,source,line,count,unit,usd"];
  const rows = data.days.filter((r) => inSource(r.line, source) && r.day >= from && r.day <= to).sort((a, b) => (a.day === b.day ? LINES.findIndex((l) => l.id === a.line) - LINES.findIndex((l) => l.id === b.line) : a.day < b.day ? -1 : 1));
  const q = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  for (const r of rows) {
    const d = defs.get(r.line)!;
    out.push([r.day, SOURCE_LABEL[d.source], q(d.label), String(r.count), d.unit, r.usd.toFixed(6)].join(","));
  }
  return `${out.join("\n")}\n`;
}
