import assert from "node:assert/strict";
import test from "node:test";
import { chokepointStats, type Chokepoint, type DailyRow } from "@/lib/chokepoints/stats";
import type { Vessel } from "@/lib/vessels";
import { byDeviation, chokepointRow, chokepointWindow } from "./chokepoints";
import { deskToolCommand } from "./command";
import { AREAS, CHOKEPOINT_ALIASES, MAX_BOX_AREA, boxArea, coreWords, foldName, matchArea, matchChokepoint, parseBox } from "./places";
import { resolveArea, summarizeVessels } from "./vessels";
import { ToolError } from "./util";

const PORTWATCH = [
  ["chokepoint1", "Suez Canal"],
  ["chokepoint2", "Panama Canal"],
  ["chokepoint3", "Bosporus Strait"],
  ["chokepoint4", "Bab el-Mandeb Strait"],
  ["chokepoint5", "Malacca Strait"],
  ["chokepoint6", "Strait of Hormuz"],
  ["chokepoint7", "Cape of Good Hope"],
  ["chokepoint8", "Gibraltar Strait"],
  ["chokepoint9", "Dover Strait"],
  ["chokepoint11", "Taiwan Strait"],
  ["chokepoint12", "Korea Strait"],
  ["chokepoint28", "Kerch Strait"],
].map(([id, name]) => ({ id: id!, name: name! }));

const chokepoint = (q: string) => matchChokepoint(q, PORTWATCH)[0]?.item.name;
const areaOf = (q: string) => matchArea(q)[0]?.item;

test("foldName folds Turkish letters, accents and apostrophe suffixes", () => {
  assert.equal(foldName("İstanbul Boğazı"), "istanbul bogazi");
  assert.equal(foldName("Süveyş Kanalı'nda"), "suveys kanali");
  assert.equal(foldName("HÜRMÜZ"), "hurmuz");
  assert.equal(foldName("Øresund"), "øresund".normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim());
  assert.deepEqual(coreWords("Hürmüz boğazında son durum ne?"), ["hurmuz", "ne"]);
  assert.deepEqual(coreWords("Strait of Hormuz"), ["hormuz"]);
});

test("chokepoint names match in English, Turkish and loose spellings", () => {
  assert.equal(chokepoint("Hürmüz"), "Strait of Hormuz");
  assert.equal(chokepoint("Hürmüz boğazında son durum ne?"), "Strait of Hormuz");
  assert.equal(chokepoint("strait of hormuz"), "Strait of Hormuz");
  assert.equal(chokepoint("Hormoz"), "Strait of Hormuz");
  assert.equal(chokepoint("İstanbul Boğazı"), "Bosporus Strait");
  assert.equal(chokepoint("istanbul bogazi"), "Bosporus Strait");
  assert.equal(chokepoint("Bosphorus"), "Bosporus Strait");
  assert.equal(chokepoint("Süveyş"), "Suez Canal");
  assert.equal(chokepoint("Süveyş Kanalı'nda"), "Suez Canal");
  assert.equal(chokepoint("suez"), "Suez Canal");
  assert.equal(chokepoint("Red Sea"), "Bab el-Mandeb Strait");
  assert.equal(chokepoint("Kızıldeniz"), "Bab el-Mandeb Strait");
  assert.equal(chokepoint("bab el mandeb"), "Bab el-Mandeb Strait");
  assert.equal(chokepoint("Cebelitarık"), "Gibraltar Strait");
  assert.equal(chokepoint("Malaka Boğazı"), "Malacca Strait");
  assert.equal(chokepoint("Panama"), "Panama Canal");
  assert.equal(chokepoint("Kerç"), "Kerch Strait");
  assert.equal(chokepoint("Tayvan"), "Taiwan Strait");
  // Not a chokepoint.
  assert.equal(chokepoint("Apple"), undefined);
  assert.equal(chokepoint("Rotterdam"), undefined);
});

test("every PortWatch chokepoint id has aliases", () => {
  for (let i = 1; i <= 28; i++) assert.ok(CHOKEPOINT_ALIASES[`chokepoint${i}`]?.length, `chokepoint${i}`);
});

test("named areas map to boxes of at most 100 square degrees", () => {
  for (const a of AREAS) {
    const [w, s, e, n] = a.box;
    assert.ok(w < e && s < n && w >= -180 && e <= 180 && s >= -90 && n <= 90, a.id);
    assert.ok(boxArea(a.box) <= MAX_BOX_AREA, `${a.id}: ${boxArea(a.box)} sq deg`);
  }
  assert.equal(new Set(AREAS.map((a) => a.id)).size, AREAS.length);
});

test("areas match by English and Turkish names and contain the place", () => {
  const inBox = (id: string | undefined, lat: number, lon: number) => {
    const a = AREAS.find((x) => x.id === id)!;
    return lon >= a.box[0] && lon <= a.box[2] && lat >= a.box[1] && lat <= a.box[3];
  };
  const hormuz = areaOf("Strait of Hormuz");
  assert.equal(hormuz?.id, "hormuz");
  assert.ok(inBox("hormuz", 26.3, 56.86), "PortWatch's Hormuz point");
  assert.ok(inBox("hormuz", 25.2, 56.45), "Fujairah anchorage");
  assert.ok(inBox("hormuz", 27.15, 56.2), "Bandar Abbas");
  assert.ok(!inBox("hormuz", 25.1, 55.15), "Dubai is outside");
  assert.equal(areaOf("Şu an Hürmüz boğazında kaç tanker var?")?.id, "hormuz");
  assert.equal(areaOf("Hürmüz")?.id, "hormuz");
  assert.equal(areaOf("Rotterdam")?.id, "rotterdam");
  assert.ok(inBox("rotterdam", 51.95, 4.05), "Maasvlakte");
  assert.equal(areaOf("İstanbul Boğazı")?.id, "bosporus");
  assert.ok(inBox("bosporus", 41.17, 29.09), "PortWatch's Bosporus point");
  assert.equal(areaOf("Süveyş Kanalı")?.id, "suez");
  assert.ok(inBox("suez", 30.59, 32.44), "PortWatch's Suez point");
  assert.equal(areaOf("Red Sea")?.id, "red-sea");
  assert.equal(areaOf("Kızıldeniz")?.id, "red-sea");
  assert.equal(areaOf("Basra Körfezi")?.id, "persian-gulf");
  assert.equal(areaOf("Persian Gulf")?.id, "persian-gulf");
  assert.equal(areaOf("Karadeniz")?.id, "black-sea");
  assert.equal(areaOf("Singapore")?.id, "singapore");
  assert.equal(areaOf("Panama Canal")?.id, "panama");
  assert.equal(areaOf("Long Beach")?.id, "los-angeles");
  assert.equal(areaOf("Çanakkale")?.id, "dardanelles");
  assert.equal(areaOf("Atlantis"), undefined);
});

test("parseBox checks the order, range and the 100 square degree cap", () => {
  assert.deepEqual(parseBox([54.5, 24.5, 58, 27.5]), [54.5, 24.5, 58, 27.5]);
  assert.deepEqual(parseBox("3.7, 51.85, 4.6, 52.1"), [3.7, 51.85, 4.6, 52.1]);
  assert.match(parseBox([0, 0, 20, 20]) as string, /400 square degrees/);
  assert.match(parseBox([10, 0, 5, 5]) as string, /west < east/);
  assert.match(parseBox([1, 2, 3]) as string, /west, south, east, north/);
  assert.deepEqual(parseBox([0, 0, 20, 20], 400), [0, 0, 20, 20]);
});

test("resolveArea: a name, a box, or a clear error", () => {
  assert.deepEqual(resolveArea("Hürmüz Boğazı", undefined, 100).box, [55.9, 24.9, 57.6, 27.3]);
  assert.equal(resolveArea(undefined, [3.7, 51.85, 4.6, 52.1], 100).kind, "box");
  assert.throws(() => resolveArea(undefined, [0, 0, 20, 20], 100), ToolError);
  assert.throws(() => resolveArea("Atlantis", undefined, 100), /No named area/);
  assert.throws(() => resolveArea(undefined, undefined, 100), /mmsi, imo, name, area or bbox/);
});

const NOW = Date.parse("2026-12-02T12:00:00Z");
const vessel = (o: Partial<Vessel>): Vessel => ({
  mmsi: 1,
  imo: null,
  name: "X",
  callsign: null,
  type: 70,
  typeLabel: "Cargo",
  category: "cargo",
  flag: "PA",
  lat: 26,
  lon: 56,
  speed: 12,
  course: null,
  heading: null,
  navStatus: "Under way using engine",
  destination: null,
  eta: null,
  etaAt: null,
  length: 200,
  beam: null,
  draught: null,
  seen: "2026-12-02T11:55:00Z",
  source: null,
  ...o,
});

test("summarizeVessels counts types, tankers by status and names the largest", () => {
  const list = [
    vessel({ mmsi: 1, name: "A", type: 80, typeLabel: "Tanker", category: "tanker", navStatus: "At anchor", speed: 0, length: 330, destination: "FUJAIRAH" }),
    vessel({ mmsi: 2, name: "B", type: 84, typeLabel: "Tanker", category: "tanker", navStatus: "Under way using engine", speed: 13, length: 250, destination: "fujairah" }),
    vessel({ mmsi: 3, name: "C", type: 81, typeLabel: "Tanker", category: "tanker", navStatus: "Moored", speed: 0, length: 180, seen: "2026-11-30T08:00:00Z" }),
    vessel({ mmsi: 4, name: "D", navStatus: null, speed: 0.3, length: null, flag: "LR" }),
    vessel({ mmsi: 5, name: "E", navStatus: "Not under command", speed: 2, length: 120 }),
  ];
  const s = summarizeVessels(list, NOW);
  assert.equal(s.total, 5);
  assert.equal(s.heardLast30Min, 4);
  assert.deepEqual(s.byType, { Cargo: 2, Tanker: 3 });
  assert.deepEqual(s.tankers, { total: 3, atAnchor: 1, moored: 1, stopped: 2, underWay: 1 });
  assert.equal(s.all.stopped, 3);
  assert.equal(s.byNavStatus["Not reported"], 1);
  assert.equal(s.largest[0]?.name, "A");
  assert.equal(s.largest.length, 4, "vessels without a length are left out");
  assert.deepEqual(s.alerts?.map((a) => a.name), ["E"]);
  assert.deepEqual(s.topDestinations[0], { value: "FUJAIRAH", count: 2 });
  assert.equal(s.oldestReport, "2026-11-30T08:00:00Z");
});

const rows = (from: string, totals: number[], tanker = 10): DailyRow[] =>
  totals.map((total, i) => ({ date: new Date(Date.parse(`${from}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10), total, tanker }));

const cp = (id: string, name: string, r: DailyRow[]): Chokepoint => ({ id, name, lat: null, lon: null, key: false, ...chokepointStats(r, 365) });

test("chokepoint rows sort by the size of the 7-day vs 1-year gap, and the window reads the series", () => {
  const year = (recent: number) => rows("2025-12-01", [...Array<number>(358).fill(40), ...Array<number>(7).fill(recent)]);
  const calm = cp("chokepoint9", "Dover Strait", year(41));
  const down = cp("chokepoint6", "Strait of Hormuz", year(4));
  const up = cp("chokepoint1", "Suez Canal", year(60));
  const sorted = byDeviation([calm, up, down].map(chokepointRow)).map((r) => r.name);
  assert.deepEqual(sorted, ["Strait of Hormuz", "Suez Canal", "Dover Strait"]);
  const h = chokepointRow(down);
  assert.equal(h.avg7, 4);
  assert.equal(h.lastCompleteDay, "2026-11-30");
  assert.ok(h.deviationPct! < -80);

  const { series, window } = chokepointWindow(down, 30);
  assert.equal(series.length, 30);
  assert.deepEqual(series[29], ["2026-11-30", 4, 10]);
  assert.equal(window?.from, "2026-11-01");
  assert.deepEqual(window?.high, { date: "2026-11-01", transits: 40 });
  assert.deepEqual(window?.low, { date: "2026-11-24", transits: 4 });
});

test("commands for the tool rows", () => {
  assert.equal(deskToolCommand("chokepoints", {}).cmd, "/chokepoints");
  assert.equal(deskToolCommand("chokepoints", { name: "Strait of Hormuz", days: 365 }).cmd, '/chokepoints "Strait of Hormuz" 365');
  assert.equal(deskToolCommand("vessels", { area: "Strait of Hormuz", category: "tanker" }).cmd, '/vessels "Strait of Hormuz" tanker');
  assert.equal(deskToolCommand("vessels", { mmsi: "636026627" }).cmd, "/vessels --mmsi 636026627");
  assert.equal(deskToolCommand("vessels", { name: "EVER GIVEN" }).cmd, '/vessels --name "EVER GIVEN"');
});
