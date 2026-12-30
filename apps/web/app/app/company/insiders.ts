/** What insiders told SEC of their own trades in the last six months, added up. Free data: the dollars are those of the forms. */
import type { CompanyRecords } from "../workflows/pack-files";
import { monthsBefore } from "../chart-range";

export type Sum = { reports: number; value: number };
export type Insiders = { bought: Sum; sold: Sum; /** Of both, those by a plan made long before: they are not in the two above. */ planned: { bought: Sum; sold: Sum } };

/** Said wherever the two sums stand without their planned trades, and only when there were any: ", planned sales left out". */
export const plannedOut = ({ planned }: Insiders, side?: "bought" | "sold"): string => {
  const left = (["sold", "bought"] as const).filter((s) => (!side || s === side) && planned[s].reports > 0);
  return left.length === 0 ? "" : `, planned ${left.length === 2 ? "trades" : left[0] === "sold" ? "sales" : "purchases"} left out`;
};

/** Up to `through`, the last day whose filings are there. */
export function insidersOf(rows: CompanyRecords["insider"], through: string): Insiders {
  const since = Date.parse(monthsBefore(through, 6));
  const sum = (side: "bought" | "sold", planned: boolean): Sum => {
    const own = rows.filter((r) => r.at >= since && r.side === side && r.planned === planned);
    return { reports: own.length, value: own.reduce((n, r) => n + r.value, 0) };
  };
  return { bought: sum("bought", false), sold: sum("sold", false), planned: { bought: sum("bought", true), sold: sum("sold", true) } };
}
