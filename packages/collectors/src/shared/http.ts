/**
 * Polite HTTP for the free sources the collectors read.
 *
 * SEC asks automated clients for a descriptive User-Agent and at most 10
 * requests a second; we stay at 4 a second or less through one queue. The UA
 * is a generic app address, never a person's. Every try, retries included,
 * goes through the queue, so retries never push the rate above that.
 *
 * Nothing is written to disk: every call reads the source.
 */

/** SEC wants a descriptive User-Agent with a contact; SEC_EDGAR_USER_AGENT replaces the default. */
export const secUserAgent = (): string => process.env.SEC_EDGAR_USER_AGENT?.trim() || "Falcon research@getfalcon.co";
export const BROWSER_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";

/** Minimum spacing between SEC requests: 4 a second at most. */
const SEC_SPACING_MS = 260;
let secChain: Promise<unknown> = Promise.resolve();
let lastSecAt = 0;

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export type FetchOptions = {
  headers?: Record<string, string>;
};

/** Statuses worth another try: timeouts, rate limits and server errors. Pure. */
export function retryableStatus(status: number): boolean {
  return status === 408 || status === 425 || status === 429 || status >= 500;
}

/**
 * Wait before retry `attempt` (0-based): exponential from `baseMs`, capped,
 * with up to 25% jitter, or the server's Retry-After when it asks for longer
 * (capped too). `random` is injectable for tests. Pure apart from it.
 */
export function backoffMs(attempt: number, retryAfter: string | null = null, baseMs = 1000, capMs = 20_000, random = Math.random): number {
  const exp = Math.min(capMs, baseMs * 2 ** attempt);
  const jittered = Math.round(exp * (1 + 0.25 * random()));
  let asked = 0;
  if (retryAfter) {
    const secs = Number(retryAfter);
    if (Number.isFinite(secs)) asked = secs * 1000;
    else {
      const at = Date.parse(retryAfter);
      if (Number.isFinite(at)) asked = at - Date.now();
    }
  }
  return Math.min(capMs, Math.max(jittered, asked));
}

export const MAX_ATTEMPTS = 4;

/**
 * GET with retries: network errors, timeouts and retryable statuses get up
 * to MAX_ATTEMPTS tries with exponential backoff; other HTTP errors fail at
 * once. `beforeAttempt` runs before every try (the SEC queue spaces each one).
 */
async function fetchWithRetry(url: string, headers: Record<string, string>, beforeAttempt?: () => Promise<void>): Promise<string> {
  let lastError: unknown = null;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    if (attempt > 0) await sleep(backoffMs(attempt - 1, (lastError as { retryAfter?: string | null })?.retryAfter ?? null));
    if (beforeAttempt) await beforeAttempt();
    try {
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(30_000) });
      if (!res.ok) {
        const err = new HttpError(res.status, url, res.headers.get("retry-after"));
        if (!retryableStatus(res.status)) throw err;
        lastError = err;
        continue;
      }
      return await res.text();
    } catch (err) {
      if (err instanceof HttpError && !retryableStatus(err.status)) throw err;
      lastError = err;
    }
  }
  const why = lastError instanceof Error ? lastError.message : String(lastError);
  throw new Error(`gave up after ${MAX_ATTEMPTS} tries: ${why}${why.includes(url) ? "" : ` (${url})`}`);
}

/**
 * fetch() with the same retries, returning the Response (for callers that
 * need headers or cookies, like Yahoo's session). Network errors always get
 * retried; retryable statuses only when `retryStatuses` is on. The last
 * Response is returned as is, ok or not.
 */
export async function fetchResponse(url: string, init: RequestInit & { timeoutMs?: number } = {}, retryStatuses = true): Promise<Response> {
  const { timeoutMs = 15_000, ...rest } = init;
  let lastError: unknown = null;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    if (attempt > 0) await sleep(backoffMs(attempt - 1, (lastError as { retryAfter?: string | null })?.retryAfter ?? null));
    try {
      const res = await fetch(url, { ...rest, signal: AbortSignal.timeout(timeoutMs) });
      if (retryStatuses && retryableStatus(res.status) && attempt < MAX_ATTEMPTS - 1) {
        lastError = new HttpError(res.status, url, res.headers.get("retry-after"));
        continue;
      }
      return res;
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError instanceof Error ? lastError : new Error(`fetch failed for ${url}`);
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly url: string,
    readonly retryAfter: string | null = null,
  ) {
    super(`HTTP ${status} for ${url}`);
  }
}

/** GET a SEC URL (data.sec.gov or www.sec.gov) through the spaced queue. */
export function secGet(url: string, opts: FetchOptions = {}): Promise<string> {
  const spaced = async () => {
    const wait = lastSecAt + SEC_SPACING_MS - Date.now();
    if (wait > 0) await sleep(wait);
    lastSecAt = Date.now();
  };
  const run = () => fetchWithRetry(url, { "User-Agent": secUserAgent(), "Accept-Encoding": "gzip, deflate", ...opts.headers }, spaced);
  const next = secChain.then(run, run);
  secChain = next.catch(() => undefined);
  return next;
}

/** GET any other URL (no queue). */
export function plainGet(url: string, opts: FetchOptions = {}): Promise<string> {
  return fetchWithRetry(url, { "User-Agent": BROWSER_USER_AGENT, ...opts.headers });
}

export const HOUR_MS = 3_600_000;
