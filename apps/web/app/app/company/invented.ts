/** ONLY FOR TESTS. Reports and a market of companies that do not exist, a few lines for each case. */
import type { Figure, Financials, Months, Row } from "@/lib/falcon/financials";
import { openAt } from "../market";
import type { EventType } from "../workflows/model";
import type { CompanyRecords, FilesPack } from "../workflows/pack-files";

const DAY = 86_400_000;
const endOf = (end: string, monthsBack: number) => new Date(Date.UTC(Number(end.slice(0, 4)), Number(end.slice(5, 7)) - monthsBack, 0)).toISOString().slice(0, 10);

/** One figure that SEC accepted 35 days after the end of its period. */
export const row = (figure: Figure, end: string, months: Months, value: number, more: Partial<Row> = {}): Row => {
  const at = more.at ?? Date.parse(end) + 35 * DAY;
  return { figure, end, months, value, currency: "USD", at, form: months === 12 ? "10-K" : "10-Q", url: `https://www.sec.gov/Archives/${figure}-${end}-${months}`, worked: false, also: null, tag: "", ...more };
};
/** Oldest first, up to `end`. Null: nobody told that one. */
export const series = (figure: Figure, months: 3 | 12, end: string, values: (number | null)[], more: Partial<Row> = {}): Row[] =>
  values.flatMap((value, i) => (value === null ? [] : [row(figure, endOf(end, (values.length - 1 - i) * months), months, value, more)]));
/** `ends`: reports without a figure in them. */
export const reports = (rows: Row[], { ends = [], ...more }: Partial<Financials> & { ends?: string[] } = {}): Financials => ({
  kind: "company",
  foreign: false,
  through: "2026-12-28",
  rows: rows.toSorted((a, b) => a.at - b.at),
  reports: [...rows.filter((r) => r.figure !== "shares"), ...ends.map((end) => row("revenue", end, 3, 0))].map(({ form, at, end, url }) => ({ form, at, end, url })).sort((a, b) => a.at - b.at),
  ...more,
});

/** Monday to Friday, without holidays. */
const weekdays = (from: string, to: string) => {
  const days: string[] = [];
  for (let t = Date.parse(from); t <= Date.parse(to); t += DAY) if (new Date(t).getUTCDay() % 6 !== 0) days.push(new Date(t).toISOString().slice(0, 10));
  return days;
};
export const DAYS = weekdays("2024-07-01", "2026-12-24");
export const LAST = DAYS.length - 1;
export const dayAt = (day: string) => DAYS.findIndex((d) => d >= day);
/** Some hours after the open; the close is at 6.5. */
export const moment = (day: string, hours: number) => openAt(DAYS[dayAt(day)]) + hours * 3_600_000;

type Company = { sector?: string; /** Its first day. */ first?: number; close: (day: number) => number; /** Dollars traded on a usual day. */ typical?: number; splits?: [number, number][]; breaks?: number[]; events?: [type: EventType, at: number][]; records?: Partial<CompanyRecords>; announced?: number };
export const NONE: CompanyRecords = { insider: [], buybacks: [], sheet: null, through: { insider: "2026-12-26", buybacks: "2026-12-26", sheet: "2026-12-26" } };
/** Company 0 has SEC's number 1, and so on. */
export function market(companies: Company[], days = DAYS): FilesPack {
  const column = (of: (c: Company, day: number) => number) => Float32Array.from(companies.flatMap((c) => days.map((_, d) => (d < (c.first ?? 0) ? NaN : of(c, d)))));
  const recorded = companies.flatMap((c, company) => (c.events ?? []).map(([type, at]) => ({ type, company, at }))).sort((a, b) => a.at - b.at);
  const tickers = companies.map((_, i) => `T${i}`);
  return {
    ...{ built: "2026-12-28T00:00:00Z", days, sessions: weekdays(days[0], "2027-06-30"), opens: days.map(openAt), closes: days.map((d) => openAt(d) + 6.5 * 3_600_000) },
    ...{ tickers, names: tickers, sectors: companies.map((c) => c.sector ?? "Energy"), first: companies.map((c) => c.first ?? 0), length: companies.map((c) => days.length - (c.first ?? 0)), start: companies.map((c, i) => i * days.length + (c.first ?? 0)) },
    ...{ open: column((c, d) => c.close(d)), close: column((c, d) => c.close(d)), volume: column(() => 1e6), typical: column((c) => c.typical ?? 1e7) },
    ...{ splits: companies.map((c) => c.splits ?? []), breaks: companies.map((c) => c.breaks ?? []), index: days.map(() => 100), benchmark: null, recorded },
    announced: companies.flatMap((c, company) => (c.announced === undefined ? [] : [{ company, day: c.announced, at: 0 }])),
    filing: (n: number) => ({ id: String(n), text: `Filed as ${recorded[n].type}.`, url: `https://www.sec.gov/Archives/f${n}` }),
    offer: { boxes: {}, sectors: ["Energy"], details: false },
    lot: (company: number) => company,
    placeOf: (cik: string) => (Number(cik) <= companies.length ? Number(cik) - 1 : -1),
    cikOf: (place: number) => String(place + 1),
    recordsOf: (place: number) => ({ ...NONE, ...companies[place].records }),
  } as unknown as FilesPack;
}
