/**
 * Whether something was saved since the browser last asked the server for its pages. It keeps a page for half a minute
 * (staleTimes in next.config.mjs), and one from before a save would show a wrong state (Going.tsx).
 */
let saved = false;
let saving = 0;
const heard = new Set<() => void>();
const tell = () => {
  for (const listener of heard) listener();
};

/** Runs what saves something. When it fails nothing was saved. */
export async function savedNow<T>(work: () => Promise<T>): Promise<T> {
  saving++;
  tell();
  try {
    const answer = await work();
    saved = true;
    return answer;
  } finally {
    saving--;
    tell();
  }
}

export const isSaving = () => saving > 0;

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
