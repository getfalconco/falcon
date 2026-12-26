/**
 * Attention: English Wikipedia pageviews, people only, a day at a time, for
 * every subject (subjects.ts).
 *
 * A subject without a state, or whose article title changed, gets its whole
 * history, the days before a page move read from the old title; the rest
 * re-read their last REREAD_DAYS days and add what is new up to yesterday
 * (UTC). Wikimedia is asked at most 5 times a second with 2 requests in
 * flight (their published limit is 100 a second, but they answer 429 well
 * before it); subjects that fail get one slower pass.
 *
 * Nothing is stored: `next` is the state for the run after.
 */

import { addUtcDays, fillDays, limitOrder } from "./days.ts";
import { fetchHistory } from "./moves.ts";
import { allSubjects, type Subject } from "./subjects.ts";
import { createLimiter, fetchPageviews } from "./wikimedia.ts";

/** 400 days shown plus the 90-day baseline. */
export const HISTORY_DAYS = 490;
const REREAD_DAYS = 3;

/** Per subject id: the article title read last and its last day (null: none). */
export type AttentionState = Record<string, { title: string; last: string | null }>;
export type AttentionRow = { id: string; day: string; views: number };

export type AttentionOptions = {
  /** Subject ids (AAPL, w:Bitcoin); default all. */
  only?: readonly string[];
  /** The first N subjects (LIVE_FIRST companies, then one of each group, then the rest). */
  limit?: number;
  /** Days of history on a subject's first read (7 to 1000, default HISTORY_DAYS). */
  days?: number;
  /** From an earlier run's `next`. */
  state?: AttentionState;
  /** Each subject's rows as they arrive. `replaces`: the article changed, so earlier rows of the subject no longer hold. */
  onRows?: (rows: AttentionRow[], subject: Subject, replaces: boolean) => void;
  fetchImpl?: typeof fetch;
  log?: (line: string) => void;
};

export type AttentionResult = { rows: AttentionRow[]; next: AttentionState; counts: { ok: number; failed: number; full: number; through: string }; problems: string[] };

export async function collectAttention(opts: AttentionOptions = {}): Promise<AttentionResult> {
  const log = opts.log ?? (() => undefined);
  const days = opts.days ?? HISTORY_DAYS;
  if (!Number.isInteger(days) || days < 7 || days > 1000) throw new Error("days is a whole number from 7 to 1000");
  const yesterday = addUtcDays(new Date().toISOString().slice(0, 10), -1);

  let subjects: Subject[] = [...allSubjects()];
  if (opts.only) {
    const want = new Set(opts.only);
    subjects = subjects.filter((s) => want.has(s.id));
  }
  if (opts.limit !== undefined) subjects = limitOrder(subjects).slice(0, Math.max(1, opts.limit));
  if (!subjects.length) throw new Error("no subjects selected");

  const next: AttentionState = { ...opts.state };
  const out: AttentionResult = { rows: [], next, counts: { ok: 0, failed: 0, full: 0, through: yesterday }, problems: [] };
  const { counts } = out;
  const retry: Subject[] = [];
  const refresh = (s: Subject, run: ReturnType<typeof createLimiter>, lastTry: boolean) => {
    const st = next[s.id];
    const fresh = !st || st.last === null || st.title !== s.title;
    const from = fresh ? addUtcDays(yesterday, -(days - 1)) : addUtcDays(st!.last!, -(REREAD_DAYS - 1));
    // Already through yesterday (a second run the same day): nothing to ask.
    if (from > yesterday || (!fresh && st!.last! >= yesterday)) {
      counts.ok++;
      return Promise.resolve();
    }
    return run(async () => {
      try {
        // A full read also takes the days before a page move from the old title (moves.ts).
        const got = fresh ? (await fetchHistory(s.title, from, yesterday, { fetchImpl: opts.fetchImpl })).rows : await fetchPageviews(s.title, from, yesterday, { fetchImpl: opts.fetchImpl });
        // A first read starts at the article's first day with views (before it, under another title or not yet written: no data, not 0).
        const rows = (got.length ? fillDays(fresh ? got[0]!.day : from, got) : []).map((r) => ({ id: s.id, ...r }));
        if (fresh) counts.full++;
        out.rows.push(...rows);
        opts.onRows?.(rows, s, fresh && !!st && st.title !== s.title);
        next[s.id] = { title: s.title, last: rows.at(-1)?.day ?? (fresh ? null : st!.last) };
        counts.ok++;
      } catch (err) {
        if (!lastTry) retry.push(s);
        else {
          counts.failed++;
          if (out.problems.length < 15) out.problems.push(`${s.id} (${s.title}): ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      const done = counts.ok + counts.failed + retry.length;
      if (!lastTry && done % 50 === 0) log(`${done}/${subjects.length} subjects, ${out.rows.length} days`);
    });
  };
  const limiter = createLimiter(2, 200);
  await Promise.all(subjects.map((s) => refresh(s, limiter, false)));
  // Wikipedia's API sometimes answers 429 in a burst: the subjects that failed get one slower pass.
  if (retry.length) {
    log(`retrying ${retry.length} subjects one at a time`);
    const slow = createLimiter(1, 1500);
    await Promise.all(retry.splice(0).map((s) => refresh(s, slow, true)));
  }
  log(`attention: ${counts.ok} subjects ok (${counts.full} with full history), ${counts.failed} failed, ${out.rows.length} days through ${yesterday}`);
  return out;
}
