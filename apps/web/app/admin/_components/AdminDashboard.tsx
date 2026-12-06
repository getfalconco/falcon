"use client";

import { greeting } from "@/lib/workspace/greeting";
import { useLocalHour } from "@/lib/workspace/use-local-hour";
import { CardHeader } from "../../app/_components/shell/ui";

const SERIF = "var(--font-libre-baskerville), Georgia, serif";

/** "Morning, Admin": the Workspace Dashboard's greeting (DashboardGreeting), by the viewer's local hour. */
function AdminGreeting() {
  const hour = useLocalHour();
  return (
    <h1 className="pl-1.5 text-left text-fs-26 leading-fs-34 text-fore" style={{ fontFamily: SERIF }} aria-hidden={hour === null || undefined}>
      {hour !== null ? greeting(hour, "Admin") : " "}
    </h1>
  );
}

/** The admin Dashboard: the greeting, nothing else yet. */
export function AdminDashboard() {
  return (
    <div role="region" aria-label="Dashboard" className="relative flex min-h-0 flex-1 flex-col">
      <CardHeader title="Dashboard" hideTitle lead={<AdminGreeting />} />
    </div>
  );
}
