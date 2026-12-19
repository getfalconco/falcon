/**
 * The office's handler registry: one JobHandler per queue, used by both
 * runners (the interim web route and the engine worker CLI). Each queue's
 * handler lives in its own file in this folder; add yours with one import
 * and one line in OFFICE_HANDLERS below.
 */

import type { JobHandler } from "../queue.ts";
import type { Queue } from "../types.ts";
import { TWIN_HANDLER } from "./twin.ts";

export const OFFICE_HANDLERS: Partial<Record<Queue, JobHandler>> = {
  // research, quant, risk, macro, data: B2 (this folder)
  // twin: B3
  // morning, alert, thesis: B4
  twin: TWIN_HANDLER,
};

/** The registry, or a subset of its queues. */
export function officeHandlers(queues?: readonly Queue[]): Partial<Record<Queue, JobHandler>> {
  if (!queues?.length) return { ...OFFICE_HANDLERS };
  return Object.fromEntries(Object.entries(OFFICE_HANDLERS).filter(([q]) => queues.includes(q as Queue))) as Partial<Record<Queue, JobHandler>>;
}
