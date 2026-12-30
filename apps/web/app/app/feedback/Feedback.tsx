"use client";

import Cancel01Icon from "@hugeicons/core-free-icons/Cancel01Icon";
import CommentAdd01Icon from "@hugeicons/core-free-icons/CommentAdd01Icon";
import ImageAdd01Icon from "@hugeicons/core-free-icons/ImageAdd01Icon";
import { HugeiconsIcon } from "@hugeicons/react";
import { useId, useRef, useState, type FormEvent } from "react";
import { shortVersion } from "@/lib/alerts";
import app from "../app.module.css";
import shared from "../portfolio.module.css";
import Dialog from "../workflows/Dialog";
import styles from "./Feedback.module.css";
import { MOST_LETTERS } from "./message";
import { pictureOf } from "./picture";

const VERSION = process.env.FALCON_VERSION ?? "development";

const PROBLEMS = {
  empty: "Write a few words first.",
  signedOut: "You are signed out, so it was not sent. Copy your text, then reload the page to sign in again.",
  tooMany: "That is a lot of feedback in a short time. Your text is still here. Try again later.",
  failed: "It could not be sent. Your text is still here. Try again in a moment.",
} as const;

async function send(body: string, screenshot: string | null): Promise<keyof typeof PROBLEMS | "sent"> {
  const response = await fetch("/feedback", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ body, page: window.location.pathname, version: VERSION, screenshot }),
  }).catch(() => null);
  if (response?.ok) return "sent";
  return response?.status === 401 ? "signedOut" : response?.status === 429 ? "tooMany" : "failed";
}

function Form({ text, onText, onSent }: { text: string; onText: (text: string) => void; onSent: () => void }) {
  const [picture, setPicture] = useState<{ name: string; data: string } | null>(null);
  const [notPicture, setNotPicture] = useState(false);
  const [problem, setProblem] = useState<keyof typeof PROBLEMS | null>(null);
  const [busy, setBusy] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const id = useId();

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setNotPicture(false);
    setPicture(null);
    await pictureOf(file).then(
      (data) => setPicture({ name: file.name, data }),
      () => setNotPicture(true),
    );
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (!text.trim()) return setProblem("empty");
    setBusy(true);
    setProblem(null);
    const result = await send(text, picture?.data ?? null);
    setBusy(false);
    if (result === "sent") onSent();
    else setProblem(result);
  };

  return (
    <form className={styles.form} onSubmit={submit}>
      <label htmlFor={id}>What works, what does not, what is missing?</label>
      {/* The attribute and not React's autoFocus: a dialog that opens looks for it. */}
      <textarea
        id={id}
        ref={(field) => field?.setAttribute("autofocus", "")}
        rows={6}
        maxLength={MOST_LETTERS}
        value={text}
        onChange={(e) => {
          onText(e.target.value);
          setProblem(null);
        }}
      />
      <div className={styles.picture}>
        <input
          ref={picker}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          hidden
          aria-label="Screenshot"
          onChange={(e) => {
            pick(e.target.files?.[0]);
            // So that the same file can be picked again.
            e.target.value = "";
          }}
        />
        <button type="button" className={shared.filter} onClick={() => picker.current!.click()}>
          <HugeiconsIcon icon={ImageAdd01Icon} size={14} strokeWidth={1.75} />
          {picture ? "Another screenshot" : "Add a screenshot"}
        </button>
        {picture ? (
          <>
            <span className={styles.name}>{picture.name}</span>
            <button type="button" className={shared.small} aria-label="Remove the screenshot" title="Remove the screenshot" onClick={() => setPicture(null)}>
              <HugeiconsIcon icon={Cancel01Icon} size={12} strokeWidth={2} />
            </button>
          </>
        ) : (
          <span>Optional</span>
        )}
      </div>
      <p className={styles.note}>
        Also sent: your account, the address of this page ({window.location.pathname}) and the version of the app ({shortVersion(VERSION)}).
      </p>
      <div role="alert" className={styles.problem}>
        {notPicture && <p>This file cannot be used. Pick a PNG, JPEG or WebP picture.</p>}
        {problem && <p>{PROBLEMS[problem]}</p>}
      </div>
      <button type="submit" className={styles.send} aria-disabled={busy} aria-busy={busy}>
        {busy ? "Sending" : "Send"}
      </button>
    </form>
  );
}

/** The button at the bottom of the rail, and what it opens. What was typed stays when the panel is closed. */
export default function Feedback({ open }: { open: boolean }) {
  const [shown, setShown] = useState<"form" | "thanks" | null>(null);
  const [text, setText] = useState("");
  return (
    <div className={styles.feedback}>
      <button type="button" className={app.railItem} aria-haspopup="dialog" aria-label="Feedback" title={open ? undefined : "Feedback"} onClick={() => setShown("form")}>
        <HugeiconsIcon icon={CommentAdd01Icon} size={20} strokeWidth={1.5} />
        <span className={app.railLabel}>Feedback</span>
      </button>
      {shown && (
        <Dialog title="Feedback" onClose={() => setShown(null)}>
          {shown === "thanks" ? (
            <p role="status">Thank you. We have received it.</p>
          ) : (
            <Form
              text={text}
              onText={setText}
              onSent={() => {
                setText("");
                setShown("thanks");
              }}
            />
          )}
        </Dialog>
      )}
    </div>
  );
}
