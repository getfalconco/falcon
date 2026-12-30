/** What the Events page shows. All of it is in the address, so Back, Reload and a link work. */
import { LAST_PAGE, isDay } from "../data/filters";
import { STRENGTHS, type Strength } from "./types";

export type EventFilters = {
  /** A ticker or a part of a company's name. */
  q: string;
  from: string;
  to: string;
  /** Empty for all. */
  type: string;
  /** Only companies that the reader follows or that their workflows hold. */
  mine: boolean;
  /** Null when nobody has chosen: see `strengthsOf`. */
  strengths: Strength[] | null;
  page: number;
};

export const NO_FILTERS: EventFilters = { q: "", from: "", to: "", type: "", mine: false, strengths: null, page: 1 };

/** Without a choice only what the rules could place. Somebody who asks for one type gets all of it. */
export const strengthsOf = (f: EventFilters): readonly Strength[] => f.strengths ?? (f.type ? STRENGTHS : ["strong", "medium"]);

/** The filters with one strength switched on or off. What nobody would have to choose is no choice, and neither is nothing at all. */
export function toggled(f: EventFilters, strength: Strength): EventFilters {
  const now = strengthsOf(f);
  const next = STRENGTHS.filter((s) => now.includes(s) !== (s === strength));
  const unchosen = strengthsOf({ ...f, strengths: null });
  return { ...f, strengths: next.length === 0 || next.join() === unchosen.join() ? null : next };
}

type Params = Record<string, string | string[] | undefined>;

/** Reads an address. What makes no sense is left out, never passed on. */
export function readFilters(params: Params): EventFilters {
  const one = (name: string) => {
    const v = params[name];
    // Postgres takes no zero character in a text.
    return (typeof v === "string" ? v : "").replaceAll("\0", "").trim().slice(0, 80);
  };
  const day = (name: string) => (isDay(one(name)) ? one(name) : "");
  const chosen = one("strength").split(",");
  const strengths = STRENGTHS.filter((s) => chosen.includes(s));
  const page = Number(one("page"));
  return { q: one("q"), from: day("from"), to: day("to"), type: one("type"), mine: one("mine") === "1", strengths: strengths.length > 0 ? strengths : null, page: Number.isInteger(page) && page >= 1 && page <= LAST_PAGE ? page : 1 };
}

/** The filters as they stand in an address, without the page. */
export function filterParams(f: EventFilters): URLSearchParams {
  const params = new URLSearchParams();
  for (const name of ["q", "from", "to", "type"] as const) if (f[name]) params.set(name, f[name]);
  if (f.mine) params.set("mine", "1");
  if (f.strengths) params.set("strength", f.strengths.join());
  return params;
}

/** The address of a view on the app host. */
export function address(f: EventFilters): string {
  const params = filterParams(f);
  if (f.page > 1) params.set("page", String(f.page));
  return params.size > 0 ? `/events?${params}` : "/events";
}
