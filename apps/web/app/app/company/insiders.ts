/** What insiders told SEC of their own trades in the last six months, in one line. Free data: the dollars are those of the forms. */
import type { CompanyRecords } from "../workflows/pack-files";
import { monthsBefore } from "../chart-range";
import { money } from "../workflows/known";

export type Sum = { reports: number; value: number };
export type Insiders = { bought: Sum; sold: Sum; /** Of both, those by a plan made long before: they are not in the two above. */ planned: { bought: Sum; sold: Sum } };

/** Up to `through`, the last day whose filings are there. */
export function insidersOf(rows: CompanyRecords["insider"], through: string): Insiders {
  const since = Date.parse(monthsBefore(through, 6));
  const sum = (side: "bought" | "sold", planned: boolean): Sum => {
    const own = rows.filter((r) => r.at >= since && r.side === side && r.planned === planned);
    return { reports: own.length, value: own.reduce((n, r) => n + r.value, 0) };
  };
  return { bought: sum("bought", false), sold: sum("sold", false), planned: { bought: sum("bought", true), sold: sum("sold", true) } };
}

const reports = (n: number) => `${n} report${n === 1 ? "" : "s"}`;
/** "In the last 6 months: 3 reports of buying for $1.2 million and 12 of selling for $30 million. Planned long before and counted apart: ..." */
export function insiderLine({ bought, sold, planned }: Insiders): string {
  const part = ({ reports: n, value }: Sum, what: string) => `${n === 0 ? "no report" : reports(n)} of ${what}${n === 0 ? "" : ` for ${money(value)}`}`;
  const apart = [planned.bought.reports > 0 && part(planned.bought, "buying"), planned.sold.reports > 0 && part(planned.sold, "selling")].filter(Boolean).join(" and ");
  if (bought.reports + sold.reports === 0) return `In the last 6 months insiders reported no trades${apart ? ` but those by a plan made long before: ${apart}` : ""}.`;
  return `In the last 6 months: ${part(bought, "buying")} and ${part(sold, "selling")}.${apart ? ` Counted apart, by a plan made long before: ${apart}.` : ""}`;
}
