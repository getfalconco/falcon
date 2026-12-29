"use server";

import { revalidatePath } from "next/cache";
import { currentUser, serverClient } from "@/lib/auth/server";
import { emailsAreOn, isKind, isZone, type Kind } from "@/lib/emails/kinds";
import { saveEmailSettings } from "@/lib/emails/settings";
import { report } from "@/lib/report";
import type { Answer } from "./actions";

/** Keeps which emails the signed-in account wants, and in which time zone it is Saturday. */
export async function saveEmails(kinds: Kind[], zone: string): Promise<Answer> {
  if (!emailsAreOn(process.env) || !Array.isArray(kinds) || !kinds.every(isKind) || !isZone(zone)) return { problem: "notKept" };
  const user = await currentUser();
  if (user === "unknown") return { problem: "unavailable" };
  if (!user) return { goTo: "/sign-in" };
  try {
    await saveEmailSettings(serverClient(), [...new Set(kinds)], zone);
  } catch (e) {
    await report("Saving the email settings", e);
    return { problem: "notKept" };
  }
  // The frame around the app's pages knows which are off.
  revalidatePath("/", "layout");
  return { sent: true };
}
