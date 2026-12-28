import type { Metadata } from "next";
import { GeistSans } from "geist/font/sans";
import { Suspense, type ReactNode } from "react";
import { requireUser } from "@/lib/auth/server";
import { isConnected, read as readAny } from "@/lib/falcon/db";
import Frame from "../Frame";
import Rail from "../Rail";
import TopBar from "../TopBar";
import app from "../app.module.css";
import data from "../data/data.module.css";
import { eventTypes, guarded } from "../data/read";
import shared from "../portfolio.module.css";
import EventList from "./EventList";
import FilterBar from "./FilterBar";
import NewEvents from "./NewEvents";
import Pages from "./Pages";
import { noneToday } from "./days";
import styles from "./events.module.css";
import { readFilters, strengthsOf, type EventFilters } from "./filters";
import { SCROLLER } from "./ids";
import { myHeldSymbols } from "./my-held";
import { readEvents, readMark } from "./read";
import { STRENGTHS } from "./types";

/** What companies filed with the SEC, newest first, served at app.getfalcon.co/events (middleware.ts). For everyone with an account. */
export const metadata: Metadata = {
  title: "Falcon",
  robots: { index: false, follow: false },
};

/** Asks who it is before every question, not only once for the page. */
const read = guarded(requireUser, readAny);

/** The code only, where there is one: a message can carry the database's address or the values that were asked for. */
const failed = (what: string) => (error: Error & { code?: string }) => {
  console.error(`events page, ${what}:`, error.code ?? error.message);
  return null;
};

function Page({ aside, children }: { aside?: ReactNode; children: ReactNode }) {
  return (
    <>
      <div className={shared.head}>
        <h1>Events</h1>
        {aside}
      </div>
      <div id={SCROLLER} className={shared.body}>
        {children}
        <p className={styles.caution}>Sorted by fixed rules, not by a person. Some are wrong. Always read the filing.</p>
      </div>
    </>
  );
}

function Nothing({ filters }: { filters: EventFilters }) {
  const off = STRENGTHS.filter((s) => !strengthsOf(filters).includes(s));
  return (
    <div className={data.empty} role="status">
      {filters.page > 1 ? <p>There are no more events</p> : <p>No events match these filters</p>}
      {filters.page === 1 && off.length > 0 && <p>Switched off now: {off.join(", ")}</p>}
    </div>
  );
}

/** The mark comes before the events: one that is written in between is counted as new, never lost. */
async function readList(filters: EventFilters) {
  const mark = await readMark(read);
  return { mark, ...(await readEvents(read, filters)) };
}

async function Content({ filters }: { filters: EventFilters }) {
  const [list, types, held] = isConnected() ? await Promise.all([readList(filters).catch(failed("events")), eventTypes(read).catch(failed("types")), myHeldSymbols(read).catch(failed("demo portfolio"))]) : [null, null, null];
  if (!list)
    return (
      <Page>
        <div className={data.notice} role="alert">
          <h2>Could not reach the database</h2>
          <p>
            Nothing was changed. <a href="">Try again</a> in a moment.
          </p>
        </div>
      </Page>
    );
  const { mark, groups, more } = list;
  const quiet = groups.length > 0 ? noneToday(filters, groups[0].day, new Date()) : null;
  return (
    <Page aside={mark && <NewEvents mark={mark} filters={filters} />}>
      <section className={`${shared.positions} ${data.section}`} aria-label="Events by day">
        <FilterBar filters={filters} types={types ?? []} />
        {quiet && <p className={styles.quiet}>{quiet}</p>}
        {groups.length > 0 ? <EventList groups={groups} held={held ?? []} /> : <Nothing filters={filters} />}
        <Pages filters={filters} more={more} />
      </section>
    </Page>
  );
}

export default async function EventsPage({ searchParams }: { searchParams: Parameters<typeof readFilters>[0] }) {
  await requireUser();
  return (
    <Frame className={GeistSans.className}>
      <div className={app.app}>
        <Rail page="Events" />
        <TopBar />
        <main className={app.canvas}>
          <Suspense
            fallback={
              <Page>
                <p className={styles.loading} role="status">
                  Loading events
                </p>
              </Page>
            }
          >
            <Content filters={readFilters(searchParams)} />
          </Suspense>
        </main>
      </div>
    </Frame>
  );
}
