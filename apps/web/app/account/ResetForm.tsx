"use client";

import { MIN_PASSWORD } from "@/lib/auth/messages";
import { setPassword } from "./actions";
import Card from "./Card";
import { Form, PasswordField, useAnswer } from "./fields";
import styles from "./account.module.css";

/** Without an email address the link was no good. */
export default function ResetForm({ email }: { email: string | null }) {
  const { busy, problem, run } = useAnswer();
  if (!email || problem === "expired")
    return (
      <Card title="Set a new password">
        <p className={styles.text} role="alert">
          This link has expired or was already used.
        </p>
        <a className={styles.submit} href="/forgot-password">
          Get a code
        </a>
      </Card>
    );
  return (
    <Card title="Set a new password">
      <p className={styles.text}>
        For <strong>{email}</strong>
      </p>
      <Form button="Save password" busy={busy} problem={problem} onSubmit={({ password }) => run(() => setPassword(password))}>
        {/* Tells password managers whose password this is. */}
        <input type="email" name="email" autoComplete="username" value={email} readOnly hidden />
        <PasswordField label="New password" kind="new-password" hint={`At least ${MIN_PASSWORD} characters`} />
      </Form>
    </Card>
  );
}
