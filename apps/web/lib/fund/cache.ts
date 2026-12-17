import { loadFundView, type FundView } from "./server";

let cache: { at: number; view: Promise<FundView> } | null = null;

/** The fund view, rebuilt at most every 20 seconds per server instance. */
export function cachedFundView(): Promise<FundView> {
  if (!cache || Date.now() - cache.at > 20_000) {
    const view = loadFundView();
    cache = { at: Date.now(), view };
    view.catch(() => {
      cache = null;
    });
  }
  return cache.view;
}
