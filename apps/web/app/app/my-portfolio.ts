import "server-only";
import { isOwner } from "@/lib/auth/owner";
import { requireUser, serverClient } from "@/lib/auth/server";
import { dailyPrices } from "@/lib/prices";
import { loadDemoPortfolio } from "./demo-store";
import { loadOverview, type Overview } from "./overview";
import { keepPrices } from "./prices";
import { firstDemoPortfolio } from "./sample-trades";

const prices = keepPrices(dailyPrices);

/** The signed-in user's demo portfolio: whose it is comes from the session alone. Without prices it fails: none are made up. */
export async function loadMyPortfolio(): Promise<Overview> {
  const user = await requireUser();
  return loadOverview(await loadDemoPortfolio(serverClient(), user.id, firstDemoPortfolio), prices, isOwner(user, process.env));
}
