/**
 * Earnings move forecast, Phase 1b: the event-only implied move and Falcon v2.
 *
 * The math lives in packages/engine/src/forecast/earnings-move.ts, the one
 * copy shared with the website's earnings card (apps/web/lib/earnings-move.ts);
 * this file re-exports it under the names the backtest has always used.
 * Formulas and parameters are documented there and in report_v2.md.
 */

export {
  C_GRID,
  K,
  V2_PARAMS,
  W_GRID,
  dailyVariance,
  eventImpliedA,
  eventImpliedB,
  fitCW,
  liveParams,
  predictV2,
  sessionsTo,
  totalVar,
  v2Forecast,
  type EventImplied,
  type MonthFit,
  type V2In,
  type V2LiveParams,
  type V2Out,
} from "../../packages/engine/src/forecast/earnings-move.ts";
