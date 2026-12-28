import type { Query } from "@/lib/falcon/db";
import { searchCompanies } from "../data/read";
import { tidy, type Found } from "./lookup";

const MOST = 8;

/** The companies for what somebody typed: only what the list shows of each. Without a text nothing is asked. */
export async function find(query: Query, text: string): Promise<Found[]> {
  const q = tidy(text);
  return q ? (await searchCompanies(query, q, MOST)).map(({ ticker, name, sector }) => ({ ticker, name, sector })) : [];
}
