import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { hostOf, siteUrl } from "@/lib/auth/paths";
import { accountUser } from "@/lib/auth/server";
import Card from "../Card";
import DeleteAccount from "../DeleteAccount";
import Unavailable from "../Unavailable";
import styles from "../account.module.css";

/** /account, from the app's rail. Also for accounts that are not let in: everybody can delete theirs. */
export default async function AccountPage() {
  const user = await accountUser();
  if (user === "unknown") return <Unavailable />;
  if (!user) redirect("/sign-in");
  const host = hostOf(headers());
  return (
    <Card title="Your account">
      <p className={styles.text}>
        You are signed in as <strong>{user.email}</strong>.
      </p>
      <p className={styles.text}>
        Read the{" "}
        <a className={styles.link} href={siteUrl(host, "/terms")}>
          terms
        </a>{" "}
        and the{" "}
        <a className={styles.link} href={siteUrl(host, "/privacy")}>
          privacy page
        </a>
        .
      </p>
      <a className={styles.submit} href="/">
        Back to Falcon
      </a>
      <form method="post" action="/auth/sign-out">
        <button type="submit" className={styles.second}>
          Sign out
        </button>
      </form>
      <DeleteAccount userId={user.id} />
    </Card>
  );
}
