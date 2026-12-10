"use client";

import { useEffect, useMemo, useState } from "react";
import { appTickerUrl } from "@/lib/workspace/ticker-link";
import { NewsProcessCard, type ProcessTarget } from "../../app/_components/database/NewsProcessCard";
import { DatabaseView } from "../../app/_components/database/DatabaseView";
import type { DatabaseTable } from "../../app/_components/database/tables";
import { DatabaseHostContext, type DatabaseHost } from "../../app/_components/database/host";

const NO_PORTFOLIO: ReadonlySet<string> = new Set();

/**
 * One Database table in the admin, the same views the Workspace used to show.
 * A ticker click (News, its Process card, Attention, Short Interest) opens
 * that ticker page in the member app in a new tab (app.getfalcon.co/app?ticker=,
 * localhost under `next dev`); the admin has no portfolio to mark.
 *
 * News opens a stored analysis from a link: /news?story=news:123 (or
 * filing:456), the Today brief's "Analysis" links. Read only; it never
 * starts a run.
 */
export function AdminDatabase({ table }: { table: DatabaseTable }) {
  const host: DatabaseHost = useMemo(
    () => ({
      storageScope: "admin",
      openTicker: (ticker) => {
        window.open(appTickerUrl(ticker, window.location.origin), "_blank", "noopener,noreferrer");
      },
      portfolioSet: NO_PORTFOLIO,
    }),
    [],
  );
  const [story, setStory] = useState<ProcessTarget | null>(null);
  useEffect(() => {
    if (table !== "news") return;
    const m = /^(news|filing):(\d+)$/.exec(new URLSearchParams(window.location.search).get("story") ?? "");
    if (m) setStory({ kind: m[1] as ProcessTarget["kind"], id: Number(m[2]), headline: "" });
  }, [table]);
  return (
    <DatabaseHostContext.Provider value={host}>
      <DatabaseView table={table} />
      {story ? <NewsProcessCard target={story} start={false} onClose={() => setStory(null)} onStatus={() => {}} openTicker={host.openTicker} /> : null}
    </DatabaseHostContext.Provider>
  );
}
