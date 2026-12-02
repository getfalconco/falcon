/**
 * `show_map`: Falcon AI shows a map of the live vessels in an area inside its
 * answer, at the point where it calls the tool (like `show_chart`).
 *
 * The server takes a SNAPSHOT when the tool runs: the vessels Open Waters AIS
 * returns for the area at that moment (lib/vessels-server.ts, the same call,
 * 20-second cache and call budget as the `vessels` tool, with the same limit,
 * so a `vessels` call on the same area just before is reused), filtered,
 * capped at MAP_LIMITS.vessels (the most recently heard first) and sent to
 * the client with the tool's "done" activity line (`map`). It is stored with
 * the reply, so reopening it shows the same ships. The model gets a short
 * result: what the map shows, counts by type, and the source with its time.
 * Server-only (the spec itself is lib/desk/map-spec.ts).
 */

import type Anthropic from "@anthropic-ai/sdk";
import { CATEGORY_LABEL, type Vessel, type VesselCategory, type VesselsResponse } from "@/lib/vessels";
import { MAX_LIMIT, fetchVessels, maxArea } from "@/lib/vessels-server";
import { MAP_LIMITS, MAP_STATUS, countByType, describeMap, normalizeMap, type MapSpec, type MapStatus, type MapVessel } from "../map-spec";
import { MAX_BOX_AREA } from "./places";
import { DEFAULT_TOOL_TIMEOUT_MS, ToolError, deadline, type DeskToolContext } from "./util";
import { AIS_NOTE, VESSEL_CATEGORIES, refused, resolveArea, sourceOf, stopped, type ResolvedArea } from "./vessels";

export const MAP_TOOL_NAME = "show_map";

export const MAP_TOOL = {
  name: MAP_TOOL_NAME,
  description:
    "Shows a map inside your answer, at the point where you call it (the member sees it between your paragraphs; it is kept with the conversation): a snapshot of the live vessels in an area from Open Waters AIS, taken now, each vessel an arrow along its heading coloured by type, with a popup per vessel (name, type, flag, speed, destination, last heard). " +
    `Give area (a named strait, canal, port or region, as for \`vessels\`, in English or Turkish) or bbox [west, south, east, north] of at most ${MAX_BOX_AREA} square degrees; optionally category (e.g. "tanker" for tankers only), status ("moving" or "stopped"), highlight (up to ${MAP_LIMITS.highlight} MMSIs to ring, e.g. the ships you name) and a short title. ` +
    `At most ${MAP_LIMITS.vessels} vessels are drawn (the most recently heard). AIS coverage is partial: only what receivers in range heard. One map per answer.`,
  input_schema: {
    type: "object",
    properties: {
      area: { type: "string", maxLength: MAP_LIMITS.area, description: "A named strait, canal, port or region: 'Strait of Hormuz', 'Suez Canal', 'Bosporus', 'Rotterdam', 'Persian Gulf', 'Hürmüz', 'Süveyş'." },
      bbox: { type: "array", items: { type: "number" }, minItems: 4, maxItems: 4, description: `[west, south, east, north] in degrees, at most ${MAX_BOX_AREA} square degrees. Instead of area.` },
      category: { type: "string", enum: [...VESSEL_CATEGORIES], description: "Only this vessel type (tanker, cargo, passenger, fishing, service, pleasure, highspeed, other)." },
      status: { type: "string", enum: [...MAP_STATUS], description: "moving: under way at 1 knot or more; stopped: at anchor, moored, aground or under 1 knot." },
      highlight: { type: "array", maxItems: MAP_LIMITS.highlight, items: { type: "string" }, description: "Nine-digit MMSIs to ring on the map." },
      title: { type: "string", maxLength: MAP_LIMITS.title, description: 'Short, says what is shown, e.g. "Tankers in the Strait of Hormuz".' },
    },
    additionalProperties: false,
  },
} satisfies Anthropic.Beta.BetaTool;

export type MapInput = { area: ResolvedArea; category?: VesselCategory; status?: MapStatus; highlight: number[]; title?: string };

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const given = (v: unknown) => v !== undefined && v !== null && !(typeof v === "string" && !v.trim());

/** The tool's input, checked: the area resolved to a box of at most 100 square degrees. Throws ToolError with what to fix. */
export function parseMapInput(input: unknown, cap = Math.min(maxArea(), MAX_BOX_AREA)): MapInput {
  const i = isObj(input) ? input : {};
  if (!given(i.area) && !given(i.bbox)) throw new ToolError(`Give area (a named strait, canal, port or region) or bbox [west, south, east, north] of at most ${cap} square degrees.`);
  const area = resolveArea(i.area, i.bbox, cap);
  const category = typeof i.category === "string" && i.category ? i.category.toLowerCase() : undefined;
  if (category && !VESSEL_CATEGORIES.includes(category as VesselCategory)) throw new ToolError(`category must be one of ${VESSEL_CATEGORIES.join(", ")}.`);
  const status = typeof i.status === "string" && i.status ? i.status.toLowerCase() : undefined;
  if (status && !(MAP_STATUS as readonly string[]).includes(status)) throw new ToolError(`status must be one of ${MAP_STATUS.join(", ")}.`);
  const raw = Array.isArray(i.highlight) ? i.highlight : typeof i.highlight === "string" || typeof i.highlight === "number" ? String(i.highlight).split(/[\s,]+/) : [];
  const list = [...new Set(raw.map((m) => String(m).trim()).filter(Boolean))];
  if (list.length > MAP_LIMITS.highlight || list.some((m) => !/^\d{9}$/.test(m))) throw new ToolError(`highlight is up to ${MAP_LIMITS.highlight} nine-digit MMSI numbers.`);
  const title = typeof i.title === "string" && i.title.trim() ? i.title.trim().replace(/\s+/g, " ").slice(0, MAP_LIMITS.title) : undefined;
  return { area, ...(category ? { category: category as VesselCategory } : {}), ...(status ? { status: status as MapStatus } : {}), highlight: list.map(Number), ...(title ? { title } : {}) };
}

/** The heading, else the course when the vessel moves at 0.5 knots or more (the Vessels map's rule); null draws a dot. */
export function vesselBearing(v: Pick<Vessel, "heading" | "course" | "speed">): number | null {
  if (v.heading !== null) return v.heading;
  if (v.course !== null && (v.speed ?? 0) >= 0.5) return v.course;
  return null;
}

function mapVessel(v: Vessel, highlighted: boolean): MapVessel {
  return {
    mmsi: v.mmsi,
    name: v.name,
    category: v.category,
    type: v.typeLabel,
    flag: v.flag,
    lat: v.lat,
    lon: v.lon,
    hdg: vesselBearing(v),
    speed: v.speed,
    destination: v.destination,
    navStatus: v.navStatus,
    seen: v.seen,
    ...(highlighted ? { highlight: true as const } : {}),
  };
}

const inBox = (v: Vessel, [w, s, e, n]: readonly number[]) => v.lon >= w! && v.lon <= e! && v.lat >= s! && v.lat <= n!;

/**
 * The snapshot from one Open Waters answer: the area's vessels matching the filter, highlighted ones first,
 * then the most recently heard, at most MAP_LIMITS.vessels. Pure.
 */
export function buildMapSpec(p: MapInput, r: VesselsResponse): MapSpec {
  const marked = new Set(p.highlight);
  const matching = r.vessels.filter((v) => inBox(v, p.area.box) && (!p.category || v.category === p.category) && (!p.status || (p.status === "stopped") === stopped(v)));
  const byRecent = (a: Vessel, b: Vessel) => (a.seen < b.seen ? 1 : a.seen > b.seen ? -1 : 0);
  const ordered = [...matching.filter((v) => marked.has(v.mmsi)), ...matching.filter((v) => !marked.has(v.mmsi)).sort(byRecent)];
  const what = p.category ? `${CATEGORY_LABEL[p.category]}s` : "Vessels";
  const title = p.title ?? `${what}${p.status ? ` ${p.status === "moving" ? "under way" : "stopped"}` : ""} in ${p.area.name}`;
  const spec: MapSpec = {
    kind: "vessels",
    title,
    area: { name: p.area.name, bbox: p.area.box },
    asOf: r.fetchedAt,
    ...(p.category || p.status ? { filter: { ...(p.category ? { category: p.category } : {}), ...(p.status ? { status: p.status } : {}) } } : {}),
    ...(p.highlight.length ? { highlight: p.highlight } : {}),
    total: matching.length,
    ...(r.truncated ? { truncated: true } : {}),
    vessels: ordered.slice(0, MAP_LIMITS.vessels).map((v) => mapVessel(v, marked.has(v.mmsi))),
    attribution: r.attribution,
  };
  // The same check storage runs on load, so what streams is what comes back.
  const checked = normalizeMap(spec);
  if (!checked.ok) throw new ToolError(checked.error);
  return checked.spec;
}

/** What the model reads back: the map is shown, what it holds, and its source. Not the vessel list. */
export function mapResult(spec: MapSpec, r: VesselsResponse) {
  const found = spec.highlight?.filter((m) => spec.vessels.some((v) => v.mmsi === m && v.highlight)) ?? [];
  const missing = spec.highlight?.filter((m) => !found.includes(m)) ?? [];
  return {
    shown: true,
    note: "The member now sees this map in your answer, where you called the tool, with a caption giving the snapshot time and vessel count. Refer to it; do not list its vessels again.",
    ...sourceOf(r),
    area: { name: spec.area.name, bbox: spec.area.bbox, ...(spec.filter ? { filter: spec.filter } : {}) },
    vesselsInArea: spec.total,
    drawn: spec.vessels.length,
    ...(spec.total > spec.vessels.length ? { capped: `At most ${MAP_LIMITS.vessels} drawn: the most recently heard.` } : {}),
    ...(spec.truncated ? { truncated: "Open Waters capped this answer; the area holds more vessels than counted here." } : {}),
    byType: countByType(spec.vessels),
    ...(found.length ? { highlighted: found } : {}),
    ...(missing.length ? { highlightNotFound: missing, highlightNote: "Not in this area's snapshot (out of the area, out of receiver range, or not matching the filter)." } : {}),
    summary: describeMap(spec),
    coverage: AIS_NOTE,
  };
}

/** Labels for the tool row (shown only when the map fails): "Drawing map" / "Drew map". */
export function mapLabel(input: unknown, phase: "running" | "done"): string {
  const i = isObj(input) ? input : {};
  const what = typeof i.title === "string" && i.title.trim() ? i.title.trim() : typeof i.area === "string" && i.area.trim() ? i.area.trim() : "";
  return `${phase === "running" ? "Drawing" : "Drew"} map${what ? `: ${what.slice(0, 60)}` : ""}`;
}

export type MapOutcome = { name: string; ok: boolean; content: string; label: string; ms: number; map?: MapSpec };
type Fetcher = (query: { bbox: [number, number, number, number] }, limit: number) => Promise<VesselsResponse>;

/** Checks the input and takes the snapshot. Never throws: failures come back as `{ error }` with ok false. */
export async function runMapTool(input: unknown, ctx: DeskToolContext = {}, fetcher: Fetcher = fetchVessels): Promise<MapOutcome> {
  const started = Date.now();
  const label = mapLabel(input, "done");
  const fail = (error: string): MapOutcome => ({ name: MAP_TOOL_NAME, ok: false, content: JSON.stringify({ error }), label, ms: Date.now() - started });
  try {
    const p = parseMapInput(input);
    const signal = deadline(ctx, ctx.timeoutMs ?? DEFAULT_TOOL_TIMEOUT_MS);
    // MAX_LIMIT as the `vessels` tool asks, so both share one cached Open Waters answer.
    const r = await Promise.race([
      fetcher({ bbox: p.area.box }, MAX_LIMIT),
      new Promise<never>((_, reject) => {
        if (signal.aborted) reject(signal.reason);
        signal.addEventListener("abort", () => reject(signal.reason ?? new DOMException("Timed out", "TimeoutError")), { once: true });
      }),
    ]).catch((e) => refused(e, "the area"));
    const spec = buildMapSpec(p, r);
    return { name: MAP_TOOL_NAME, ok: true, content: JSON.stringify(mapResult(spec, r)), label, ms: Date.now() - started, map: spec };
  } catch (err) {
    if (err instanceof ToolError) return fail(err.message);
    console.error("[desk/tools]", JSON.stringify({ tool: MAP_TOOL_NAME, error: err instanceof Error ? `${err.name}: ${err.message}` : String(err) }));
    return fail("Open Waters AIS could not be reached for the map right now. Answer without the map and say so.");
  }
}
