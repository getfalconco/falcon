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
 * or another duplicate), the first one finished: one of this run, or
 * an earlier result the caller passes in.
 *
 * Pure.
 */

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

export type SameEventFound = { root: { storyId: string; at: string; result: ProcessResult }; story: StoryHeader; info: EventInfo };

/** An analysis already made, with its event: what a later story of the same event reuses. */
export type Analyzed = { info: EventInfo; result: ProcessResult };

/** The first full analysis of the same event within the window, or null. */
export function findSameEvent(info: EventInfo, story: StoryHeader, analyzed: readonly Analyzed[]): SameEventFound | null {
  const hit = analyzed
    .filter((a) => !a.result.followUp && !a.result.duplicateOf && sameEvent(info, a.info))
    .sort((a, b) => a.result.processedAt.localeCompare(b.result.processedAt))[0];
  return hit ? { root: { storyId: hit.info.storyId, at: hit.info.at, result: hit.result }, story, info } : null;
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
    duplicateOf: { storyId: found.root.storyId, headline: r.story.headline, at: found.root.at, url: r.story.url || null, rule: DEDUPE_RULE },
    claims: [],
    claimsBlocked: opts.claimsNote,
    usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0 },
    timingsMs: {},
  };
}
