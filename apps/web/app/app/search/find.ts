import { tidy, type Found } from "./lookup";
import { MOST, ranked, type Listed } from "./rank";

/** The companies for what somebody typed: only what the list shows of each, and SEC's number to follow it by. Without a text nothing is asked. */
export async function find(list: () => Promise<Listed[]>, text: string): Promise<Found[]> {
  const q = tidy(text);
  return q ? ranked(await list(), q) : [];
}
