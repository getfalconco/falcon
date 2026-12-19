import { money } from "../workspace/positions-view";
import type { TwinHolding } from "../workspace/twin";

/**
 * Pure: the Today page's feed (today/TodayFeed.tsx), the main column's posts
 * from Falcon, newest first. Each post has a kind and the moment it arrived;
 * later kinds (morning notes, alerts, the twin's trades) join the same list.
 * For now there is one, "Meet Falcon", derived rather than stored: it arrives
 * when Falcon's copy of the portfolio started, the portfolio's first saved
 * holdings snapshot (the same day the Falcon vs Yours chart starts from).
 *
 * Every number here comes from the member's own holdings, in code; nothing is
 * written by a model, and nothing leaves the browser.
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

/* ------------------------------------------------------------------ the intro */

/** "VOOG", "VOOG and XAR", "VOOG, XAR and AAPL". */
export function listText(items: readonly string[]): string {
  return items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** A whole percent: "62%", "<1%" for a small non-zero share. */
export function roundPct(n: number): string {
  return n > 0 && n < 0.5 ? "<1%" : `${Math.round(n)}%`;
}

/** Cash from this share up is worth a sentence. */
export const CASH_NOTABLE = 5;

/**
 * Pure: Meet Falcon's paragraph, a template filled with the portfolio's
 * facts: its value (left out when values are hidden), the largest holdings
 * and their share, and the cash when it is a notable share. Plain words, no
 * advice and no forecast.
 */
export function meetIntro({ total, currency, alloc, hidden }: { total: number; currency: string; alloc: Allocation; hidden: boolean }): string {
  const value = hidden ? "your portfolio" : `your ${money(total, currency, { digits: 0 })} portfolio`;
  const out = [`I'm Falcon. I'm running an exact copy of ${value} so we can compare results over time.`];
  const names = alloc.top.map((h) => h.label);
  if (names.length === 1) {
    out.push(alloc.topShare >= 99.5 ? `All of it sits in ${names[0]}.` : `${names[0]} is the only position, at ${roundPct(alloc.topShare)}.`);
  } else if (names.length > 1) {
    const share = roundPct(alloc.topShare);
    out.push(alloc.topShare >= 50 ? `${listText(names)} carry most of the weight, ${share} together.` : `The largest holdings are ${listText(names)}, ${share} together.`);
  }
  if (!names.length && alloc.cash > 0) out.push("All of it sits in cash for now.");
  else if (alloc.cash >= CASH_NOTABLE) out.push(`${roundPct(alloc.cash)} sits in cash.`);
  out.push("For now my copy matches yours. When it changes, I'll post it here.");
  return out.join(" ");
}

/* ------------------------------------------------------------------ the feed */

export type MeetPost = { id: "meet-falcon"; kind: "meet"; createdAt: number | null };
export type FeedPost = MeetPost;

/**
 * Pure: the posts, newest first (a post with no known time yet first, as just
 * arrived). Meet Falcon only for a portfolio that holds something; it
 * arrives at `startedAt` (the first holdings snapshot), null while unknown.
 */
export function feedPosts({ hasPortfolio, startedAt }: { hasPortfolio: boolean; startedAt: number | null }): FeedPost[] {
  const posts: FeedPost[] = [];
  if (hasPortfolio) posts.push({ id: "meet-falcon", kind: "meet", createdAt: startedAt });
  return posts.sort((a, b) => (b.createdAt ?? Infinity) - (a.createdAt ?? Infinity));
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
