import "server-only";
import { inTime } from "@/lib/auth/client";
import { requireUser, serverClient } from "@/lib/auth/server";
import type { Query } from "@/lib/falcon/db";
import { report } from "@/lib/report";
import { companyOf } from "../data/read";
import { dayOf } from "../events/days";
import { resultsFrom } from "../expected";
import { companyName } from "../names";
import { packNow } from "../workflows/pack-files";
import type { Known } from "./known";
import { loadFollows, readCompanies, type Company } from "./store";

/** The expected results are worth no longer wait: a cold server reads its files first. */
const PATIENCE = 2_500;

/** What the signed-in user follows. Null while the table is not there. */
export async function myFollows(): Promise<Known | null> {
  const { id } = await requireUser();
  return loadFollows(serverClient(), id);
}

export type Here = { cik: string; name: string; known: Known };
/** What the button on a company's own page needs, or null for no button. */
export async function followHere(query: Query, ticker: string): Promise<Here | null> {
  const [company, known] = await Promise.all([companyOf(query, ticker), myFollows()]);
  return company && known && { cik: company.cik, name: company.name, known };
}

/** `results`: the day the next ones are expected on, when that is known. */
export type Followed = Company & { results: string | null };

/** The list on the Portfolio page. Only filings and days, no price: every account may see it. */
export async function loadFollowed(query: Query, now = new Date()): Promise<{ known: Known; companies: Followed[] } | null> {
  const known = await myFollows();
  if (!known) return null;
  if (known.ciks.length === 0) return { known, companies: [] };
  const [companies, pack] = await Promise.all([readCompanies(query, known.ciks), inTime(packNow(), PATIENCE).catch((e) => report("Followed companies, expected results", e))]);
  const results = pack && resultsFrom(pack, dayOf(now));
  return { known, companies: companies.map((c) => ({ ...c, name: companyName(c.name, c.ticker), results: (c.listed && results?.(pack!.placeOf(c.cik))) || null })) };
}
