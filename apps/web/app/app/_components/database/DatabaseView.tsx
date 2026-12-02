"use client";

import type { DatabaseTable } from "../Sidebar";
import { AttentionView } from "./AttentionView";
import { NewsTable } from "./NewsTable";
import { PowerPassengersView } from "./PowerPassengersView";
import { ShortInterestTable } from "./ShortInterestTable";
import { VesselsView } from "./VesselsView";

/** The table the Database workspace shows for a rail item (RAILS.database in Sidebar.tsx). */
export function DatabaseView({ table }: { table: DatabaseTable }) {
  switch (table) {
    case "news":
      return <NewsTable />;
    case "vessels":
      return <VesselsView />;
    case "attention":
      return <AttentionView />;
    case "short-interest":
      return <ShortInterestTable />;
    case "power-passengers":
      return <PowerPassengersView />;
  }
}

/** What the help chat is told the person is looking at. */
export function describeDatabaseTable(table: DatabaseTable): string {
  switch (table) {
    case "news":
      return "Database workspace, News table (company news collected from Finnhub)";
    case "vessels":
      return "Database workspace, Vessels map (live AIS ship positions from Open Waters AIS)";
    case "attention":
      return "Database workspace, Attention (daily English Wikipedia readers per company and topic as a multiple of its 90-day median)";
    case "short-interest":
      return "Database workspace, Short Interest table (FINRA consolidated short interest for the latest settlement date: shares short, change vs the prior cycle, % of SEC shares outstanding, days to cover)";
    case "power-passengers":
      return "Database workspace, Power and travel (hourly electricity demand for the Lower 48 and nine regions from the EIA Hourly Electric Grid Monitor, and daily TSA checkpoint travel numbers, each against the same days a year earlier, year to date and the 3-year average)";
  }
}
