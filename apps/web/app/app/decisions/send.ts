"use client";

import { savedNow } from "../saved-now";

/** A count of all trades comes before some of the answers. */
const LONGEST = 20_000;
const FAILED = "It could not be saved. Try again in a moment.";
const OUT = "You are signed out, so it was not saved. Copy your text, then reload the page to sign in again.";

class NotKept extends Error {}
export type Sent = { problem: string } | { opens?: string | null };

/** Sends one thing to keep. The words of the problem come from the server where it has some. Afterwards every page is asked for anew (saved-now.ts). */
export async function send(body: Record<string, unknown>): Promise<Sent> {
  try {
    return await savedNow(async () => {
      const response = await fetch("/decisions/save", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(LONGEST) });
      const answer = (await response.json().catch(() => ({}))) as { problem?: string; opens?: string | null };
      if (!response.ok) throw new NotKept(response.status === 401 ? OUT : response.status === 409 ? (answer.problem ?? FAILED) : FAILED);
      return answer;
    });
  } catch (e) {
    return { problem: e instanceof NotKept ? e.message : FAILED };
  }
}
