"use client";

import { useState } from "react";
import { MIN_PASSWORD } from "@/lib/auth/messages";
import { signUp } from "./actions";
import Card from "./Card";
import ConfirmCode from "./ConfirmCode";
import { EmailField, Form, PasswordField, useAnswer } from "./fields";
import styles from "./account.module.css";

export default function SignUpForm({ next, signInHref }: { next: string; signInHref: string }) {
  const [address, setAddress] = useState("");
  const { busy, problem, sent, run, reset } = useAnswer();
  if (sent) return <ConfirmCode email={address} next={next} signInHref={signInHref} onChangeEmail={reset} />;
  return (
    <Card title="Sign up">
      <Form
        button="Sign up"
        busy={busy}
        problem={problem}
        onSubmit={({ email, password }) => {
          setAddress(email.trim());
          run(() => signUp(email, password, next));
        }}
      >
        <EmailField value={address} />
        <PasswordField kind="new-password" hint={`At least ${MIN_PASSWORD} characters`} />
      </Form>
      <p className={styles.other}>
        Already have an account?{" "}
        <a className={styles.link} href={signInHref}>
          Sign in
        </a>
      </p>
    </Card>
  );
}
