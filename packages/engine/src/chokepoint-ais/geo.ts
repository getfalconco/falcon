/**
 * Gate geometry for the chokepoint AIS count. Pure.
 *
 * Positions are projected onto a flat plane around the gate's midpoint
 * (equirectangular, km), which is accurate to well under 1% over the few
 * hundred km a gate spans. A ship crosses a gate when the straight line
 * between two of its positions intersects the gate segment.
 *
 * Hysteresis: a ship sitting on the line (anchored, drifting) must not count
 * each wobble. Only "definite" positions, more than HYSTERESIS_KM from the
 * gate's line, start or end a crossing; positions closer than that are
 * skipped, so a ship counts once when it gets clear on the other side.
 */

import type { Gate, LonLat } from "./gates.ts";

/** A ship position at a time (epoch ms). */
export type Fix = { lon: number; lat: number; t: number };

export type Crossing = {
  /** Epoch ms, interpolated along the segment that crosses the gate. */
  t: number;
  /** +1: the ship ended up left of a->b (gate.dirs[0]); -1: right (gate.dirs[1]). */
  dir: 1 | -1;
};

export const HYSTERESIS_KM = 0.3;
/** Two fixes further apart than this are not joined (the ship could have gone anywhere). */
export const MAX_GAP_HOURS = 36;
/** A segment implying more than this is a bad fix, not a crossing. */
export const MAX_KNOTS = 40;
/** One crossing per ship and gate within this many hours (one passage). */
export const DEDUPE_HOURS = 6;

const KM_PER_DEG_LAT = 110.574;
const KM_PER_DEG_LON_EQ = 111.32;
const KM_PER_NM = 1.852;

type Plane = { x: (p: LonLat) => number; y: (p: LonLat) => number };

function plane(g: Gate): Plane {
  const lon0 = (g.a[0] + g.b[0]) / 2;
  const lat0 = (g.a[1] + g.b[1]) / 2;
  const kx = KM_PER_DEG_LON_EQ * Math.cos((lat0 * Math.PI) / 180);
  // Longitude differences wrapped to -180..180 (the Bering gate sits near the antimeridian).
  const dlon = (lon: number) => ((((lon - lon0) % 360) + 540) % 360) - 180;
  return { x: (p) => dlon(p[0]) * kx, y: (p) => (p[1] - lat0) * KM_PER_DEG_LAT };
}

type Geo = { ax: number; ay: number; bx: number; by: number; len: number; nx: number; ny: number; pl: Plane };
const cache = new WeakMap<Gate, Geo>();
function geo(g: Gate): Geo {
  let v = cache.get(g);
  if (!v) {
    const pl = plane(g);
    const ax = pl.x(g.a);
    const ay = pl.y(g.a);
    const bx = pl.x(g.b);
    const by = pl.y(g.b);
    const len = Math.hypot(bx - ax, by - ay);
    // Unit normal pointing left of a->b.
    v = { ax, ay, bx, by, len, nx: -(by - ay) / len, ny: (bx - ax) / len, pl };
    cache.set(g, v);
  }
  return v;
}

/** Distance from the gate's (infinite) line in km: positive left of a->b, negative right. */
export function signedDistanceKm(g: Gate, p: LonLat): number {
  const q = geo(g);
  return (q.pl.x(p) - q.ax) * q.nx + (q.pl.y(p) - q.ay) * q.ny;
}

/** Distance from the gate segment itself in km. */
export function distanceToGateKm(g: Gate, p: LonLat): number {
  const q = geo(g);
  const px = q.pl.x(p);
  const py = q.pl.y(p);
  const dx = q.bx - q.ax;
  const dy = q.by - q.ay;
  const u = Math.max(0, Math.min(1, ((px - q.ax) * dx + (py - q.ay) * dy) / (q.len * q.len)));
  return Math.hypot(px - (q.ax + u * dx), py - (q.ay + u * dy));
}

/** -1, 0 (within the hysteresis band) or +1. */
export function sideOf(g: Gate, p: LonLat, hysteresisKm = HYSTERESIS_KM): -1 | 0 | 1 {
  const d = signedDistanceKm(g, p);
  return d > hysteresisKm ? 1 : d < -hysteresisKm ? -1 : 0;
}

/**
 * Where the segment p1->p2 crosses the gate segment: the fraction along
 * p1->p2 and the direction, or null when it does not (touching an end or
 * running along the line does not count).
 */
export function segmentCrossing(g: Gate, p1: LonLat, p2: LonLat): { f: number; dir: 1 | -1 } | null {
  const q = geo(g);
  const x1 = q.pl.x(p1);
  const y1 = q.pl.y(p1);
  const x2 = q.pl.x(p2);
  const y2 = q.pl.y(p2);
  const rx = x2 - x1;
  const ry = y2 - y1;
  const sx = q.bx - q.ax;
  const sy = q.by - q.ay;
  const den = rx * sy - ry * sx;
  if (Math.abs(den) < 1e-12) return null;
  const f = ((q.ax - x1) * sy - (q.ay - y1) * sx) / den;
  const u = ((q.ax - x1) * ry - (q.ay - y1) * rx) / den;
  if (f < 0 || f > 1 || u < 0 || u > 1) return null;
  // Moving along the left normal means ending up on the left side.
  return { f, dir: rx * q.nx + ry * q.ny > 0 ? 1 : -1 };
}

/** Speed between two fixes in knots (Infinity for two fixes at the same time and different places). */
export function knots(a: Fix, b: Fix): number {
  const dy = (b.lat - a.lat) * KM_PER_DEG_LAT;
  const dlon = ((((b.lon - a.lon) % 360) + 540) % 360) - 180;
  const dx = dlon * KM_PER_DEG_LON_EQ * Math.cos((((a.lat + b.lat) / 2) * Math.PI) / 180);
  const km = Math.hypot(dx, dy);
  const h = Math.abs(b.t - a.t) / 3_600_000;
  if (h === 0) return km < 0.05 ? 0 : Infinity;
  return km / KM_PER_NM / h;
}

/**
 * The gate crossings along a path (fixes in time order). The path is walked
 * from one definite fix to the next; a change of side counts when one of the
 * path's segments between them crosses the gate segment (so going round the
 * end of a gate is not a crossing) and the jump is plausible (MAX_GAP_HOURS,
 * MAX_KNOTS). The crossing time is interpolated on that segment.
 */
export function crossingsOnPath(g: Gate, path: Fix[], opts: { hysteresisKm?: number; maxGapHours?: number; maxKnots?: number } = {}): Crossing[] {
  const h = opts.hysteresisKm ?? HYSTERESIS_KM;
  const maxGap = (opts.maxGapHours ?? MAX_GAP_HOURS) * 3_600_000;
  const maxKn = opts.maxKnots ?? MAX_KNOTS;
  const out: Crossing[] = [];
  let anchor = -1;
  let anchorSide: -1 | 1 = 1;
  for (let i = 0; i < path.length; i++) {
    const p = path[i]!;
    const s = sideOf(g, [p.lon, p.lat], h);
    if (s === 0) continue;
    if (anchor >= 0 && s !== anchorSide) {
      const a = path[anchor]!;
      if (p.t - a.t <= maxGap) {
        for (let k = anchor; k < i; k++) {
          const p1 = path[k]!;
          const p2 = path[k + 1]!;
          const hit = segmentCrossing(g, [p1.lon, p1.lat], [p2.lon, p2.lat]);
          if (!hit || hit.dir !== s) continue;
          if (knots(p1, p2) > maxKn) continue;
          out.push({ t: Math.round(p1.t + hit.f * (p2.t - p1.t)), dir: s });
          break;
        }
      }
    }
    anchor = i;
    anchorSide = s;
  }
  return out;
}

/**
 * The velocity component (knots) along the gate's left normal from speed
 * over ground and course; positive means heading to the left side.
 */
export function normalSpeed(g: Gate, sog: number, cogDeg: number): number {
  const q = geo(g);
  const rad = (cogDeg * Math.PI) / 180;
  return sog * (Math.sin(rad) * q.nx + Math.cos(rad) * q.ny);
}

/** A ship moving away from the gate line (it may have just crossed); false when unknown. */
export function receding(g: Gate, p: LonLat, sog: number | null, cog: number | null): boolean {
  if (sog === null || cog === null || sog < 1) return false;
  const d = signedDistanceKm(g, p);
  return d * normalSpeed(g, sog, cog) > 0;
}

export type Recorded = { gate: string; mmsi: number; t: number };

/**
 * Keeps one crossing per ship and gate within `hours` (default
 * DEDUPE_HOURS): a crossing near one already recorded (in `existing` or
 * earlier in `fresh`) is the same passage. `fresh` in any order; returns the
 * kept ones in time order.
 */
export function dedupeCrossings<T extends Recorded>(fresh: T[], existing: Recorded[], hours = DEDUPE_HOURS): T[] {
  const win = hours * 3_600_000;
  const seen = new Map<string, number[]>();
  const key = (r: Recorded) => `${r.gate}|${r.mmsi}`;
  for (const r of existing) {
    const list = seen.get(key(r)) ?? [];
    list.push(r.t);
    seen.set(key(r), list);
  }
  const kept: T[] = [];
  for (const r of [...fresh].sort((a, b) => a.t - b.t)) {
    const list = seen.get(key(r)) ?? [];
    if (list.some((t) => Math.abs(t - r.t) < win)) continue;
    list.push(r.t);
    seen.set(key(r), list);
    kept.push(r);
  }
  return kept;
}

/** The snapshot box around a gate: [west, south, east, north] in degrees, `reachKm` around the segment. */
export function gateBox(g: Gate, reachKm: number): [number, number, number, number] {
  const lat0 = (g.a[1] + g.b[1]) / 2;
  const dLat = reachKm / KM_PER_DEG_LAT;
  const dLon = reachKm / (KM_PER_DEG_LON_EQ * Math.max(0.2, Math.cos((lat0 * Math.PI) / 180)));
  const west = Math.max(-180, Math.min(g.a[0], g.b[0]) - dLon);
  const east = Math.min(180, Math.max(g.a[0], g.b[0]) + dLon);
  const south = Math.max(-85, Math.min(g.a[1], g.b[1]) - dLat);
  const north = Math.min(85, Math.max(g.a[1], g.b[1]) + dLat);
  return [west, south, east, north];
}

/** Area of a box in square degrees (what Open Waters caps per call). */
export const boxArea = (b: [number, number, number, number]) => (b[2] - b[0]) * (b[3] - b[1]);
