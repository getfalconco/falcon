"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import shared from "../portfolio.module.css";
import { SawError } from "../usage/Usage";
// Has to stay between these two. Next.js joins neighbouring CSS modules into one file, and the Portfolio page would then
// load the styles of this page too. It never joins a global stylesheet that only one page has.
import "@xyflow/react/base.css";
import Editor from "./Editor";
import List from "./List";
import { ViewLink } from "./View";
import { DataProvider, type DataState } from "./data";
import { keeperFor, loadAgain, type Keeper } from "./keeper";
import type { Loaded } from "./saving";
import { browserStorage } from "./store";
import styles from "./workflows.module.css";

/** When somebody comes back to a page that stayed open, it asks for what other devices have saved, and for newer data, at most this often. */
const LOOK_EVERY = 10_000;
const DATA_EVERY = 10 * 60_000;

/** `data`: what there is to count on, or null. `loaded`: the account's workflows, or null when they could not be read. */
export default function Workflows({ data, user, loaded }: { data: DataState | null; user: string; loaded: Loaded | null }) {
  const router = useRouter();
  const [keeper] = useState(() => keeperFor(user, loaded));
  useSyncExternalStore(keeper.subscribe, keeper.now, keeper.now);
  useEffect(() => keeper.take(loaded), [keeper, loaded]);

  useEffect(() => {
    keeper.start(browserStorage(), typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("falcon.workflows"));
    let [looked, asked] = [Date.now(), Date.now()];
    const look = async () => {
      if (document.visibilityState !== "visible") return;
      keeper.retry();
      if (Date.now() - looked < LOOK_EVERY) return;
      looked = Date.now();
      const again = await loadAgain();
      // Without an answer the page stays as it is: asking for it anew would leave it.
      if (!again) return;
      keeper.take(again);
      if (Date.now() - asked < DATA_EVERY) return;
      asked = Date.now();
      router.refresh();
    };
    const back = () => void look();
    const online = () => keeper.retry();
    const leave = () => keeper.leave();
    document.addEventListener("visibilitychange", back);
    window.addEventListener("focus", back);
    window.addEventListener("online", online);
    window.addEventListener("pagehide", leave);
    return () => {
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("focus", back);
      window.removeEventListener("online", online);
      window.removeEventListener("pagehide", leave);
      leave();
    };
  }, [keeper, router]);
  return (
    <DataProvider value={data}>
      {keeper.failed && <SawError />}
      <Page keeper={keeper} />
    </DataProvider>
  );
}

/** The list, or the workflow named in the address. */
function Page({ keeper }: { keeper: Keeper }) {
  const id = useSearchParams().get("id");
  if (id === null) return <List keeper={keeper} />;
  const view = keeper.of(id);
  if (view && "why" in view) return <Editor key={id} view={view} keeper={keeper} />;
  // It may be one that only this browser has so far.
  if (!view && !keeper.started) return null;
  return (
    <div className={styles.page}>
      <header className={shared.head}>
        <h1>Workflows</h1>
      </header>
      <div className={styles.empty}>
        <p>{view ? `This workflow cannot be opened: ${view.problem}.` : keeper.failed ? "Your workflows could not be loaded. Reload the page to try again." : "This workflow is not in your account."}</p>
        <ViewLink to={null} className={shared.filter}>
          All workflows
        </ViewLink>
      </div>
    </div>
  );
}
