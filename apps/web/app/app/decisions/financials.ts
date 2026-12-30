import { financialsOf, type Financials } from "@/lib/falcon/financials";
import type { Decision } from "./decision";

/** The filed figures of the companies for which a decision asks for sales, by SEC's number. The file is read for no others. */
export async function financialsFor(decisions: Pick<Decision, "cik" | "wrong">[]): Promise<Map<string, Financials | null>> {
  const ciks = [...new Set(decisions.flatMap((d) => (d.wrong?.kind === "sales" ? [d.cik] : [])))];
  return new Map(await Promise.all(ciks.map(async (cik) => [cik, await financialsOf(cik)] as const)));
}
