"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { fullTime, relativeTime } from "@/lib/today/feed";
import { paragraphsOf, thesisState, type FeedItemView, type FeedReplyView } from "@/lib/today/feed-items";
import { authHeaders } from "@/lib/workspace/api-auth";
import { FalconBadge } from "../lab/FalconMark";
import { ICON_STROKE } from "../Sidebar";
import { PRIMARY_BTN } from "./PaperStartForm";
import { TwinTradePost } from "./TwinTradePost";

/**
 * The Today feed's stored posts (feed_items: morning notes, alerts, the
 * Twin's paper trades, job results, thesis confirmations, messages) and the
 * thesis talk under Meet Falcon. Plain rows like Meet Falcon: the Falcon
 * header with its avatar and the post's age, a title, the text; a Twin trade
 * carries its "On paper, not advice" label, an alert its story link. A post
 * is marked read once half of it has been on screen; the cross hides it.
 *
 * The thesis talk (spec 7E): the member answers Meet Falcon's question in
 * Today's composer; Falcon AI says the rule back in one sentence ("I'll watch
 * this: if ..., I'll tell you. Right?") and, after their yes, saves it with
 * thesis_save, which adds the answer and the saved line under the question
 * (lib/desk/tools/office.ts). Threads from the old reply box (POST
 * /api/today/thesis) still show, and a confirmation waiting there keeps Yes.
 */

const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-line/20";
const PARAGRAPH = "text-fs-14 leading-fs-22 text-fore-3";

/* ------------------------------------------------------------------ stored posts */

export function StoredPost({ item, now, onSeen, onDismiss }: { item: FeedItemView; now: number; onSeen: (id: string) => void; onDismiss: (id: string) => void }) {
  const ref = useRef<HTMLElement>(null);
  const at = Date.parse(item.at);
  useEffect(() => {
    const el = ref.current;
    if (item.read || !el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          onSeen(item.id);
          io.disconnect();
        }
      },
      { threshold: 0.5 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [item.id, item.read, onSeen]);
  const headingId = `feed-${item.id}`;
  if (item.kind === "twin_trade" && item.trade) return <TwinTradePost item={item} trade={item.trade} now={now} articleRef={ref} onDismiss={onDismiss} />;
  return (
    <article ref={ref} aria-labelledby={item.title ? headingId : undefined} className="group/post py-5 first:pt-0">
      <div className="flex items-center gap-2.5">
        <FalconBadge size={36} />
        <span className="text-fs-14 font-semibold text-fore">Falcon</span>
        {item.read ? null : <span aria-label="New" title="New" className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#257de0] dark:bg-[#338ced]" />}
        {Number.isFinite(at) ? (
          <time dateTime={item.at} title={fullTime(at)} className="ml-auto shrink-0 text-fs-13 tabular-nums text-quiet">
            {relativeTime(at, now)}
          </time>
        ) : null}
        <button
          type="button"
          onClick={() => onDismiss(item.id)}
          aria-label="Hide this post"
          title="Hide this post"
          className={`-mr-1 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-quiet opacity-0 transition-opacity hover:bg-line/[0.06] hover:text-fore focus-visible:opacity-100 group-hover/post:opacity-100 ${FOCUS} ${Number.isFinite(at) ? "" : "ml-auto"}`}
        >
          <X width={15} height={15} strokeWidth={ICON_STROKE} aria-hidden />
        </button>
      </div>
      {item.title ? (
        <h2 id={headingId} className="mt-3 text-fs-16 font-semibold leading-fs-22 text-fore">
          {item.title}
        </h2>
      ) : null}
      <div className={`${item.title ? "mt-1.5" : "mt-3"} space-y-3`}>
        {paragraphsOf(item.body).map((t, i) => (
          <p key={i} className={PARAGRAPH}>
            {t}
          </p>
        ))}
      </div>
      {item.kind === "twin_trade" && item.label ? <p className="mt-3 text-fs-12.5 font-medium leading-fs-18 text-quiet">{item.label}</p> : null}
      {item.kind === "alert" && item.url ? (
        <a href={item.url} target="_blank" rel="noreferrer noopener" className={`mt-3 inline-block text-fs-13 font-medium text-fore underline decoration-line/30 underline-offset-2 hover:decoration-line/60 ${FOCUS}`}>
          Read the story
        </a>
      ) : null}
      {item.replies.length ? <Thread replies={item.replies} /> : null}
    </article>
  );
}

/** Replies under a post: the member's words and Falcon's, oldest first. */
function Thread({ replies, children }: { replies: readonly FeedReplyView[]; children?: ReactNode }) {
  return (
    <div className="mt-4 space-y-3 border-l-2 border-line/[0.08] pl-3.5">
      {replies.map((r) =>
        r.author === "member" ? (
          <div key={r.id}>
            <p className="text-fs-12.5 font-medium leading-fs-18 text-quiet">You</p>
            <p className="mt-0.5 text-fs-13.5 leading-fs-20 text-fore">{r.body}</p>
          </div>
        ) : (
          <div key={r.id} className="flex items-start gap-2">
            <FalconBadge size={20} className="mt-0.5 shrink-0" />
            <p className="text-fs-13.5 leading-fs-20 text-fore">{r.body}</p>
          </div>
        ),
      )}
      {children}
    </div>
  );
}

/* ------------------------------------------------------------------ the thesis talk */

async function thesisCall(body: Record<string, unknown>): Promise<{ thread?: FeedItemView; error?: string }> {
  const res = await fetch("/api/today/thesis", { method: "POST", headers: { "Content-Type": "application/json", ...(await authHeaders()) }, body: JSON.stringify(body) });
  const j = (await res.json().catch(() => ({}))) as { thread?: FeedItemView; error?: string };
  return res.ok ? j : { error: j.error ?? `HTTP ${res.status}` };
}

/**
 * What follows Meet Falcon's question: the talk so far (the member's answer,
 * Falcon's lines, the saved line), shown for the record. The member answers
 * in Today's composer (Falcon AI, which saves with thesis_save and adds the
 * answer here); a confirmation still waiting from before keeps its Yes.
 * `legacyAnswered`: an answer kept before the talk existed (user_metadata
 * analyst_theses_v1), shown as the old one-line note.
 */
export function ThesisTalk({ thread, onThread, legacyAnswered, legacyLine }: { thread: FeedItemView | null; onThread: (t: FeedItemView | null) => void; legacyAnswered: boolean; legacyLine: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!thread) return legacyAnswered ? <p className="mt-4 text-fs-13.5 font-medium leading-fs-20 text-fore">{legacyLine}</p> : null;
  const state = thesisState(thread);
  const confirm = async () => {
    if (state.kind !== "confirm") return;
    setBusy(true);
    setError(null);
    try {
      const r = await thesisCall({ step: "confirm", replyId: state.replyId });
      if (r.error) throw new Error(r.error);
      if (r.thread) onThread(r.thread);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falcon could not keep that right now.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Thread replies={thread.replies}>
      {state.kind === "confirm" ? (
        <div className="flex flex-wrap items-center gap-2 pl-7">
          <button type="button" onClick={() => void confirm()} disabled={busy} className={PRIMARY_BTN}>
            Yes, watch this
          </button>
        </div>
      ) : null}
      {busy ? <Pending /> : null}
      {error ? <ErrorLine text={error} /> : null}
    </Thread>
  );
}

function Pending() {
  return (
    <div aria-label="Falcon is saving it" role="status" className="space-y-2 pl-7 pt-1">
      <div className="h-3.5 w-[70%] animate-pulse rounded bg-line/[0.07]" />
      <div className="h-3.5 w-[45%] animate-pulse rounded bg-line/[0.07]" />
    </div>
  );
}

function ErrorLine({ text }: { text: string }) {
  return (
    <p role="alert" className="mt-2 text-fs-12.5 leading-fs-18 text-down">
      {text}
    </p>
  );
}
