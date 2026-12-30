/** The Follow buttons in the browser, without their look: a click counts at once, and goes back when it was not saved. */
import type { Known, Problem } from "./known";

/** One company that was clicked. `saved`: what the account has. `at`: the server's time of that. */
export type Clicked = { on: boolean; saved: boolean; at: number; busy: boolean; problem: Problem | null };

/** Saves one. Throws a `NotSaved` when it was not. */
export type Save = (cik: string, follow: boolean) => Promise<{ at: number }>;
export class NotSaved extends Error {
  constructor(readonly problem: Problem) {
    super(problem);
  }
}

/** A click counts until a page comes that was read later than it was saved: then that one knows better, also what another device did. */
export const shownOf = (clicked: Clicked | undefined, known: Known, cik: string): { on: boolean; problem: Problem | null } =>
  clicked && (clicked.busy || clicked.at >= known.at) ? clicked : { on: known.ciks.includes(cik), problem: null };

export function followKeeper(save: Save) {
  const all = new Map<string, Clicked>();
  const heard = new Set<() => void>();
  const set = (cik: string, clicked: Clicked) => {
    all.set(cik, clicked);
    for (const listener of heard) listener();
  };
  return {
    of: (cik: string) => all.get(cik),
    listen(listener: () => void) {
      heard.add(listener);
      return () => void heard.delete(listener);
    },
    /** Whether a company was followed since `known` that it does not have. */
    isBehind: (known: Known) => [...all].some(([cik, c]) => c.on && !c.busy && c.at > known.at && !known.ciks.includes(cik)),
    /** One request after the other for each company, so that the last click is the one that stays. */
    async click(cik: string, known: Known) {
      const before = all.get(cik);
      const { on } = shownOf(before, known, cik);
      if (before?.busy) return set(cik, { ...before, on: !on });
      set(cik, { on: !on, saved: on, at: known.at, busy: true, problem: null });
      for (;;) {
        const now = all.get(cik)!;
        if (now.on === now.saved) return set(cik, { ...now, busy: false });
        try {
          const { at } = await save(cik, now.on);
          set(cik, { ...all.get(cik)!, saved: now.on, at });
        } catch (e) {
          return set(cik, { ...all.get(cik)!, on: now.saved, busy: false, problem: e instanceof NotSaved ? e.problem : "failed" });
        }
      }
    },
  };
}
