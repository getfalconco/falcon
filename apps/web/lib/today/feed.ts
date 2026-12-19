import type { TwinHolding } from "../workspace/twin";

/**
 * Pure: the Today page's feed (today/TodayFeed.tsx), the main column's posts
 * from Falcon, newest first. Each post has a kind and the moment it arrived;
 * later kinds (morning notes, alerts, the twin's trades) join the same list.
 * For now there is one, "Meet Falcon" (its text: ./meet.ts): it arrives when
 * Falcon's copy of the portfolio started, the portfolio's first saved
 * holdings snapshot (the same day the Falcon vs Yours chart starts from).
 * Without a portfolio it is Falcon's introduction ("intro"), with no time.
 *
 * Every number here comes from the member's own holdings, in code.
 */

/* ------------------------------------------------------------------ allocation */

/** Positions named one by one in the allocation; the rest fold into "Other". */
export const ALLOCATION_NAMED = 5;
/** How many of the largest positions the donut's centre adds up. */
export const ALLOCATION_TOP = 3;

export type AllocationSlice = {
  key: string;
  /** "position", the folded rest ("other") or the cash in one currency ("cash"). */
  kind: "position" | "other" | "cash";
  /** The holding, for its logo; null for the rest and cash. */
  holding: TwinHolding | null;
  label: string;
  /** Percent of the portfolio, cash included. */
  weight: number;
  /** Colour slot for a named position (0 the largest), null for the rest and cash. */
  slot: number | null;
  /** Positions folded into "Other". */
  count?: number;
};

export type Allocation = {
  slices: AllocationSlice[];
  /** The largest positions, in order (cash never counts). */
  top: TwinHolding[];
  /** Their share of the portfolio, percent. */
  topShare: number;
  /** Cash in every currency, percent. */
  cash: number;
};

/**
 * Pure: the portfolio's allocation from Falcon's holdings (weights of the
 * whole portfolio, cash included): the largest positions named, the rest as
 * "Other", cash last. Holdings whose weight cannot be told (another currency)
 * are left out.
 */
export function allocation(holdings: readonly TwinHolding[]): Allocation {
  const weighed = holdings.filter((h) => h.weight !== null && h.weight > 0);
  const positions = weighed.filter((h) => h.kind !== "cash").sort((a, b) => b.weight! - a.weight! || a.label.localeCompare(b.label));
  const cash = weighed.filter((h) => h.kind === "cash").reduce((s, h) => s + h.weight!, 0);
  // A single leftover is named rather than folded into "Other".
  const named = positions.length <= ALLOCATION_NAMED + 1 ? positions : positions.slice(0, ALLOCATION_NAMED);
  const rest = positions.slice(named.length);
  const slices: AllocationSlice[] = named.map((h, i) => ({ key: h.key, kind: "position", holding: h, label: h.label, weight: h.weight!, slot: i }));
  if (rest.length) slices.push({ key: "other", kind: "other", holding: null, label: "Other", weight: rest.reduce((s, h) => s + h.weight!, 0), slot: null, count: rest.length });
  if (cash > 0) slices.push({ key: "cash", kind: "cash", holding: null, label: "Cash", weight: cash, slot: null });
  const top = positions.slice(0, ALLOCATION_TOP);
  return { slices, top, topShare: top.reduce((s, h) => s + h.weight!, 0), cash };
}

/* ------------------------------------------------------------------ figures */

/** A whole percent: "62%", "<1%" for a small non-zero share. */
export function roundPct(n: number): string {
  return n > 0 && n < 0.5 ? "<1%" : `${Math.round(n)}%`;
}

/* ------------------------------------------------------------------ the feed */

/** Meet Falcon: "meet" for a portfolio that holds something, "intro" (what Falcon will do) without one. */
export type MeetPost = { id: "meet-falcon"; kind: "meet" | "intro"; createdAt: number | null };
export type FeedPost = MeetPost;

/**
 * Pure: the posts, newest first (a post with no known time yet first, as just
 * arrived). Meet Falcon for a portfolio that holds something, arriving at
 * `startedAt` (the first holdings snapshot), null while unknown; Falcon's
 * introduction, with no time, when there is no portfolio (`noPortfolio`).
 */
export function feedPosts({ hasPortfolio, startedAt, noPortfolio = false }: { hasPortfolio: boolean; startedAt: number | null; noPortfolio?: boolean }): FeedPost[] {
  const posts: FeedPost[] = [];
  if (hasPortfolio) posts.push({ id: "meet-falcon", kind: "meet", createdAt: startedAt });
  else if (noPortfolio) posts.push({ id: "meet-falcon", kind: "intro", createdAt: null });
  return posts.sort((a, b) => (b.createdAt ?? Infinity) - (a.createdAt ?? Infinity));
}

/** One entry of the feed in order: Meet Falcon (the browser's own post) or a stored post (feed_items, lib/today/feed-items.ts). */
export type FeedEntry<T> = { key: string; kind: "meet"; post: MeetPost } | { key: string; kind: "stored"; item: T };

/**
 * Pure: Meet Falcon and the stored posts in one list, newest first. A stored
 * post sits by when it appeared (`at`); Meet Falcon by its own time. Meet
 * Falcon with no known time yet comes first when nothing is stored (as just
 * arrived), else last: whatever the office posted came after it.
 */
export function mergeFeed<T extends { id: string; at: string }>(meet: readonly MeetPost[], items: readonly T[]): FeedEntry<T>[] {
  const stored: { at: number; e: FeedEntry<T> }[] = items.map((i) => ({ at: Date.parse(i.at) || 0, e: { key: `item:${i.id}`, kind: "stored", item: i } }));
  const meets: { at: number; e: FeedEntry<T> }[] = meet.map((m) => ({ at: m.createdAt ?? (items.length ? -Infinity : Infinity), e: { key: m.id, kind: "meet", post: m } }));
  return [...stored, ...meets].sort((a, b) => b.at - a.at).map((x) => x.e);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Pure: a post's age: "now", "5m", "9h", "3d", then "Dec 17" ("Dec 17, 2025" in another year). */
export function relativeTime(at: number, nowMs: number): string {
  const s = Math.max(0, Math.floor((nowMs - at) / 1000));
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86_400) return `${Math.floor(s / 3600)}h`;
  if (s < 7 * 86_400) return `${Math.floor(s / 86_400)}d`;
  const d = new Date(at);
  const day = `${MONTHS[d.getMonth()]} ${d.getDate()}`;
  return d.getFullYear() === new Date(nowMs).getFullYear() ? day : `${day}, ${d.getFullYear()}`;
}

/** Pure: the full time on hover: "December 17, 2026 at 4:05 PM". */
export function fullTime(at: number): string {
  const d = new Date(at);
  return `${d.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })} at ${d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`;
}
