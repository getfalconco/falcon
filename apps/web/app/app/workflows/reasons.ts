/**
 * Why a trade was made: the event itself, in a fixed sentence for each kind, with the filing where it can be read. Only
 * what the filing's own data says, and no model writes any of it. That an event had a reason says nothing about what the
 * price does next, and no sentence may say so.
 */
import { money } from "./known";
import type { EventType, Role } from "./model";
import { filingOf, whole, type Happening, type Pack } from "./pack";

export type Reason = { text: string; /** The page of the filing at the SEC. */ url?: string };

/** What was filed, for the kinds that are a filing. */
const FILED: Partial<Record<EventType, string>> = {
  metric: "Report without an earlier metric",
  contract: "End of a major contract",
  impairment: "Impairment",
  late: "Notice of a late report",
  officer: "Officer or director change",
  earnings: "Results",
  debt: "Debt due early",
  restate: "Warning that past financials are unreliable",
  delist: "Listing change or notice",
  offering: "Prospectus for new shares or notes",
  buyback: "Share buyback",
};
export const WHO: Record<Role, string> = { CEO: "The CEO", CFO: "The CFO", Officer: "An officer", Director: "A director", "10% owner": "A 10% owner" };

const sessions = (pack: Pack) => pack.sessions ?? pack.days;
/** "January 5", and the year when it is not the one the data ends in. */
function dateIn(pack: Pack, day: string) {
  const year = day.slice(0, 4) === pack.days[pack.days.length - 1].slice(0, 4) ? {} : { year: "numeric" as const };
  return new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", ...year, timeZone: "UTC" });
}
/** A filing of the evening is from that day in New York. */
const dayIn = (at: number) => new Date(at).toLocaleDateString("en-CA", { timeZone: "America/New_York" });

/** `measured`: whether the words may hold what was measured on prices and volumes, for the kinds that are nothing else. */
export function reasonOf(pack: Pack, h: Happening, measured = true): Reason {
  switch (h.type) {
    case "month":
      return { text: `First trading day of ${new Date(`${sessions(pack)[h.n]}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", timeZone: "UTC" })}` };
    case "jump":
      if (!measured) return { text: `Large price move on ${dateIn(pack, sessions(pack)[h.n])}` };
      return { text: `Price ${h.value < 0 ? "fell" : "rose"} ${whole(h.value)} on ${dateIn(pack, sessions(pack)[h.n])}` };
    case "volume":
      if (!measured) return { text: `Unusual volume on ${dateIn(pack, sessions(pack)[h.n])}` };
      return { text: `${h.value.toLocaleString("en-US", { maximumFractionDigits: 1 })} times the usual volume on ${dateIn(pack, sessions(pack)[h.n])}` };
    case "upcoming": {
      // The date is an estimate from the release before it, so that is the filing behind it.
      const { at } = pack.announced?.findLast((a) => a.company === h.company && a.day === h.n && a.at <= h.at) ?? {};
      const n = at === undefined ? -1 : pack.recorded.findIndex((e) => e.type === "earnings" && e.company === h.company && e.at === at);
      return { text: `Results expected on ${dateIn(pack, sessions(pack)[h.n])}`, ...urlOf(n >= 0 ? pack.filing(n).url : undefined) };
    }
    default: {
      const on = `filed on ${dateIn(pack, dayIn(h.at))}`;
      const { role, side, value, planned } = pack.recorded[h.n].about ?? {};
      const text =
        h.type === "insider" ? `${role ? WHO[role] : "An insider"} ${side ?? "traded"} ${value === undefined ? "shares" : `shares for ${money(value)}`}${planned ? ", planned before" : ""}, ${on}` : `${FILED[h.type]} ${on}`;
      return { text, ...urlOf(filingOf(pack, h)?.url) };
    }
  }
}

/** Only a page of the SEC is ever linked. */
export const urlOf = (url: string | undefined) => (url && /^https:\/\/www\.sec\.gov\//.test(url) ? { url } : {});
