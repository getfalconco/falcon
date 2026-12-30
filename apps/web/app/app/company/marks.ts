/**
 * The days of the chart on which something was filed, and in a few words what. Part of what load.ts makes for those alone
 * who may see prices: each filing has the move of the stock after it.
 */
import { known, type Financials } from "@/lib/falcon/financials";
import { percent } from "../portfolio";
import type { FilesPack } from "../workflows/pack-files";
import { amount } from "./bars";
import { currencyOf } from "./figures";
import type { Closes } from "./prices";
import { moveAfter } from "./results";

/** `next`: the move to the first close after it, as a fraction, and whether that was on the day of the filing itself. */
export type Filed = { title: string; text: string; url: string; /** Its day in New York. */ on: string; next: { move: number; sameDay: boolean } | null };
/** `at`: its place among the days of the chart. */
export type Mark = { at: number; filed: Filed[] };

/** Marked by its kind, unless one kind would cover the line: some banks file hundreds of prospectuses a year. */
const MOST_OF_A_KIND = 12;
const DAY = 86_400_000;
const YEAR = 365 * DAY;
const inNewYork = (at: number) => new Date(at).toLocaleDateString("en-CA", { timeZone: "America/New_York" });

const TITLES: Record<string, string> = {
  earnings: "Published its results",
  officer: "Changed directors or officers",
  offering: "Prospectus for shares or notes",
  contract: "Ended an agreement",
  delist: "Notice about its listing",
  impairment: "Wrote down assets",
  debt: "Debt due early or larger",
  restate: "Withdrew earlier figures",
  late: "Announced a late report",
};

/** "Sales $24.4 billion, +9%": of the last quarter that had ended by then, or its profit when it has no sales. "" when they are not known. */
export function resultsText(f: Financials | null, at: number): string {
  if (!f) return "";
  const months = f.foreign ? 12 : 3;
  for (const [figure, name] of [["revenue", "Sales"], ["netIncome", "Profit"]] as const) {
    const rows = known(f.rows, figure, months).filter((r) => r.currency === currencyOf(f));
    const now = rows.findLast((r) => Date.parse(r.end) < at && at - Date.parse(r.end) < 120 * DAY);
    if (!now) continue;
    const before = rows.find((r) => Math.abs(Date.parse(now.end) - Date.parse(r.end) - YEAR) < 20 * DAY);
    const change = before && before.value > 0 && now.value > 0 ? `, ${percent(now.value / before.value - 1, { plus: true, decimals: 0 })}` : "";
    return `${now.value < 0 ? "Loss" : name} ${amount(Math.abs(now.value), now.currency)}${change}`;
  }
  return "";
}

type Own = { kind: string; at: number; title: string; text: string; url: string };
/** A filing of a day without trading is marked on the next day with it. */
export function marksOf(pack: FilesPack, place: number, { days }: Pick<Closes, "days">, f: Financials | null): Mark[] {
  const { insider, buybacks } = pack.recordsOf(place);
  const own: Own[] = [
    // What insiders trade has its own list and would cover everything. The two at the top are told apart.
    ...insider.filter((t) => (t.role === "CEO" || t.role === "CFO") && !t.planned).map((t) => ({ kind: "insider", at: t.at, title: `The ${t.role === "CEO" ? "chief executive" : "finance chief"} ${t.side}`, text: `${amount(t.value)}, not planned`, url: t.url })),
    ...pack.recorded.flatMap<Own>(({ type, company, at }, n) => {
      if (company !== place || type === "insider") return [];
      const url = pack.filing(n).url ?? "";
      const buyback = type === "buyback" ? buybacks.find((b) => b.at === at) : undefined;
      if (type === "buyback") return [{ kind: type, at, title: buyback?.kind === "increased" ? "Made its buyback larger" : "Announced a share buyback", text: buyback?.amount ? amount(buyback.amount) : "Size not known", url }];
      return TITLES[type] ? [{ kind: type, at, title: TITLES[type], text: type === "earnings" ? resultsText(f, at) : "", url }] : [];
    }),
  ].sort((a, b) => a.at - b.at);
  const recent = pack.closes[pack.days.length - 1] - YEAR;
  const many = new Set(own.map((e) => e.kind).filter((kind) => own.filter((e) => e.kind === kind && e.at >= recent).length > MOST_OF_A_KIND));
  const marks = new Map<number, Filed[]>();
  for (const { kind, at, title, text, url } of own) {
    const on = inNewYork(at);
    const day = many.has(kind) || !url || on < days[0] ? -1 : days.findIndex((d) => d >= on);
    if (day < 0) continue;
    const after = moveAfter(pack, place, at);
    marks.set(day, [...(marks.get(day) ?? []), { title, text, url, on, next: after?.move == null ? null : { move: after.move, sameDay: after.day === on } }]);
  }
  return [...marks].map(([at, filed]) => ({ at, filed })).sort((a, b) => a.at - b.at);
}
