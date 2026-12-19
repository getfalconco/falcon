"use client";

import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { ArrowUp, X } from "lucide-react";
import { fullTime, relativeTime } from "@/lib/today/feed";
import { paragraphsOf, thesisState, type FeedItemView, type FeedReplyView, type ThesisProposalView } from "@/lib/today/feed-items";
import { authHeaders } from "@/lib/workspace/api-auth";
import { FalconBadge } from "../lab/FalconMark";
import { ICON_STROKE } from "../Sidebar";
import { SEND_BTN } from "./FirstLookCard";
import { PRIMARY_BTN } from "./PaperStartForm";

/**
 * The Today feed's stored posts (feed_items: morning notes, alerts, the
 * Twin's paper trades, job results, thesis confirmations, messages) and the
 * thesis talk under Meet Falcon. Plain rows like Meet Falcon: the Falcon
 * header with its avatar and the post's age, a title, the text; a Twin trade
 * carries its "On paper, not advice" label, an alert its story link. A post
 * is marked read once half of it has been on screen; the cross hides it.
 *
 * The thesis talk (spec 7E): the member's answer to Meet Falcon's question
 * goes to POST /api/today/thesis, which keeps the reason and answers in one
 * sentence ("I'll watch this: if ..., I'll tell you. Right?"). Yes saves the
 * rule; Change it sends a correction and gets a new sentence.
 */

const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-line/20";
const PARAGRAPH = "text-fs-14 leading-fs-22 text-fore-3";
/** The secondary button (IntegrationsView SECONDARY). */
const SECONDARY_BTN = `inline-flex h-8 shrink-0 items-center rounded-md border border-line/[0.12] bg-white px-3 text-fs-13 font-medium text-fore shadow-[0_1px_2px_rgba(0,0,0,0.06)] transition-colors hover:bg-[#F7F7F6] disabled:cursor-default disabled:opacity-50 dark:bg-raised dark:shadow-[0_1px_2px_rgba(0,0,0,0.3)] dark:hover:bg-surface-hover ${FOCUS}`;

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

/** The preview's threads, in this page's memory (by ticker). */
const previewThreads = new Map<string, FeedItemView>();

async function thesisCall(body: Record<string, unknown>): Promise<{ thread?: FeedItemView; saved?: { body: string }; error?: string }> {
  const res = await fetch("/api/today/thesis", { method: "POST", headers: { "Content-Type": "application/json", ...(await authHeaders()) }, body: JSON.stringify(body) });
  const j = (await res.json().catch(() => ({}))) as { thread?: FeedItemView; saved?: { body: string }; error?: string };
  return res.ok ? j : { error: j.error ?? `HTTP ${res.status}` };
}

/**
 * Meet Falcon's question and the talk that follows: the reply box, then the
 * member's answer and Falcon's one-sentence confirmation with Yes and Change
 * it, then the saved line. `legacyAnswered`: an answer kept before the talk
 * existed (user_metadata analyst_theses_v1), shown as the old one-line note.
 */
export function ThesisTalk({ question, thread, onThread, signedIn, legacyAnswered, legacyLine }: { question: { ticker: string; text: string }; thread: FeedItemView | null; onThread: (t: FeedItemView | null) => void; signedIn: boolean; legacyAnswered: boolean; legacyLine: string }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [changing, setChanging] = useState(false);
  const shown = thread ?? (signedIn ? null : (previewThreads.get(question.ticker) ?? null));
  const state = thesisState(shown);
  const keep = (t: FeedItemView) => {
    if (!signedIn) previewThreads.set(question.ticker, t);
    onThread(t);
  };
  const run = async (label: string, body: Record<string, unknown>, after?: (r: Awaited<ReturnType<typeof thesisCall>>) => void) => {
    setBusy(label);
    setError(null);
    try {
      const r = await thesisCall(body);
      if (r.error) throw new Error(r.error);
      if (r.thread) keep(r.thread);
      after?.(r);
      setChanging(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falcon could not keep that right now.");
    } finally {
      setBusy(null);
    }
  };
  if (!shown && legacyAnswered) return <p className="mt-4 text-fs-13.5 font-medium leading-fs-20 text-fore">{legacyLine}</p>;
  if (!shown) {
    return (
      <>
        <AnswerBox
          label={`Your reason for buying ${question.ticker}`}
          placeholder={`Why you bought ${question.ticker}, in a sentence or two`}
          busy={busy !== null}
          onSend={(text) => run("propose", { step: "propose", ticker: question.ticker, text, question: question.text })}
        />
        {busy ? <Pending /> : null}
        {error ? <ErrorLine text={error} /> : null}
      </>
    );
  }
  const proposalOf = (): { replyId: string; proposal: ThesisProposalView } | null => {
    const last = [...shown.replies].reverse().find((r) => r.author === "falcon" && r.proposal);
    return last?.proposal ? { replyId: last.id, proposal: last.proposal } : null;
  };
  const p = proposalOf();
  const confirm = () => {
    if (!p) return;
    if (signedIn) return void run("confirm", { step: "confirm", replyId: p.replyId });
    void run("confirm", { step: "confirm", proposal: p.proposal }, (r) => {
      if (!r.saved) return;
      keep({ ...shown, replies: [...shown.replies, { id: `preview-s-${Date.now()}`, author: "falcon", body: r.saved.body, createdAt: new Date().toISOString(), proposal: null, saved: true }] });
    });
  };
  const change = (text: string) => {
    if (!p) return;
    if (signedIn) return void run("change", { step: "change", replyId: p.replyId, text });
    void run("change", { step: "change", proposal: p.proposal, text }, (r) => {
      if (r.thread) keep({ ...shown, replies: [...shown.replies, ...r.thread.replies] });
    });
  };
  const followUp = state.kind === "answered" && p && !p.proposal.condition;
  return (
    <Thread replies={shown.replies}>
      {state.kind === "confirm" && !changing ? (
        <div className="flex flex-wrap items-center gap-2 pl-7">
          <button type="button" onClick={confirm} disabled={busy !== null} className={PRIMARY_BTN}>
            Yes, watch this
          </button>
          <button type="button" onClick={() => setChanging(true)} disabled={busy !== null} className={SECONDARY_BTN}>
            Change it
          </button>
        </div>
      ) : null}
      {(state.kind === "confirm" && changing) || followUp ? (
        <div className="pl-7">
          <AnswerBox
            label={followUp ? `What would make you sell ${question.ticker}` : "What Falcon should watch instead"}
            placeholder={followUp ? "What would make you sell, in your words" : "What should I watch instead?"}
            busy={busy !== null}
            onSend={change}
            autoFocus={!followUp}
          />
        </div>
      ) : null}
      {busy ? <Pending /> : null}
      {error ? <ErrorLine text={error} /> : null}
    </Thread>
  );
}

function Pending() {
  return (
    <div aria-label="Falcon is reading your answer" role="status" className="space-y-2 pl-7 pt-1">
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

/** The reply box (as Meet Falcon's): Enter sends, Shift+Enter breaks the line. */
function AnswerBox({ label, placeholder, busy, onSend, autoFocus }: { label: string; placeholder: string; busy: boolean; onSend: (text: string) => void; autoFocus?: boolean }) {
  const [text, setText] = useState("");
  const id = useId();
  const send = (e?: FormEvent) => {
    e?.preventDefault();
    if (!text.trim() || busy) return;
    onSend(text.trim());
    setText("");
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) send(e);
  };
  return (
    <form onSubmit={send} className="mt-4">
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <div className="flex items-end gap-2 rounded-lg border border-line/[0.1] bg-surface p-1.5 pl-3 focus-within:border-line/[0.2] dark:bg-raised">
        <textarea
          id={id}
          value={text}
          onChange={(e) => setText(e.target.value.slice(0, 2000))}
          onKeyDown={onKey}
          rows={1}
          autoFocus={autoFocus}
          placeholder={placeholder}
          className="max-h-28 min-h-[32px] flex-1 resize-none bg-transparent py-1.5 text-fs-13.5 leading-fs-20 text-fore outline-none placeholder:text-faint [field-sizing:content]"
        />
        <button type="submit" aria-label="Send" title="Send" disabled={!text.trim() || busy} className={SEND_BTN}>
          <ArrowUp width={16} height={16} strokeWidth={ICON_STROKE} aria-hidden />
        </button>
      </div>
    </form>
  );
}
