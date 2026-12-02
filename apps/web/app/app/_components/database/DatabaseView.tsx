"use client";

import { useState } from "react";
import type { DatabaseTable } from "../Sidebar";
import { ChokepointsView } from "./ChokepointsView";
import { NewsTable } from "./NewsTable";
import { VesselsView } from "./VesselsView";

/** The table the Database workspace shows for a rail item (RAILS.database in Sidebar.tsx). */
export function DatabaseView({ table, onTable }: { table: DatabaseTable; onTable?: (next: DatabaseTable) => void }) {
  // The chokepoint picked on the Vessels map, scrolled to on the Chokepoints view.
  const [focus, setFocus] = useState<string | null>(null);
  switch (table) {
    case "news":
      return <NewsTable />;
    case "vessels":
      return (
        <VesselsView
          onChokepoint={
            onTable
              ? (id) => {
                  setFocus(id);
                  onTable("chokepoints");
                }
              : undefined
          }
        />
      );
    case "chokepoints":
      return <ChokepointsView focus={focus} onFocused={() => setFocus(null)} />;
  }
}

/** What the help chat is told the person is looking at. */
export function describeDatabaseTable(table: DatabaseTable): string {
  switch (table) {
    case "news":
      return "Database workspace, News table (company news collected from Finnhub)";
    case "vessels":
      return "Database workspace, Vessels map (live AIS ship positions from Open Waters AIS)";
    case "chokepoints":
      return "Database workspace, Chokepoints (daily transit calls through 28 maritime chokepoints from IMF PortWatch)";
  }
}
