/**
 * Whether something was saved since the browser last asked the server for its pages. It keeps a page for half a minute
 * (staleTimes in next.config.mjs), and one from before a save would show a wrong state (Going.tsx).
 */
let saved = false;
const heard = new Set<() => void>();

export function savedNow() {
  saved = true;
  for (const listener of heard) listener();
}

export function onSaved(listener: () => void): () => void {
  heard.add(listener);
  return () => void heard.delete(listener);
}

/** True once after a save: whoever asks gets the pages anew. */
export function takeSaved(): boolean {
  const was = saved;
  saved = false;
  return was;
}
