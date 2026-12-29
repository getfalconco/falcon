"use client";

import { agree } from "./actions";
import Card from "./Card";
import { Form, TermsTicks, useAnswer } from "./fields";
import styles from "./account.module.css";

/** Instead of the app, once: for accounts from before there were terms, and for all when the text changes (lib/terms.ts). */
export default function Agree({ again, ...pages }: { again: boolean; termsHref: string; privacyHref: string }) {
  const { busy, problem, run } = useAnswer();
  return (
    <Card title={again ? "Our terms have changed" : "Before you go on"}>
      <p className={styles.text}>Falcon is a test version with virtual money. Please read the terms and the privacy page. We ask this only once for each version of them.</p>
      <Form button="Continue" busy={busy} problem={problem} onSubmit={({ ticks }) => run(() => agree(ticks))}>
        <TermsTicks {...pages} />
      </Form>
      <p className={styles.other}>
        You do not agree?{" "}
        <a className={styles.link} href="/account">
          Sign out or delete your account
        </a>
      </p>
    </Card>
  );
}
