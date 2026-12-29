/** All companies that can be searched, for the server: read once and kept for everybody. SEC's public data, nothing from prices. */
import type { Query } from "@/lib/falcon/db";
import { kept } from "./kept";
import { listed, type Listed } from "./rank";

/** They change once a day at most. */
const HOUR = 60 * 60 * 1000;

/** The shortest ticker first: that is the order within each part of an answer (rank.ts). */
export const readList = async (query: Query): Promise<Listed[]> =>
  (await query<Parameters<typeof listed>[0]>("select cik::text as cik, ticker, name, sector, symbols from falcon.companies where not is_benchmark order by length(ticker), ticker, cik")).map(listed);

/** One for the whole process: the routes are built apart. */
const shared = globalThis as { falconCompanies?: ReturnType<typeof kept<Listed[]>> };

/** Only for whoever is let in: the caller has asked (route.ts), and `query` asks again when it reads. `failed` hears of a new list that could not be read while the old one still serves. */
export function companyList(query: Query, failed: (e: unknown) => unknown): Promise<Listed[]> {
  shared.falconCompanies ??= kept(() => readList(query), { long: HOUR, pause: 2_000, failed });
  return shared.falconCompanies.get();
}
