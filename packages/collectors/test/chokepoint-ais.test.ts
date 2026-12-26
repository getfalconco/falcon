// The chokepoint AIS count (src/chokepoint-ais): gate intersection, direction, hysteresis, dedupe,
// calibration and the daily rows.
import assert from "node:assert/strict";
import { test } from "node:test";
import { addDays, calibrate, categoryOf, MIN_OVERLAP_DAYS, nowcastRow, observedHoursByDay, type OurDay, type PortWatchDay } from "../src/sources/chokepoints/calibrate.ts";
import { GATES, gateById, type Gate } from "../src/sources/chokepoints/gates.ts";
import { boxArea, crossingsOnPath, dedupeCrossings, gateBox, receding, segmentCrossing, sideOf, signedDistanceKm, type Fix } from "../src/sources/chokepoints/geo.ts";
import { buildDaily, collectChokepoints, splitBox } from "../src/sources/chokepoints/collect.ts";
import { OpenWaters, type Ship } from "../src/sources/chokepoints/sources.ts";
import type { CrossingRecord, RunRecord } from "../src/sources/chokepoints/types.ts";

// A test gate: east-west at 41.10 N across the Bosporus (the real one sits at the southern mouth, gates.ts).
const bosporus: Gate = { id: "chokepoint3", name: "Bosporus Strait", a: [28.95, 41.1], b: [29.2, 41.1], dirs: ["northbound", "southbound"] };
const T0 = Date.parse("2026-11-20T10:00:00Z");
const fix = (lon: number, lat: number, minutes: number): Fix => ({ lon, lat, t: T0 + minutes * 60_000 });

test("every PortWatch chokepoint has one gate, inside Open Waters' area cap with its reach", () => {
  assert.equal(GATES.length, 28);
  assert.equal(new Set(GATES.map((g) => g.id)).size, 28);
  for (let i = 1; i <= 28; i++) assert.ok(gateById(`chokepoint${i}`), `chokepoint${i}`);
  for (const g of GATES) assert.ok(boxArea(gateBox(g, g.reachKm ?? 60)) <= 100, g.id);
});

test("side and signed distance: north of the east-west Bosporus line is left of a->b", () => {
  assert.equal(sideOf(bosporus, [29.06, 41.15]), 1);
  assert.equal(sideOf(bosporus, [29.06, 41.05]), -1);
  // 41.101 is about 110 m north: inside the 300 m band.
  assert.equal(sideOf(bosporus, [29.06, 41.101]), 0);
  assert.ok(Math.abs(signedDistanceKm(bosporus, [29.06, 41.2]) - 11.06) < 0.05);
});

test("segment intersection: through the gate counts with its direction; round the end does not", () => {
  const north = segmentCrossing(bosporus, [29.06, 41.05], [29.07, 41.15]);
  assert.ok(north);
  assert.equal(north.dir, 1);
  assert.ok(Math.abs(north.f - 0.5) < 0.01);
  assert.equal(segmentCrossing(bosporus, [29.07, 41.15], [29.06, 41.05])?.dir, -1);
  // East of the gate's end (29.20 E): no crossing.
  assert.equal(segmentCrossing(bosporus, [29.3, 41.05], [29.3, 41.15]), null);
  // Parallel to the line.
  assert.equal(segmentCrossing(bosporus, [29.0, 41.05], [29.1, 41.05]), null);
});

test("a path through the strait gives one crossing at the interpolated time", () => {
  const path = [fix(29.0, 41.02, 0), fix(29.05, 41.08, 20), fix(29.06, 41.12, 40), fix(29.1, 41.2, 60)];
  const c = crossingsOnPath(bosporus, path);
  assert.equal(c.length, 1);
  assert.equal(c[0]!.dir, 1);
  // 41.08 -> 41.12 between minute 20 and 40, the line at 41.10: minute 30.
  assert.equal(c[0]!.t, T0 + 30 * 60_000);
});

test("hysteresis: wobbling on the line is not a crossing; clearing it on the other side is", () => {
  const wobble = [fix(29.06, 41.09, 0), fix(29.06, 41.1005, 10), fix(29.06, 41.0995, 20), fix(29.06, 41.1008, 30), fix(29.06, 41.09, 40)];
  assert.equal(crossingsOnPath(bosporus, wobble).length, 0);
  const through = [...wobble.slice(0, 4), fix(29.06, 41.11, 50)];
  assert.equal(crossingsOnPath(bosporus, through).length, 1);
});

test("implausible jumps are not crossings: too long a gap, too fast", () => {
  assert.equal(crossingsOnPath(bosporus, [fix(29.06, 41.05, 0), fix(29.06, 41.15, 40 * 60)]).length, 0);
  // 11 km in one minute is ~360 knots.
  assert.equal(crossingsOnPath(bosporus, [fix(29.06, 41.05, 0), fix(29.06, 41.15, 1)]).length, 0);
  // Through a coverage gap at plausible speed (8 hours): counted.
  assert.equal(crossingsOnPath(bosporus, [fix(29.06, 41.05, 0), fix(29.06, 41.15, 480)]).length, 1);
});

test("direction labels follow the gate: Gibraltar westbound, Malacca southeastbound", () => {
  const gib = gateById("chokepoint8")!;
  const west = crossingsOnPath(gib, [fix(-5.5, 35.95, 0), fix(-5.9, 35.95, 60)]);
  assert.equal(west.length, 1);
  assert.equal(gib.dirs[west[0]!.dir === 1 ? 0 : 1], "westbound");
  const mal = gateById("chokepoint5")!;
  const se = crossingsOnPath(mal, [fix(102.4, 1.9, 0), fix(102.9, 1.45, 120)]);
  assert.equal(se.length, 1);
  assert.equal(mal.dirs[se[0]!.dir === 1 ? 0 : 1], "southeastbound");
});

test("receding: moving away from the line after a crossing; approaching is not", () => {
  assert.equal(receding(bosporus, [29.06, 41.15], 10, 0), true);
  assert.equal(receding(bosporus, [29.06, 41.15], 10, 180), false);
  assert.equal(receding(bosporus, [29.06, 41.15], 0.3, 0), false);
});

test("dedupe: one passage per ship and gate within 6 hours, against stored and fresh crossings", () => {
  const h = 3_600_000;
  const existing = [{ gate: "chokepoint3", mmsi: 1, t: T0 }];
  const fresh = [
    { gate: "chokepoint3", mmsi: 1, t: T0 + 2 * h },
    { gate: "chokepoint3", mmsi: 1, t: T0 + 7 * h },
    { gate: "chokepoint3", mmsi: 1, t: T0 + 8 * h },
    { gate: "chokepoint1", mmsi: 1, t: T0 + 2 * h },
    { gate: "chokepoint3", mmsi: 2, t: T0 + 2 * h },
  ];
  const kept = dedupeCrossings(fresh, existing);
  assert.deepEqual(
    kept.map((k) => `${k.gate}|${k.mmsi}|${(k.t - T0) / h}`),
    ["chokepoint3|1|7", "chokepoint1|1|2", "chokepoint3|2|2"].sort((a, b) => Number(a.split("|")[2]) - Number(b.split("|")[2]) || 0),
  );
});

/** Overlap days ending the day before `target`: ours `raw`, PortWatch `pw`. */
function series(target: string, raw: number[], pw: number[], hours = 24) {
  const ours = new Map<string, OurDay>();
  const pws = new Map<string, PortWatchDay>();
  raw.forEach((r, i) => {
    const d = addDays(target, i - raw.length);
    ours.set(d, { date: d, raw: r, rawTanker: Math.round(r / 3), observedHours: hours });
    pws.set(d, { date: d, total: pw[i]!, tanker: Math.round(pw[i]! / 3) });
  });
  return { ours, pws, through: addDays(target, -1) };
}

test("calibration: the median daily ratio PortWatch / ours over the overlap days", () => {
  const { ours, pws, through } = series("2026-11-30", [20, 22, 18, 25, 20, 21, 19, 24], [50, 50, 50, 50, 50, 50, 50, 50]);
  const c = calibrate("2026-11-30", ours, pws, through);
  assert.equal(c.status, "ok");
  assert.equal(c.overlapDays, 8);
  // Ratios 2.5 2.27 2.78 2.0 2.5 2.38 2.63 2.08: median (2.38 + 2.5) / 2 = 2.44.
  assert.ok(Math.abs(c.factor! - 2.44) < 0.005);
  const row = nowcastRow({ chokepointId: "chokepoint3", date: "2026-11-30", raw: 21, rawTanker: 6, rawCargo: 15, rawOther: 0, byDirection: {}, bySize: {}, observedHours: 24 }, c);
  assert.equal(row.status, "ok");
  assert.equal(row.calibrated, Math.round(21 * c.factor!));
});

test("calibration is point in time: days on or after the target, or after PortWatch's last complete day, are not used", () => {
  const { ours, pws } = series("2026-11-30", [20, 20, 20, 20, 20, 20, 20, 20], [40, 40, 40, 40, 40, 40, 40, 40]);
  ours.set("2026-11-30", { date: "2026-11-30", raw: 1, rawTanker: 0, observedHours: 24 });
  pws.set("2026-11-30", { date: "2026-11-30", total: 400, tanker: 0 });
  assert.equal(calibrate("2026-11-30", ours, pws, "2026-11-30").factor, 2);
  // PortWatch complete only through 25 Nov: 3 overlap days left, too few.
  const c = calibrate("2026-11-30", ours, pws, "2026-11-24");
  assert.equal(c.status, "insufficient");
  assert.ok(c.overlapDays < MIN_OVERLAP_DAYS);
});

test("insufficient coverage: tiny counts, unstable ratios, AIS dropouts, too few days", () => {
  const target = "2026-11-30";
  const tiny = series(target, [1, 2, 1, 1, 2, 1, 1, 2], [3, 2, 3, 3, 4, 4, 1, 1]);
  assert.match(calibrate(target, tiny.ours, tiny.pws, tiny.through).reason, /median of/);
  const unstable = series(target, [10, 40, 8, 30, 12, 45, 9, 35], [50, 50, 50, 50, 50, 50, 50, 50]);
  assert.match(calibrate(target, unstable.ours, unstable.pws, unstable.through).reason, /unstable/);
  const dropouts = series(target, [20, 0, 0, 20, 20, 0, 20, 20], [50, 50, 50, 50, 50, 50, 50, 50]);
  assert.match(calibrate(target, dropouts.ours, dropouts.pws, dropouts.through).reason, /saw nothing/);
  const short = series(target, [20, 20, 20], [50, 50, 50]);
  assert.equal(calibrate(target, short.ours, short.pws, short.through).status, "insufficient");
  // Half-watched days do not count as overlap.
  const half = series(target, [20, 20, 20, 20, 20, 20, 20, 20], [50, 50, 50, 50, 50, 50, 50, 50], 12);
  assert.equal(calibrate(target, half.ours, half.pws, half.through).overlapDays, 0);
});

test("observed hours per UTC day merge overlapping run windows", () => {
  const d = Date.parse("2026-11-30T00:00:00Z");
  const h = 3_600_000;
  const m = observedHoursByDay([
    { from: d + 22 * h, to: d + 25 * h },
    { from: d + 23 * h, to: d + 24.5 * h },
    { from: d + 1 * h, to: d + 2 * h },
  ]);
  assert.equal(m.get("2026-11-30"), 3);
  assert.equal(m.get("2026-12-01"), 1);
});

test("categories and box splitting", () => {
  assert.equal(categoryOf(84), "tanker");
  assert.equal(categoryOf(70), "cargo");
  assert.equal(categoryOf(60), "other");
  assert.equal(categoryOf(null), "other");
  const parts = splitBox([0, 0, 20, 10]);
  assert.equal(parts.length, 2);
  for (const p of parts) assert.ok(boxArea(p) <= 100);
});

test("daily rows: commercial crossings counted per UTC day, calibrated from earlier days, today incomplete", () => {
  const g: Gate = bosporus;
  const today = "2026-12-02";
  const crossings: CrossingRecord[] = [];
  const runs: RunRecord[] = [];
  const pw: { id: string; date: string; total: number; tanker: number }[] = [];
  for (let i = 30; i >= 1; i--) {
    const d = addDays(today, -i);
    const start = Date.parse(`${d}T00:00:00Z`);
    runs.push({ from: start, to: start + 86_400_000, mode: "live", calls: 0, tracks: 0, crossings: 0, gateIds: null });
    for (let k = 0; k < 20; k++)
      crossings.push({ gate: g.id, mmsi: 1000 + k, t: start + k * 60_000 * 30, dir: 1, dirLabel: "northbound", type: k % 4 ? 70 : 80, category: k % 4 ? "cargo" : "tanker", length: 180, beam: 30, name: null, method: "track" });
    crossings.push({ gate: g.id, mmsi: 5000, t: start + 3_600_000, dir: -1, dirLabel: "southbound", type: 60, category: "other", length: 100, beam: 20, name: null, method: "track" });
    if (i >= 4) pw.push({ id: g.id, date: d, total: 50, tanker: 15 });
  }
  const startToday = Date.parse(`${today}T00:00:00Z`);
  runs.push({ from: startToday, to: startToday + 5 * 3_600_000, mode: "live", calls: 0, tracks: 0, crossings: 0, gateIds: null });
  const rows = buildDaily([g], crossings, runs, pw, today);
  const y = rows.find((r) => r.date === addDays(today, -1))!;
  assert.equal(y.raw, 20);
  assert.equal(y.rawTanker, 5);
  assert.equal(y.rawOther, 1);
  assert.equal(y.status, "ok");
  assert.equal(y.factor, 2.5);
  assert.equal(y.calibrated, 50);
  assert.deepEqual(y.byDirection, { northbound: 20 });
  assert.equal(rows.find((r) => r.date === today)!.status, "incomplete");
});

test("live run: a ship on the other side since the last run is one crossing; the caller's state and recent crossings decide", async () => {
  const g = gateById("chokepoint3")!;
  const mid: [number, number] = [(g.a[0] + g.b[0]) / 2, (g.a[1] + g.b[1]) / 2];
  const now = Date.now();
  let ship: Ship = { mmsi: 7, lon: mid[0], lat: mid[1] - 0.05, t: now - 50 * 60_000, sog: 10, cog: 0, type: 80, length: 200, beam: 30, name: "TEST" };
  const client = Object.assign(new OpenWaters(), { area: async () => ({ ships: [ship], truncated: false }), byMmsi: async () => [], track: async () => [] });
  const first = await collectChokepoints({ gates: [g], client });
  assert.equal(first.crossings.length, 0);
  ship = { ...ship, lat: mid[1] + 0.05, t: now - 5 * 60_000 };
  const second = await collectChokepoints({ gates: [g], client, state: first.state });
  assert.equal(second.crossings.length, 1);
  assert.equal(second.crossings[0]!.method, "snapshot");
  // The caller's state is not changed, so the same run again finds it again unless it is among the recent ones.
  assert.equal((await collectChokepoints({ gates: [g], client, state: first.state })).crossings.length, 1);
  assert.equal((await collectChokepoints({ gates: [g], client, state: first.state, recent: second.crossings })).crossings.length, 0);
});
