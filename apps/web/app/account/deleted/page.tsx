import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { hostOf, siteUrl } from "@/lib/auth/paths";
import { accountUser } from "@/lib/auth/server";
import Card from "../Card";
import styles from "../account.module.css";

/** /account-deleted, after "Delete my account". Whoever still has one is not told so. */
export default async function DeletedPage() {
  const user = await accountUser();
  if (user && user !== "unknown") redirect("/");
  const host = hostOf(headers());
  return (
    <Card title="Your account is deleted">
      <p className={styles.text}>Your email address, workflows, portfolio, feedback and everything else in your account are gone from our database. You are signed out.</p>
      <p className={styles.text}>
        The text of feedback that you sent us stays in our private Discord channel, and backups may keep the rest for a while. The{" "}
        <a className={styles.link} href={siteUrl(host, "/privacy")}>
          privacy page
        </a>{" "}
        says more.
      </p>
      <a className={styles.submit} href={siteUrl(host, "/")}>
        Go to the home page
      </a>
    </Card>
  );
}
