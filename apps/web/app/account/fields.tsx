"use client";

import ViewIcon from "@hugeicons/core-free-icons/ViewIcon";
import ViewOffSlashIcon from "@hugeicons/core-free-icons/ViewOffSlashIcon";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { CODE_LENGTH, MESSAGES, codeDigits, type Problem } from "@/lib/auth/messages";
import { TERMS_VERSION, type Ticks } from "@/lib/terms";
import type { Answer } from "./actions";
import styles from "./account.module.css";

/**
 * Sends one form at a time and keeps what came back. A path to go to is loaded as a new page, so that nothing of
 * the visit before it stays in memory.
 */
export function useAnswer() {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [sent, setSent] = useState(false);
  const running = useRef(false);
  const run = async (ask: () => Promise<Answer>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setProblem(null);
    // The request never reached us, or no answer came back.
    const answer = (await ask().catch(() => null)) ?? { problem: "offline" as const };
    // Stays busy while the next page loads.
    if ("goTo" in answer) return window.location.assign(answer.goTo);
    if ("sent" in answer) setSent(true);
    else setProblem(answer.problem);
    running.current = false;
    setBusy(false);
  };
  const reset = () => {
    setSent(false);
    setProblem(null);
  };
  return { busy, problem, sent, run, reset };
}

export function Form({ button, busy, problem, onSubmit, children }: { button: string; busy: boolean; problem: Problem | null; onSubmit: (values: { email: string; password: string; code: string; word: string; ticks: Ticks }) => void; children: ReactNode }) {
  // Until the page is ready a submitted form would load it again and lose what was typed.
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const text = (name: string) => String(values.get(name) ?? "");
    onSubmit({ email: text("email"), password: text("password"), code: text("code"), word: text("word"), ticks: { adult: values.has("adult"), terms: text("terms") || null } });
  };
  return (
    <form className={styles.form} method="post" noValidate onSubmit={submit}>
      {children}
      <div role="alert" className={styles.problem}>
        {problem && MESSAGES[problem]}
      </div>
      <button type="submit" className={styles.submit} disabled={!ready} aria-disabled={busy} aria-busy={busy}>
        {button}
      </button>
    </form>
  );
}

export function EmailField({ value }: { value?: string }) {
  const id = useId();
  return (
    <div className={styles.field}>
      <label htmlFor={id}>Email</label>
      <input id={id} name="email" type="email" autoComplete="username" autoCapitalize="none" spellCheck={false} required defaultValue={value} />
    </div>
  );
}

/** The site's two pages, for a sign-up and for whoever has not agreed yet. The value is the version that was read. */
export function TermsTicks({ termsHref, privacyHref }: { termsHref: string; privacyHref: string }) {
  return (
    <div className={styles.ticks}>
      <label>
        <input type="checkbox" name="adult" required />
        <span>I am 18 or older</span>
      </label>
      <label>
        <input type="checkbox" name="terms" value={TERMS_VERSION} required />
        <span>
          I have read the{" "}
          <a className={styles.link} href={termsHref} target="_blank">
            terms
          </a>{" "}
          and the{" "}
          <a className={styles.link} href={privacyHref} target="_blank">
            privacy page
          </a>
        </span>
      </label>
    </div>
  );
}

/** Takes what a phone offers from the email, and a pasted "482 915". Hence no length limit on the field itself. */
export function CodeField() {
  const id = useId();
  const [code, setCode] = useState("");
  return (
    <div className={styles.field}>
      <label htmlFor={id}>Code</label>
      <input id={id} name="code" className={styles.code} type="text" inputMode="numeric" autoComplete="one-time-code" autoFocus required placeholder={"0".repeat(CODE_LENGTH)} value={code} onChange={(e) => setCode(codeDigits(e.target.value))} />
    </div>
  );
}

/** A word to type before something that cannot be undone. */
export function WordField({ word }: { word: string }) {
  const id = useId();
  return (
    <div className={styles.field}>
      <label htmlFor={id}>Type {word}</label>
      <input id={id} name="word" type="text" autoComplete="off" autoCapitalize="characters" autoCorrect="off" spellCheck={false} required />
    </div>
  );
}

/** The service sends one email a minute to an address. */
const WAIT = 60;

/** Under a code: another one, once the last is a minute old, and the way back to the address. */
export function CodeHelp({ send, onChangeEmail }: { send: () => Promise<Answer>; onChangeEmail: () => void }) {
  const { busy, problem, sent, run } = useAnswer();
  const [wait, setWait] = useState(WAIT);
  useEffect(() => {
    if (wait === 0) return;
    const timer = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);
  const again = () => {
    if (busy || wait > 0) return;
    setWait(WAIT);
    run(send);
  };
  return (
    <div className={styles.other}>
      <div className={styles.help}>
        <button type="button" className={styles.link} aria-disabled={busy || wait > 0} onClick={again}>
          {wait > 0 ? `New code in ${Math.floor(wait / 60)}:${String(wait % 60).padStart(2, "0")}` : "Send a new code"}
        </button>
        <button type="button" className={styles.link} onClick={onChangeEmail}>
          Change email
        </button>
      </div>
      <p role="status" className={problem ? styles.problem : undefined}>
        {problem ? MESSAGES[problem] : sent && !busy ? "We asked for a new code. Use the one from the latest email." : ""}
      </p>
    </div>
  );
}

export function PasswordField({ label = "Password", kind, hint, aside, focus }: { label?: string; kind: "current-password" | "new-password"; hint?: string; aside?: ReactNode; focus?: boolean }) {
  const id = useId();
  const [shown, setShown] = useState(false);
  return (
    <div className={styles.field}>
      <div className={styles.labelRow}>
        <label htmlFor={id}>{label}</label>
        {aside}
      </div>
      <div className={styles.password}>
        <input id={id} name="password" type={shown ? "text" : "password"} autoComplete={kind} autoCapitalize="none" autoCorrect="off" spellCheck={false} required autoFocus={focus} aria-describedby={hint ? `${id}-hint` : undefined} />
        <button type="button" onClick={() => setShown((v) => !v)} aria-label={shown ? "Hide password" : "Show password"} title={shown ? "Hide password" : "Show password"}>
          <HugeiconsIcon icon={shown ? ViewOffSlashIcon : ViewIcon} size={18} strokeWidth={1.5} />
        </button>
      </div>
      {hint && (
        <p id={`${id}-hint`} className={styles.hint}>
          {hint}
        </p>
      )}
    </div>
  );
}
