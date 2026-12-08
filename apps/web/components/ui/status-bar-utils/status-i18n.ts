import type { StatusReportImpact, StatusType } from "./status.types";

const TZ = "America/New_York";

/** YYYY-MM-DD dates are calendar days: format them in UTC so they never slip a day. */
const formatDateShort = (d: Date) => d.toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });

const dayTime = (d: Date) => d.toLocaleString("en-US", { timeZone: TZ, month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
const time = (d: Date) => d.toLocaleTimeString("en-US", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false });
const sameDay = (a: Date, b: Date) => a.toLocaleDateString("en-CA", { timeZone: TZ }) === b.toLocaleDateString("en-CA", { timeZone: TZ });

/** "Dec 8, 10:00 to 10:30 ET", "Since Dec 8, 10:00 ET". */
function formatDateRange(from: Date, to?: Date): string {
  if (!to) return `Since ${dayTime(from)} ET`;
  if (from.getTime() === to.getTime()) return `${dayTime(from)} ET`;
  return sameDay(from, to) ? `${dayTime(from)} to ${time(to)} ET` : `${dayTime(from)} to ${dayTime(to)} ET`;
}

const labels = {
  ariaStatusTracker: "Daily status, last 30 days",
  ariaDayStatus: (n: number) => `Day ${n}`,
  clickAgainToUnpin: "Click again to unpin",
  ongoing: "ongoing",
  durationAcross: (d: string) => `across ${d}`,
  formatDateShort,
  formatDateRange,
  requestStatus: { success: "Healthy", degraded: "Late", error: "Down", info: "Info", empty: "No data" } satisfies Record<StatusType, string>,
  componentImpact: {
    operational: "Operational",
    degraded_performance: "Degraded",
    partial_outage: "Partial outage",
    major_outage: "Major outage",
  } satisfies Record<StatusReportImpact, string>,
};

/** English labels and formatters for the status bar (one place to translate). */
export function useStatusBlocksLabels() {
  return labels;
}
