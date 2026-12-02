"use client";

import type { DatabaseTable } from "../Sidebar";
import { NewsTable } from "./NewsTable";
import { VesselsView } from "./VesselsView";

/** The table the Database workspace shows for a rail item (RAILS.database in Sidebar.tsx). */
export function DatabaseView({ table }: { table: DatabaseTable }) {
  switch (table) {
    case "news":
      return <NewsTable />;
    case "vessels":
      return <VesselsView />;
  }
}

/** What the help chat is told the person is looking at. */
export function describeDatabaseTable(table: DatabaseTable): string {
  switch (table) {
    case "news":
      return "Database workspace, News table (company news collected from Finnhub)";
    case "vessels":
      return "Database workspace, Vessels map (live AIS ship positions from Open Waters AIS)";
  }
}
