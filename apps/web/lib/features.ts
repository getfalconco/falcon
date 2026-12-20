/**
 * Feature switches for parts of the member app that are built but not live.
 *
 * ORDER_EXECUTION_ENABLED: the stock page's Trade button and the order ticket
 * it opens (app/app/_components/stock/TradeSheet.tsx, OrderPanel.tsx). Set
 * to false to hide both (Place Order stays disabled until a brokerage is
 * connected either way).
 */
export const ORDER_EXECUTION_ENABLED = true;

/**
 * MARKETS_DEMO: the Markets page's sample content (lib/markets/fixture.ts):
 * Falcon's brief in What's moving, the Why column's notes, the chart's news
 * explanations and buy points, and This week's sample rows. Off: members see
 * only real data (What's moving shows stored headlines, Why becomes an "Ask
 * why" button). On with NEXT_PUBLIC_MARKETS_DEMO=1 (apps/web/.env.local for
 * a local look); off when unset, as in production.
 */
export const MARKETS_DEMO = (process.env.NEXT_PUBLIC_MARKETS_DEMO ?? "0").trim() === "1";
