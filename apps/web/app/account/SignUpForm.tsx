"use client";

import { useRef, useState } from "react";
import { MIN_PASSWORD } from "@/lib/auth/messages";
import type { Ticks } from "@/lib/terms";
import { signUp } from "./actions";
import Card from "./Card";
import ConfirmCode from "./ConfirmCode";
import { EmailField, Form, PasswordField, TermsTicks, useAnswer } from "./fields";
import styles from "./account.module.css";

/** Only while sign-ups are by invitation (sign-up/page.tsx). */
export default function SignUpForm({ next, signInHref, waitlistHref, ...pages }: { next: string; signInHref: string; waitlistHref: string; termsHref: string; privacyHref: string }) {
  const [address, setAddress] = useState("");
  const ticked = useRef<Ticks | null>(null);
  const { busy, problem, sent, run, reset } = useAnswer();
  if (sent) return <ConfirmCode email={address} next={next} ticks={ticked.current} signInHref={signInHref} onChangeEmail={reset} />;
  return (
    <Card title="Sign up">
      <p className={styles.text}>
        A few invited people are testing Falcon now. Only an invited address can make an account. Not invited?{" "}
        <a className={styles.link} href={waitlistHref}>
          Go to the waitlist
        </a>
      </p>
      <Form
        button="Sign up"
        busy={busy}
        problem={problem}
        onSubmit={({ email, password, ticks }) => {
          setAddress(email.trim());
          ticked.current = ticks;
          run(() => signUp(email, password, next, ticks));
        }}
      >
        <EmailField value={address} />
        <PasswordField kind="new-password" hint={`At least ${MIN_PASSWORD} characters, with an uppercase letter, a lowercase letter and a number`} />
        <TermsTicks {...pages} />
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
