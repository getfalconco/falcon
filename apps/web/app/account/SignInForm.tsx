"use client";

import { useState } from "react";
import type { Problem } from "@/lib/auth/messages";
import { signIn } from "./actions";
import Card from "./Card";
import ConfirmCode from "./ConfirmCode";
import { EmailField, Form, PasswordField, useAnswer } from "./fields";
import styles from "./account.module.css";

export default function SignInForm({ next, notice, signInHref, signUpHref }: { next: string; notice: Problem | null; signInHref: string; signUpHref: string }) {
  const [address, setAddress] = useState("");
  const { busy, problem, sent, run, reset } = useAnswer();
  if (sent) return <ConfirmCode email={address} next={next} ticks={null} signInHref={signInHref} onChangeEmail={reset} />;
  return (
    <Card title="Sign in">
      <Form
        button="Sign in"
        busy={busy}
        problem={problem ?? (busy ? null : notice)}
        onSubmit={({ email, password }) => {
          setAddress(email.trim());
          run(() => signIn(email, password, next));
        }}
      >
        <EmailField value={address} />
        <PasswordField
          kind="current-password"
          aside={
            <a className={styles.link} href="/forgot-password">
              Forgot password
            </a>
          }
        />
      </Form>
      <p className={styles.other}>
        No account yet?{" "}
        <a className={styles.link} href={signUpHref}>
          Sign up
        </a>
      </p>
    </Card>
  );
}
