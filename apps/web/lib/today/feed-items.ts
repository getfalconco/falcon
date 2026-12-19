/**
 * Pure, browser-safe: the Today feed's stored posts (feed_items, written by
 * the Analyst Office: morning notes, alerts, the Twin's paper trades, job
 * results, thesis confirmations, messages) as GET /api/today/feed sends them,
 * and the small rules the feed applies to them. Meet Falcon stays the
 * browser's own post (./meet.ts); its replies (the thesis talk) hang under a
 * `first_message` item, which is never listed on its own.
 */

/** The label a Twin trade carries everywhere it is shown (engine office/types.ts PAPER_LABEL). */
export const PAPER_LABEL = "On paper, not advice";

export type FeedItemKind = "first_message" | "message" | "morning_note" | "alert" | "twin_trade" | "job_result" | "thesis" | "reply";

/** What a member's proposal reply carries: the thesis and the condition Falcon will watch once confirmed. */
export type ThesisProposalView = { ticker: string; thesis: string; condition: string | null };

export type FeedReplyView = {
  id: string;
  author: "falcon" | "member";
  body: string;
  createdAt: string;
  /** On Falcon's confirmation sentence: the proposal the member can confirm. */
  proposal: ThesisProposalView | null;
  /** On Falcon's "Saved" line. */
  saved: boolean;
};

/** A Falcon Duo trade as its post draws it (feed_items.data.trade, written by the engine's Twin round); every figure from code. */
export type TwinTradeView = {
  ticker: string;
  name: string | null;
  side: "buy" | "sell";
  action: "add" | "trim" | "exit";
  shares: number;
  fillPrice: number;
  notional: number;
  /** When it filled (ISO). */
  at: string;
};

export type FeedItemView = {
  id: string;
  kind: Exclude<FeedItemKind, "reply">;
  title: string | null;
  body: string;
  /** When it appeared (show_at). */
  at: string;
  read: boolean;
  /** The label under a Twin trade, the tickers and level of an alert, the story's link. */
  label: string | null;
  tickers: string[];
  level: string | null;
  url: string | null;
  /** A notification may be shown for it (the member's push channel), and none was yet. */
  notify: boolean;
  replies: FeedReplyView[];
  /** On a Falcon Duo trade post: the trade, and Falcon Duo's return when it was posted (fraction). */
  trade?: TwinTradeView | null;
  bookReturn?: number | null;
};

export type FeedPayload = {
  items: FeedItemView[];
  /** Meet Falcon's thread (the thesis talk), null before the member answered. */
  meet: FeedItemView | null;
  unread: number;
  /** When the next held item (today's morning note) appears, for a timer instead of polling. */
  nextShowAt: string | null;
};

/** The thread's state for the reply box under Meet Falcon: still asking, waiting for a yes, or saved. Pure. */
export function thesisState(thread: Pick<FeedItemView, "replies"> | null): { kind: "ask" } | { kind: "confirm"; proposal: ThesisProposalView; replyId: string } | { kind: "saved" } | { kind: "answered" } {
  if (!thread || !thread.replies.length) return { kind: "ask" };
  const last = thread.replies[thread.replies.length - 1]!;
  if (last.saved) return { kind: "saved" };
  if (last.author === "falcon" && last.proposal) return last.proposal.condition ? { kind: "confirm", proposal: last.proposal, replyId: last.id } : { kind: "answered" };
  return { kind: "answered" };
}

/** A post's body as paragraphs (blank lines). Pure. */
export function paragraphsOf(body: string): string[] {
  return body
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
}

/** The generic notification text for an item: never its content (no portfolio, thesis or cost data leaves the page). Pure. */
export function notificationTitle(kind: FeedItemView["kind"]): string {
  return kind === "morning_note" ? "Your morning note is ready" : kind === "alert" ? "Falcon has news on one of your holdings" : "New post from Falcon";
}
