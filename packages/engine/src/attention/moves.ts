/**
 * Page moves: pageviews count the exact title, so when an article is renamed
 * ("Robinhood Markets" to "Robinhood (company)") the new title's history
 * starts at the move and the days before read as a handful of redirect hits,
 * which made the article look 8x above its normal for months. On a subject's
 * full read we look for moves into its title within the window (the move
 * leaves a revision on the page whose comment reads "moved page [[Old]] to
 * [[New]]") and take the days before each move from the old title.
 *
 * No Node-only imports: the website's live read uses it too.
 */

import { fetchPageviews, WIKIMEDIA_USER_AGENT, type DayViews } from "./wikimedia.ts";

export type Move = { from: string; to: string; day: string };

/** Revision pages read per article (500 each). */
const MAX_PAGES = 6;
const MOVED = /moved page \[\[([^\]]+)\]\] to \[\[([^\]]+)\]\]/i;
const norm = (t: string) => t.trim().replace(/ /g, "_");

/** Moves from revision comments, newest first, as [{from, to, day}]. Pure. */
export function parseMoves(revisions: readonly { timestamp?: string; comment?: string }[]): Move[] {
  const out: Move[] = [];
  for (const r of revisions) {
    const m = MOVED.exec(r.comment ?? "");
    if (!m || !r.timestamp) continue;
    out.push({ from: norm(m[1]!), to: norm(m[2]!), day: r.timestamp.slice(0, 10) });
  }
  return out;
}

/** The moves into `title` since `since` (UTC date), newest first: the chain of earlier titles. */
export async function movesInto(title: string, since: string, opts: { signal?: AbortSignal; userAgent?: string; fetchImpl?: typeof fetch } = {}): Promise<Move[]> {
  const f = opts.fetchImpl ?? fetch;
  const base = `https://en.wikipedia.org/w/api.php?action=query&format=json&formatversion=2&prop=revisions&rvprop=timestamp%7Ccomment&rvlimit=500&rvend=${since}T00:00:00Z&titles=${encodeURIComponent(title)}`;
  const all: Move[] = [];
  let cont: string | null = null;
  // A busy article can have thousands of revisions in the window: page through at most MAX_PAGES.
  for (let page = 0; page < MAX_PAGES; page++) {
    const url = cont ? `${base}&rvcontinue=${encodeURIComponent(cont)}` : base;
    let res: Response | null = null;
    for (let attempt = 0; attempt < 4; attempt++) {
      if (attempt > 0) await new Promise((r) => setTimeout(r, Math.min(20_000, 2000 * 2 ** (attempt - 1))));
      res = await f(url, {
        headers: { "User-Agent": opts.userAgent ?? WIKIMEDIA_USER_AGENT, "Api-User-Agent": opts.userAgent ?? WIKIMEDIA_USER_AGENT },
        signal: opts.signal ?? AbortSignal.timeout(20_000),
        cache: "no-store",
      });
      if (res.ok || (res.status !== 429 && res.status < 500)) break;
    }
    // A history read without its moves would be wrong for months: fail the subject instead (it is read again next run).
    if (!res?.ok) throw new Error(`Wikipedia revisions HTTP ${res?.status ?? 0} for ${title}`);
    const body = (await res.json()) as { continue?: { rvcontinue?: string }; query?: { pages?: { revisions?: { timestamp?: string; comment?: string }[] }[] } };
    all.push(...parseMoves(body.query?.pages?.[0]?.revisions ?? []));
    cont = body.continue?.rvcontinue ?? null;
    if (!cont) break;
  }
  // Follow the chain back from the current title.
  const chain: Move[] = [];
  let current = norm(title);
  for (const m of all) {
    if (m.to !== current) continue;
    chain.push(m);
    current = m.from;
  }
  return chain;
}

/**
 * The days before `move.day` from the old title's views, the rest from the
 * new title's: one series as if the article had never moved. On the move day
 * itself both titles had readers, so both are added. Pure.
 */
export function mergeMoved(current: readonly DayViews[], old: readonly DayViews[], moveDay: string): DayViews[] {
  const byDay = new Map<string, number>();
  for (const r of current) if (r.day >= moveDay) byDay.set(r.day, r.views);
  for (const r of old) {
    if (r.day < moveDay) byDay.set(r.day, r.views);
    else if (r.day === moveDay) byDay.set(r.day, (byDay.get(r.day) ?? 0) + r.views);
  }
  return [...byDay.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([day, views]) => ({ day, views }));
}

/** A full read of `title` from `from` to `to` with every move inside the range stitched in (one extra call, plus one per move). */
export async function fetchHistory(title: string, from: string, to: string, opts: { signal?: AbortSignal; userAgent?: string; fetchImpl?: typeof fetch } = {}): Promise<{ rows: DayViews[]; moves: Move[] }> {
  let rows = await fetchPageviews(title, from, to, opts);
  const moves = await movesInto(title, from, opts);
  for (const m of moves) {
    const old = await fetchPageviews(m.from, from, m.day, opts);
    rows = mergeMoved(rows, old, m.day);
  }
  return { rows, moves };
}
