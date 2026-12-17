/**
 * A link straight to a ticker page in the Workspace: `/app?ticker=AAPL`. The
 * admin's Database tables (app/admin) use it for their ticker clicks, since
 * the ticker page lives in the member app; the Workspace opens the ticker
 * once on load and drops the parameter from the address (takeTickerParam).
 */

const TICKER = /^[A-Z][A-Z0-9.-]{0,9}$/;

/** The ticker in `raw` uppercased, or null when it does not look like one. */
export function cleanTicker(raw: string | null | undefined): string | null {
  const t = (raw ?? "").trim().toUpperCase();
  return TICKER.test(t) ? t : null;
}

/**
 * The Workspace's address for `ticker`: app.getfalcon.co in production, this
 * same dev server at localhost under `next dev` (admin.localhost:3000 links to
 * localhost:3000). `origin` is the page's own (window.location.origin).
 */
export function appTickerUrl(ticker: string, origin: string, dev = process.env.NODE_ENV === "development"): string {
  let base = "https://app.getfalcon.co";
  if (dev) {
    const u = new URL(origin);
    base = `${u.protocol}//localhost${u.port ? `:${u.port}` : ""}`;
  }
  return `${base}/app?ticker=${encodeURIComponent(ticker)}`;
}

/** Reads `?ticker=` once and removes it from the address bar (other parameters stay); null when absent or not a ticker. */
export function takeTickerParam(): string | null {
  if (typeof window === "undefined") return null;
  const url = new URL(window.location.href);
  const raw = url.searchParams.get("ticker");
  if (raw === null) return null;
  url.searchParams.delete("ticker");
  try {
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  } catch {
    // The address keeps the parameter; the ticker still opens.
  }
  return cleanTicker(raw);
}

/**
 * A Daily summary story's link: `/app?story=news:123` (relative: the member
 * app on whatever host serves it, never the admin). The Workspace opens the
 * Today page and the story's analysis once on load (takeStoryParam).
 */
export const storyHref = (storyId: string) => `/app?story=${encodeURIComponent(storyId)}`;

/** "news:123" or "filing:456" as the analysis card's target; null when it is neither. */
export function storyTarget(storyId: string | null | undefined): { kind: "news" | "filing"; id: number } | null {
  const m = /^(news|filing):(\d{1,16})$/.exec((storyId ?? "").trim());
  if (!m) return null;
  const id = Number(m[2]);
  return Number.isSafeInteger(id) ? { kind: m[1] as "news" | "filing", id } : null;
}

/** Whether the address has `?story=` (read without removing it). */
export function hasStoryParam(): boolean {
  return typeof window !== "undefined" && new URL(window.location.href).searchParams.has("story");
}

/** Reads `?story=` once and removes it from the address bar (other parameters stay); null when absent or not a story id. */
export function takeStoryParam(): string | null {
  if (typeof window === "undefined") return null;
  const url = new URL(window.location.href);
  const raw = url.searchParams.get("story");
  if (raw === null) return null;
  url.searchParams.delete("story");
  try {
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  } catch {
    // The address keeps the parameter; the story still opens.
  }
  return storyTarget(raw) ? raw.trim() : null;
}
