/** The colors a bar segment or a card row can take. */
export type StatusType = "success" | "degraded" | "error" | "info" | "empty";

/** incident: red; report: amber; maintenance: blue. */
export type StatusEventType = "incident" | "report" | "maintenance";

/** A status report's impact on a component (overrides the request status label in the card). */
export type StatusReportImpact = "operational" | "degraded_performance" | "partial_outage" | "major_outage";

export type StatusBarSegment = { status: StatusType; height: number };

export type StatusBarCardItem = { status: StatusType; value: string; impact?: StatusReportImpact };

export type StatusBarEventItem = {
  id: string;
  name: string;
  type: StatusEventType;
  from?: Date | null;
  to?: Date | null;
  isAggregated?: boolean;
  status?: Exclude<StatusType, "empty">;
};

/** One day of a status bar. `day` is YYYY-MM-DD. */
export type StatusBarData = {
  day: string;
  bar: StatusBarSegment[];
  card: StatusBarCardItem[];
  events: StatusBarEventItem[];
};
