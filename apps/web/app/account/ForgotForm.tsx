"use client";

import { useState } from "react";
import { MIN_PASSWORD, type Problem } from "@/lib/auth/messages";
import { resetPassword, sendReset } from "./actions";
import Card from "./Card";
import { CodeField, CodeHelp, EmailField, Form, PasswordField, useAnswer } from "./fields";
import styles from "./account.module.css";

const BACK = (
  <p className={styles.other}>
    <a className={styles.link} href="/sign-in">
      Back to sign in
    </a>
  </p>
);

export default function ForgotForm({ notice }: { notice: Problem | null }) {
  const [address, setAddress] = useState("");
  const { busy, problem, sent, run, reset } = useAnswer();
  if (sent) return <NewPassword email={address} onChangeEmail={reset} />;
  return (
    <Card title="Forgot password">
      <p className={styles.text}>We will email you a code to set a new one.</p>
      <Form
        button="Send code"
        busy={busy}
        problem={problem ?? (busy ? null : notice)}
        onSubmit={({ email }) => {
          setAddress(email.trim());
          run(() => sendReset(email));
        }}
      >
        <EmailField value={address} />
      </Form>
      {BACK}
    </Card>
  );
}

/** The same for any address, with or without an account. */
function NewPassword({ email, onChangeEmail }: { email: string; onChangeEmail: () => void }) {
  const { busy, problem, run } = useAnswer();
  return (
    <Card title="Set a new password">
      <p className={styles.text}>
        If <strong>{email}</strong> has an account, we sent it a code. It can take a few minutes, and it may be in your spam folder.
      </p>
      <Form button="Save password" busy={busy} problem={problem} onSubmit={({ code, password }) => run(() => resetPassword(email, code, password))}>
        {/* Tells password managers whose password this is. */}
        <input type="email" name="email" autoComplete="username" value={email} readOnly hidden />
        <CodeField />
        <PasswordField label="New password" kind="new-password" hint={`At least ${MIN_PASSWORD} characters`} />
      </Form>
      <CodeHelp send={() => sendReset(email)} onChangeEmail={onChangeEmail} />
      {BACK}
    </Card>
  );
}
