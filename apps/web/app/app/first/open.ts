/** Opens the first questions from any place of the app: Welcome.tsx listens. */

/** Where they begin: at the start, at the companies, or at the workflow for the answers that were given before. */
export type Start = "begin" | "companies" | "ready";

let heard: ((start: Start) => void) | null = null;

export const openQuestions = (start: Start) => heard?.(start);
export function onOpen(listener: (start: Start) => void): () => void {
  heard = listener;
  return () => void (heard === listener && (heard = null));
}

/** What the account page puts behind the app's address to open them (app/account/FirstAnswers.tsx). */
export const ASKED = "questions";
