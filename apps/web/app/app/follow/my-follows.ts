import "server-only";
import { requireUser, serverClient } from "@/lib/auth/server";
import type { Query } from "@/lib/falcon/db";
import { companyOf } from "../data/read";
import type { Known } from "./known";
import { loadFollows } from "./store";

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
