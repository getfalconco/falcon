/**
 * What a company earned and spent, as its page shows it: from its own reports to SEC alone (lib/falcon/financials.ts), so
 * it is for every account. A quarter that nobody told is null, never a zero.
 */
import { known, type Figure, type Financials, type Row } from "@/lib/falcon/financials";

/** `worked`: the company did not file it alone, Falcon took it from two longer periods. */
export type Told = { value: number; url: string; worked?: true };
export type Period = { end: string; sales: Told | null; profit: Told | null; free: Told | null; /** Net income in one unit of sales. */ margin: number | null };
export type Figures = {
  currency: string;
  /** Oldest first, one for each quarter or year, also for those with nothing known. */
  quarters: Period[];
  years: Period[];
  /** Why something is not there at all, in a few words. */
  note: string | null;
};

const QUARTERS = 12;
const YEARS = 6;
const DAY = 86_400_000;

const month = (end: string) => Number(end.slice(0, 4)) * 12 + Number(end.slice(5, 7)) - 1;
const endOf = (month: number) => new Date(Date.UTC(Math.floor(month / 12), (month % 12) + 1, 0)).toISOString().slice(0, 10);

/** The end of the newest period that a report known before `moment` told. A newer report without a figure means that the figure is not known. */
export const newestEnd = ({ reports }: Financials, moment = Infinity) => reports.reduce<string | null>((end, r) => (r.at < moment && (end === null || r.end > end) ? r.end : end), null);

/** The newest currency: figures in another one cannot stand beside each other. */
export const currencyOf = ({ rows }: Financials, moment = Infinity) => rows.findLast((r) => r.at < moment && r.figure !== "shares")?.currency ?? "USD";

/** The figure of the `count` periods up to `newest`, oldest first. */
function periodsOf(f: Financials, figure: Figure, months: 3 | 12, count: number, newest: string, moment = Infinity): (Row | null)[] {
  const currency = currencyOf(f, moment);
  const rows = new Map(known(f.rows, figure, months, moment).filter((r) => r.currency === currency).map((r) => [month(r.end), r]));
  return Array.from({ length: count }, (_, i) => rows.get(month(newest) - (count - 1 - i) * months) ?? null);
}

/** The last `count` quarters or years up to the newest one that anything is known of. */
export const lastOf = (f: Financials, figure: Figure, months: 3 | 12, count: number): (Row | null)[] => {
  const newest = months === 3 ? newestEnd(f) : newestYear(f);
  return newest === null ? [] : periodsOf(f, figure, months, count, newest);
};

const newestYear = (f: Financials) => f.rows.reduce<string | null>((end, r) => (r.months === 12 && (end === null || r.end > end) ? r.end : end), null);

export type Sum = { value: number; end: string; worked: boolean };
/**
 * The last twelve months that were known before `moment`: the year when the newest report told one, or the last four
 * quarters. Null when one of them is not known.
 */
export function twelveMonths(f: Financials, figure: Figure, moment = Infinity): Sum | null {
  const end = newestEnd(f, moment);
  if (end === null) return null;
  const [year] = periodsOf(f, figure, 12, 1, end, moment);
  if (year) return { value: year.value, end, worked: year.worked };
  const quarters = periodsOf(f, figure, 3, 4, end, moment);
  return quarters.every((q) => q !== null) ? { value: quarters.reduce((sum, q) => sum + q!.value, 0), end, worked: true } : null;
}

/** So many days after the end of its period a report is too old to stand for today. */
const OLD_DAYS = 200;
/** Foreign companies report once a year. */
const OLD_YEARLY = 200 + 365;
export const isOld = (f: Financials, day: string) => {
  const end = newestEnd(f);
  return end === null || Date.parse(day) - Date.parse(end) > (f.foreign ? OLD_YEARLY : OLD_DAYS) * DAY;
};

/** A year of free cash flow is one line less another of the same report, which the page says in words: only its quarters are marked. */
const told = (r: Row | null): Told | null => r && { value: r.value, url: r.url, ...(r.worked && !(r.figure === "freeCash" && r.months === 12) && { worked: true as const }) };

function table(f: Financials, months: 3 | 12, count: number): Period[] {
  const newest = months === 3 ? newestEnd(f) : newestYear(f);
  if (newest === null) return [];
  // A lender and a fund have only their profit: what is filed under the other two means something else there, or is from before it was one.
  const isTold = (figure: Figure) => f.kind === "company" || figure === "netIncome";
  const [sales, profit, free] = (["revenue", "netIncome", "freeCash"] as const).map((figure) => periodsOf(f, figure, months, count, newest).map((r) => (isTold(figure) ? told(r) : null)));
  const all = sales.map((s, i): Period => ({ end: endOf(month(newest) - (count - 1 - i) * months), sales: s, profit: profit[i], free: free[i], margin: s && profit[i] && s.value > 0 ? profit[i]!.value / s.value : null }));
  const first = all.findIndex((p) => p.sales || p.profit || p.free);
  return first < 0 ? [] : all.slice(first);
}

const NOTES = {
  lender: "a bank or insurer, only its profit",
  fund: "a fund, only its profit",
  foreign: "a foreign company, once a year",
};

/** Of SEC's industry codes, those of banks, brokers and insurers, and the two of funds. */
const LENDER = { from: 6000, to: 6411 };
const FUNDS = [6221, 6726];
/**
 * The file knows a fund by words of its statements that insurers and a few other companies use too. Whoever has an industry
 * code of something else is no fund, so it stands as what that code says. Its sales are not in the file and stay unknown.
 */
export function byIndustry(f: Financials, sic: number | null): Financials {
  if (f.kind !== "fund" || sic === null || FUNDS.includes(sic)) return f;
  return { ...f, kind: sic >= LENDER.from && sic <= LENDER.to ? "lender" : "company" };
}

/** Null when nothing is known of it. */
export function figuresOf(f: Financials): Figures | null {
  const quarters = f.foreign ? [] : table(f, 3, QUARTERS);
  const years = table(f, 12, YEARS);
  if (quarters.length + years.length === 0) return null;
  return { currency: currencyOf(f), quarters, years, note: f.kind === "company" ? (f.foreign ? NOTES.foreign : null) : `${NOTES[f.kind]}${f.foreign ? `, ${NOTES.foreign}` : ""}` };
}
