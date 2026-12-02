/**
 * Where the chokepoint AIS count keeps its crossings, runs and daily rows.
 *
 *   db    Supabase: public.chokepoint_ais_crossings, public.chokepoint_ais_runs
 *         and public.chokepoint_transits_ais (migration
 *         apps/web/supabase/migrations/20261206_chokepoint_ais.sql), via
 *         DATABASE_URL. The GitHub Actions job uses this.
 *   file  packages/engine/.cache/chokepoint-ais/store.json: local runs and
 *         development without the tables. GET /api/chokepoints reads its
 *         `daily` rows when the table is missing (never in production).
 */

import fs from "node:fs";
import path from "node:path";
import pg from "pg";
import { ENGINE_ROOT } from "../http.ts";
import type { Category, NowcastRow } from "./calibrate.ts";

export type CrossingRecord = {
  gate: string;
  mmsi: number;
  /** Epoch ms. */
  t: number;
  dir: 1 | -1;
  dirLabel: string;
  type: number | null;
  category: Category;
  length: number | null;
  beam: number | null;
  name: string | null;
  method: "snapshot" | "track" | "backfill";
};

export type RunRecord = {
  /** The watched window, epoch ms. */
  from: number;
  to: number;
  mode: "live" | "backfill";
  calls: number;
  tracks: number;
  crossings: number;
  /** The gates this run watched; null for all of them. */
  gateIds: string[] | null;
};

export interface Store {
  crossingsSince(since: number): Promise<CrossingRecord[]>;
  addCrossings(list: CrossingRecord[]): Promise<number>;
  runsSince(since: number): Promise<RunRecord[]>;
  addRun(run: RunRecord): Promise<void>;
  writeDaily(rows: NowcastRow[]): Promise<void>;
  close(): Promise<void>;
}

export const CACHE_DIR = path.join(ENGINE_ROOT, ".cache", "chokepoint-ais");
export const FILE_STORE = path.join(CACHE_DIR, "store.json");
export const STATE_FILE = path.join(CACHE_DIR, "state.json");
const KEEP_MS = 60 * 86_400_000;

type FileBody = { updatedAt: string; crossings: CrossingRecord[]; runs: RunRecord[]; daily: NowcastRow[] };

export class FileStore implements Store {
  private body: FileBody;
  constructor(readonly file = FILE_STORE) {
    try {
      this.body = JSON.parse(fs.readFileSync(file, "utf8")) as FileBody;
    } catch {
      this.body = { updatedAt: new Date().toISOString(), crossings: [], runs: [], daily: [] };
    }
  }
  private save() {
    const cut = Date.now() - KEEP_MS;
    this.body.crossings = this.body.crossings.filter((c) => c.t >= cut);
    this.body.runs = this.body.runs.filter((r) => r.to >= cut);
    this.body.updatedAt = new Date().toISOString();
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(this.body));
  }
  async crossingsSince(since: number) {
    return this.body.crossings.filter((c) => c.t >= since);
  }
  async addCrossings(list: CrossingRecord[]) {
    const keys = new Set(this.body.crossings.map((c) => `${c.gate}|${c.mmsi}|${c.t}`));
    let n = 0;
    for (const c of list)
      if (!keys.has(`${c.gate}|${c.mmsi}|${c.t}`)) {
        this.body.crossings.push(c);
        n++;
      }
    this.save();
    return n;
  }
  async runsSince(since: number) {
    return this.body.runs.filter((r) => r.to >= since);
  }
  async addRun(run: RunRecord) {
    this.body.runs.push(run);
    this.save();
  }
  async writeDaily(rows: NowcastRow[]) {
    const keep = this.body.daily.filter((d) => !rows.some((r) => r.chokepointId === d.chokepointId && r.date === d.date));
    this.body.daily = [...keep, ...rows].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.chokepointId.localeCompare(b.chokepointId)));
    this.save();
  }
  async close() {}
}

export class PgStore implements Store {
  private pool: pg.Pool;
  constructor(url: string) {
    const local = /@(localhost|127\.0\.0\.1)(:|\/)/.test(url);
    this.pool = new pg.Pool({ connectionString: url, ssl: local ? false : { rejectUnauthorized: false }, max: 2 });
    this.pool.on("error", () => undefined);
  }
  async crossingsSince(since: number) {
    const res = await this.pool.query(
      `select chokepoint_id, mmsi, crossed_at, direction, direction_label, ship_type, category, length_m, beam_m, name, method
         from public.chokepoint_ais_crossings where crossed_at >= $1`,
      [new Date(since).toISOString()],
    );
    return res.rows.map(
      (r): CrossingRecord => ({
        gate: r.chokepoint_id,
        mmsi: Number(r.mmsi),
        t: new Date(r.crossed_at).getTime(),
        dir: r.direction > 0 ? 1 : -1,
        dirLabel: r.direction_label,
        type: r.ship_type,
        category: r.category,
        length: r.length_m,
        beam: r.beam_m,
        name: r.name,
        method: r.method,
      }),
    );
  }
  async addCrossings(list: CrossingRecord[]) {
    let n = 0;
    for (let i = 0; i < list.length; i += 200) {
      const chunk = list.slice(i, i + 200);
      const values: unknown[] = [];
      const rows = chunk.map((c, j) => {
        values.push(c.gate, c.mmsi, new Date(c.t).toISOString(), c.dir, c.dirLabel, c.type, c.category, c.length, c.beam, c.name, c.method);
        const o = j * 11;
        return `(${Array.from({ length: 11 }, (_, k) => `$${o + k + 1}`).join(",")})`;
      });
      const res = await this.pool.query(
        `insert into public.chokepoint_ais_crossings (chokepoint_id, mmsi, crossed_at, direction, direction_label, ship_type, category, length_m, beam_m, name, method)
         values ${rows.join(",")} on conflict do nothing`,
        values,
      );
      n += res.rowCount ?? 0;
    }
    return n;
  }
  async runsSince(since: number) {
    const res = await this.pool.query(
      `select window_from, window_to, mode, calls, tracks, crossings, gate_ids from public.chokepoint_ais_runs where window_to >= $1`,
      [new Date(since).toISOString()],
    );
    return res.rows.map(
      (r): RunRecord => ({ from: new Date(r.window_from).getTime(), to: new Date(r.window_to).getTime(), mode: r.mode, calls: r.calls, tracks: r.tracks, crossings: r.crossings, gateIds: r.gate_ids ?? null }),
    );
  }
  async addRun(run: RunRecord) {
    await this.pool.query(
      `insert into public.chokepoint_ais_runs (window_from, window_to, mode, calls, tracks, crossings, gate_ids) values ($1, $2, $3, $4, $5, $6, $7)`,
      [new Date(run.from).toISOString(), new Date(run.to).toISOString(), run.mode, run.calls, run.tracks, run.crossings, run.gateIds],
    );
  }
  async writeDaily(rows: NowcastRow[]) {
    for (let i = 0; i < rows.length; i += 200) {
      const chunk = rows.slice(i, i + 200);
      const values: unknown[] = [];
      const tuples = chunk.map((r, j) => {
        values.push(
          r.chokepointId,
          r.date,
          r.raw,
          r.rawTanker,
          r.rawCargo,
          r.rawOther,
          JSON.stringify({ direction: r.byDirection, size: r.bySize }),
          r.observedHours,
          r.calibrated,
          r.calibratedTanker,
          r.factor,
          r.status,
          JSON.stringify(r.coverage),
        );
        const o = j * 13;
        return `(${Array.from({ length: 13 }, (_, k) => `$${o + k + 1}`).join(",")}, now())`;
      });
      await this.pool.query(
        `insert into public.chokepoint_transits_ais
           (chokepoint_id, date, n_total, n_tanker, n_cargo, n_other, by_type, observed_hours, calibrated, calibrated_tanker, factor, status, coverage, computed_at)
         values ${tuples.join(",")}
         on conflict (chokepoint_id, date) do update set
           n_total = excluded.n_total, n_tanker = excluded.n_tanker, n_cargo = excluded.n_cargo, n_other = excluded.n_other,
           by_type = excluded.by_type, observed_hours = excluded.observed_hours, calibrated = excluded.calibrated,
           calibrated_tanker = excluded.calibrated_tanker, factor = excluded.factor, status = excluded.status,
           coverage = excluded.coverage, computed_at = excluded.computed_at`,
        values,
      );
    }
  }
  async close() {
    await this.pool.end();
  }
}
