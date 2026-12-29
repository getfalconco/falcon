/**
 * What the market pays for a company against what it earned: the last close times all its shares, over the last twelve
 * months. All of it is worked out from prices, so it is only for those who may see them (lib/auth/price-views.ts).
 *
 * One way of counting for today, for the company's own past and for its sector. For a day in the past only what SEC had
 * accepted by that day's close counts. Nothing is guessed: a missing quarter, an unknown split or a number of shares
 * that the reports leave open is "not known", and a loss is a loss, not a number below zero.
 */
import { inSharesOf, known, type Financials, type Splits } from "@/lib/falcon/financials";
import { fullDate } from "../portfolio";
import { closeOf, known as priced } from "../workflows/pack";
import type { FilesPack } from "../workflows/pack-files";
import { currencyOf, isOld, twelveMonths } from "./figures";
import { upTo } from "./reach";

export const BY = { profit: "netIncome", sales: "revenue", free: "freeCash" } as const;
export type By = keyof typeof BY;
/** "loss": what it is measured by is zero or less. Null: not known. */
export type Multiple = number | "loss" | null;
export type Multiples = Record<By, Multiple>;

const DAY = 86_400_000;
/** A count of shares older than this can have changed too much. */
const SHARES_DAYS = 230;
export const splitsOf = (pack: Pick<FilesPack, "days" | "splits" | "breaks">, place: number): Splits => ({ days: pack.days, splits: Array.from(pack.splits[place]), breaks: pack.breaks[place] });

/** Shares of the pack's last day, as they were known before `moment`: its closes are in those too. */
function sharesAt(f: Financials, splits: Splits, day: string, moment: number): number | null {
  const last = known(f.rows, "shares", 0, moment).at(-1);
  if (!last || Date.parse(day) - Date.parse(last.end) > SHARES_DAYS * DAY) return null;
  return inSharesOf(last, splits.days[splits.days.length - 1], splits, f.rows);
}

/** Why there is no valuation at all, in one sentence, or null when there can be one. */
export function whyNone(f: Financials | null, splits: Splits): string | null {
  const day = splits.days[splits.days.length - 1];
  if (!f) return "Not known: Falcon has no reports of this company with figures in them.";
  if (f.foreign) return "Not known: it reports as a foreign company, once a year, and its share in New York can stand for several of its own.";
  if (f.kind === "fund") return "Not known: a fund is measured by what it holds, not by what it earns.";
  if (isOld(f, day)) return "Not known: its last report is too old.";
  if (currencyOf(f) !== "USD") return `Not known: it reports in ${currencyOf(f)}, and its price is in dollars.`;
  if (known(f.rows, "shares", 0).length === 0) return "Not known: its reports give no single number of shares. That is so when a company has several kinds of them.";
  if (sharesAt(f, splits, day, Infinity) === null) return "Not known: how many shares there are today is not sure, because of a split or an old count.";
  return null;
}

/** On one day of the pack, by its place. */
export function multiplesOn(pack: FilesPack, place: number, f: Financials, day: number): Multiples | null {
  const close = closeOf(pack, place, day);
  const moment = pack.closes[day];
  if (f.foreign || !priced(close) || currencyOf(f, moment) !== "USD") return null;
  const shares = sharesAt(f, splitsOf(pack, place), pack.days[day], moment);
  if (!shares) return null;
  const by = (figure: (typeof BY)[By]): Multiple => {
    const sum = twelveMonths(f, figure, moment);
    if (sum === null || Date.parse(pack.days[day]) - Date.parse(sum.end) > 200 * DAY) return null;
    return sum.value > 0 ? (close * shares) / sum.value : "loss";
  };
  return { profit: by("netIncome"), sales: by("revenue"), free: by("freeCash") };
}

const middleOf = (all: number[]) => {
  const sorted = all.toSorted((a, b) => a - b);
  const half = sorted.length >> 1;
  return sorted.length % 2 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2;
};

export type Past = { /** Quarter ends with a number, and the first of them. */ count: number; since: string; low: number; middle: number; high: number };
/** With fewer quarter ends than this there is no past to compare with. */
const FEWEST = 4;
/** The same on the last trading day of each quarter since the prices begin, with what was known then. */
export function pastOf(pack: FilesPack, place: number, f: Financials): Record<By, Past | null> {
  const ends = pack.days.flatMap((day, i) => (i + 1 < pack.days.length && Math.ceil(Number(day.slice(5, 7)) / 3) !== Math.ceil(Number(pack.days[i + 1].slice(5, 7)) / 3) ? [i] : []));
  const then = ends.map((day) => ({ day, at: multiplesOn(pack, place, f, day) }));
  const by = (what: By): Past | null => {
    const all = then.flatMap(({ day, at }) => (typeof at?.[what] === "number" ? [{ day, value: at[what] as number }] : []));
    if (all.length < FEWEST) return null;
    const values = all.map((a) => a.value);
    return { count: all.length, since: pack.days[all[0].day], low: Math.min(...values), middle: middleOf(values), high: Math.max(...values) };
  };
  return { profit: by("profit"), sales: by("sales"), free: by("free") };
}

export type Middle = { middle: number; count: number };
export type Sectors = Record<string, Record<By, Middle | null>>;
/** A sector with fewer companies than this has no middle. */
const LEAST = 10;
/** The middle of each sector on the pack's last day, over its companies with a known number. A loss has none, so it does not count. */
export function sectorsOf(pack: Pick<FilesPack, "sectors">, all: { place: number; now: Multiples }[]): Sectors {
  const by = new Map<string, Record<By, number[]>>();
  for (const { place, now } of all) {
    const lists = by.get(pack.sectors[place]) ?? { profit: [], sales: [], free: [] };
    by.set(pack.sectors[place], lists);
    for (const what of Object.keys(BY) as By[]) if (typeof now[what] === "number") lists[what].push(now[what]);
  }
  const middle = (values: number[]) => (values.length < LEAST ? null : { middle: middleOf(values), count: values.length });
  return Object.fromEntries([...by].filter(([sector]) => sector !== "Unknown").map(([sector, l]) => [sector, { profit: middle(l.profit), sales: middle(l.sales), free: middle(l.free) }]));
}

/** `upTo`: the report its twelve months end with, in words. */
export type Valuation = { none: string } | { day: string; upTo: string; sector: string | null; rows: { by: By; now: Multiple; past: Past | null; sector: Middle | null }[] };

/** What the page shows of it. A lender is only measured by its profit. */
export function valuationOf(pack: FilesPack, place: number, f: Financials | null, sectors: Sectors | null): Valuation {
  const none = whyNone(f, splitsOf(pack, place));
  if (none) return { none };
  const last = pack.days.length - 1;
  const now = multiplesOn(pack, place, f!, last);
  if (!now) return { none: `Not known: it has no close on ${fullDate(pack.days[last])}, the last day of the prices.` };
  const past = pastOf(pack, place, f!);
  const sector = pack.sectors[place] === "Unknown" ? null : pack.sectors[place];
  const shown: By[] = f!.kind === "lender" ? ["profit"] : ["profit", "sales", "free"];
  return { day: pack.days[last], upTo: upTo(f!, pack.closes[last])!, sector, rows: shown.map((by) => ({ by, now: now[by], past: past[by], sector: (sector ? sectors?.[sector]?.[by] : null) ?? null })) };
}
