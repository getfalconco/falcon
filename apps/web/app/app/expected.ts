/** When a company's next results are expected: an estimate from its own earlier ones (packages/data-jobs/src/expected.ts), never an announced day. */
import type { Pack } from "./workflows/pack";

/** By company, the place of the day its next results are expected on, when that is still to come. The newest estimate counts, also when it names no day. */
export function expectedOf({ announced = [] }: Pick<Pack, "announced">, end: number): Map<number, number> {
  const newest = new Map(announced.map((a) => [a.company, a.day]));
  return new Map([...newest].filter(([, day]) => day >= end));
}

/** The same by day: `today` in New York is still to come. Null: not known. */
export function resultsFrom({ announced, days, sessions = days }: Pick<Pack, "announced" | "days" | "sessions">, today: string): (company: number) => string | null {
  const from = sessions.findIndex((day) => day >= today);
  const expected = from < 0 ? new Map<number, number>() : expectedOf({ announced }, from);
  return (company) => sessions[expected.get(company) ?? -1] ?? null;
}
