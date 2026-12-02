/**
 * EIA API v2, Hourly Electric Grid Monitor (Form EIA-930): electricity
 * demand (type D) per respondent. Needs a free key (EIA_API_KEY,
 * https://www.eia.gov/opendata/register.php). Public domain US government
 * data.
 *
 *   hourly  /v2/electricity/rto/region-data/data/?frequency=hourly
 *           period "2026-12-02T14" is the hour ENDING 14:00 UTC (EIA-930
 *           timestamps mark the end of the hour). Value: MWh in that hour,
 *           which is the hour's average load in MW.
 *   daily   /v2/electricity/rto/daily-region-data/data/?frequency=daily
 *           with a timezone facet: EIA's own daily demand. The page uses
 *           Eastern (America/New_York with daylight saving), the sum of the
 *           hours starting in that local day.
 *
 * The API answers at most 5000 rows a request and is slow (about 30 s a
 * request), so callers page with `offset` and keep a few requests in flight.
 */

export const EIA_BASE = "https://api.eia.gov/v2/electricity/rto";
export const EIA_USER_AGENT = "Falcon data refresh (getfalcon.co)";
export const EIA_PAGE = 5000;

/** One hour of demand: `hour` is the hour's end, "2026-12-02T14:00:00Z". */
export type HourRow = { respondent: string; hour: string; mw: number };
/** One local day of demand (MWh). */
export type DayRow = { respondent: string; day: string; mwh: number };

function query(params: [string, string][], key: string): string {
  const u = new URLSearchParams();
  for (const [k, v] of params) u.append(k, v);
  u.append("api_key", key);
  return u.toString();
}

/**
 * Hourly demand for `respondents`, hours ending `start` to `end` (both
 * "YYYY-MM-DDTHH", UTC), oldest first. Pure.
 */
export function hourlyUrl(respondents: readonly string[], start: string, end: string, offset: number, key: string): string {
  const p: [string, string][] = [
    ["frequency", "hourly"],
    ["data[0]", "value"],
    ["facets[type][]", "D"],
    ...respondents.map((r): [string, string] => ["facets[respondent][]", r]),
    ["start", start],
    ["end", end],
    ["sort[0][column]", "period"],
    ["sort[0][direction]", "asc"],
    ["sort[1][column]", "respondent"],
    ["sort[1][direction]", "asc"],
    ["offset", String(offset)],
    ["length", String(EIA_PAGE)],
  ];
  return `${EIA_BASE}/region-data/data/?${query(p, key)}`;
}

/** Daily demand (local days in `timezone`, e.g. Eastern), days `start` to `end`. Pure. */
export function dailyUrl(respondents: readonly string[], start: string, end: string, offset: number, key: string, timezone = "Eastern"): string {
  const p: [string, string][] = [
    ["frequency", "daily"],
    ["data[0]", "value"],
    ["facets[type][]", "D"],
    ["facets[timezone][]", timezone],
    ...respondents.map((r): [string, string] => ["facets[respondent][]", r]),
    ["start", start],
    ["end", end],
    ["sort[0][column]", "period"],
    ["sort[0][direction]", "asc"],
    ["sort[1][column]", "respondent"],
    ["sort[1][direction]", "asc"],
    ["offset", String(offset)],
    ["length", String(EIA_PAGE)],
  ];
  return `${EIA_BASE}/daily-region-data/data/?${query(p, key)}`;
}

type ApiBody = { response?: { total?: string | number; data?: Record<string, unknown>[] }; error?: unknown };

function body(json: unknown): { total: number; data: Record<string, unknown>[] } {
  const b = json as ApiBody;
  if (!b || typeof b !== "object" || !b.response || !Array.isArray(b.response.data)) {
    const err = typeof b?.error === "string" ? b.error : JSON.stringify(b?.error ?? b ?? null).slice(0, 160);
    throw new Error(`EIA answered without data: ${err}`);
  }
  return { total: Number(b.response.total ?? b.response.data.length) || 0, data: b.response.data };
}

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(String(v).replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
};

/** An hourly answer: rows with a value (EIA leaves some hours empty), the total row count. Pure. */
export function parseHourly(json: unknown): { total: number; rows: HourRow[] } {
  const { total, data } = body(json);
  const rows: HourRow[] = [];
  for (const r of data) {
    const m = /^(\d{4}-\d{2}-\d{2})T(\d{2})$/.exec(String(r.period ?? ""));
    const mw = num(r.value);
    if (!m || mw === null || String(r.type ?? "D") !== "D") continue;
    rows.push({ respondent: String(r.respondent), hour: `${m[1]}T${m[2]}:00:00Z`, mw });
  }
  return { total, rows };
}

/** A daily answer. Pure. */
export function parseDaily(json: unknown): { total: number; rows: DayRow[] } {
  const { total, data } = body(json);
  const rows: DayRow[] = [];
  for (const r of data) {
    const day = String(r.period ?? "");
    const mwh = num(r.value);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || mwh === null || String(r.type ?? "D") !== "D") continue;
    rows.push({ respondent: String(r.respondent), day, mwh });
  }
  return { total, rows };
}

export type EiaOptions = { key: string; signal?: AbortSignal; concurrency?: number; log?: (line: string) => void; fetchImpl?: typeof fetch };

async function getJson(url: string, opts: EiaOptions): Promise<unknown> {
  const f = opts.fetchImpl ?? fetch;
  let last: unknown = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, 2000 * 2 ** attempt));
    try {
      const signal = opts.signal ? AbortSignal.any([opts.signal, AbortSignal.timeout(120_000)]) : AbortSignal.timeout(120_000);
      const res = await f(url, { headers: { "user-agent": EIA_USER_AGENT, accept: "application/json" }, signal });
      if (res.ok) return await res.json();
      last = new Error(`EIA HTTP ${res.status}`);
      if (res.status !== 429 && res.status < 500) break;
    } catch (err) {
      if (opts.signal?.aborted) throw err;
      last = err;
    }
  }
  // Never echo the URL: it carries the key.
  throw new Error(last instanceof Error ? last.message.replace(/api_key=[^&\s]+/g, "api_key=***") : "EIA request failed");
}

/** Every page of a query: the first page tells the total, the rest go out `concurrency` at a time. */
async function allPages<T>(urlAt: (offset: number) => string, parse: (json: unknown) => { total: number; rows: T[] }, opts: EiaOptions): Promise<T[]> {
  const first = parse(await getJson(urlAt(0), opts));
  const offsets: number[] = [];
  for (let o = EIA_PAGE; o < first.total; o += EIA_PAGE) offsets.push(o);
  const out: T[][] = [first.rows];
  let next = 0;
  const worker = async () => {
    while (next < offsets.length) {
      const i = next++;
      const page = parse(await getJson(urlAt(offsets[i]!), opts));
      out[i + 1] = page.rows;
      opts.log?.(`  EIA page ${i + 2}/${offsets.length + 1}`);
    }
  };
  await Promise.all(Array.from({ length: Math.min(opts.concurrency ?? 4, offsets.length) }, worker));
  return out.flat();
}

/** Hourly demand, hours ending `start`..`end` ("YYYY-MM-DDTHH" UTC), every page. */
export function fetchHourly(respondents: readonly string[], start: string, end: string, opts: EiaOptions): Promise<HourRow[]> {
  return allPages((o) => hourlyUrl(respondents, start, end, o, opts.key), parseHourly, opts);
}

/** Daily demand in local days (`timezone`), every page. */
export function fetchDaily(respondents: readonly string[], start: string, end: string, opts: EiaOptions & { timezone?: string }): Promise<DayRow[]> {
  return allPages((o) => dailyUrl(respondents, start, end, o, opts.key, opts.timezone), parseDaily, opts);
}
