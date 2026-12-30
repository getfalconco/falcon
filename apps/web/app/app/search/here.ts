/** What the browser has for the search, so that a key asks nobody: all companies, and which of them are followed. Kept until the page is loaded anew. */
import type { Known } from "../follow/known";
import { kept } from "./kept";
import type { Found } from "./lookup";
import { MOST, ranked, unpack, type Listed, type Packed } from "./rank";

const MINUTE = 60 * 1000;
const LONGEST = 20_000;

export type Here = ReturnType<typeof searchHere>;

export function searchHere(get: (url: string, init: RequestInit) => Promise<Response> = (url, init) => fetch(url, init), now: () => number = Date.now) {
  const ask = async (url: string) => {
    const response = await get(url, { priority: "low", signal: AbortSignal.timeout(LONGEST) } as RequestInit);
    if (!response.ok) throw new Error(String(response.status));
    return response.json();
  };
  let known: Known | null = null;
  const heard = new Set<() => void>();
  /** What the account follows, from any answer. The later one counts; the clicks on this page are in follow/keeper.ts. */
  const hear = (next: Known | null) => {
    if (!next || (known && known.at >= next.at)) return;
    known = next;
    for (const listener of heard) listener();
  };
  const list = kept<Listed[]>(async () => unpack((await ask("/search/list")) as Packed), { long: 6 * 60 * MINUTE, pause: MINUTE / 2, now });
  /** Another tab or device may have followed one since. */
  const follows = kept(async () => hear(((await ask("/search")) as { known: Known | null }).known), { long: MINUTE, pause: MINUTE / 2, now });
  /** Gets the list. Whether it is there says `find`: without it the server is asked. */
  const load = (): Promise<void> => list.get().then(() => undefined, () => undefined);
  return {
    load,
    /** Gets what is missing or old, without a word when that fails. */
    ready: () => {
      void load();
      follows.get().catch(() => undefined);
    },
    /** The companies for a text, or null while there is no list. */
    find: (q: string): Found[] | null => {
      const all = list.now();
      return all && ranked(all, q);
    },
    hear,
    known: () => known,
    listen(listener: () => void) {
      heard.add(listener);
      return () => void heard.delete(listener);
    },
  };
}
