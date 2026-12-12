/**
 * Feature switches for parts of the member app that are built but not live.
 *
 * ORDER_EXECUTION_ENABLED: the stock page's Trade button and the order ticket
 * it opens (app/app/_components/stock/TradeSheet.tsx, OrderPanel.tsx). Set
 * to false to hide both (Place Order stays disabled until a brokerage is
 * connected either way).
 */
export const ORDER_EXECUTION_ENABLED = true;
