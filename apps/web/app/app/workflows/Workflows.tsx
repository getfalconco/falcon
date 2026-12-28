"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import shared from "../portfolio.module.css";
// Has to stay between these two. Next.js joins neighbouring CSS modules into one file, and the Portfolio page would then
// load the styles of this page too. It never joins a global stylesheet that only one page has.
import "@xyflow/react/base.css";
import Editor from "./Editor";
import List from "./List";
import { DataProvider, type DataState } from "./data";
import { browserStorage, keyOf, loadAll, type Entry, type Trouble } from "./store";
import styles from "./workflows.module.css";

/** A page that stays open asks for newer data when somebody comes back to it, at most this often. */
const LOOK_EVERY = 10 * 60_000;

/** `data`: what there is to count on, or null. */
export default function Workflows({ data }: { data: DataState | null }) {
  const router = useRouter();
  useEffect(() => {
    let looked = Date.now();
    const look = () => {
      if (document.visibilityState !== "visible" || Date.now() - looked < LOOK_EVERY) return;
      looked = Date.now();
      router.refresh();
    };
    document.addEventListener("visibilitychange", look);
    return () => document.removeEventListener("visibilitychange", look);
  }, [router]);
  return (
    <DataProvider value={data}>
      <Page />
    </DataProvider>
  );
}

/** The list, or the workflow named in the address. */
function Page() {
  const id = useSearchParams().get("id");
  const [loaded, setLoaded] = useState<{ id: string | null; entries: Entry[]; trouble: Trouble | null } | null>(null);

  // Read again with every change of page: the editor has saved something meanwhile.
  useEffect(() => {
    const read = () => setLoaded({ id, ...loadAll(browserStorage()) });
    read();
    if (id !== null) return;
    // Another tab may change them too.
    window.addEventListener("storage", read);
    return () => window.removeEventListener("storage", read);
  }, [id]);

  if (!loaded || loaded.id !== id) return null;
  if (id === null) return <List entries={loaded.entries} trouble={loaded.trouble} onChange={() => setLoaded({ id, ...loadAll(browserStorage()) })} />;
  const entry = loaded.entries.find((e) => e.key === keyOf(id));
  if (entry && "workflow" in entry) return <Editor key={id} start={entry.workflow} />;
  return (
    <div className={styles.page}>
      <header className={shared.head}>
        <h1>Workflows</h1>
      </header>
      <div className={styles.empty}>
        <p>{entry ? `This workflow cannot be opened: ${entry.problem}.` : "This workflow is not in this browser."}</p>
        <Link href="?" className={shared.filter}>
          All workflows
        </Link>
      </div>
    </div>
  );
}
