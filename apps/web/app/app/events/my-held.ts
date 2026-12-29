import "server-only";
import { requireUser, serverClient } from "@/lib/auth/server";
import type { Query } from "@/lib/falcon/db";
import { loadDemoPortfolio } from "../demo-store";
import { heldSymbols } from "./held";

/** Not an error: somebody who has not opened the Portfolio page yet. */
const NONE = new Error("no demo portfolio yet");

/** The symbols of the companies that the signed-in user's demo portfolio holds. It only reads: a portfolio that is not there yet is made by the Portfolio page. */
export async function myHeldSymbols(query: Query): Promise<string[]> {
  const { id } = await requireUser();
  const portfolio = await loadDemoPortfolio(serverClient(), id, () => Promise.reject(NONE)).catch((e) => {
    if (e !== NONE) throw e;
    return null;
  });
  return portfolio ? heldSymbols(query, portfolio) : [];
}
