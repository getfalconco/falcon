"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { Attachment01Icon, Cancel01Icon, PlayIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import {
  APP_VERSION,
  ATTACH_TYPES,
  FEEDBACK_UNAVAILABLE,
  FILES_TOO_LARGE,
  MAX_FILES,
  MAX_TOTAL_BYTES,
  MESSAGE_MAX,
  MESSAGE_MIN,
  TOO_MANY_FILES,
  VIDEO_TOO_LARGE,
  WRONG_TYPE,
  isAttachType,
  type AttachType,
  type FeedbackCategory,
} from "@/lib/feedback-copy";
import { SESSION_ENDED, authHeaders } from "@/lib/workspace/api-auth";

/**
 * The banner's "Send Feedback" pill and its form: a small panel under the
 * pill (category, message, optional contact consent, Send / Cancel) posted to
 * POST /api/feedback, which forwards it to Discord. The page, theme and app
 * version go along and are shown in a muted line. Escape or a click outside
 * closes it, Tab stays inside, and the draft is kept in sessionStorage until
 * it is sent (attachments in memory, for the rest of the page's life).
 *
 * Attachments: up to 4 images or videos (Attach, paste, or drop on the form),
 * 4.5 MB together, sent as multipart. Photos over 2000px or 1 MB, and every
 * JPEG (which also drops its EXIF), are redrawn in a canvas at 2000px at most
 * and sent as WebP (JPEG where the browser cannot write WebP). A video over
 * the limit is refused with a message rather than dropped quietly.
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

/** One attached file, ready to send: `blob` is what goes out (maybe redrawn), `thumb` an object URL or a video frame. */
type Attachment = { id: string; blob: Blob; type: AttachType; thumb: string | null; video: boolean; duration: number | null };
/** Attachments outlive the panel (closing keeps the draft) until they are sent. */
let draftFiles: Attachment[] = [];
const MAX_SIDE = 2000;
const REDRAW_OVER_BYTES = 1_000_000;
const EXT_TYPE: Record<string, AttachType> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", mp4: "video/mp4", mov: "video/quicktime", webm: "video/webm" };
const ACCEPT = [...Object.keys(ATTACH_TYPES), ...Object.keys(EXT_TYPE).map((e) => `.${e}`)].join(",");

function typeOf(file: File): AttachType | null {
  if (isAttachType(file.type)) return file.type;
  return EXT_TYPE[file.name.split(".").pop()?.toLowerCase() ?? ""] ?? null;
}

const canvasBlob = (canvas: HTMLCanvasElement, type: string) => new Promise<Blob | null>((r) => canvas.toBlob(r, type, 0.85));

/** A photo redrawn at MAX_SIDE at most, as WebP or else JPEG; GIFs and small PNG/WebP files stay as they are. */
async function prepareImage(file: File, type: AttachType): Promise<{ blob: Blob; type: AttachType }> {
  if (type === "image/gif") return { blob: file, type };
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    if (scale === 1 && type !== "image/jpeg" && file.size <= REDRAW_OVER_BYTES) {
      bitmap.close();
      return { blob: file, type };
    }
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const webp = await canvasBlob(canvas, "image/webp");
    const out = webp?.type === "image/webp" ? webp : await canvasBlob(canvas, "image/jpeg");
    if (!out || !isAttachType(out.type)) return { blob: file, type };
    // A small PNG can come out larger as WebP; keep whichever is smaller unless it had to shrink.
    if (scale === 1 && type !== "image/jpeg" && out.size >= file.size) return { blob: file, type };
    return { blob: out, type: out.type };
  } catch {
    return { blob: file, type };
  }
}

/** A frame near the start (as a data URL) and the duration; nulls when the browser cannot decode it. */
function videoInfo(file: Blob): Promise<{ thumb: string | null; duration: number | null }> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const v = document.createElement("video");
    let duration: number | null = null;
    const done = (thumb: string | null) => {
      clearTimeout(timer);
      URL.revokeObjectURL(url);
      v.removeAttribute("src");
      resolve({ thumb, duration });
    };
    const timer = setTimeout(() => done(null), 4000);
    v.muted = true;
    v.playsInline = true;
    v.preload = "metadata";
    v.onloadedmetadata = () => {
      duration = Number.isFinite(v.duration) ? v.duration : null;
      v.currentTime = Math.min(0.1, (duration ?? 1) / 2);
    };
    v.onseeked = () => {
      try {
        const c = document.createElement("canvas");
        const scale = 160 / Math.max(v.videoWidth || 160, v.videoHeight || 160);
        c.width = Math.max(1, Math.round((v.videoWidth || 160) * scale));
        c.height = Math.max(1, Math.round((v.videoHeight || 160) * scale));
        c.getContext("2d")?.drawImage(v, 0, 0, c.width, c.height);
        done(c.toDataURL("image/jpeg", 0.7));
      } catch {
        done(null);
      }
    };
    v.onerror = () => done(null);
    v.src = url;
  });
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const releaseThumb = (a: Attachment) => {
  if (a.thumb?.startsWith("blob:")) URL.revokeObjectURL(a.thumb);
};

function Hi({ icon, px, className }: { icon: IconSvgElement; px: number; className?: string }) {
  return <HugeiconsIcon icon={icon} size={32} strokeWidth={2} color="currentColor" className={className} style={{ width: px, height: px }} aria-hidden />;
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
  const fileRef = useRef<HTMLInputElement>(null);
  const [files, setFilesState] = useState<Attachment[]>(() => draftFiles);
  const [attachError, setAttachError] = useState<string | null>(null);
  const [busyFiles, setBusyFiles] = useState(0);
  const [dragging, setDragging] = useState(false);
  const attachErrorId = useId();
  const filesRef = useRef(files);
  const setFiles = useCallback((next: Attachment[]) => {
    filesRef.current = next;
    draftFiles = next;
    setFilesState(next);
  }, []);

  /** Checks type, count and size, redraws photos, reads video frames; refusals show as one inline message. */
  const addFiles = useCallback(
    async (list: File[]) => {
      if (!list.length) return;
      let error: string | null = null;
      const room = MAX_FILES - filesRef.current.length;
      if (list.length > room) error = TOO_MANY_FILES;
      const picked = list.slice(0, Math.max(0, room));
      setBusyFiles((n) => n + picked.length);
      for (const file of picked) {
        const type = typeOf(file);
        if (!type) {
          error = WRONG_TYPE;
          setBusyFiles((n) => n - 1);
          continue;
        }
        const video = type.startsWith("video/");
        const ready = video ? { blob: file as Blob, type } : await prepareImage(file, type);
        const total = filesRef.current.reduce((n, f) => n + f.blob.size, 0) + ready.blob.size;
        setBusyFiles((n) => n - 1);
        if (total > MAX_TOTAL_BYTES || filesRef.current.length >= MAX_FILES) {
          error = filesRef.current.length >= MAX_FILES ? TOO_MANY_FILES : video ? VIDEO_TOO_LARGE : FILES_TOO_LARGE;
          continue;
        }
        const info = video ? await videoInfo(ready.blob) : { thumb: URL.createObjectURL(ready.blob), duration: null };
        setFiles([...filesRef.current, { id: `${Date.now()}-${Math.random().toString(36).slice(2)}`, blob: ready.blob, type: ready.type, video, ...info }]);
      }
      setAttachError(error);
    },
    [setFiles],
  );

  const removeFile = (id: string) => {
    const gone = filesRef.current.find((f) => f.id === id);
    if (gone) releaseThumb(gone);
    setFiles(filesRef.current.filter((f) => f.id !== id));
    setAttachError(null);
    textRef.current?.focus({ preventScroll: true });
  };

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
  const preparing = busyFiles > 0;

  const send = async () => {
    if (!valid || sending || preparing) return;
    setPhase({ kind: "sending" });
    try {
      const payload = JSON.stringify({ category: draft.category, message: draft.message, contact: draft.contact, context: { page, theme, appVersion: APP_VERSION } });
      const form = new FormData();
      form.append("payload", payload);
      files.forEach((f, i) => form.append("files", f.blob, `attachment-${i + 1}.${ATTACH_TYPES[f.type]}`));
      const res = await fetch("/api/feedback", {
        method: "POST",
        headers: files.length ? await authHeaders() : { "Content-Type": "application/json", ...(await authHeaders()) },
        body: files.length ? form : payload,
      });
      if (res.ok) {
        saveDraft(null);
        filesRef.current.forEach(releaseThumb);
        setFiles([]);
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
              : res.status === 413 && !body?.code
                ? FILES_TOO_LARGE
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
      className="fixed z-[90] rounded-xl border [color-scheme:light] dark:[color-scheme:dark] border-line/[0.1] bg-surface text-fore shadow-[0_12px_32px_rgba(0,0,0,0.16),0_2px_6px_rgba(0,0,0,0.06)] dark:border-line/[0.14] dark:shadow-[0_12px_32px_rgba(0,0,0,0.6)]"
    >
      {phase.kind === "sent" ? (
        <div role="status" className="flex min-h-[120px] items-center justify-center px-5 py-8 text-center">
          <h2 id={titleId} className="text-fs-14 font-medium leading-fs-20 text-fore">
            Thanks, we got it.
          </h2>
        </div>
      ) : (
        <form
          className="relative flex flex-col gap-3 p-4"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
          onDragEnter={(e) => {
            if (!sending && e.dataTransfer.types.includes("Files")) {
              e.preventDefault();
              setDragging(true);
            }
          }}
          onDragOver={(e) => {
            if (!sending && e.dataTransfer.types.includes("Files")) {
              e.preventDefault();
              e.dataTransfer.dropEffect = "copy";
            }
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
          }}
          onDrop={(e) => {
            if (!e.dataTransfer.files.length) return;
            e.preventDefault();
            setDragging(false);
            void addFiles(Array.from(e.dataTransfer.files));
          }}
        >
          {dragging ? (
            <div aria-hidden className="pointer-events-none absolute inset-1 z-10 flex items-center justify-center rounded-[10px] border border-dashed border-line/[0.3] bg-surface/90 text-fs-13 font-medium text-fore-3">
              Drop images or videos to attach
            </div>
          ) : null}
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
              aria-describedby={`${countId}${phase.kind === "error" ? ` ${errorId}` : ""}${attachError ? ` ${attachErrorId}` : ""}`}
              aria-invalid={phase.kind === "error" ? true : undefined}
              placeholder="What's on your mind?"
              onChange={(e) => {
                setDraft((d) => ({ ...d, message: e.target.value }));
                if (phase.kind === "error") setPhase({ kind: "edit" });
              }}
              onPaste={(e) => {
                const pasted = Array.from(e.clipboardData.files);
                if (!pasted.length) return;
                e.preventDefault();
                void addFiles(pasted);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  void send();
                }
              }}
              className="block min-h-[112px] w-full resize-none bg-transparent px-3 pb-1 pt-2.5 text-fs-14 leading-fs-20 text-fore outline-none placeholder:text-faint-2 disabled:opacity-60"
            />
            {files.length || preparing ? (
              <ul className="flex flex-wrap gap-2 px-3 pb-1 pt-1" aria-label="Attachments">
                {files.map((f, i) => (
                  <li key={f.id} className="group relative h-14 w-14 shrink-0">
                    <span className="flex h-14 w-14 items-center justify-center overflow-hidden rounded-lg border border-line/[0.1] bg-line/[0.05] text-fore-3">
                      {f.thumb ? (
                        // eslint-disable-next-line @next/next/no-img-element -- a local object URL or video frame
                        <img src={f.thumb} alt={f.video ? `Video ${i + 1}` : `Image ${i + 1}`} className="h-full w-full object-cover" />
                      ) : (
                        <Hi icon={PlayIcon} px={18} />
                      )}
                    </span>
                    {f.video ? (
                      <span className="absolute bottom-1 left-1 inline-flex items-center gap-0.5 rounded bg-black/65 px-1 text-[10px] font-medium leading-[14px] text-white">
                        <Hi icon={PlayIcon} px={8} />
                        {f.duration !== null ? clock(f.duration) : "Video"}
                      </span>
                    ) : null}
                    <button
                      type="button"
                      aria-label={`Remove attachment ${i + 1}`}
                      title="Remove"
                      disabled={sending}
                      onClick={() => removeFile(f.id)}
                      className={`absolute -right-1.5 -top-1.5 inline-flex h-5 w-5 items-center justify-center rounded-full border border-line/[0.12] bg-surface text-fore-3 shadow-sm transition-colors hover:text-fore disabled:opacity-50 ${FOCUS}`}
                    >
                      <Hi icon={Cancel01Icon} px={11} />
                    </button>
                  </li>
                ))}
                {preparing ? (
                  <li className="flex h-14 w-14 items-center justify-center rounded-lg border border-line/[0.1]" role="status" aria-label="Preparing attachment">
                    <span className="h-4 w-4 animate-spin rounded-full border-2 border-line/20 border-t-fore/70 motion-reduce:animate-none" />
                  </li>
                ) : null}
              </ul>
            ) : null}
            <div className="flex h-8 items-center gap-2 pb-1 pl-1.5 pr-3">
              <button
                type="button"
                aria-label="Attach images or videos"
                title={`Attach images or videos (up to ${MAX_FILES}, ${(MAX_TOTAL_BYTES / 1_000_000).toFixed(1)} MB)`}
                disabled={sending || files.length >= MAX_FILES}
                onClick={() => fileRef.current?.click()}
                className={`inline-flex h-7 w-7 items-center justify-center rounded-md text-fore-3 transition-colors hover:bg-line/[0.06] hover:text-fore disabled:cursor-not-allowed disabled:opacity-40 ${FOCUS}`}
              >
                <Hi icon={Attachment01Icon} px={16} />
              </button>
              <input
                ref={fileRef}
                type="file"
                multiple
                accept={ACCEPT}
                tabIndex={-1}
                aria-hidden
                className="hidden"
                onChange={(e) => {
                  const picked = Array.from(e.target.files ?? []);
                  e.target.value = "";
                  void addFiles(picked);
                }}
              />
              <p id={countId} className="ml-auto flex items-center justify-end text-fs-12 tabular-nums text-quiet" aria-live="polite">
                {draft.message.length >= COUNT_FROM ? (
                  <span className={draft.message.length >= MESSAGE_MAX ? "text-down" : undefined}>
                    {draft.message.length.toLocaleString("en-US")} / {MESSAGE_MAX.toLocaleString("en-US")}
                  </span>
                ) : length > 0 && length < MESSAGE_MIN ? (
                  <span>At least {MESSAGE_MIN} characters</span>
                ) : null}
              </p>
            </div>
          </div>
          {attachError ? (
            <p id={attachErrorId} role="alert" className="-mt-1 text-fs-12.5 leading-fs-18 text-down">
              {attachError}
            </p>
          ) : null}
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
              disabled={!valid || sending || preparing}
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
