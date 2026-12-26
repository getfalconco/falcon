/**
 * Falcon's chokepoint AIS count, and the daily nowcast it makes.
 *
 * Live run (collectChokepoints; meant to run hourly), per gate (gates.ts):
 *   1. Snapshot: one Open Waters area call for cargo ships and tankers within
 *      reachKm of the gate, heard since the last run (plus 20 minutes).
 *   2. Ships seen before (the `state` an earlier run returned) whose side of
 *      the gate changed: the straight line between the two fixes crossing the
 *      gate is a crossing; when it misses the gate, the ship's track between
 *      them decides.
 *   3. Ships new to the gate and moving away from it (so they may have just
 *      crossed): their track since the last run decides.
 *   4. Ships seen last run heading for the gate and absent now (gone past
 *      the snapshot area while the run was late): looked up by MMSI.
 * Crossings are deduped per ship and gate (one passage per DEDUPE_HOURS)
 * against the `recent` ones the caller passes in.
 *
 * Nothing is stored. A first run has no earlier fixes, so only rule 3 finds
 * crossings: the count needs the state of the run before.
 *
 * Backfill (backfillChokepoints): ships whose last position is within
 * BACKFILL_KM of a gate and heard in the last N days, each one's N-day
 * track. Open Waters can only list ships by where they are now, so ships
 * that crossed and sailed on are missed, more so the further back the day:
 * a backfill undercounts its older days. Used to check the counter, not to
 * calibrate.
 *
 * The daily rows (dailyNowcast: raw count, calibrated estimate, factor,
 * coverage for the last 40 days against IMF PortWatch, calibrate.ts) need the
 * crossings and runs of the last DAILY_DAYS + 30 days: whoever keeps them
 * passes them in.
 */

import type { Env } from "../../shared/env.ts";
import { addDays, calibrate, categoryOf, nowcastRow, observedHoursByDay, sizeClass, type NowcastRow, type OurDay, type PortWatchDay } from "./calibrate.ts";
import { GATES, REACH_KM, type Gate } from "./gates.ts";
import { boxArea, crossingsOnPath, dedupeCrossings, distanceToGateKm, gateBox, receding, sideOf, type Fix } from "./geo.ts";
import { OpenWaters, portWatchDaily, type Ship } from "./sources.ts";
import type { CrossingRecord, RunRecord } from "./types.ts";

const H = 3_600_000;
const MIN = 60_000;
/** A run more than this after the last one starts afresh (the ships in the state have moved on). */
const MAX_LOOKBACK_MS = 6 * H;
const FIRST_LOOKBACK_MS = 90 * MIN;
/** Track calls in one live run at most; nearest the gate first. */
export const MAX_TRACKS = 300;
/** By-MMSI lookups (10 ships each) in one live run at most. */
const MAX_LOOKUPS = 10;
/** A ship not heard for this long leaves the state. */
const STATE_TTL_MS = 36 * H;
export const BACKFILL_KM = 150;
const BACKFILL_PER_GATE = 600;
export const DAILY_DAYS = 40;

export type Anchor = { lon: number; lat: number; t: number; side: 1 | -1; lastSeen: number; approaching: boolean };
export type State = { version: 1; lastRunAt: number | null; gates: Record<string, Record<string, Anchor>> };

export const emptyState = (): State => ({ version: 1, lastRunAt: null, gates: {} });

type TrackJob = { gate: Gate; ship: Ship; from: number; to: number; priority: number };
type Found = { gate: Gate; ship: Ship; t: number; dir: 1 | -1; method: CrossingRecord["method"] };

function record(f: Found): CrossingRecord {
  return {
    gate: f.gate.id,
    mmsi: f.ship.mmsi,
    t: f.t,
    dir: f.dir,
    dirLabel: f.dir === 1 ? f.gate.dirs[0] : f.gate.dirs[1],
    type: f.ship.type,
    category: categoryOf(f.ship.type),
    length: f.ship.length,
    beam: f.ship.beam,
    name: f.ship.name,
    method: f.method,
  };
}

/** Boxes of at most `max` square degrees covering `box` (halved along the longer side). */
export function splitBox(box: [number, number, number, number], max = 100): [number, number, number, number][] {
  if (boxArea(box) <= max) return [box];
  const [w, s, e, n] = box;
  if (e - w >= n - s) {
    const m = (w + e) / 2;
    return [...splitBox([w, s, m, n], max), ...splitBox([m, s, e, n], max)];
  }
  const m = (s + n) / 2;
  return [...splitBox([w, s, e, m], max), ...splitBox([w, m, e, n], max)];
}

/** Ships in a box; a truncated answer is split in four, `depth` times at most. */
async function shipsIn(ow: OpenWaters, box: [number, number, number, number], maxAge: string, depth: number): Promise<Ship[]> {
  const out = new Map<number, Ship>();
  for (const b of splitBox(box)) {
    const r = await ow.area(b, maxAge);
    if (r.truncated && depth > 0) {
      const [w, s, e, n] = b;
      const mx = (w + e) / 2;
      const my = (s + n) / 2;
      for (const q of [[w, s, mx, my], [mx, s, e, my], [w, my, mx, n], [mx, my, e, n]] as [number, number, number, number][])
        for (const sh of await shipsIn(ow, q, maxAge, depth - 1)) out.set(sh.mmsi, sh);
    } else for (const sh of r.ships) out.set(sh.mmsi, sh);
  }
  return [...out.values()];
}

const ageText = (ms: number) => `${Math.max(1, Math.ceil(ms / MIN))}m`;

export type RunReport = {
  /** New crossings, deduped against `recent`. */
  crossings: CrossingRecord[];
  /** What the run watched: the daily rows need it for the observed hours. */
  run: RunRecord;
  /** Pass it to the next run. */
  state: State;
  byGate: Record<string, number>;
  skippedTracks: number;
  errors: string[];
};

export type ChokepointOptions = {
  /** OPENWATERS_API_KEY and OPENWATERS_USER_AGENT, both optional. */
  env?: Env;
  gates?: Gate[];
  /** An earlier run's `state`. */
  state?: State;
  /** Crossings of the last 48 hours, so a passage is not counted twice. */
  recent?: readonly CrossingRecord[];
  client?: OpenWaters;
  log?: (line: string) => void;
};

/** One live run over the gates. */
export async function collectChokepoints(opts: ChokepointOptions = {}): Promise<RunReport> {
  const gates = opts.gates ?? GATES;
  const ow = opts.client ?? new OpenWaters(opts.env);
  const log = opts.log ?? (() => undefined);
  const state: State = opts.state ? structuredClone(opts.state) : emptyState();
  const now = Date.now();
  const all = gates.length === GATES.length;
  const fresh = state.lastRunAt !== null && now - state.lastRunAt <= MAX_LOOKBACK_MS;
  const lookback = fresh ? now - state.lastRunAt! + 20 * MIN : FIRST_LOOKBACK_MS;
  const windowFrom = fresh ? state.lastRunAt! : now - 60 * MIN;
  const maxAge = ageText(lookback);
  const errors: string[] = [];
  const found: Found[] = [];
  const jobs: TrackJob[] = [];
  const absent: { gate: Gate; mmsi: number }[] = [];

  /** Compares a new fix with the ship's anchor; queues a track when the straight line cannot decide. */
  const compare = (g: Gate, st: Record<string, Anchor>, ship: Ship, reach: number) => {
    const key = String(ship.mmsi);
    let prev = st[key];
    if (prev && now - prev.lastSeen > STATE_TTL_MS) prev = undefined;
    if (prev && ship.t <= prev.lastSeen) return;
    const pos: [number, number] = [ship.lon, ship.lat];
    const side = sideOf(g, pos);
    const approaching = !receding(g, pos, ship.sog, ship.cog) && (ship.sog ?? 0) >= 1;
    if (prev) {
      if (side !== 0 && side !== prev.side) {
        const hits = crossingsOnPath(g, [prev, { lon: ship.lon, lat: ship.lat, t: ship.t }]);
        if (hits.length) for (const h of hits) found.push({ gate: g, ship, t: h.t, dir: h.dir, method: "snapshot" });
        else jobs.push({ gate: g, ship, from: prev.t - 10 * MIN, to: ship.t + MIN, priority: 0 });
      }
      st[key] = side !== 0 ? { lon: ship.lon, lat: ship.lat, t: ship.t, side, lastSeen: ship.t, approaching } : { ...prev, lastSeen: ship.t, approaching };
      return;
    }
    const dist = distanceToGateKm(g, pos);
    if (dist <= reach && receding(g, pos, ship.sog, ship.cog)) jobs.push({ gate: g, ship, from: ship.t - lookback - 10 * MIN, to: ship.t + MIN, priority: dist });
    if (side !== 0) st[key] = { lon: ship.lon, lat: ship.lat, t: ship.t, side, lastSeen: ship.t, approaching };
  };

  for (const g of gates) {
    const reach = g.reachKm ?? REACH_KM;
    const st = (state.gates[g.id] ??= {});
    let ships: Ship[];
    try {
      ships = await shipsIn(ow, gateBox(g, reach), maxAge, 1);
    } catch (e) {
      errors.push(`${g.id} snapshot: ${e instanceof Error ? e.message : String(e)}`);
      continue;
    }
    const seen = new Set<string>();
    for (const ship of ships) {
      seen.add(String(ship.mmsi));
      compare(g, st, ship, reach);
    }
    for (const [key, a] of Object.entries(st))
      if (!seen.has(key) && a.approaching && state.lastRunAt !== null && a.lastSeen >= state.lastRunAt - 2 * H) absent.push({ gate: g, mmsi: Number(key) });
  }

  // Ships last seen heading for a gate and not in its snapshot now: where are they?
  const lookups = absent.slice(0, MAX_LOOKUPS * 10);
  for (let i = 0; i < lookups.length; i += 10) {
    const batch = lookups.slice(i, i + 10);
    try {
      const ships = await ow.byMmsi(batch.map((b) => b.mmsi), maxAge);
      for (const ship of ships)
        for (const b of batch.filter((x) => x.mmsi === ship.mmsi)) compare(b.gate, state.gates[b.gate.id]!, ship, Infinity);
    } catch (e) {
      errors.push(`lookup: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  // Tracks, nearest the gate first, up to MAX_TRACKS.
  jobs.sort((a, b) => a.priority - b.priority);
  const run = jobs.slice(0, MAX_TRACKS);
  for (const j of run) {
    try {
      const fixes = await ow.track(j.ship.mmsi, j.from, j.to);
      const path: Fix[] = [...fixes];
      if (!path.some((f) => f.t === j.ship.t)) path.push({ lon: j.ship.lon, lat: j.ship.lat, t: j.ship.t });
      path.sort((a, b) => a.t - b.t);
      for (const h of crossingsOnPath(j.gate, path)) if (h.t >= j.from && h.t <= j.to) found.push({ gate: j.gate, ship: j.ship, t: h.t, dir: h.dir, method: "track" });
    } catch (e) {
      errors.push(`${j.gate.id} track ${j.ship.mmsi}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  // Forget ships not heard for a while.
  for (const st of Object.values(state.gates)) for (const [k, a] of Object.entries(st)) if (now - a.lastSeen > STATE_TTL_MS) delete st[k];

  const kept = dedupeCrossings(found.map(record), (opts.recent ?? []).filter((c) => c.t >= now - 48 * H));
  const byGate: Record<string, number> = {};
  for (const c of kept) byGate[c.gate] = (byGate[c.gate] ?? 0) + 1;
  // A run over some gates only does not move the clock for the others.
  if (all) state.lastRunAt = now;
  const run_: RunRecord = { from: windowFrom, to: now, mode: "live", calls: ow.calls, tracks: run.length, crossings: kept.length, gateIds: all ? null : gates.map((g) => g.id) };
  log(`live run: ${ow.calls} Open Waters calls, ${run.length} tracks (${jobs.length - run.length} over the cap), ${found.length} crossings found, ${kept.length} new`);
  return { crossings: kept, run: run_, state, byGate, skippedTracks: jobs.length - run.length, errors };
}

/** Backfill: every ship near each gate heard in the last `days` days, with its track (see the header for the bias). */
export async function backfillChokepoints(days: number, opts: ChokepointOptions = {}): Promise<RunReport> {
  if (!Number.isInteger(days) || days < 1 || days > 30) throw new Error("days is a whole number from 1 to 30");
  const gates = opts.gates ?? GATES;
  const ow = opts.client ?? new OpenWaters(opts.env);
  const log = opts.log ?? (() => undefined);
  const now = Date.now();
  const from = now - days * 24 * H;
  const found: Found[] = [];
  const errors: string[] = [];
  let tracks = 0;
  for (const g of gates) {
    let ships: Ship[];
    try {
      ships = await shipsIn(ow, gateBox(g, BACKFILL_KM), `${days * 24}h`, 2);
    } catch (e) {
      errors.push(`${g.id} snapshot: ${e instanceof Error ? e.message : String(e)}`);
      continue;
    }
    ships.sort((a, b) => distanceToGateKm(g, [a.lon, a.lat]) - distanceToGateKm(g, [b.lon, b.lat]));
    const take = ships.slice(0, BACKFILL_PER_GATE);
    let n = 0;
    for (const ship of take) {
      try {
        tracks++;
        const fixes = await ow.track(ship.mmsi, from, now);
        for (const h of crossingsOnPath(g, fixes)) {
          found.push({ gate: g, ship, t: h.t, dir: h.dir, method: "backfill" });
          n++;
        }
      } catch (e) {
        errors.push(`${g.id} track ${ship.mmsi}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    log(`${g.id} ${g.name}: ${ships.length} ships near the gate, ${take.length} tracks, ${n} crossings`);
  }
  const kept = dedupeCrossings(found.map(record), (opts.recent ?? []).filter((c) => c.t >= from - 24 * H));
  const byGate: Record<string, number> = {};
  for (const c of kept) byGate[c.gate] = (byGate[c.gate] ?? 0) + 1;
  const run_: RunRecord = { from, to: now, mode: "backfill", calls: ow.calls, tracks, crossings: kept.length, gateIds: gates.length === GATES.length ? null : gates.map((g) => g.id) };
  return { crossings: kept, run: run_, state: opts.state ?? emptyState(), byGate, skippedTracks: 0, errors };
}

/* ---------------------------------------------------------------- daily rows */

/** The daily rows for the last DAILY_DAYS days from crossings, runs and PortWatch. Pure. */
export function buildDaily(
  gates: Gate[],
  crossings: CrossingRecord[],
  runs: RunRecord[],
  portWatch: { id: string; date: string; total: number; tanker: number }[],
  today: string,
  opts: { backfillCounts?: boolean } = {},
): NowcastRow[] {
  const usable = runs.filter((r) => opts.backfillCounts || r.mode === "live");
  const first = addDays(today, -DAILY_DAYS);
  const rows: NowcastRow[] = [];
  for (const g of gates) {
    const observed = observedHoursByDay(usable.filter((r) => !r.gateIds || r.gateIds.includes(g.id)).map((r) => ({ from: r.from, to: r.to })));
    const pw = new Map<string, PortWatchDay>();
    for (const r of portWatch) if (r.id === g.id) pw.set(r.date, { date: r.date, total: r.total, tanker: r.tanker });
    // PortWatch's newest day is often still filling in: calibrate on the days before it.
    const pwDates = [...pw.keys()].sort();
    const pwThrough = pwDates.length >= 2 ? pwDates[pwDates.length - 2]! : null;
    const mine = crossings.filter((c) => c.gate === g.id && (opts.backfillCounts || c.method !== "backfill"));
    const byDay = new Map<string, CrossingRecord[]>();
    for (const c of mine) {
      const d = new Date(c.t).toISOString().slice(0, 10);
      const list = byDay.get(d) ?? [];
      list.push(c);
      byDay.set(d, list);
    }
    const ours = new Map<string, OurDay>();
    const counts = new Map<string, Omit<NowcastRow, "calibrated" | "calibratedTanker" | "factor" | "status" | "coverage">>();
    for (let d = addDays(first, -30); d <= today; d = addDays(d, 1)) {
      const list = byDay.get(d) ?? [];
      const hours = Math.round((observed.get(d) ?? 0) * 100) / 100;
      if (!list.length && !hours) continue;
      const commercial = list.filter((c) => c.category !== "other");
      const byDirection: Record<string, number> = {};
      const bySize: Record<string, number> = {};
      for (const c of commercial) {
        byDirection[c.dirLabel] = (byDirection[c.dirLabel] ?? 0) + 1;
        const s = sizeClass(c.length);
        bySize[s] = (bySize[s] ?? 0) + 1;
      }
      const raw = commercial.length;
      const rawTanker = commercial.filter((c) => c.category === "tanker").length;
      ours.set(d, { date: d, raw, rawTanker, observedHours: hours });
      counts.set(d, { chokepointId: g.id, date: d, raw, rawTanker, rawCargo: raw - rawTanker, rawOther: list.length - raw, byDirection, bySize, observedHours: hours });
    }
    for (const [d, c] of counts) if (d >= first) rows.push(nowcastRow(c, calibrate(d, ours, pw, pwThrough)));
  }
  return rows;
}

/** The daily rows from the caller's crossings and runs of the last DAILY_DAYS + 30 days, read against PortWatch now. */
export async function dailyNowcast(crossings: CrossingRecord[], runs: RunRecord[], opts: { gates?: Gate[]; backfillCounts?: boolean } = {}): Promise<NowcastRow[]> {
  const today = new Date().toISOString().slice(0, 10);
  const since = Date.parse(`${addDays(today, -DAILY_DAYS - 30)}T00:00:00Z`);
  const pw = await portWatchDaily(addDays(today, -DAILY_DAYS - 31));
  return buildDaily(opts.gates ?? GATES, crossings.filter((c) => c.t >= since), runs.filter((r) => r.to >= since), pw, today, opts);
}
