import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { signupsOf } from "@/lib/auth/access";
import { hostOf, safeNext, signInPath, siteUrl, waitlistUrl } from "@/lib/auth/paths";
import { accountUser } from "@/lib/auth/server";
import Card from "../Card";
import SignUpForm from "../SignUpForm";
import styles from "../account.module.css";

export default async function SignUpPage({ searchParams }: { searchParams: { next?: string } }) {
  const next = safeNext(searchParams.next);
  const user = await accountUser();
  if (user && user !== "unknown") redirect(next);
  // Only what is shown: the actions refuse for themselves.
  if (signupsOf(process.env) === "closed") return <Closed signInHref={signInPath(next)} />;
  const host = hostOf(headers());
  return <SignUpForm next={next} signInHref={signInPath(next)} waitlistHref={waitlistUrl(host)} termsHref={siteUrl(host, "/terms")} privacyHref={siteUrl(host, "/privacy")} />;
}

function Closed({ signInHref }: { signInHref: string }) {
  return (
    <Card title="Falcon is not open yet">
      <p className={styles.text}>A few people are testing it now, so you cannot create an account yet.</p>
      <a className={styles.submit} href={waitlistUrl(hostOf(headers()))}>
        Go to the waitlist
      </a>
      <p className={styles.other}>
        Already have an account?{" "}
        <a className={styles.link} href={signInHref}>
          Sign in
        </a>
      </p>
    </Card>
  );
}
