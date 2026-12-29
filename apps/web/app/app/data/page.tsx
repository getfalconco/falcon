import type { Metadata } from "next";
import { GeistSans } from "geist/font/sans";
import Link from "next/link";
import type { ReactNode } from "react";
import { requireOwner } from "@/lib/auth/server";
import { isConnected, read as readAny } from "@/lib/falcon/db";
import { report } from "@/lib/report";
import Frame from "../Frame";
import Rail from "../Rail";
import TopBar from "../TopBar";
import app from "../app.module.css";
import shared from "../portfolio.module.css";
import FilterBar from "./FilterBar";
import Rows, { Pages } from "./Rows";
import Sources from "./Sources";
import styles from "./data.module.css";
import { readFilters } from "./filters";
import { browse, eventTypes, firstWithData, guarded, readChain, readHealth } from "./read";

/** The state of Falcon's own data, served at app.getfalcon.co/data (middleware.ts). For the owner only, and read only. */
export const metadata: Metadata = {
  title: "Falcon",
  robots: { index: false, follow: false },
};

/** Asks who it is before every question, not only once for the page. */
const read = guarded(requireOwner, readAny);

const failed = (what: string) => (error: unknown) => report(`Data page, ${what}`, error);

function Notice({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className={styles.notice}>
      <h2>{title}</h2>
      <p>{children}</p>
    </div>
  );
}

type Params = Parameters<typeof readFilters>[0];

async function Content({ searchParams }: { searchParams: Params }) {
  if (!isConnected())
    return (
      <Notice title="Not connected to the database">
        Set <code>FALCON_READER_DATABASE_URL</code> on the server to see the data here.
      </Notice>
    );
  const health = await readHealth(read, new Date()).catch(failed("health"));
  if (!health) return <Notice title="Could not read the database">Nothing was changed. Reload the page in a moment.</Notice>;

  const filters = readFilters(searchParams, firstWithData(health));
  const there = health.tables.has(filters.table);
  const [rows, types, chain] = await Promise.all([
    there ? browse(read, filters).catch(failed(filters.table)) : null,
    there && filters.table === "events" ? eventTypes(read).catch(failed("types")) : null,
    there && filters.table === "locks" ? readChain(read).catch(failed("chain")) : null,
  ]);
  return (
    <>
      <Sources health={health} />
      <section className={`${shared.positions} ${styles.section}`} aria-label="Browse">
        <FilterBar filters={filters} types={types ?? []} chain={chain} chainFailed={there && filters.table === "locks" && !chain} />
        <Rows rows={rows} missing={!there} filtered={Boolean(filters.q || filters.from || filters.to || filters.type)} />
        {rows && <Pages filters={filters} shown={rows.rows.length} more={rows.more} />}
      </section>
    </>
  );
}

export default async function DataPage({ searchParams }: { searchParams: Params }) {
  await requireOwner();
  return (
    <Frame className={GeistSans.className}>
      <div className={app.app}>
        <Rail page="Data" />
        <TopBar />
        <main className={app.canvas}>
          <div className={shared.head}>
            <h1>Data</h1>
            <Link href="/data/testers" prefetch={false} className={shared.filter}>
              Testers
            </Link>
          </div>
          <div className={shared.body}>
            <Content searchParams={searchParams} />
          </div>
        </main>
      </div>
    </Frame>
  );
}
