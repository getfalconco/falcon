import type { StatusType } from "./status.types";

/** Segment and dot colors. --success, --warning and --info live in app/globals.css. */
export const statusColors: Record<StatusType, string> = {
  success: "var(--success)",
  degraded: "var(--warning)",
  error: "var(--error)",
  info: "var(--info)",
  empty: "var(--status-empty)",
};
