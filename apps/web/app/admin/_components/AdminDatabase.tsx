"use client";

import { useMemo } from "react";
import { appTickerUrl } from "@/lib/workspace/ticker-link";
import { DatabaseView } from "../../app/_components/database/DatabaseView";
import type { DatabaseTable } from "../../app/_components/database/tables";
import { DatabaseHostContext, type DatabaseHost } from "../../app/_components/database/host";

const NO_PORTFOLIO: ReadonlySet<string> = new Set();

/**
 * One Database table in the admin, the same views the Workspace used to show.
 * A ticker click (News, its Process card, Attention, Short Interest) opens
 * that ticker page in the member app in a new tab (app.getfalcon.co/app?ticker=,
 * localhost under `next dev`); the admin has no portfolio to mark.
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
  return (
    <DatabaseHostContext.Provider value={host}>
      <DatabaseView table={table} />
    </DatabaseHostContext.Provider>
  );
}
