import { headers } from "next/headers";
import { hostOf, waitlistUrl } from "@/lib/auth/paths";
import Card from "./Card";
import styles from "./account.module.css";

/** For someone who is signed in and not let in (lib/auth/access.ts): why there is nothing to see, and the way out. */
export default function NotOpen({ email }: { email: string | null }) {
  return (
    <Card title="Falcon is not open yet">
      <p className={styles.text}>
        {email ? (
          <>
            You are signed in as <strong>{email}</strong>, but this account is not part of the test.
          </>
        ) : (
          "Your account is not part of the test."
        )}
      </p>
      {/* A plain form, like the one in the app's rail: signing out loads a new page. */}
      <form method="post" action="/auth/sign-out">
        <button type="submit" className={styles.submit}>
          Sign out
        </button>
      </form>
      <p className={styles.other}>
        <a className={styles.link} href={waitlistUrl(hostOf(headers()))}>
          Go to the waitlist
        </a>{" "}
        or{" "}
        <a className={styles.link} href="/account">
          delete your account
        </a>
      </p>
    </Card>
  );
}
