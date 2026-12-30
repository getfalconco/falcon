/** What insiders told SEC of their own trades in the last six months, added up. Free data: the dollars are those of the forms. */
import type { CompanyRecords } from "../workflows/pack-files";
import { monthsBefore } from "../chart-range";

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
