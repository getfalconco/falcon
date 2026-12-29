"use client";

import { useState } from "react";
import { ASKED } from "../app/first/open";
import { HOLDS, INTERESTS, type Answers } from "../app/first/ready";
import styles from "./account.module.css";

/** What was answered to the first questions (app/first): to change or to delete. Without answers, the way to them. */
export default function FirstAnswers({ answers }: { answers: Answers | null }) {
  const [now, setNow] = useState(answers);
  const [said, setSaid] = useState("");
  const [busy, setBusy] = useState(false);
  const questions = `/?${ASKED}=1`;
  const forget = async () => {
    setBusy(true);
    const response = await fetch("/first", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ interest: null, hold: null }) }).catch(() => null);
    setBusy(false);
    if (!response?.ok) return setSaid("Not deleted. Try again.");
    setNow(null);
    setSaid("Your answers are deleted.");
  };
  return (
    <div className={styles.quiet}>
      {now ? (
        <>
          <p className={styles.text}>
            Your first answers: {[now.interest && `interested in ${INTERESTS[now.interest].name.toLowerCase()}`, now.hold && `keeps a stock for ${HOLDS[now.hold].name.toLowerCase()}`].filter(Boolean).join(", ")}. They only choose the ready workflow that Falcon shows you.
          </p>
          <p className={`${styles.help} ${styles.text}`}>
            <a className={styles.link} href={questions}>
              Change them
            </a>
            <button type="button" className={styles.link} disabled={busy} onClick={forget}>
              Delete them
            </button>
          </p>
        </>
      ) : (
        <a className={styles.link} href={questions}>
          Answer the first questions
        </a>
      )}
      <p role="status" className={styles.text}>
        {said}
      </p>
    </div>
  );
}
