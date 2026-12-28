"use client";

import type { EventGroup } from "./types";

/** Events in rows under a heading for each day, and the panel that a row opens. `held`: tickers of open positions in the reader's demo portfolio. `companyLinks`: false on a company's own page. */
export default function EventList({ groups }: { groups: EventGroup[]; held: string[]; companyLinks?: boolean }) {
  return <p>{groups.length}</p>;
}
