/**
 * Daily English Wikipedia pageviews from the Wikimedia REST API, people only
 * (agent=user: spiders and automated traffic left out), all access methods:
 *
 *   https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/en.wikipedia/all-access/user/{title}/daily/{start}/{end}
 *
 * Wikimedia asks every client for a User-Agent naming the tool and a contact,
 * and allows up to 100 requests a second on this API. We send the app's
 * generic address (never a person's) and stay near 5 a second with at most
 * two requests in flight (createLimiter): in practice the API answers 429
 * well under its published limit when pushed. Days are UTC. A title with no
 * views in the range answers 404, read as an empty series.
 *
 * No Node-only imports: the website's API route reads it live too.
 */

export const WIKIMEDIA_USER_AGENT = "Falcon/1.0 (https://getfalcon.co; research@getfalcon.co)";
const BASE = "https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/en.wikipedia/all-access/user";

export type DayViews = { day: string; views: number };

/** "2026-12-01" -> "20261201". Pure. */
const compact = (day: string) => day.replace(/-/g, "");

/** The article's pageviews URL: spaces as underscores, every other reserved character (slashes too) escaped. Pure. */
export function pageviewsUrl(title: string, from: string, to: string): string {
  const t = encodeURIComponent(title.trim().replace(/ /g, "_"));
  return `${BASE}/${t}/daily/${compact(from)}00/${compact(to)}00`;
}

/** The API's items as {day, views}, oldest first, bad rows skipped. Pure. */
export function parsePageviews(body: unknown): DayViews[] {
  const items = (body as { items?: unknown[] } | null)?.items;
  if (!Array.isArray(items)) return [];
  const out: DayViews[] = [];
  for (const it of items) {
    const r = it as { timestamp?: unknown; views?: unknown };
    const ts = typeof r.timestamp === "string" ? r.timestamp : "";
    const views = typeof r.views === "number" && Number.isFinite(r.views) ? Math.max(0, Math.round(r.views)) : null;
    if (!/^\d{8}/.test(ts) || views === null) continue;
    out.push({ day: `${ts.slice(0, 4)}-${ts.slice(4, 6)}-${ts.slice(6, 8)}`, views });
  }
  return out.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
}

export class PageviewsError extends Error {
  constructor(
    readonly status: number,
    readonly title: string,
  ) {
    super(`Wikimedia pageviews HTTP ${status} for ${title}`);
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Runs tasks with at most `concurrency` in flight and starts spaced at least
 * `spacingMs` apart (so never more than 1000 / spacingMs a second).
 */
export function createLimiter(concurrency: number, spacingMs: number) {
  let active = 0;
  let nextStart = 0;
  const waiting: (() => void)[] = [];
  const release = () => {
    active--;
    waiting.shift()?.();
  };
  return async function run<T>(task: () => Promise<T>): Promise<T> {
    if (active >= concurrency) await new Promise<void>((r) => waiting.push(r));
    active++;
    try {
      const now = Date.now();
      const at = Math.max(now, nextStart);
      nextStart = at + spacingMs;
      if (at > now) await sleep(at - now);
      return await task();
    } finally {
      release();
    }
  };
}

/**
 * One article's daily views from `from` to `to` (UTC dates, inclusive).
 * 404 (no views recorded) is an empty series; 429 and 5xx get four more
 * tries with backoff (Retry-After when longer); anything else throws PageviewsError.
 */
export async function fetchPageviews(
  title: string,
  from: string,
  to: string,
  opts: { signal?: AbortSignal; userAgent?: string; fetchImpl?: typeof fetch } = {},
): Promise<DayViews[]> {
  const url = pageviewsUrl(title, from, to);
  const f = opts.fetchImpl ?? fetch;
  let lastStatus = 0;
  let retryAfterMs = 0;
  for (let attempt = 0; attempt < 5; attempt++) {
    if (attempt > 0) await sleep(Math.min(30_000, Math.max(retryAfterMs, 2000 * 2 ** (attempt - 1))));
    let res: Response;
    try {
      res = await f(url, {
        headers: { "User-Agent": opts.userAgent ?? WIKIMEDIA_USER_AGENT, "Api-User-Agent": opts.userAgent ?? WIKIMEDIA_USER_AGENT, Accept: "application/json" },
        signal: opts.signal ?? AbortSignal.timeout(20_000),
        cache: "no-store",
      });
    } catch (err) {
      if (opts.signal?.aborted) throw err;
      lastStatus = 0;
      continue;
    }
    if (res.status === 404) return [];
    if (res.ok) return parsePageviews(await res.json());
    lastStatus = res.status;
    const ra = Number(res.headers.get("retry-after"));
    retryAfterMs = Number.isFinite(ra) && ra > 0 ? ra * 1000 : 0;
    if (res.status !== 429 && res.status < 500) break;
  }
  throw new PageviewsError(lastStatus, title);
}
