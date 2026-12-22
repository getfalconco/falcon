"use client";

import { AttentionView } from "./AttentionView";
import { NewsTable } from "./NewsTable";
import { ShortInterestTable } from "./ShortInterestTable";
import { VesselsView } from "./VesselsView";
import type { DatabaseTable } from "./tables";

/** One table's view; it needs a DatabaseHostContext above it (host.tsx). */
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
  }
}
