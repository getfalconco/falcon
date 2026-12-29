/** The top bar's search in the browser, without its look: when it asks, and which answer counts. */
import type { Known } from "../follow/known";

export type Found = { cik: string; ticker: string; name: string; sector: string | null };

const LONGEST = 80;

/** What somebody typed, as it may be asked. Postgres takes no zero character in a text. */
export const tidy = (text: string) => text.replaceAll("\0", "").trim().slice(0, LONGEST).trim();

/** `known`: which companies are followed, null when nobody can say. */
export type Answer = { text: string; companies: Found[]; known: Known | null } | { text: string; companies: null; known: null };

/**
 * Asks for the newest text once nobody has typed for a moment. Only the answer to the newest text is ever told; null
 * companies mean that there was none. `now` asks without the wait.
 */
export function asker(told: (answer: Answer) => void, get: (url: string, init: { signal: AbortSignal }) => Promise<Response> = (url, init) => fetch(url, init), wait = 200) {
  let newest = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stop: AbortController | undefined;
  return (text: string, now = false) => {
    const mine = ++newest;
    clearTimeout(timer);
    stop?.abort();
    const q = tidy(text);
    if (!q) return;
    const ask = async () => {
      stop = new AbortController();
      const answer = await get(`/search?${new URLSearchParams({ q })}`, { signal: stop.signal })
        .then(async (res) => {
          if (!res.ok) throw new Error(String(res.status));
          const { companies, known = null } = (await res.json()) as { companies: Found[]; known?: Known | null };
          if (!Array.isArray(companies)) throw new Error("no list");
          return { companies, known };
        })
        .catch(() => ({ companies: null, known: null }));
      if (mine === newest) told({ text: q, ...answer });
    };
    if (now) void ask();
    else timer = setTimeout(ask, wait);
  };
}

type Key = Pick<KeyboardEvent, "key" | "ctrlKey" | "altKey" | "metaKey" | "defaultPrevented" | "isComposing">;
/** Whether a "/" means the search. `place`: what has the focus. Shift is no reason against it: some keyboards need it for a "/". */
export function isSlash(e: Key, place: { closest: (selector: string) => unknown } | null, dialogOpen: boolean): boolean {
  if (e.key !== "/" || e.ctrlKey || e.altKey || e.metaKey || e.defaultPrevented || e.isComposing || dialogOpen) return false;
  return !place?.closest('input, textarea, select, dialog, [role="menu"], [contenteditable]:not([contenteditable="false"])');
}
