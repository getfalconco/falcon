import "server-only";
import type { Query } from "@/lib/falcon/db";
import { myHeldTickers } from "../my-portfolio";
import { heldSymbols } from "./held";

/** The symbols of the companies that the signed-in user's portfolio holds now. */
export const myHeldSymbols = async (query: Query): Promise<string[]> => heldSymbols(query, await myHeldTickers());
