import type { Metadata } from "next";
import { Suspense, type ReactNode } from "react";
import { requireUser } from "@/lib/auth/server";
import { isConnected, read as readAny } from "@/lib/falcon/db";
import { report } from "@/lib/report";
import app from "../app.module.css";
import data from "../data/data.module.css";
import { eventTypes, guarded } from "../data/read";
import { KeepUp } from "../follow/Follow";
import type { Known } from "../follow/known";
import { myFollows } from "../follow/my-follows";
import shared from "../portfolio.module.css";
import { SawError } from "../usage/Usage";
import EventList from "./EventList";
import FilterBar from "./FilterBar";
import NewEvents from "./NewEvents";
import Pages from "./Pages";
import { noneToday } from "./days";
import styles from "./events.module.css";
import { readFilters, strengthsOf, type EventFilters } from "./filters";
import { SCROLLER } from "./ids";
import { myCompanies, type Mine } from "./mine";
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

const failed = (what: string) => (error: unknown) => report(`Events page, ${what}`, error);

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

function Nothing({ filters, mine, known }: { filters: EventFilters; mine: Mine | null; known: Known | null }) {
  if (mine?.ciks.length === 0 && !mine.missing.follows && !mine.missing.held)
    return (
      <div className={data.empty} role="status">
        <p>{known ? "You follow no company, and your workflows hold none now" : "Your workflows hold no company now"}</p>
        {known && <p>Press Follow on a company&apos;s page, in the search at the top or on an event.</p>}
      </div>
    );
  const off = STRENGTHS.filter((s) => !strengthsOf(filters).includes(s));
  return (
    <div className={data.empty} role="status">
      {filters.page > 1 ? <p>There are no more events</p> : <p>No events match these filters</p>}
      {filters.page === 1 && off.length > 0 && <p>Switched off now: {off.join(", ")}</p>}
    </div>
  );
}

/** What "Mine" lacks because it could not be found out. */
function missingIn({ missing }: Mine): string | null {
  if (missing.follows) return `Falcon could not read which companies you follow${missing.held ? " or what your workflows hold" : ", so only those that your workflows hold are here"}. Reload the page in a moment.`;
  return missing.held ? "Falcon could not count in time what your workflows hold, so only companies that you follow are here. Reload the page in a moment." : null;
}

/** The mark comes before the events: one that is written in between is counted as new, never lost. */
async function readList(filters: EventFilters, mine: Promise<Mine> | null) {
  const [mark, mined] = await Promise.all([readMark(read), mine]);
  return { mark, mine: mined, ...(await readEvents(read, filters, mined?.ciks)) };
}

/** What the workflows hold is counted anew, and on a server that has just started that takes some seconds. */
const LONGEST = 7_000;

async function load(filters: EventFilters) {
  const follows = myFollows();
  const [list, held, known] = await Promise.all([
    readList(filters, filters.mine ? myCompanies(follows, LONGEST) : null).catch(failed("events")),
    myHeldSymbols(read).catch(failed("demo portfolio")),
    follows.catch(failed("followed companies")),
  ]);
  return list && { ...list, held: held ?? [], known };
}
type Loaded = Awaited<ReturnType<typeof load>>;

const Unreachable = () => (
  <>
    <SawError />
    <div className={data.notice} role="alert">
      <h2>Could not reach the database</h2>
      <p>
        Nothing was changed. <a href="">Try again</a> in a moment.
      </p>
    </div>
  </>
);

/** Everything below the filters. */
function List({ loaded, filters }: { loaded: Loaded; filters: EventFilters }) {
  if (!loaded) return <Unreachable />;
  const { groups, more, mine, held, known } = loaded;
  const quiet = (mine && missingIn(mine)) ?? (groups.length > 0 ? noneToday(filters, groups[0].day, new Date()) : null);
  return (
    <>
      {mine && known && <KeepUp known={known} />}
      {quiet && <p className={styles.quiet}>{quiet}</p>}
      {groups.length > 0 ? <EventList groups={groups} held={held} known={known} /> : <Nothing filters={filters} mine={mine} known={known} />}
      <Pages filters={filters} more={more} />
    </>
  );
}
const Newer = ({ loaded, filters }: { loaded: Loaded; filters: EventFilters }) => loaded?.mark && <NewEvents mark={loaded.mark} filters={filters} />;

/** `Part` as soon as it is loaded. */
async function Later({ Part, loading, filters }: { Part: typeof List | typeof Newer; loading: Promise<Loaded>; filters: EventFilters }) {
  return <Part loaded={await loading} filters={filters} />;
}

/** After so many ms the page comes without its list, which follows. Before that it comes in one piece. */
const PATIENCE = 800;

async function Content({ filters }: { filters: EventFilters }) {
  const connected = isConnected();
  const loading = connected ? load(filters) : Promise.resolve(null);
  const [soon, types] = await Promise.all([
    filters.mine ? Promise.race([loading, new Promise<"later">((done) => setTimeout(done, PATIENCE, "later"))]) : loading,
    connected ? eventTypes(read).catch(failed("types")) : null,
  ]);
  if (!soon)
    return (
      <Page>
        <Unreachable />
      </Page>
    );
  return (
    <Page aside={soon === "later" ? <Suspense fallback={null}><Later Part={Newer} loading={loading} filters={filters} /></Suspense> : <Newer loaded={soon} filters={filters} />}>
      <section className={`${shared.positions} ${data.section}`} aria-label="Events by day">
        <FilterBar filters={filters} types={types ?? []} />
        {soon === "later" ? (
          <Suspense
            fallback={
              <p className={styles.quiet} role="status">
                Counting what your workflows hold now. This takes a few seconds.
              </p>
            }
          >
            <Later Part={List} loading={loading} filters={filters} />
          </Suspense>
        ) : (
          <List loaded={soon} filters={filters} />
        )}
      </section>
    </Page>
  );
}

export default async function EventsPage({ searchParams }: { searchParams: Parameters<typeof readFilters>[0] }) {
  await requireUser();
  return (
    <main className={app.canvas}>
      <Content filters={readFilters(searchParams)} />
    </main>
  );
}
