import { companyPath } from "../events/types";
import type { Shown } from "./load";

/** The address of this page with other things shown. */
export function pathTo(ticker: string, { page, events, trades }: Shown) {
  const params = new URLSearchParams();
  if (page > 1) params.set("page", String(page));
  else if (events) params.set("events", "all");
  if (trades) params.set("trades", "all");
  return companyPath(ticker) + (params.size > 0 ? `?${params}` : "");
}
