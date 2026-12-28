"use client";

import { confirmEmail, resendConfirmation } from "./actions";
import Card from "./Card";
import { CodeField, CodeHelp, Form, useAnswer } from "./fields";
import styles from "./account.module.css";

/**
 * The step after signing up, and after signing in with an address that is not confirmed. It looks the same for an
 * address that already has an account, which gets no code: hence the last line.
 */
export default function ConfirmCode({ email, next, signInHref, onChangeEmail }: { email: string; next: string; signInHref: string; onChangeEmail: () => void }) {
  const { busy, problem, run } = useAnswer();
  return (
    <Card title="Check your email">
      <p className={styles.text}>
        Enter the code we sent to <strong>{email}</strong>. It can take a few minutes, and it may be in your spam folder.
      </p>
      <Form button="Confirm" busy={busy} problem={problem} onSubmit={({ code }) => run(() => confirmEmail(email, code, next))}>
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
    </Card>
  );
}
