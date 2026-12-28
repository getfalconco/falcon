"use server";

import { requireUser, serverClient } from "@/lib/auth/server";
import { dailyPrices } from "@/lib/prices";
import { computePortfolio, tickersOf } from "./compute";
import { loadDemoPortfolio } from "./demo-store";
import type { Portfolio } from "./portfolio";
import { keepPrices } from "./prices";
import { firstDemoPortfolio } from "./sample-trades";

const prices = keepPrices(dailyPrices);

/**
 * The signed-in user's demo portfolio, for the page and its refresh button. The browser can call this, so it takes
 * nothing from it: whose portfolio it is comes from the session alone. Without prices it fails: none are made up.
 */
export async function loadMyPortfolio(): Promise<Portfolio> {
  const { id } = await requireUser();
  const demo = await loadDemoPortfolio(serverClient(), id, firstDemoPortfolio);
  return computePortfolio(demo, await prices(tickersOf(demo), demo.startDate), new Date());
}
