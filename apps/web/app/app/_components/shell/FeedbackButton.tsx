"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { APP_VERSION, FEEDBACK_UNAVAILABLE, MESSAGE_MAX, MESSAGE_MIN, type FeedbackCategory } from "@/lib/feedback-copy";
import { SESSION_ENDED, authHeaders } from "@/lib/workspace/api-auth";

/**
 * The banner's "Send Feedback" pill and its form: a small panel under the
 * pill (category, message, optional contact consent, Send / Cancel) posted to
 * POST /api/feedback, which forwards it to Discord. The page, theme and app
 * version go along and are shown in a muted line. Escape or a click outside
 * closes it, Tab stays inside, and the draft is kept in sessionStorage until
 * it is sent.
 */

const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-line/20";
const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
const DRAFT_KEY = "falcon:feedback-draft";
const PANEL_W = 380;
/** The count shows from here on. */
const COUNT_FROM = MESSAGE_MAX - 300;
const CLOSE_AFTER_THANKS_MS = 1600;
const CATEGORIES: { value: FeedbackCategory; label: string }[] = [
  { value: "bug", label: "Bug" },
  { value: "idea", label: "Idea" },
  { value: "other", label: "Other" },
];

type Draft = { category: FeedbackCategory; message: string; contact: boolean };
const EMPTY: Draft = { category: "bug", message: "", contact: false };

function readDraft(): Draft {
  try {
    const raw = JSON.parse(sessionStorage.getItem(DRAFT_KEY) ?? "null") as Partial<Draft> | null;
    if (!raw) return EMPTY;
    return {
      category: CATEGORIES.some((c) => c.value === raw.category) ? (raw.category as FeedbackCategory) : "bug",
      message: typeof raw.message === "string" ? raw.message.slice(0, MESSAGE_MAX) : "",
      contact: raw.contact === true,
    };
  } catch {
    return EMPTY;
  }
}

function saveDraft(d: Draft | null) {
  try {
    if (!d || (!d.message && !d.contact && d.category === "bug")) sessionStorage.removeItem(DRAFT_KEY);
    else sessionStorage.setItem(DRAFT_KEY, JSON.stringify(d));
  } catch {
    // storage off: the draft lives only while the panel is open
  }
}

const themeNow = (): "light" | "dark" => (document.documentElement.classList.contains("dark") ? "dark" : "light");

export function FeedbackButton({ page }: { page: string }) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const close = useCallback((refocus = true) => {
    setOpen(false);
    if (refocus) buttonRef.current?.focus({ preventScroll: true });
  }, []);
  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => (open ? close() : setOpen(true))}
        className={`ml-1 inline-flex h-6 shrink-0 cursor-pointer select-none items-center rounded-full border px-2.5 text-fs-12 font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-white/40 ${
          open ? "border-white/[0.3] bg-white/[0.14] text-white" : "border-white/[0.18] bg-white/[0.06] text-white/80 hover:border-white/[0.28] hover:bg-white/[0.12] hover:text-white"
        }`}
      >
        Send Feedback
      </button>
      {open ? <FeedbackPanel anchor={buttonRef} page={page} onClose={close} /> : null}
    </>
  );
}

type Phase = { kind: "edit" } | { kind: "sending" } | { kind: "sent" } | { kind: "error"; message: string };

function FeedbackPanel({ anchor, page, onClose }: { anchor: React.RefObject<HTMLButtonElement>; page: string; onClose: (refocus?: boolean) => void }) {
  const panelRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number; font: string } | null>(null);
  const [draft, setDraft] = useState<Draft>(readDraft);
  const [phase, setPhase] = useState<Phase>({ kind: "edit" });
  const [theme] = useState(themeNow);
  const titleId = useId();
  const countId = useId();
  const errorId = useId();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // Under the pill, kept inside the window.
  useLayoutEffect(() => {
    const place = () => {
      const r = anchor.current?.getBoundingClientRect();
      if (!r) return;
      // The portal sits outside the workspace, so it takes the app's font from the pill.
      const font = anchor.current ? getComputedStyle(anchor.current).fontFamily : "inherit";
      setPos({ top: r.bottom + 8, left: Math.max(8, Math.min(r.left, window.innerWidth - PANEL_W - 8)), font });
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [anchor]);

  useEffect(() => {
    if (!pos) return;
    const el = textRef.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
    // Focus once, when the panel first has a place.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pos === null]);

  useEffect(() => {
    if (phase.kind !== "sent") saveDraft(draft);
  }, [draft, phase.kind]);

  // A click outside (the pill toggles on its own) closes without stealing focus back.
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (panelRef.current?.contains(t) || anchor.current?.contains(t)) return;
      onCloseRef.current(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [anchor]);

  // Sending disables the fields; an error hands focus back to the message.
  useEffect(() => {
    if (phase.kind === "error") textRef.current?.focus({ preventScroll: true });
  }, [phase.kind]);

  // The fields were disabled while sending, which drops focus: back to the message on an error.
  useEffect(() => {
    if (phase.kind === "error") textRef.current?.focus({ preventScroll: true });
  }, [phase.kind]);

  useEffect(() => {
    if (phase.kind !== "sent") return;
    const t = setTimeout(() => onCloseRef.current(), CLOSE_AFTER_THANKS_MS);
    return () => clearTimeout(t);
  }, [phase.kind]);

  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key !== "Tab") return;
    const items = Array.from(panelRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []).filter((el) => el.tabIndex >= 0);
    if (!items.length) return;
    const first = items[0]!;
    const last = items[items.length - 1]!;
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  const length = draft.message.trim().length;
  const valid = length >= MESSAGE_MIN && draft.message.length <= MESSAGE_MAX;
  const sending = phase.kind === "sending";

  const send = async () => {
    if (!valid || sending) return;
    setPhase({ kind: "sending" });
    try {
      const res = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(await authHeaders()) },
        body: JSON.stringify({ category: draft.category, message: draft.message, contact: draft.contact, context: { page, theme, appVersion: APP_VERSION } }),
      });
      if (res.ok) {
        saveDraft(null);
        setPhase({ kind: "sent" });
        return;
      }
      const body = (await res.json().catch(() => null)) as { code?: string; error?: string } | null;
      const message =
        res.status === 503 && body?.code === "feedback_unavailable"
          ? FEEDBACK_UNAVAILABLE
          : res.status === 401
            ? SESSION_ENDED
            : res.status === 429
              ? "You've sent a lot of feedback in a short time. Try again in a few minutes."
              : body?.error || "Your feedback could not be sent. Try again in a minute.";
      setPhase({ kind: "error", message });
    } catch {
      setPhase({ kind: "error", message: "Your feedback could not be sent. Check your connection and try again." });
    }
  };

  if (!pos) return null;
  return createPortal(
    <div
      ref={panelRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onKeyDown={onKeyDown}
      style={{ top: pos.top, left: pos.left, width: PANEL_W, fontFamily: pos.font }}
      className="fixed z-[90] rounded-xl border border-line/[0.1] bg-surface text-fore shadow-[0_12px_32px_rgba(0,0,0,0.16),0_2px_6px_rgba(0,0,0,0.06)] dark:border-line/[0.14] dark:shadow-[0_12px_32px_rgba(0,0,0,0.6)]"
    >
      {phase.kind === "sent" ? (
        <div role="status" className="flex min-h-[120px] items-center justify-center px-5 py-8 text-center">
          <h2 id={titleId} className="text-fs-14 font-medium leading-fs-20 text-fore">
            Thanks, we got it.
          </h2>
        </div>
      ) : (
        <form
          className="flex flex-col gap-3 p-4"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <h2 id={titleId} className="text-fs-14 font-medium leading-fs-20 text-fore">
            Send feedback
          </h2>
          <Segmented value={draft.category} onChange={(category) => setDraft((d) => ({ ...d, category }))} disabled={sending} />
          <div className="rounded-xl border border-line/[0.1] bg-surface-2 transition-colors focus-within:border-line/[0.2]">
            <textarea
              ref={textRef}
              value={draft.message}
              required
              minLength={MESSAGE_MIN}
              maxLength={MESSAGE_MAX}
              rows={5}
              disabled={sending}
              aria-label="Feedback message"
              aria-describedby={`${countId}${phase.kind === "error" ? ` ${errorId}` : ""}`}
              aria-invalid={phase.kind === "error" ? true : undefined}
              placeholder="What's on your mind?"
              onChange={(e) => {
                setDraft((d) => ({ ...d, message: e.target.value }));
                if (phase.kind === "error") setPhase({ kind: "edit" });
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  void send();
                }
              }}
              className="block min-h-[112px] w-full resize-none bg-transparent px-3 pb-1 pt-2.5 text-fs-14 leading-fs-20 text-fore outline-none placeholder:text-faint-2 disabled:opacity-60"
            />
            <p id={countId} className="flex h-6 items-center justify-end px-3 pb-1 text-fs-12 tabular-nums text-quiet" aria-live="polite">
              {draft.message.length >= COUNT_FROM ? (
                <span className={draft.message.length >= MESSAGE_MAX ? "text-down" : undefined}>
                  {draft.message.length.toLocaleString("en-US")} / {MESSAGE_MAX.toLocaleString("en-US")}
                </span>
              ) : length > 0 && length < MESSAGE_MIN ? (
                <span>At least {MESSAGE_MIN} characters</span>
              ) : null}
            </p>
          </div>
          <label className="flex cursor-pointer items-center gap-2 text-fs-13 leading-fs-18 text-fore-2">
            <input
              type="checkbox"
              checked={draft.contact}
              disabled={sending}
              onChange={(e) => setDraft((d) => ({ ...d, contact: e.target.checked }))}
              className={`h-4 w-4 shrink-0 cursor-pointer rounded accent-[rgb(var(--f-iris))] ${FOCUS}`}
            />
            You can contact me about this
          </label>
          <p className="-mt-1 text-fs-12 leading-fs-16 text-quiet">
            <span className="sr-only">Sent with this: </span>
            {page} · {theme === "dark" ? "Dark" : "Light"} theme · {APP_VERSION}
          </p>
          {phase.kind === "error" ? (
            <p id={errorId} role="alert" className="rounded-lg bg-line/[0.05] px-3 py-2 text-fs-13 leading-fs-18 text-fore-2">
              {phase.message}
            </p>
          ) : null}
          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => onClose()}
              className={`h-8 shrink-0 rounded-md px-3 text-fs-13 font-medium text-fore-3 transition-colors hover:bg-line/[0.05] hover:text-fore ${FOCUS}`}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!valid || sending}
              aria-busy={sending || undefined}
              className={`inline-flex h-8 shrink-0 items-center gap-2 rounded-md bg-fore px-3.5 text-fs-13 font-medium text-surface transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40 ${FOCUS}`}
            >
              {sending ? <span aria-hidden className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-surface/30 border-t-surface motion-reduce:animate-none" /> : null}
              {sending ? "Sending" : "Send"}
            </button>
          </div>
        </form>
      )}
    </div>,
    document.body,
  );
}

/** Bug / Idea / Other in the app's segmented style; arrow keys move the choice. */
function Segmented({ value, onChange, disabled }: { value: FeedbackCategory; onChange: (v: FeedbackCategory) => void; disabled?: boolean }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKey = (e: ReactKeyboardEvent, i: number) => {
    const delta = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!delta) return;
    e.preventDefault();
    const next = (i + delta + CATEGORIES.length) % CATEGORIES.length;
    onChange(CATEGORIES[next]!.value);
    refs.current[next]?.focus();
  };
  return (
    <div role="radiogroup" aria-label="Feedback type" className="flex h-8 items-center gap-0.5 rounded-[10px] bg-line/[0.05] p-[3px]">
      {CATEGORIES.map((o, i) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={on ? 0 : -1}
            disabled={disabled}
            onClick={() => onChange(o.value)}
            onKeyDown={(e) => onKey(e, i)}
            className={`h-full flex-1 rounded-[8px] border text-fs-13 font-medium transition-colors ${FOCUS} ${
              on ? "border-line/[0.12] bg-surface text-fore shadow-[0_1px_2px_rgba(0,0,0,0.06)] dark:bg-line/[0.1] dark:shadow-none" : "border-transparent text-fore-3 hover:text-fore"
            }`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
