import type { Query } from "@/lib/falcon/db";
import { searchCompanies } from "../data/read";
import { tidy, type Found } from "./lookup";

const MOST = 8;

/** The companies for what somebody typed: only what the list shows of each, and SEC's number to follow it by. Without a text nothing is asked. */
export async function find(query: Query, text: string): Promise<Found[]> {
  const q = tidy(text);
  return q ? (await searchCompanies(query, q, MOST)).map(({ cik, ticker, name, sector }) => ({ cik, ticker, name, sector })) : [];
}
