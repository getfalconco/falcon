/**
 * Where the panel's records come from:
 *
 *   db      the Kestrel tables
 *           (apps/web/supabase/migrations/20261231_kestrel_ops.sql), read over KESTREL_DATABASE_URL (the read-only
 *           kestrel_web role) or else DATABASE_URL. Used once the tables exist.
 *   seed    a generated example run of the experiment (seed.ts), outside
 *           production only, while the tables do not exist. Every page says so.
 *   absent  production without the tables: empty pages and a notice.
 *
 * KESTREL_SOURCE=seed or =db forces one (seed is refused in production).
 * Server only.
 */

import type { Viewer } from "./access";
import type {
  CostRecord,
  Decision,
  DecisionSummary,
  Deviation,
  DeviationType,
  Experiment,
  ExperimentStatus,
  FreezeCheckRecord,
  FreezeValues,
  FreshnessReading,
  Portfolio,
  RunRecord,
  StatusEvent,
  Trade,
} from "./types";

export type SourceMode = "db" | "seed" | "absent";

export interface KestrelSource {
  mode: SourceMode;
  experiment(): Promise<Experiment | null>;
  portfolios(): Promise<Portfolio[]>;
  runs(): Promise<RunRecord[]>;
  costs(): Promise<CostRecord[]>;
  decisions(): Promise<DecisionSummary[]>;
  decision(id: string): Promise<{ decision: Decision; trades: Trade[] } | null>;
  freezeChecks(): Promise<FreezeCheckRecord[]>;
  /** The values committed in the pre-registration. */
  committedFreeze(): Promise<FreezeValues | null>;
  /** The values the jobs reported running with (newest run that recorded them). */
  runningFreeze(): Promise<FreezeValues | null>;
  freshness(nowMs: number): Promise<FreshnessReading[]>;
  deviations(): Promise<Deviation[]>;
  statusEvents(): Promise<StatusEvent[]>;
  /** Pause or resume, and its deviation entry, in one transaction. */
  setStatus(input: { status: ExperimentStatus; reason: string; viewer: Viewer }): Promise<void>;
  addDeviation(input: { type: DeviationType; description: string; viewer: Viewer }): Promise<void>;
  /** Claims an alert key once (dedupe); true when this call claimed it. */
  claimAlert(key: string, kind: string, message: string): Promise<boolean>;
}

export const ABSENT: KestrelSource = {
  mode: "absent",
  experiment: async () => null,
  portfolios: async () => [],
  runs: async () => [],
  costs: async () => [],
  decisions: async () => [],
  decision: async () => null,
  freezeChecks: async () => [],
  committedFreeze: async () => null,
  runningFreeze: async () => null,
  freshness: async () => [],
  deviations: async () => [],
  statusEvents: async () => [],
  setStatus: async () => {
    throw new Error("The Kestrel tables do not exist yet.");
  },
  addDeviation: async () => {
    throw new Error("The Kestrel tables do not exist yet.");
  },
  claimAlert: async () => false,
};

/** The source for this request. */
export async function kestrelSource(): Promise<KestrelSource> {
  const forced = process.env.KESTREL_SOURCE?.trim();
  const production = process.env.NODE_ENV === "production";
  const seedAllowed = !production;
  if (forced === "seed" && seedAllowed) return (await import("./seed")).seedSource();
  const { dbSource } = await import("./db");
  const db = await dbSource();
  if (db) return db;
  if (forced === "db" || !seedAllowed) return ABSENT;
  return (await import("./seed")).seedSource();
}
