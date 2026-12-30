"use client";

import type { Ticks } from "@/lib/terms";
import { confirmEmail, resendConfirmation } from "./actions";
import Card from "./Card";
import { CodeField, CodeHelp, Form, useAnswer } from "./fields";
import styles from "./account.module.css";

/**
 * The step after signing up, and after signing in with an address that is not confirmed. It looks the same for an
 * address that is not invited, that already has an account, or whose password the service refused. None of these gets a
 * code: hence the last lines. `ticks`: those of the sign-up, kept once there is an account.
 */
export default function ConfirmCode({ email, next, ticks, signInHref, onChangeEmail }: { email: string; next: string; ticks: Ticks | null; signInHref: string; onChangeEmail: () => void }) {
  const { busy, problem, run } = useAnswer();
  return (
    <Card title="Check your email">
      <p className={styles.text}>
        If <strong>{email}</strong> is invited, a code is on its way to it. It can take a few minutes, and it may be in your spam folder.
      </p>
      <Form button="Confirm" busy={busy} problem={problem} onSubmit={({ code }) => run(() => confirmEmail(email, code, next, ticks))}>
        <CodeField />
      </Form>
      <CodeHelp send={() => resendConfirmation(email)} onChangeEmail={onChangeEmail} />
      <p className={styles.other}>
        No code? You may already have an account.{" "}
        {/* A new page, also from /sign-in itself. */}
        <a className={styles.link} href={signInHref}>
          Sign in
        </a>
      </p>
      <p className={styles.other}>
        If that is not it, go back and choose a password that you use nowhere else, or write to{" "}
        <a className={styles.link} href="mailto:hello@getfalcon.co">
          hello@getfalcon.co
        </a>
        .
      </p>
    </Card>
  );
}
