/**
 * The office's handler registry: one JobHandler per queue, used by both
 * runners (the interim web route and the engine worker CLI). Each queue's
 * handler lives in its own file in this folder; add yours with one import
 * and one line in OFFICE_HANDLERS below.
 */

import type { JobHandler } from "../queue.ts";
import type { Queue } from "../types.ts";
import { dataHandler } from "./data.ts";
import { macroHandler } from "./macro.ts";
import { quantHandler } from "./quant.ts";
import { researchHandler } from "./research.ts";
import { riskHandler } from "./risk.ts";
import { twinHandler } from "./twin.ts";
import { officeCompliance } from "./compliance.ts";
import { officeDeps } from "./deps.ts";
import { renderDuoTemplate } from "../duo-config.ts";
import { alertHandler } from "./alert.ts";
import { morningHandler } from "./morning.ts";
import { thesisHandler } from "./thesis.ts";

export const OFFICE_HANDLERS: Partial<Record<Queue, JobHandler>> = {
  // B2: data, research, quant, macro, risk (this folder)
  data: dataHandler,
  research: researchHandler,
  quant: quantHandler,
  macro: macroHandler,
  risk: riskHandler,
  // twin: B3
  // morning, alert, thesis: B4 (code compliance only: compliance.ts officeCodeCompliance says why)
  morning: morningHandler,
  alert: alertHandler,
  thesis: thesisHandler,
  // The Twin's trade documents get the same code + Sonnet review as research (the Twin itself decides on Sonnet),
  // with Falcon Duo's settings for its compliance agent (model, effort, output ceiling, role, extra instructions).
  // With the settings' compliance on "code", twinHandler uses the code checks alone and never calls this.
  twin: twinHandler({
    compliance: (c) => {
      const a = c.config.agents.compliance;
      return officeCompliance({
        db: c.db,
        model: officeDeps().model,
        layer: "user",
        trigger: c.trigger,
        jobId: c.jobId,
        userId: c.userId,
        question: null,
        signal: c.signal,
        agent: { model: a.model, effort: a.effort, maxTokens: a.maxTokens },
        role: renderDuoTemplate(a.system, { duo: c.config.copy.displayName }),
        extraInstructions: a.extraInstructions,
      });
    },
  }),
};

/** The registry, or a subset of its queues. */
export function officeHandlers(queues?: readonly Queue[]): Partial<Record<Queue, JobHandler>> {
  if (!queues?.length) return { ...OFFICE_HANDLERS };
  return Object.fromEntries(Object.entries(OFFICE_HANDLERS).filter(([q]) => queues.includes(q as Queue))) as Partial<Record<Queue, JobHandler>>;
}

export { officeDeps, resetOfficeDeps, setOfficeDeps, type GraphEdge, type OfficeDeps } from "./deps.ts";
export { anthropicOfficeModel, mockOfficeModel, type OfficeModel } from "./model.ts";
export { researchCard } from "./research.ts";
export { quantCard } from "./quant.ts";
export { riskCard } from "./risk.ts";
export { macroCard } from "./macro.ts";
export { dataCard } from "./data.ts";
