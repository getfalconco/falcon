/**
 * The panel's only two actions, checked here and done by the source in one
 * transaction each: pause or resume (with its deviation entry) and add a
 * deviation note. The server actions (app/admin/(panel)/kestrel/actions.ts)
 * check the viewer first, then call these. Nothing else writes.
 */

import { NOTE_TYPES } from "./config";
import { currentStatus } from "./schedule";
import type { Viewer } from "./access";
import type { KestrelSource } from "./source";
import type { DeviationType, ExperimentStatus } from "./types";

export const MAX_TEXT = 2000;

export type ActionCode = "paused" | "resumed" | "noted" | "preview" | "reason" | "type" | "same" | "absent" | "failed";

export const ACTION_MESSAGE: Record<ActionCode, string> = {
  paused: "Paused. The deviation log has the entry.",
  resumed: "Resumed. The deviation log has the entry.",
  noted: "Note added to the deviation log.",
  preview: "Preview mode is read only.",
  reason: `A reason is required (at most ${MAX_TEXT} characters).`,
  type: "Choose a deviation type.",
  same: "The experiment is already in that state.",
  absent: "The Kestrel tables do not exist yet.",
  failed: "Could not save. Nothing was changed.",
};

const text = (v: FormDataEntryValue | null) => (typeof v === "string" ? v.trim() : "");

export async function setStatusCore(src: KestrelSource, viewer: Viewer, form: FormData): Promise<ActionCode> {
  if (text(form.get("preview")) === "1") return "preview";
  if (src.mode === "absent") return "absent";
  const status = text(form.get("status")) as ExperimentStatus;
  if (status !== "paused" && status !== "running") return "failed";
  const reason = text(form.get("reason"));
  if (!reason || reason.length > MAX_TEXT) return "reason";
  if (currentStatus(await src.statusEvents()).status === status) return "same";
  try {
    await src.setStatus({ status, reason, viewer });
  } catch (err) {
    console.error("[kestrel] set status", err instanceof Error ? err.message : String(err));
    return "failed";
  }
  return status === "paused" ? "paused" : "resumed";
}

export async function addNoteCore(src: KestrelSource, viewer: Viewer, form: FormData): Promise<ActionCode> {
  if (text(form.get("preview")) === "1") return "preview";
  if (src.mode === "absent") return "absent";
  const type = text(form.get("type")) as DeviationType;
  if (!NOTE_TYPES.includes(type)) return "type";
  const description = text(form.get("description"));
  if (!description || description.length > MAX_TEXT) return "reason";
  try {
    await src.addDeviation({ type, description, viewer });
  } catch (err) {
    console.error("[kestrel] add deviation", err instanceof Error ? err.message : String(err));
    return "failed";
  }
  return "noted";
}
