/** Loads one at a time: a call while another is running does nothing. A failed load never reaches `loaded`. */
export function refresher<T>(load: () => Promise<T>, on: { start: () => void; loaded: (result: T) => void; failed: () => void }) {
  let running = false;
  return async () => {
    if (running) return;
    running = true;
    on.start();
    try {
      on.loaded(await load());
    } catch {
      on.failed();
    } finally {
      running = false;
    }
  };
}
