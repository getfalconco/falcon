/**
 * Reads Falcon's AIS nowcast for GET /api/chokepoints (lib/chokepoints/server.ts):
 * the daily rows the GitHub Actions job (.github/workflows/chokepoint-ais.yml,
 * packages/engine/src/chokepoint-ais) stores per chokepoint, raw AIS
 * crossings and the estimate calibrated to IMF PortWatch.
 *
 * Where the rows come from, first that has them:
 *   stored  public.chokepoint_transits_ais (migration 20261206_chokepoint_ais.sql).
 *   cache   packages/engine/.cache/chokepoint-ais/store.json, written by a
 *           local run of the job: development without the table (never in
 *           production).
 * Neither: no nowcast, and the chokepoint numbers are PortWatch's alone. A
 * failure here never fails the chokepoints answer. Server only.
 */

import fs from "node:fs";
import path from "node:path";
import pg from "pg";
import type { NowcastDay } from "./stats";

export type NowcastCalibration = { factor: number | null; overlapDays: number | null; share: number | null; reason: string };
export type NowcastRead = {
  source: "stored" | "cache" | "none";
  byId: Map<string, { days: NowcastDay[]; calibration: NowcastCalibration | null }>;
  computedAt: string | null;
};

const DAYS = 21;
const LOCAL_STORE = path.resolve(process.cwd(), "..", "..", "packages", "engine", ".cache", "chokepoint-ais", "store.json");

let pool: pg.Pool | null = null;
function db(): pg.Pool | null {
  const url = process.env.DATABASE_URL;
  if (!url) return null;
  if (!pool) {
    const local = /@(localhost|127\.0\.0\.1)(:|\/)/.test(url);
    pool = new pg.Pool({ connectionString: url, ssl: local ? false : { rejectUnauthorized: false }, max: 2, idleTimeoutMillis: 10_000, connectionTimeoutMillis: 8_000 });
    pool.on("error", () => undefined);
  }
  return pool;
}

type Row = {
  chokepointId: string;
  date: string;
  raw: number;
  rawTanker: number;
  calibrated: number | null;
  calibratedTanker: number | null;
  factor: number | null;
  status: NowcastDay["status"];
  coverage: { factor?: number | null; overlapDays?: number; share?: number | null; reason?: string } | null;
  computedAt?: string;
};

function group(rows: Row[]): NowcastRead["byId"] {
  const byId: NowcastRead["byId"] = new Map();
  const sorted = [...rows].sort((a, b) => (a.date < b.date ? -1 : 1));
  for (const r of sorted) {
    const entry = byId.get(r.chokepointId) ?? { days: [], calibration: null };
    entry.days.push({ date: r.date, raw: r.raw, rawTanker: r.rawTanker, estimate: r.calibrated, tankerEstimate: r.calibratedTanker, factor: r.factor, status: r.status });
    // The newest day's calibration (complete or not) speaks for the chokepoint.
    if (r.coverage) entry.calibration = { factor: r.coverage.factor ?? null, overlapDays: r.coverage.overlapDays ?? null, share: r.coverage.share ?? null, reason: r.coverage.reason ?? "" };
    byId.set(r.chokepointId, entry);
  }
  return byId;
}

async function fromTable(): Promise<NowcastRead | null> {
  const p = db();
  if (!p) return null;
  try {
    const res = await p.query(
      `select chokepoint_id, date::text as date, n_total, n_tanker, calibrated, calibrated_tanker, factor, status, coverage, computed_at
         from public.chokepoint_transits_ais where date >= current_date - $1::int order by date`,
      [DAYS],
    );
    if (!res.rows.length) return null;
    const rows: Row[] = res.rows.map((r) => ({
      chokepointId: r.chokepoint_id,
      date: r.date,
      raw: r.n_total,
      rawTanker: r.n_tanker,
      calibrated: r.calibrated,
      calibratedTanker: r.calibrated_tanker,
      factor: r.factor,
      status: r.status,
      coverage: r.coverage,
    }));
    const computedAt = res.rows.reduce<string | null>((m, r) => {
      const t = new Date(r.computed_at).toISOString();
      return !m || t > m ? t : m;
    }, null);
    return { source: "stored", byId: group(rows), computedAt };
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code !== "42P01") console.warn("[chokepoints] nowcast read failed:", (e instanceof Error ? e.message : String(e)).replace(/postgres(ql)?:\/\/\S+/g, "postgres://***").slice(0, 160));
    return null;
  }
}

function fromLocalStore(): NowcastRead | null {
  if (process.env.NODE_ENV === "production") return null;
  try {
    const body = JSON.parse(fs.readFileSync(LOCAL_STORE, "utf8")) as { updatedAt?: string; daily?: Row[] };
    const cut = new Date(Date.now() - DAYS * 86_400_000).toISOString().slice(0, 10);
    const rows = (body.daily ?? []).filter((r) => r.date >= cut);
    if (!rows.length) return null;
    return { source: "cache", byId: group(rows), computedAt: body.updatedAt ?? null };
  } catch {
    return null;
  }
}

/** The nowcast rows of the last three weeks per chokepoint id; empty when there are none. */
export async function readNowcast(): Promise<NowcastRead> {
  return (await fromTable()) ?? fromLocalStore() ?? { source: "none", byId: new Map(), computedAt: null };
}
