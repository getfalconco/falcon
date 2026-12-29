import Link from "next/link";
import { requireUser } from "@/lib/auth/server";
import { read } from "@/lib/falcon/db";
import { report } from "@/lib/report";
import { guarded } from "../data/read";
import { NO_FILTERS } from "../events/filters";
import { titleOf } from "../events/plain-words";
import { readEvents } from "../events/read";
import { companyPath, type EventGroup } from "../events/types";
import type { loadFollowed } from "../follow/my-follows";
import { companyName } from "../names";
import overview from "../overview.module.css";
import { fullDate, shortDate } from "../portfolio";
import Ways from "./Ways";
import styles from "./first.module.css";
import type { Answers } from "./ready";

const FEW = 6;

/** The newest strong events of all companies, for somebody who follows none. */
async function newest(): Promise<EventGroup[] | null> {
  await requireUser();
  return readEvents(guarded(requireUser, read), { ...NO_FILTERS, strengths: ["strong"] })
    .then(({ groups }) => groups.slice(0, FEW))
    .catch((e) => report("Portfolio, newest events", e));
}

type Props = { /** The followed companies. Null: the list is not there. */ list: ReturnType<typeof loadFollowed> | Promise<null>; /** Whether a workflow is on. */ waits: boolean; answers: Promise<Answers | null> };

/** What can be done first, on the Portfolio page before the first trade. It has to make sense to somebody who skipped every question. */
export default async function First({ list, waits, answers: asked }: Props) {
  const [followed, answers] = await Promise.all([list, asked]);
  const none = !followed?.companies.length;
  const events = none ? await newest() : null;
  const year = String(new Date().getUTCFullYear());
  return (
    <>
      {!waits && (
        <section className={`${overview.panel} ${overview.more}`} aria-label="What Falcon does">
          <h2>What Falcon does</h2>
          <p className={styles.about}>
            US companies tell the SEC, the US stock market authority, what happens to them: results, purchases by their own officers, buybacks, bad news. Falcon collects this under Events. A workflow says which of it counts and what to do then. Falcon does that with $100,000 of virtual money, and this page shows what comes of it.
          </p>
        </section>
      )}
      <Ways waits={waits} interest={answers?.interest ?? null} hold={answers?.hold ?? null} follows={followed ? !none : null} />
      {events && events.length > 0 && (
        <section className={`${overview.panel} ${overview.more}`} aria-label="Newest important events">
          <h2>Newest important events</h2>
          <ul className={styles.newest}>
            {events.map(({ key, day, events: filed }) => {
              const event = filed.find((e) => e.strength === "strong") ?? filed[0];
              return (
                <li key={key}>
                  <Link href={companyPath(event.ticker)} prefetch={false}>
                    <span>{day.startsWith(year) ? shortDate(day) : fullDate(day)}</span>
                    <b>{companyName(event.company, event.ticker)}</b>
                    <span>{titleOf(event)}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </>
  );
}
