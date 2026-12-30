/**
 * Debt and cash of the newest report. The whole page takes them from here, so that no two parts of it can say two debts:
 * from the company's reports (lib/falcon/financials.ts), and from the file of balance sheets that workflows ask (../workflows)
 * for a company the reports have neither figure of, or when that file has a newer sheet: it knows half years of companies
 * abroad and reports of the last weeks that SEC's data does not have yet.
 */
import { known, type Financials } from "@/lib/falcon/financials";
import type { CompanyRecords } from "../workflows/pack-files";
import { isOld, newestEnd } from "./figures";

/** Null when not known. `old`: too old to stand for today. */
export type Sheet = { end: string; at: number; url: string | null; debt: number | null; cash: number | null; currency: string; old: boolean };

/** The two name the end of the same quarter up to some days apart: one of them always says the end of a month. */
export const SAME = 20 * 86_400_000;

export function sheetOf(f: Financials | null, older: CompanyRecords["sheet"], today: string): Sheet | null {
  const rows = f?.rows.filter((r) => r.figure === "debt" || r.figure === "cash") ?? [];
  const end = f && newestEnd(f);
  if (!f || !end || rows.length === 0 || (older && Date.parse(older.end) - Date.parse(end) > SAME)) return older && { end: older.end, at: older.at, url: older.url, debt: older.debt, cash: older.cash, currency: older.currency, old: today > older.until };
  const report = f.reports.filter((r) => r.end === end).reduce((a, b) => (b.at >= a.at ? b : a));
  const [debt, cash] = (["debt", "cash"] as const).map((figure) => known(rows, figure, 0).find((r) => r.end === end) ?? null);
  // Two currencies on one sheet would be a mistake: then the debt stays out.
  const same = !debt || !cash || debt.currency === cash.currency;
  return { end, at: report.at, url: report.url, debt: same && debt ? debt.value : null, cash: cash?.value ?? null, currency: (cash ?? debt)?.currency ?? "USD", old: isOld(f, today) };
}
