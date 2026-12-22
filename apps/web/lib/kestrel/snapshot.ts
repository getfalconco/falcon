/**
 * Everything the Overview needs, read from the source and computed in code.
 * Server only.
 */

import { budgetStatus, banners, freshnessStatus, totalCost, type Banner, type BudgetStatus, type FreshnessStatus } from "./health";
import { compareFreeze, type FreezeResult } from "./freeze";
import { currentStatus, dayNumber, jobHealth, nyDay, runRows, type JobHealth } from "./schedule";
import { webhookConfigured } from "./alerts";
import type { KestrelSource } from "./source";
import type { Experiment, FreezeValues, RunRow, StatusEvent } from "./types";

export type Snapshot = {
  nowMs: number;
  experiment: Experiment | null;
  day: number;
  status: ReturnType<typeof currentStatus>;
  statusEvents: StatusEvent[];
  rows: RunRow[];
  health: JobHealth[];
  freeze: FreezeResult | null;
  committed: FreezeValues | null;
  running: FreezeValues | null;
  budget: BudgetStatus | null;
  freshness: FreshnessStatus[];
  banners: Banner[];
  webhook: boolean;
};

export async function loadSnapshot(src: KestrelSource, nowMs = Date.now()): Promise<Snapshot> {
  const [experiment, records, statusEvents, costs, committed, running, readings] = await Promise.all([
    src.experiment(),
    src.runs(),
    src.statusEvents(),
    src.costs(),
    src.committedFreeze(),
    src.runningFreeze(),
    src.freshness(nowMs),
  ]);
  const status = currentStatus(statusEvents);
  const rows = experiment ? runRows({ experiment, records, statusEvents, nowMs }) : [];
  const health = experiment ? jobHealth(rows, experiment, nowMs) : [];
  const freeze = committed || running ? compareFreeze(committed, running) : null;
  const budget = experiment ? budgetStatus(totalCost(costs), experiment.budgetUsd) : null;
  const freshness = readings.map((r) => freshnessStatus(r, nowMs));
  const webhook = webhookConfigured();
  return {
    nowMs,
    experiment,
    day: experiment ? dayNumber(experiment, nowMs) : 0,
    status,
    statusEvents,
    rows,
    health,
    freeze,
    committed,
    running,
    budget,
    freshness,
    webhook,
    banners: experiment
      ? banners({ rows, freeze, budget, freshness, paused: status.status === "paused" ? status : null, webhookConfigured: webhook, nowMs })
      : [],
  };
}

export const today = (nowMs: number) => nyDay(nowMs);
