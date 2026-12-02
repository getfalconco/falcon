import assert from "node:assert/strict";
import test from "node:test";
import { vesselCategory, vesselTypeLabel, type Vessel, type VesselsResponse } from "@/lib/vessels";
import { VesselsError } from "@/lib/vessels-server";
import { MAP_LIMITS, describeMap, mapCaption, normalizeMap } from "../map-spec";
import { mapContext, wireHistory } from "../history-context";
import { deskToolCommand } from "./command";
import { MAP_TOOL, buildMapSpec, parseMapInput, runMapTool, vesselBearing } from "./map";
import { ToolError } from "./util";

const AS_OF = "2026-12-02T14:05:00.000Z";

function vessel(mmsi: number, o: Partial<Vessel> = {}): Vessel {
  const type = o.type ?? 80;
  return {
    mmsi,
    imo: null,
    name: `SHIP ${mmsi}`,
    callsign: null,
    type,
    typeLabel: vesselTypeLabel(type),
    category: vesselCategory(type),
    flag: "PA",
    lat: 26.5,
    lon: 56.3,
    speed: 12.3,
    course: 120,
    heading: 118,
    navStatus: "Under way using engine",
    destination: "FUJAIRAH",
    eta: null,
    etaAt: null,
    length: 250,
    beam: 44,
    draught: 12,
    seen: "2026-12-02T14:00:00.000Z",
    source: "station:1",
    ...o,
  };
}

function response(vessels: Vessel[], o: Partial<VesselsResponse> = {}): VesselsResponse {
  return { vessels, total: vessels.length, truncated: false, bbox: [55.9, 24.9, 57.6, 27.3], maxArea: 100, attribution: ["Open Waters AIS (https://openwaters.io/ais/)", "Contains information from the Open Waters AIS volunteer database (ODbL)"], fetchedAt: AS_OF, ...o };
}

const throws = (fn: () => unknown, re: RegExp) =>
  assert.throws(fn, (e: unknown) => {
    assert.ok(e instanceof ToolError, `expected a ToolError, got ${String(e)}`);
    assert.match((e as Error).message, re);
    return true;
  });

/* ------------------------------------------------------------------ input */

test("show_map input: an area or a bbox is required", () => {
  throws(() => parseMapInput({}), /Give area .* or bbox/);
  throws(() => parseMapInput(null), /Give area/);
  throws(() => parseMapInput({ area: "  " }), /Give area/);
});

test("show_map input: named areas resolve in English and Turkish", () => {
  assert.equal(parseMapInput({ area: "Hürmüz boğazı" }).area.name, "Strait of Hormuz");
  assert.equal(parseMapInput({ area: "Süveyş Kanalı'nda" }).area.name, "Suez Canal");
  assert.deepEqual(parseMapInput({ area: "Strait of Hormuz" }).area.box, [55.9, 24.9, 57.6, 27.3]);
  throws(() => parseMapInput({ area: "Atlantis" }), /No named area matches "Atlantis"/);
});

test("show_map input: a bbox is checked and capped at 100 square degrees", () => {
  assert.deepEqual(parseMapInput({ bbox: [32, 29.7, 32.8, 31.5] }).area.box, [32, 29.7, 32.8, 31.5]);
  assert.deepEqual(parseMapInput({ bbox: "32,29.7,32.8,31.5" }).area.box, [32, 29.7, 32.8, 31.5]);
  throws(() => parseMapInput({ bbox: [0, 0, 20, 10] }), /200 square degrees.*at most 100/);
  // Even when the server's key would allow 400 in one call.
  throws(() => parseMapInput({ bbox: [0, 0, 20, 10] }, 100), /at most 100/);
  throws(() => parseMapInput({ bbox: [10, 0, 5, 10] }), /west < east/);
  throws(() => parseMapInput({ bbox: [1, 2, 3] }), /bbox is \[west, south, east, north\]/);
});

test("show_map input: category, status, highlight and title", () => {
  const p = parseMapInput({ area: "Suez", category: "Tanker", status: "moving", highlight: ["636026627", "636026627", "538009876"], title: "  Tankers   in Suez " });
  assert.equal(p.category, "tanker");
  assert.equal(p.status, "moving");
  assert.deepEqual(p.highlight, [636026627, 538009876]);
  assert.equal(p.title, "Tankers in Suez");
  assert.deepEqual(parseMapInput({ area: "Suez", highlight: "636026627, 538009876" }).highlight, [636026627, 538009876]);
  throws(() => parseMapInput({ area: "Suez", category: "submarine" }), /category must be one of/);
  throws(() => parseMapInput({ area: "Suez", status: "sinking" }), /status must be one of moving, stopped/);
  throws(() => parseMapInput({ area: "Suez", highlight: ["12345"] }), /nine-digit MMSI/);
  throws(() => parseMapInput({ area: "Suez", highlight: Array.from({ length: 21 }, (_, i) => String(100000000 + i)) }), /up to 20/);
  assert.equal(parseMapInput({ area: "Suez", title: "x".repeat(300) }).title?.length, MAP_LIMITS.title);
});

test("show_map tool definition and command", () => {
  assert.equal(MAP_TOOL.name, "show_map");
  assert.deepEqual(Object.keys(MAP_TOOL.input_schema.properties).sort(), ["area", "bbox", "category", "highlight", "status", "title"]);
  assert.equal(deskToolCommand("show_map", { area: "Strait of Hormuz" }).cmd, '/map "Strait of Hormuz"');
  assert.equal(deskToolCommand("show_map", { area: "Suez", category: "tanker" }).cmd, "/map Suez tanker");
  assert.equal(deskToolCommand("show_map", { bbox: [55.9, 24.9, 57.6, 27.3], status: "stopped" }).cmd, "/map --bbox 55.9,24.9,57.6,27.3 stopped");
});

/* ------------------------------------------------------------------ snapshot */

test("vesselBearing: heading, else the course when moving, else none (a dot)", () => {
  assert.equal(vesselBearing({ heading: 90, course: 80, speed: 10 }), 90);
  assert.equal(vesselBearing({ heading: null, course: 80, speed: 10 }), 80);
  assert.equal(vesselBearing({ heading: null, course: 80, speed: 0.2 }), null);
  assert.equal(vesselBearing({ heading: null, course: null, speed: 10 }), null);
});

test("buildMapSpec: the snapshot keeps the time, the area and only the matching vessels", () => {
  const p = parseMapInput({ area: "Hormuz", category: "tanker", highlight: ["311000001"] });
  const r = response([
    vessel(311000002, { seen: "2026-12-02T14:04:00.000Z" }),
    vessel(311000001, { seen: "2026-12-02T13:00:00.000Z", heading: null, course: 200, speed: 9 }),
    vessel(311000003, { type: 70 }), // cargo: filtered out
    vessel(311000004, { lon: 10, lat: 10 }), // outside the box
    vessel(311000005, { heading: null, course: null, speed: 0, navStatus: "At anchor", seen: "2026-12-01T09:00:00.000Z" }),
  ]);
  const spec = buildMapSpec(p, r);
  assert.equal(spec.kind, "vessels");
  assert.equal(spec.asOf, AS_OF);
  assert.equal(spec.title, "Tankers in Strait of Hormuz");
  assert.deepEqual(spec.area, { name: "Strait of Hormuz", bbox: [55.9, 24.9, 57.6, 27.3] });
  assert.deepEqual(spec.filter, { category: "tanker" });
  assert.equal(spec.total, 3);
  // Highlighted first, then the most recently heard.
  assert.deepEqual(spec.vessels.map((v) => v.mmsi), [311000001, 311000002, 311000005]);
  assert.equal(spec.vessels[0]!.highlight, true);
  assert.equal(spec.vessels[0]!.hdg, 200);
  assert.equal(spec.vessels[2]!.hdg, null);
  assert.equal(spec.vessels[1]!.highlight, undefined);
  assert.deepEqual(Object.keys(spec.vessels[1]!).sort(), ["category", "destination", "flag", "hdg", "lat", "lon", "mmsi", "name", "navStatus", "seen", "speed", "type"]);
  assert.equal(spec.vessels[1]!.type, "Tanker");
  assert.deepEqual(spec.attribution, r.attribution);
  // What streams is what storage reads back.
  assert.deepEqual(normalizeMap(JSON.parse(JSON.stringify(spec))), { ok: true, spec });
});

test("buildMapSpec: status filter and the cap on vessels", () => {
  const stoppedOnly = buildMapSpec(parseMapInput({ area: "Hormuz", status: "stopped" }), response([vessel(311000001), vessel(311000002, { speed: 0.3, navStatus: "At anchor" })]));
  assert.deepEqual(stoppedOnly.vessels.map((v) => v.mmsi), [311000002]);
  assert.equal(stoppedOnly.title, "Vessels stopped in Strait of Hormuz");
  const many = Array.from({ length: MAP_LIMITS.vessels + 50 }, (_, i) => vessel(200000000 + i, { seen: new Date(Date.parse(AS_OF) - i * 1000).toISOString() }));
  const spec = buildMapSpec(parseMapInput({ area: "Hormuz" }), response(many, { truncated: true }));
  assert.equal(spec.vessels.length, MAP_LIMITS.vessels);
  assert.equal(spec.total, MAP_LIMITS.vessels + 50);
  assert.equal(spec.truncated, true);
  assert.equal(spec.vessels[0]!.mmsi, 200000000);
  assert.match(mapCaption(spec), /^Open Waters AIS snapshot, 14:05 UTC, 2 Dec 2026, 400 of 450 vessels \(the most recently heard\)$/);
});

test("normalizeMap: rejects what is not a map, drops bad vessels, keeps the caps", () => {
  assert.equal(normalizeMap(null).ok, false);
  assert.equal(normalizeMap({ kind: "line", title: "x" }).ok, false);
  const base = { kind: "vessels", title: "Ships", area: { name: "Suez Canal", bbox: [32, 29.7, 32.8, 31.5] }, asOf: AS_OF, total: 2, attribution: ["Open Waters AIS"], vessels: [] as unknown[] };
  assert.equal(normalizeMap({ ...base, asOf: "yesterday" }).ok, false);
  assert.equal(normalizeMap({ ...base, area: { name: "x", bbox: [10, 0, 5, 1] } }).ok, false);
  const r = normalizeMap({
    ...base,
    vessels: [
      { mmsi: 123456789, lat: 30, lon: 32.5, category: "tanker", type: "Tanker", seen: AS_OF, hdg: 400, speed: 999, flag: "panama", name: "<b>X</b>" },
      { mmsi: "123", lat: 30, lon: 32.5, seen: AS_OF },
      { mmsi: 223456789, lat: 95, lon: 32.5, seen: AS_OF },
      { mmsi: 323456789, lat: 30, lon: 32.5 },
    ],
  });
  assert.ok(r.ok);
  assert.equal(r.spec.vessels.length, 1);
  assert.deepEqual(r.spec.vessels[0], { mmsi: 123456789, name: "<b>X</b>", category: "tanker", type: "Tanker", flag: null, lat: 30, lon: 32.5, hdg: null, speed: null, destination: null, navStatus: null, seen: AS_OF });
  assert.equal(r.spec.total, 2);
  assert.equal(mapCaption(r.spec), "Open Waters AIS snapshot, 14:05 UTC, 2 Dec 2026, 1 of 2 vessels (the most recently heard)");
});

/* ------------------------------------------------------------------ the tool */

test("runMapTool: a snapshot for the client and a short result for the model", async () => {
  const asked: unknown[] = [];
  const out = await runMapTool({ area: "Hürmüz boğazındaki gemiler", highlight: ["999999999"] }, {}, async (q, limit) => {
    asked.push([q, limit]);
    return response([vessel(311000001), vessel(311000002, { type: 70 })]);
  });
  assert.equal(out.ok, true);
  assert.deepEqual(asked, [[{ bbox: [55.9, 24.9, 57.6, 27.3] }, 5000]]);
  assert.equal(out.map?.vessels.length, 2);
  const c = JSON.parse(out.content);
  assert.equal(c.shown, true);
  assert.equal(c.vesselsInArea, 2);
  assert.deepEqual(c.byType, { Cargo: 1, Tanker: 1 });
  assert.deepEqual(c.highlightNotFound, [999999999]);
  assert.match(c.source.label, /^Open Waters AIS live positions, fetched 2026-12-02 14:05 UTC$/);
  assert.match(c.coverage, /floor, not complete coverage/);
  assert.equal("vessels" in c, false);
  assert.equal(out.label, "Drew map: Hürmüz boğazındaki gemiler");
});

test("runMapTool: bad input never calls Open Waters; a spent budget is a clear error", async () => {
  let calls = 0;
  const bad = await runMapTool({ bbox: [0, 0, 50, 50] }, {}, async () => {
    calls++;
    return response([]);
  });
  assert.equal(bad.ok, false);
  assert.equal(calls, 0);
  assert.match(JSON.parse(bad.content).error, /at most 100/);
  assert.equal(bad.map, undefined);
  const busy = await runMapTool({ area: "Suez" }, {}, async () => {
    throw new VesselsError("busy", 503);
  });
  assert.equal(busy.ok, false);
  assert.match(JSON.parse(busy.content).error, /call budget is spent/);
  const down = await runMapTool({ area: "Suez" }, {}, async () => {
    throw new Error("socket hang up");
  });
  assert.match(JSON.parse(down.content).error, /could not be reached/);
});

/* ------------------------------------------------------------------ history */

test("a shown map goes back to the model as context on the next member message", () => {
  const spec = buildMapSpec(parseMapInput({ area: "Suez", category: "tanker" }), response([vessel(311000001, { lat: 30.5, lon: 32.4 })]));
  assert.match(describeMap(spec), /^Suez Canal \[32, 29.7, 32.8, 31.5\] \(tanker only\): Open Waters AIS snapshot, 14:05 UTC, 2 Dec 2026, 1 vessel; by type: Tanker 1\.$/);
  type M = { role: "user" | "assistant"; text: string; tools?: { map?: typeof spec }[] };
  const wire = wireHistory<M>(
    [
      { role: "user", text: "Süveyş'teki tankerleri haritada göster" },
      { role: "assistant", text: "AIS en az 1 tanker gösteriyor.", tools: [{ map: spec }] },
      { role: "user", text: "Haritadaki en büyük gemi hangisi?" },
    ],
    { limit: 20, run: () => null, image: () => undefined, imageBudget: 0, imagesPerRequest: 0 },
  );
  assert.deepEqual(wire[2]!.context, [mapContext(spec)]);
  assert.match(wire[2]!.context![0]!.text, /^Your previous reply showed a map with show_map: "Tankers in Suez Canal"\. .* It is a fixed snapshot of that time, not live\.$/);
});
