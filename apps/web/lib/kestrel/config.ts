/**
 * The panel's own constants: labels, schedules, cadences and thresholds.
 * The experiment's frozen values (start date, budget, model, prompts) come
 * from the database or the pre-registration file, never from here.
 */

import type { ArmId, Cadence, DeviationType, JobId, SourceId } from "./types";

export const TOTAL_DAYS = 182;

export const ARM_LABEL: Record<ArmId, string> = {
  sp500: "S&P 500",
  single_llm: "Single LLM",
  falcon: "Falcon workflow",
  momentum20: "20-day momentum",
};

/** Arms whose decisions call a model (the others are rules in code). */
export const MODEL_ARMS: readonly ArmId[] = ["single_llm", "falcon"];

export const JOB_LABEL: Record<JobId, string> = {
  weekly_decision: "Weekly decision",
  daily_nav: "Daily NAV",
};

/**
 * When each job is due, New York time: the weekly decision before the open
 * of each week's first session, the daily NAV after the close of every NYSE
 * session. A slot with no run record GRACE_MINUTES after it is a missed run.
 */
export const JOB_SCHEDULE: Record<JobId, { minutes: number; label: string }> = {
  weekly_decision: { minutes: 9 * 60, label: "First NYSE session of each week, 09:00 New York" },
  daily_nav: { minutes: 16 * 60 + 30, label: "Every NYSE session, 16:30 New York" },
};
export const GRACE_MINUTES = 90;

/** Failed, partial and missed runs this recent raise the Overview banner. */
export const BANNER_WINDOW_DAYS = 7;

export const BUDGET_THRESHOLDS = [0.5, 0.8, 1] as const;
/** The Overview turns red from this share of the budget. */
export const BUDGET_BANNER = 0.8;

export const DEVIATION_LABEL: Record<DeviationType, string> = {
  job_failure: "Job failure",
  data_outage: "Data outage",
  pause: "Pause",
  manual_action: "Manual action",
  other: "Other",
};
/** Types a note may take; "pause" is written only by pause and resume. */
export const NOTE_TYPES: readonly DeviationType[] = ["job_failure", "data_outage", "manual_action", "other"];

export const SOURCES: readonly { id: SourceId; label: string; cadence: Cadence }[] = [
  { id: "prices", label: "Prices", cadence: { kind: "session", label: "Daily bar per NYSE session, readable from 18:00 New York" } },
  { id: "filings", label: "Filings", cadence: { kind: "hours", label: "SEC EDGAR every 2 minutes, weekdays", okHours: 6, redHours: 24 } },
  { id: "news", label: "News", cadence: { kind: "hours", label: "Classified stories, continuous", okHours: 2, redHours: 8 } },
  { id: "options", label: "Options", cadence: { kind: "session", label: "Daily snapshot per NYSE session" } },
  { id: "insiders", label: "Insiders", cadence: { kind: "hours", label: "Form 4 filings, weekdays", okHours: 24, redHours: 72 } },
  { id: "short_interest", label: "Short interest", cadence: { kind: "days", label: "FINRA, twice a month", okDays: 16, redDays: 24 } },
];

export const DISPLAY_TZ = "Europe/Istanbul";
