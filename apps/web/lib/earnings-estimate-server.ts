/**
 * Live inputs for the earnings card's no-options form (lib/earnings-estimate.ts):
 * the same next report and past reactions the full card reads
 * (lib/earnings-move-server.ts loadRelease, loadEvents). Shown only when no
 * stored straddle covers the report; where one does, the full card is the
 * answer and this returns none. Server only (service role reads).
 */

import { nyDate } from "../../../packages/engine/src/study/earnings-events.ts";
import { buildEarningsCard } from "./earnings-move";
import { EARNINGS_MOVE_PARAMS, cardStraddleFrom, loadEvents, loadRelease, readStraddleRows } from "./earnings-move-server";
import { NO_OPTIONS_REASONS, buildEstimateCard, type EstimateResult } from "./earnings-estimate";
import { readListingStart } from "./prices-api";
import { getSupabaseAdmin } from "./supabase-admin";

/** The estimate card for a ticker now, or null with the reason. Data errors throw (the route says a source did not answer). */
export async function loadEarningsEstimateCard(ticker: string, nowMs: number, signal: AbortSignal): Promise<EstimateResult> {
  const release = await loadRelease(ticker, nowMs, signal);
  const early = buildEstimateCard({ ticker, nowMs, release, history: [] });
  // Nothing else is read unless the date rules pass (they stop only at the history then).
  if (!release || !early.reason?.startsWith("only ")) return early;
  const rows = await readStraddleRows(ticker, nyDate(nowMs));
  const straddle = cardStraddleFrom(rows, release, nowMs);
  // A straddle that covers this report means options data: the full card (GET /api/earnings-move) answers instead.
  const full = buildEarningsCard({ ticker, nowMs, release, straddle, closes: [], skipDays: new Set(), history: [], params: EARNINGS_MOVE_PARAMS });
  if (!NO_OPTIONS_REASONS.includes(full.reason ?? "")) return { card: null, reason: "options data covers this report" };
  const ev = await loadEvents(ticker, readListingStart(getSupabaseAdmin(), ticker));
  return buildEstimateCard({ ticker, nowMs, release, history: ev.history });
}
