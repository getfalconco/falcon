/**
 * News processing, dedupe: each underlying event is analyzed once. A story
 * about an event another story already had analyzed reuses that analysis
 * (no model call, not even step zero's small ones).
 *
 * Same event (the strict rule, measured on the last 1,612 processed stories
 * in research/news-process-cost/report.md): the newest classification of
 * both stories names the same primary company and the same event type, and
 * their earliest times (event or publication) are at most
 * DEDUPE_WINDOW_HOURS apart. Analyst ratings and "other" are left out: two
 * brokers changing a rating on the same day, or two unrelated "other" items,
 * are separate events. The analysis reused is a full one (never a follow-up
 * or another duplicate), the first one finished.
 *
 * sameEvent, eventKey and duplicateResult are pure; findSameEvent reads the
 * store.
 */

import type pg from "pg";
import { isMissing } from "./keys.ts";
import { NEWEST_DONE } from "./current.ts";
import type { ProcessResult } from "./types.ts";

export const DEDUPE_WINDOW_HOURS = 6;
/** Event types where one company often has several distinct events in a few hours. */
export const DEDUPE_SKIP_TYPES: readonly string[] = ["analyst_rating", "other"];
export const DEDUPE_RULE = `Same primary company and event type in the newest classification of both stories, at most ${DEDUPE_WINDOW_HOURS} hours apart (analyst ratings and other events excepted).`;

export type EventInfo = { storyId: string; primary: string | null; eventType: string | null; at: string };

const norm = (t: string | null | undefined) => (t ? t.trim().toUpperCase().replace(/-/g, ".") : null);

/** The key two stories of one event share, or null when the story cannot be matched (no primary, no type, or a skipped type). Pure. */
export function eventKey(x: Pick<EventInfo, "primary" | "eventType">): string | null {
  const p = norm(x.primary);
  if (!p || !x.eventType || DEDUPE_SKIP_TYPES.includes(x.eventType)) return null;
  return `${p}|${x.eventType}`;
}

/** Whether two stories report the same underlying event under the strict rule. Pure. */
export function sameEvent(a: EventInfo, b: EventInfo, hours = DEDUPE_WINDOW_HOURS): boolean {
  if (a.storyId === b.storyId) return false;
  const k = eventKey(a);
  return k !== null && k === eventKey(b) && Math.abs(Date.parse(a.at) - Date.parse(b.at)) <= hours * 3_600_000;
}

/** The new story's own header, as the card and the stock page read it. */
export type StoryHeader = ProcessResult["story"];

export type SameEventFound = { root: { processingId: string; storyId: string; at: string; result: ProcessResult }; story: StoryHeader; info: EventInfo };

/** Looks up an analyzed story of the same event (null when there is none). Injectable for tests. */
export type SameEventFinder = (storyId: string) => Promise<SameEventFound | null>;

const PRIMARY_SQL = (lab: string, story: string) =>
  `upper(replace(coalesce((select a->>'ticker' from jsonb_array_elements(${lab}.affected) a where a->>'role' = 'primary' and a->>'ticker' <> '' limit 1), ${story}.primary_ticker, ''), '-', '.'))`;

/** The story's header and its event: newest ok classification (primary, type) and earliest time. Null without a stored story. */
export async function readEventInfo(pool: Pick<pg.Pool, "query">, storyId: string): Promise<{ info: EventInfo; story: StoryHeader } | null> {
  const { rows } = await pool.query<{ kind: "news" | "filing"; headline: string; url: string; source: string; published_at: Date; event_at: Date; primary_ticker: string | null; symbols: string[]; at: Date; prim: string; event_type: string | null }>(
    `select s.kind, s.headline, s.url, s.source, s.published_at, s.event_at, s.primary_ticker, s.symbols, least(s.event_at, s.published_at) as at,
            ${PRIMARY_SQL("l", "s")} as prim, l.event_type
       from public.news_stories s
       left join lateral (select c.event_type, c.affected from public.news_classifications c where c.story_id = s.id and c.status = 'ok' order by c.created_at desc limit 1) l on true
      where s.id = $1`,
    [storyId],
  );
  const r = rows[0];
  if (!r) return null;
  return {
    info: { storyId, primary: r.prim || null, eventType: r.event_type, at: r.at.toISOString() },
    story: { kind: r.kind, headline: r.headline, url: r.url, publisher: r.source, publishedAt: r.published_at.toISOString(), eventAt: r.event_at.toISOString(), primary: r.prim || null, symbols: r.symbols ?? [] },
  };
}

/** The first finished full analysis of the same event within the window, or null. */
export const SAME_EVENT_SQL = `
  with cand as (
    select s.id, s.primary_ticker, least(s.event_at, s.published_at) as at from public.news_stories s
     where s.id <> $1
       and (s.event_at between $2::timestamptz - make_interval(hours => $5) and $2::timestamptz + make_interval(hours => $5)
         or s.published_at between $2::timestamptz - make_interval(hours => $5) and $2::timestamptz + make_interval(hours => $5)))
  select p.id::text as id, p.story_id, cand.at, p.result
    from public.news_processing p
    join cand on cand.id = p.story_id
    join lateral (select c.event_type, c.affected from public.news_classifications c where c.story_id = p.story_id and c.status = 'ok' order by c.created_at desc limit 1) l on true
   where p.status = 'done' and ${NEWEST_DONE("p")} and l.event_type = $3 and ${PRIMARY_SQL("l", "cand")} = $4
     and abs(extract(epoch from (cand.at - $2::timestamptz))) <= $5 * 3600
     and jsonb_typeof(p.result->'followUp') is distinct from 'object'
     and jsonb_typeof(p.result->'duplicateOf') is distinct from 'object'
   order by p.finished_at asc nulls last, p.id asc limit 1`;

/** The finder on the database. Never throws for a missing table (no dedupe then). */
export function sameEventFinder(pool: Pick<pg.Pool, "query">): SameEventFinder {
  return async (storyId) => {
    try {
      const me = await readEventInfo(pool, storyId);
      if (!me) return null;
      const key = eventKey(me.info);
      if (!key) return null;
      const { rows } = await pool.query<{ id: string; story_id: string; at: Date; result: ProcessResult }>(SAME_EVENT_SQL, [storyId, me.info.at, me.info.eventType, key.split("|")[0], DEDUPE_WINDOW_HOURS]);
      const r = rows[0];
      return r ? { root: { processingId: r.id, storyId: r.story_id, at: r.at.toISOString(), result: r.result }, story: me.story, info: me.info } : null;
    } catch (err) {
      if (isMissing(err)) return null;
      throw err;
    }
  };
}

/** The reused analysis: the root's result under this story's header, no model spend, no claims. Pure. */
export function duplicateResult(found: SameEventFound, opts: { trigger: "manual" | "auto"; processedAt: string; claimsNote: string }): ProcessResult {
  const r = found.root.result;
  return {
    ...r,
    storyId: found.info.storyId,
    processedAt: opts.processedAt,
    story: found.story,
    trigger: opts.trigger,
    followUp: null,
    duplicateOf: { storyId: found.root.storyId, processingId: found.root.processingId, headline: r.story.headline, at: found.root.at, url: r.story.url || null, rule: DEDUPE_RULE },
    claims: [],
    claimsBlocked: opts.claimsNote,
    usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0 },
    timingsMs: {},
  };
}
