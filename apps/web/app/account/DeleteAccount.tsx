"use client";

import { useState } from "react";
import { deleteAccount } from "./actions";
import { Form, PasswordField, WordField, useAnswer } from "./fields";
import { forgetBrowser } from "./forget";
import styles from "./account.module.css";

/** One confirmation, and nothing that is done by mistake: the password and a word to type. */
export default function DeleteAccount({ userId }: { userId: string }) {
  const [asking, setAsking] = useState(false);
  const { busy, problem, run, reset } = useAnswer();
  const erase = async (password: string, word: string) => {
    const answer = await deleteAccount(password, word);
    if ("goTo" in answer && answer.goTo === "/account-deleted") {
      try {
        forgetBrowser(window.localStorage, userId);
        window.sessionStorage.clear();
      } catch {
        // A browser that forbids storage has kept nothing.
      }
    }
    return answer;
  };
  if (!asking)
    return (
      <button type="button" className={`${styles.link} ${styles.quiet}`} onClick={() => setAsking(true)}>
        Delete my account
      </button>
    );
  return (
    <section className={styles.delete} aria-labelledby="delete-title">
      <h2 id="delete-title">Delete my account</h2>
      <p className={styles.text}>This deletes your account, your workflows, your portfolio and everything else we keep about you, at once and for good. Nobody can bring it back.</p>
      <Form button="Delete my account for good" busy={busy} problem={problem} onSubmit={({ password, word }) => run(() => erase(password, word))}>
        <PasswordField kind="current-password" focus />
        <WordField word="DELETE" />
      </Form>
      <button
        type="button"
        className={styles.second}
        disabled={busy}
        onClick={() => {
          reset();
          setAsking(false);
        }}
      >
        Keep my account
      </button>
    </section>
  );
}
