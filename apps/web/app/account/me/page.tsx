import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { isLetIn } from "@/lib/auth/access";
import { hostOf, siteUrl } from "@/lib/auth/paths";
import { accountUser, currentUser, serverClient } from "@/lib/auth/server";
import { loadEmailSettings } from "@/lib/emails/settings";
import { report } from "@/lib/report";
import { loadAnswers } from "../../app/first/store";
import BackToFalcon from "../BackToFalcon";
import Card from "../Card";
import DeleteAccount from "../DeleteAccount";
import EmailChoices from "../EmailChoices";
import FirstAnswers from "../FirstAnswers";
import Unavailable from "../Unavailable";
import styles from "../account.module.css";

/** /account, from the app's rail. Also for accounts that are not let in: everybody can delete theirs. */
export default async function AccountPage() {
  const user = await accountUser();
  if (user === "unknown") return <Unavailable />;
  if (!user) redirect("/sign-in");
  const host = hostOf(headers());
  const letIn = isLetIn(user, process.env);
  const answers = letIn ? await loadAnswers(serverClient(), user.id).catch((e) => report("Account page, first answers", e)) : null;
  // Only who uses the app has something to be told.
  const emails = (await currentUser()) ? await loadEmailSettings(serverClient(), user.id).catch((e) => report("Account page, the email settings", e)) : null;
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
      <BackToFalcon />
      <form method="post" action="/auth/sign-out">
        <button type="submit" className={styles.second}>
          Sign out
        </button>
      </form>
      {letIn && <FirstAnswers answers={answers} />}
      {emails && <EmailChoices {...emails} />}
      <DeleteAccount userId={user.id} />
    </Card>
  );
}
