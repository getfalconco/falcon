/**
 * Feature switches for parts of the member app that are built but not live.
 *
 * ORDER_EXECUTION_ENABLED: the stock page's Trade button and the order ticket
 * it opens (app/app/_components/stock/TradeSheet.tsx, OrderPanel.tsx). Off
 * until Falcon can place orders through a connected brokerage; set to true to
 * bring both back.
 */
export const ORDER_EXECUTION_ENABLED = false;
