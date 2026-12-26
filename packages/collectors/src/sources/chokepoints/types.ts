import type { Category } from "./calibrate.ts";

/** A ship crossing a gate. */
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
