/** @falcon/collectors: data in, typed rows out. Nothing is stored. */

export { loadEnvFile, parseEnv, type Env } from "./shared/env.ts";
export { BudgetError, SpendGuard } from "./shared/spend.ts";
export { DatabentoClient, databentoClient } from "./shared/databento.ts";
export { loadUniverse, universeOf } from "./universe.ts";
export { parseLines, Rows, type Line } from "./rows.ts";

export { collectNews, fetchTickerNames, fetchUniverse, withoutClickbait, type NewsCursor, type NewsRow, type SweepOptions, type SweepResult } from "./sources/news/collect.ts";
export { collectFilings, type FilingRow, type FilingsCursor, type FilingSweepOptions, type FilingSweepResult, type PendingFiling } from "./sources/filings/collect.ts";
export { collectOptions, type DailyOptions, type DailySummary } from "./sources/options/collect.ts";
export { yahooMarketData } from "./sources/options/market.ts";
export type { OptionsRow } from "./sources/options/rows.ts";
export { collectPrices, pricesUniverse, type PricesOptions, type PricesSummary } from "./sources/prices/collect.ts";
export { detectRelistings } from "./sources/prices/listings.ts";
export type { PriceRow } from "./sources/prices/types.ts";
export { collectShortInterest, type ShortInterestOptions, type ShortInterestResult } from "./sources/short-interest/collect.ts";
export type { ShortRecord } from "./sources/short-interest/math.ts";
export { collectAttention, type AttentionOptions, type AttentionResult, type AttentionRow, type AttentionState } from "./sources/attention/collect.ts";
export { collectCalendar, type CalendarOptions, type CalendarReport } from "./sources/calendar/collect.ts";
export type { CalendarType, MarketEvent } from "./sources/calendar/events.ts";
export { inScope } from "./sources/calendar/scope.ts";
export { backfillChokepoints, collectChokepoints, dailyNowcast, type ChokepointOptions, type RunReport } from "./sources/chokepoints/collect.ts";
export type { CrossingRecord, RunRecord } from "./sources/chokepoints/types.ts";

export { classifyNews, planClassification, type ClassifyOptions, type ClassifyState } from "./analysis/classify/run.ts";
export type { ClassificationRecord } from "./analysis/classify/classify.ts";
export type { Story } from "./analysis/classify/stories.ts";
export { collectEvents, type DroppedRow, type EventRow, type EventsOptions, type EventsResult } from "./analysis/events/run.ts";
export { finnhubNews } from "./analysis/events/news.ts";
export { estimateProcessing, processStories, type ProcessInput, type ProcessOptions } from "./analysis/process/run.ts";
export type { ProcessData, ProcessUniverse } from "./analysis/process/data.ts";
export type { Analyzed } from "./analysis/process/dedupe.ts";
export type { ProcessResult } from "./analysis/process/types.ts";
export { measureLabels, fetchEtfBars, ALL_ETFS, type OutcomeRow } from "./analysis/score/measure.ts";
export { scoreClaimWindow } from "./analysis/score/claim-score.ts";
export { linkStats, promotionDecision } from "./analysis/score/link-learning.ts";
export { computeFalconV2, lockCandidates, lockRowOf, resolveLock, summarizeLocks } from "./analysis/forecast/earnings-lock.ts";
export { v2Forecast } from "./analysis/forecast/earnings-move.ts";
export { anthropicClient, worstCaseUsd } from "./shared/anthropic.ts";
export { buildHeadline, filingDocumentText, filingFolder, filingIndexUrl, htmlBlocks, parseHeader, pickDocuments, pressRelease } from "./shared/edgar.ts";
export { extractPdufa } from "./sources/calendar/pdufa.ts";
