import type { Metadata } from "next";
import { GeistSans } from "geist/font/sans";
import Link from "next/link";
import { requireOwner } from "@/lib/auth/server";
import { isConnected, read as readAny } from "@/lib/falcon/db";
import { report } from "@/lib/report";
import { shortVersion } from "@/lib/alerts";
import Frame from "../../Frame";
import Rail from "../../Rail";
import TopBar from "../../TopBar";
import app from "../../app.module.css";
import { shortId } from "../../feedback/message";
import { fullDate } from "../../portfolio";
import shared from "../../portfolio.module.css";
import data from "../data.module.css";
import { guarded } from "../read";
import styles from "./testers.module.css";
import { cameBack, readTesters, type Tester } from "./testers";

/** What the testers do and say, served at app.getfalcon.co/data/testers (middleware.ts). For the owner only, and read only. */
export const metadata: Metadata = {
  title: "Falcon",
  robots: { index: false, follow: false },
};

/** Asks who it is before every question, not only once for the page. */
const read = guarded(requireOwner, readAny);

/** All times are UTC. */
const time = (iso: string) => `${fullDate(iso.slice(0, 10))}, ${iso.slice(11, 16)}`;
const day = (d: string) => fullDate(d).replace(/, \d{4}$/, "");

function Person({ tester: { email, id, owner, days, lastAt, used, feedback } }: { tester: Tester }) {
  return (
    <li className={styles.person}>
      <div className={styles.who}>
        <h2>{email}</h2>
        {id && <span className={shared.fact}>{shortId(id)}</span>}
        {owner && <span className={shared.fact}>You, not counted above</span>}
      </div>
      {days.length === 0 ? (
        <p className={styles.quiet}>{id ? "Has an account and never came" : "Has no account yet"}</p>
      ) : (
        <dl className={styles.facts}>
          <div>
            <dt>Last visit</dt>
            <dd>{lastAt && time(lastAt.toISOString())}</dd>
          </div>
          <div>
            <dt>{days.length === 1 ? "1 day" : `${days.length} days`}</dt>
            <dd>{days.map(day).join(", ")}</dd>
          </div>
          <div>
            <dt>Used</dt>
            <dd>{used.join(", ")}</dd>
          </div>
        </dl>
      )}
      {feedback.length > 0 && (
        <ul className={styles.feedback} aria-label={`Feedback from ${email}`}>
          {feedback.map((f) => (
            <li key={f.id}>
              <p>{f.body}</p>
              <p className={styles.quiet}>
                {time(new Date(f.at).toISOString())}, on {f.page}, version {shortVersion(f.version)}
                {f.screenshot && (
                  <>
                    ,{" "}
                    <a className={data.source} href={`/data/testers/screenshot?id=${f.id}`} target="_blank" rel="noreferrer">
                      screenshot
                    </a>
                  </>
                )}
              </p>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

async function Content() {
  const testers = isConnected() ? await readTesters(read, process.env).catch((e) => report("Testers page", e)) : null;
  if (!testers)
    return (
      <div className={data.notice}>
        <h2>Could not read the database</h2>
        <p>Nothing was changed. Reload the page in a moment.</p>
      </div>
    );
  const count = testers.filter((t) => !t.owner).length;
  return (
    <section className={`${shared.positions} ${data.section}`} aria-label="Testers">
      <p className={styles.back}>
        <b>
          {cameBack(testers, new Date())} of {count}
        </b>{" "}
        {count === 1 ? "tester" : "testers"} came back on 3 different days in the last 7
      </p>
      <p className={styles.quiet}>Days and times are in UTC. Everything here is deleted after 90 days.</p>
      <ul className={styles.people}>
        {testers.map((t) => (
          <Person key={t.email} tester={t} />
        ))}
      </ul>
    </section>
  );
}

export default async function TestersPage() {
  await requireOwner();
  return (
    <Frame className={GeistSans.className}>
      <div className={app.app}>
        <Rail page="Data" />
        <TopBar />
        <main className={app.canvas}>
          <div className={shared.head}>
            <h1>Testers</h1>
            <Link href="/data" prefetch={false} className={shared.filter}>
              Data
            </Link>
          </div>
          <div className={shared.body}>
            <Content />
          </div>
        </main>
      </div>
    </Frame>
  );
}
