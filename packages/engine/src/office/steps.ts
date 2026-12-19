/**
 * The steps a member-started job's card lists before it runs (office_run,
 * apps/web/lib/desk/tools/office.ts). Each is a step the queue's handler
 * really runs: the handler marks them by key as it goes (queue.ts markStep),
 * or replaces the list with its own on its first step. The card shows only
 * what is stored on the job, so a step nothing marks stays pending: never
 * shown as done. Pure.
 */

import { plannedSteps } from "./queue.ts";
import type { JobStep } from "./types.ts";

/** The queues a member can start from the chat. */
export const MEMBER_QUEUES = ["research", "quant", "risk", "macro"] as const;
export type MemberQueue = (typeof MEMBER_QUEUES)[number];

/** Step keys per queue, in order: the same as the handlers' own cards (handlers/research.ts researchCard, quant.ts, risk.ts, macro.ts). */
export const MEMBER_STEP_KEYS: Record<MemberQueue, readonly string[]> = {
  research: ["collect", "write", "check", "quant"],
  quant: ["test", "write", "check"],
  risk: ["collect", "write", "check"],
  macro: ["collect", "write", "check"],
};

/** The card's plain lines for a member-started job, all pending; worded as the handlers word them. Pure. */
export function memberJobSteps(queue: MemberQueue, ticker: string | null): JobStep[] {
  const t = ticker?.trim().toUpperCase() || "the stock";
  const lines: Record<MemberQueue, { key: string; label: string }[]> = {
    research: [
      { key: "collect", label: `Collecting ${t}'s prices, news and filings` },
      { key: "write", label: `Writing the analyst note on ${t}` },
      { key: "check", label: "Checking the note's figures, sources and wording" },
      { key: "quant", label: "Queuing a test against similar past events" },
    ],
    quant: [
      { key: "test", label: `Testing ${t} against similar past events` },
      { key: "write", label: "Writing the test report" },
      { key: "check", label: "Checking the report's figures and wording" },
    ],
    risk: [
      { key: "collect", label: "Reading your holdings and what your funds hold" },
      { key: "write", label: "Writing your risk brief" },
      { key: "check", label: "Checking the brief's figures and wording" },
    ],
    macro: [
      { key: "collect", label: "Reading rates, inflation and the market tape" },
      { key: "write", label: "Writing the market view" },
      { key: "check", label: "Checking the view's figures and wording" },
    ],
  };
  return plannedSteps(lines[queue]);
}

/** About how long a member-started job takes, in minutes (what Falcon tells the member). */
export const MEMBER_JOB_MINUTES: Record<MemberQueue, number> = { research: 2, quant: 1, risk: 1, macro: 1 };
