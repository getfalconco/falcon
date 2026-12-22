"use server";

/**
 * The Kestrel panel's only server actions. Each checks the viewer first
 * (404 for anyone but an ADMIN_USER_IDS admin), then does one thing in one
 * transaction. No action edits trades, NAV, positions, prompts, model ids,
 * config or past runs.
 */

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { requireKestrelAdmin } from "../../../../lib/kestrel/access";
import { addNoteCore, setStatusCore } from "../../../../lib/kestrel/actions-core";
import { kestrelSource } from "../../../../lib/kestrel/source";
import { isAdminHost } from "../../../../lib/app-host";

function base(): string {
  const h = headers();
  return isAdminHost(h.get("x-forwarded-host") ?? h.get("host")) ? "/kestrel" : "/admin/kestrel";
}

const keepPreview = (form: FormData) => (form.get("preview") === "1" ? "&preview=1" : "");

/** Pause or resume the experiment; writes the deviation entry in the same transaction. */
export async function setExperimentStatus(form: FormData): Promise<void> {
  const viewer = await requireKestrelAdmin();
  const code = await setStatusCore(await kestrelSource(), viewer, form);
  redirect(`${base()}?done=${code}${keepPreview(form)}`);
}

/** Append a deviation note. */
export async function addDeviationNote(form: FormData): Promise<void> {
  const viewer = await requireKestrelAdmin();
  const code = await addNoteCore(await kestrelSource(), viewer, form);
  redirect(`${base()}/deviations?done=${code}${keepPreview(form)}`);
}
