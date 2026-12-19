/**
 * What the office's handlers reach outside the database: the model, the
 * stored market data (fund/data.ts, read-only, every read bounded by asOf),
 * Yahoo's quote summary (sector, business, a fund's top holdings, earnings
 * quarters) and Falcon's point-in-time filing graph. Built once per process
 * from the environment (DATABASE_URL, ANTHROPIC_API_KEY); tests and the web
 * route swap parts with setOfficeDeps. Handlers stay plain objects, so the
 * registry (index.ts) is one line per queue.
 */

import fs from "node:fs";
import path from "node:path";
import { env } from "../../env.ts";
import { pgFundData, type FundData } from "../../fund/data.ts";
import { ENGINE_ROOT } from "../../http.ts";
import { anthropicOfficeModel, mockOfficeModel, type OfficeModel } from "./model.ts";
import { yahooQuoteSummary } from "./yahoo.ts";

/** One edge of packages/engine/data/graph-pit.json (the fields read here). */
export type GraphEdge = {
  id?: string;
  from: string;
  to: string | null;
  toName?: string | null;
  category: string;
  tier: string;
  firstSeen: { filedAt: string } | string;
  endedAt: string | null;
};

export type OfficeDeps = {
  model: OfficeModel;
  /** Stored prices, stories, calendars and analogs (one read-only pool per process). */
  data(): FundData;
  /** Yahoo quoteSummary modules for a symbol (null when Yahoo has nothing or cannot be reached). */
  quoteSummary(symbol: string, modules: string, signal?: AbortSignal): Promise<Record<string, unknown> | null>;
  /** The filing graph's edges (suppliers, customers), for shared-supplier checks. */
  graphEdges(): Promise<readonly GraphEdge[]>;
  now(): Date;
};

let current: OfficeDeps | null = null;
let fundData: FundData | null = null;
let edges: readonly GraphEdge[] | null = null;

/**
 * The model the environment gives: Anthropic with a key; without one the mock
 * only outside production. In production a missing key gives a model whose
 * every call fails, so no job ever stores a mock document. Pure.
 */
export function defaultOfficeModel(key: string | null, nodeEnv: string | undefined): OfficeModel {
  if (key) return anthropicOfficeModel(key);
  if (nodeEnv !== "production") return mockOfficeModel();
  return {
    dryRun: false,
    async call() {
      throw new Error("ANTHROPIC_API_KEY is not set");
    },
  };
}

function defaults(): OfficeDeps {
  return {
    model: defaultOfficeModel(env("ANTHROPIC_API_KEY"), process.env.NODE_ENV),
    data() {
      if (!fundData) {
        const url = env("DATABASE_URL");
        if (!url) throw new Error("DATABASE_URL is not set");
        fundData = pgFundData(url);
      }
      return fundData;
    },
    quoteSummary: yahooQuoteSummary,
    async graphEdges() {
      if (!edges) {
        try {
          edges = (JSON.parse(fs.readFileSync(path.join(ENGINE_ROOT, "data", "graph-pit.json"), "utf8")) as { edges: GraphEdge[] }).edges ?? [];
        } catch {
          edges = [];
        }
      }
      return edges;
    },
    now: () => new Date(),
  };
}

/** The handlers' dependencies (built from the environment on first use). */
export function officeDeps(): OfficeDeps {
  if (!current) current = defaults();
  return current;
}

/** Replaces parts (tests; the web route gives the bundled graph). */
export function setOfficeDeps(patch: Partial<OfficeDeps>): OfficeDeps {
  current = { ...officeDeps(), ...patch };
  return current;
}

/** Closes what the defaults opened (the worker's shutdown). */
export async function closeOfficeDeps(): Promise<void> {
  const d = fundData;
  fundData = null;
  if (d) await d.close().catch(() => undefined);
}

/** Back to the environment's defaults (tests). */
export function resetOfficeDeps(): void {
  current = null;
}
