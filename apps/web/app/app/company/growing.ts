/** "Is it growing?": the figures of figures.ts in one line and as bars. From filings alone, so for every account. */
import { percent } from "../portfolio";
import { amount, endName, unitOf } from "./bars";
import type { Figures, Period } from "./figures";

const DAY = 86_400_000;
const sumOf = (periods: Period[], of: "sales" | "profit") => (periods.length > 0 && periods.every((p) => p[of]) ? periods.reduce((n, p) => n + p[of]!.value, 0) : null);

/** Twelve months and the twelve before: four quarters each when all are known, else two years. */
function twice({ quarters, years }: Figures, of: "sales" | "profit") {
  const four = [sumOf(quarters.slice(-4), of), quarters.length >= 8 ? sumOf(quarters.slice(-8, -4), of) : null] as const;
  if (four[0] !== null && quarters.length >= 4) return { now: four[0], before: four[1], from: quarters.slice(-4) };
  const last = years.at(-1);
  return last?.[of] ? { now: last[of].value, before: years.at(-2)?.[of]?.value ?? null, from: [last] } : null;
}

/** "Sales +9%, profit margin 24%". `today`: figures that end long before it say when. */
export function growthLine(figures: Figures | null, today: string): string {
  if (!figures) return "Not known, no reports with figures";
  const { currency } = figures;
  const [sales, profit] = [twice(figures, "sales"), twice(figures, "profit")];
  const change = (t: typeof sales) => (t && t.before !== null && t.before > 0 && t.now > 0 ? percent(t.now / t.before - 1, { plus: true, decimals: 0 }) : null);
  const [first] = [sales, profit].filter((t) => t !== null);
  if (!first) return "Not known, a figure is missing in its last reports";
  const { end } = first.from.at(-1)!;
  const until = Date.parse(today) - Date.parse(end) > 200 * DAY ? `, to ${endName(end)}` : "";
  const profits = profit && `${profit.now < 0 ? "loss" : "profit"} ${amount(Math.abs(profit.now), currency)}`;
  if (!sales || sales.now <= 0) {
    if (!profits) return "Not known, a figure is missing in its last reports";
    const by = change(profit);
    return `${sales ? "No sales, " : ""}${sales ? profits : profits[0].toUpperCase() + profits.slice(1)}${by ? `, ${by}` : ""}${until}`;
  }
  const by = change(sales);
  // Of the same months, or it is no margin.
  const same = profit && profit.from.at(-1)!.end === end && profit.from.length === sales.from.length;
  const kept = !same ? null : profit.now < 0 ? profits : `profit margin ${percent(profit.now / sales.now, { decimals: 0 })}`;
  return [by ? `Sales ${by}` : `Sales ${amount(sales.now, currency)}`, kept].filter(Boolean).join(", ") + until;
}

export type Column = { end: string; /** "Dec '23" for the first one and at every new year, else "Mar". */ name: string; sales: number | null; profit: number | null };
export type Columns = { all: Column[]; /** Whether there are sales at all: a bank only has its profit. */ sales: boolean; loss: boolean; by: number; digits: number; /** "billion dollars" */ unit: string; /** The share of the height above zero. */ up: number; most: number };

/** The name under a bar or a move: the year when it is another one than of the bar before. */
export const nameOf = (day: string, before?: string) => {
  const month = new Date(`${day.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", timeZone: "UTC" });
  return before && before.slice(0, 4) === day.slice(0, 4) ? month : `${month} '${day.slice(2, 4)}`;
};

/** By quarter, or by year for a company that has no quarters. Null when nothing can be drawn. */
export function columnsOf({ quarters, years, currency }: Figures): Columns | null {
  const periods = quarters.some((p) => p.sales || p.profit) ? quarters : years;
  const all = periods.map((p, i): Column => ({ end: p.end, name: nameOf(p.end, periods[i - 1]?.end), sales: p.sales?.value ?? null, profit: p.profit?.value ?? null }));
  const values = all.flatMap((c) => [c.sales, c.profit]).filter((n) => n !== null);
  if (values.length === 0) return null;
  const [high, low] = [Math.max(0, ...values), Math.min(0, ...all.map((c) => c.profit ?? 0))];
  const most = high - low || 1;
  const [by, word] = unitOf(Math.max(high, -low));
  return { all, sales: all.some((c) => c.sales !== null), loss: low < 0, by, digits: by === 1 ? 0 : Math.max(high, -low) / by < 10 ? 2 : 1, unit: `${word} ${currency === "USD" ? "dollars" : currency}`.trim(), up: high / most, most };
}
export const inUnit = (n: number, by: number, digits: number) => (n / by).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
