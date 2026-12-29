/** What the Transactions tab of the Portfolio card shows, and what is told of a trade when somebody opens it. */
import type { Detail } from "../SignalDetail";
import { whose } from "../decisions/whose";
import type { By, Closed, Held, Overview } from "../overview";
import { direction, fullDate, money, percent, shortDate } from "../portfolio";

/** Something that happened to a stock, or that waits for the next open. */
export type Entry = {
  id: string;
  what: "Buy" | "Short" | "Sell" | "Close short";
  by: By;
  ticker: string;
  name: string;
  /** Null: at the next open. */
  day: string | null;
  waits?: true;
  /** What was put in, or what came back. Null when nobody knows, and none for what waits. */
  amount?: number | null;
  /** Of one that ended. */
  profit?: number | null;
  detail: Detail;
};

const whole = (n: number) => money(n, { decimals: 0 });
const signed = (n: number | null) => (n === null ? "Not known" : money(n, { plus: true, decimals: 0 }));
const about = ({ ticker, name, reason }: Pick<Held, "ticker" | "name" | "reason">) => ({ ticker, company: name, reason });

/** All that is known about an open position. */
export function detailOf(p: Held): Detail {
  const profit = signed(p.profit);
  return {
    ...about(p),
    heading: `${p.short ? "Shorted" : "Bought"} on ${fullDate(p.opened)}`,
    ...(p.early && { note: { title: "Why it closes early", text: `${p.early}.` } }),
    facts: [
      whose(p.by),
      { name: "Amount", value: whole(p.invested) },
      ...(p.short ? [{ name: "Buying it back costs", value: whole(p.value) }] : []),
      { name: "Value now", value: whole(p.part) },
      { name: "Profit after costs", value: `${profit}, ${percent(p.share, { plus: true, decimals: 1 })}`, tone: direction(profit) },
      { name: "Time in trade", value: `${p.day} of ${p.days} days` },
      ...(p.ends ? [{ name: "Planned end", value: `At the open on ${fullDate(p.ends)}` }] : []),
      ...(p.results ? [{ name: "Next results", value: `Expected around ${fullDate(p.results)}` }] : []),
      ...(p.staleSince ? [{ name: "Last price", value: `From ${fullDate(p.staleSince)}` }] : []),
    ],
  };
}

/** Of a trade that has ended: when it was opened, or what came of it. */
function endedDetail(t: Closed, end: boolean): Detail {
  const [did, undid] = t.short ? ["Shorted", "Bought back"] : ["Bought", "Sold"];
  const result = signed(t.profit);
  return {
    ...about(t),
    heading: `${end ? undid : did} on ${fullDate(end ? t.closed : t.opened)}`,
    ...(end && { note: { title: "Why it closed", text: `${t.note}.` } }),
    facts: [
      whose(t.by),
      { name: "Amount", value: whole(t.invested) },
      ...(end
        ? [
            { name: "Costs", value: whole(t.costs) },
            { name: "Result after costs", value: result, tone: direction(result) },
            ...(t.profit === null ? [] : [{ name: "Came back", value: whole(t.invested + t.profit) }]),
          ]
        : []),
    ],
  };
}

/** The newest first: what waits, then on one day what ended before what was opened, as at the open itself. */
export function entriesOf({ positions, closed, coming }: Pick<Overview, "positions" | "closed" | "coming">): Entry[] {
  const of = ({ ticker, name, by }: Pick<Held, "ticker" | "name" | "by">) => ({ ticker, name, by });
  const into = (short: boolean) => (short ? "Short" : "Buy");
  const waits = coming.signals.map((s): Entry => ({
    ...{ id: s.id, ...of(s), what: into(s.short), day: coming.day, waits: true },
    detail: { ...about(s), heading: `To be ${s.short ? "shorted" : "bought"} at the ${coming.day ? `open on ${fullDate(coming.day)}` : "next open"}, if there is room`, facts: [whose(s.by)] },
  }));
  const done = [
    ...closed.map((t): Entry => ({ ...{ id: `${t.id} end`, ...of(t), what: t.short ? "Close short" : "Sell", day: t.closed, amount: t.profit === null ? null : t.invested + t.profit, profit: t.profit }, detail: endedDetail(t, true) })),
    ...positions.map((p): Entry => ({ ...{ id: p.id, ...of(p), what: into(p.short), day: p.opened, amount: p.invested }, detail: detailOf(p) })),
    ...closed.map((t): Entry => ({ ...{ id: t.id, ...of(t), what: into(t.short), day: t.opened, amount: t.invested }, detail: endedDetail(t, false) })),
  ];
  return [...waits, ...done.sort((a, b) => b.day!.localeCompare(a.day!))];
}

export const SORTS = { newest: "Newest", amount: "Amount", profit: "Profit" } as const;
export type Sort = keyof typeof SORTS;

/** The largest first. What has no such number comes last. */
export const sorted = (entries: Entry[], sort: Sort): Entry[] => (sort === "newest" ? entries : [...entries].sort((a, b) => (b[sort] ?? -Infinity) - (a[sort] ?? -Infinity) || 0));

const DAY = 86_400_000;
const weekday = new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: "UTC" });

/** "3d ago", or for what waits "Tomorrow at the open". `today`: in New York, as every day here. */
export function whenOf({ day, waits }: Pick<Entry, "day" | "waits">, today: string): string {
  const days = day === null ? NaN : Math.round((Date.parse(today) - Date.parse(day)) / DAY);
  if (waits) {
    // The prices of that day may not have come yet.
    if (!(days <= 0)) return "At the next open";
    return `${days === 0 ? "Today" : days === -1 ? "Tomorrow" : days > -7 ? weekday.format(new Date(day!)) : shortDate(day!)} at the open`;
  }
  if (days < 1) return "Today";
  if (days < 14) return `${days}d ago`;
  if (days < 61) return `${Math.floor(days / 7)}w ago`;
  return days < 365 ? `${Math.floor(days / 30.4)}mo ago` : `${Math.floor(days / 365)}y ago`;
}
