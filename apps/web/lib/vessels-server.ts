/**
 * Server side of the vessel data: reads Open Waters AIS
 * (GET https://ais.openwaters.io/v1/vessels) for GET /api/vessels and Falcon
 * AI's `vessels` tool (lib/desk/tools/vessels.ts), with one shared cache and
 * call budget per instance (kept on globalThis, so the route and the chat
 * route's bundles share them).
 *
 * Reads work without a key (100 square degrees a call, 120 calls a minute per
 * address). OPENWATERS_API_KEY, a free personal token, raises the box to 400
 * square degrees; it stays on the server. Open Waters asks every client to
 * send a User-Agent naming the app and a contact (OPENWATERS_USER_AGENT).
 *
 * Each answer is kept for 20 seconds, and this instance makes at most
 * UPSTREAM_PER_MIN calls a minute, serving the last answer for a query while
 * that budget is spent.
 */

import { ANON_MAX_AREA, KEY_MAX_AREA, navStatusLabel, vesselCategory, vesselTypeLabel, type Vessel, type VesselsResponse } from "./vessels";

const UPSTREAM = "https://ais.openwaters.io/v1/vessels";
const DEFAULT_UA = "Falcon/1.0 (+https://getfalcon.co)";
export const DEFAULT_LIMIT = 2000;
export const MAX_LIMIT = 5000;
export const MAX_MMSI = 10;
const TTL_MS = 20_000;
const MAX_ENTRIES = 60;
const UPSTREAM_PER_MIN = 90;
const ODBL_NOTICE = "Contains information from the Open Waters AIS volunteer database (ODbL)";
const DEFAULT_CREDIT = "Open Waters AIS (https://openwaters.io/ais/)";

type Entry = { at: number; body: VesselsResponse };
type State = { cache: Map<string, Entry>; inflight: Map<string, Promise<VesselsResponse>>; calls: number[] };
const g = globalThis as typeof globalThis & { __falconVessels?: State };
const state: State = (g.__falconVessels ??= { cache: new Map(), inflight: new Map(), calls: [] });

export class VesselsError extends Error {
  constructor(
    message: string,
    /** Open Waters' HTTP status; 503 when this instance's call budget is spent; 0 when it could not be reached. */
    readonly status: number,
    readonly retryAfter?: number,
  ) {
    super(message);
  }
}

/** The largest box this server accepts, in square degrees. */
export const maxArea = () => (process.env.OPENWATERS_API_KEY?.trim() ? KEY_MAX_AREA : ANON_MAX_AREA);

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function str(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.replace(/@+$/g, "").trim();
  return s ? s : null;
}

/** "MM-DD HH:mm" (UTC, no year) to the next matching date within about a year, when it is a real date. */
function etaAt(eta: string | null, now: number): string | null {
  const m = eta?.match(/^(\d{2})-(\d{2}) (\d{2}):(\d{2})$/);
  if (!m) return null;
  const [mo, d, h, mi] = m.slice(1).map(Number);
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null;
  const year = new Date(now).getUTCFullYear();
  let t = Date.UTC(year, mo - 1, d, h, mi);
  if (t < now - 30 * 86_400_000) t = Date.UTC(year + 1, mo - 1, d, h, mi);
  return new Date(t).toISOString();
}

type Feature = { geometry?: { coordinates?: unknown } | null; properties?: Record<string, unknown> };

function normalize(f: Feature, now: number): Vessel | null {
  const p = f.properties ?? {};
  const c = f.geometry?.coordinates;
  const lon = Array.isArray(c) ? num(c[0]) : null;
  const lat = Array.isArray(c) ? num(c[1]) : null;
  const mmsi = num(p.mmsi);
  const seen = typeof p.seen === "string" ? p.seen : null;
  if (lon === null || lat === null || mmsi === null || !seen) return null;
  const type = num(p.type);
  const heading = num(p.heading);
  const course = num(p.cog);
  const speed = num(p.sog);
  const eta = str(p.eta);
  const near = str(p.near);
  return {
    mmsi,
    imo: num(p.imo) || null,
    name: str(p.name),
    callsign: str(p.callsign),
    type,
    typeLabel: vesselTypeLabel(type),
    category: vesselCategory(type),
    flag: str(p.flag),
    lat,
    lon,
    // AIS "not available" values, in case one slips through.
    speed: speed !== null && speed < 102.3 ? speed : null,
    course: course !== null && course < 360 ? course : null,
    heading: heading !== null && heading < 360 ? heading : null,
    navStatus: navStatusLabel(num(p.nav_status)),
    destination: str(p.destination),
    eta,
    etaAt: etaAt(eta, now),
    length: num(p.length) || null,
    beam: num(p.beam) || null,
    draught: num(p.draught) || null,
    seen,
    source: str(p.source),
    ...(near ? { near } : {}),
  };
}

function credits(attribution: Record<string, unknown>, sources: Set<string>): string[] {
  const out = new Set<string>();
  let volunteer = false;
  sources.forEach((s) => {
    const prefix = s.split(":")[0];
    if (prefix === "station" || prefix === "udp") volunteer = true;
    const line = attribution[s] ?? attribution[prefix];
    out.add(typeof line === "string" && line ? line : DEFAULT_CREDIT);
  });
  if (!out.size) out.add(DEFAULT_CREDIT);
  if (volunteer) out.add(ODBL_NOTICE);
  return [...out];
}

function takeBudget(now: number): boolean {
  state.calls = state.calls.filter((t) => now - t < 60_000);
  if (state.calls.length >= UPSTREAM_PER_MIN) return false;
  state.calls.push(now);
  return true;
}

/**
 * An area (bbox: west,south,east,north), up to MAX_MMSI vessels by MMSI, or a
 * name search (`q`: a name prefix, or an MMSI prefix when all digits; at most
 * 50 answers, most recently heard first; "IMO 9241061" only for feeder tokens).
 */
export type VesselsQuery =
  | { bbox: [number, number, number, number]; mmsi?: undefined; q?: undefined }
  | { bbox: null; mmsi: number[]; q?: undefined }
  | { bbox: null; mmsi?: undefined; q: string };

async function load(query: VesselsQuery, limit: number, area: number, signal: AbortSignal): Promise<VesselsResponse> {
  const { bbox } = query;
  const url = new URL(UPSTREAM);
  if (bbox) {
    const [west, south, east, north] = bbox;
    url.searchParams.set("bbox", `${south},${west},${north},${east}`);
    url.searchParams.set("kind", "vessel");
  } else if (query.mmsi) {
    url.searchParams.set("mmsi", query.mmsi.join(","));
  } else {
    url.searchParams.set("q", query.q);
    url.searchParams.set("kind", "vessel");
  }
  const headers: Record<string, string> = {
    "User-Agent": process.env.OPENWATERS_USER_AGENT?.trim() || DEFAULT_UA,
    Accept: "application/geo+json, application/json",
  };
  const key = process.env.OPENWATERS_API_KEY?.trim();
  if (key) headers.Authorization = `Bearer ${key}`;

  const res = await fetch(url, { headers, cache: "no-store", signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]) });
  if (!res.ok) {
    const text = (await res.text().catch(() => "")).slice(0, 200).trim();
    const retry = Number(res.headers.get("retry-after"));
    throw new VesselsError(text || `Open Waters answered HTTP ${res.status}`, res.status, Number.isFinite(retry) && retry > 0 ? retry : undefined);
  }
  const body = (await res.json()) as { features?: Feature[]; truncated?: boolean; attribution?: Record<string, unknown> };
  const now = Date.now();
  const all = (body.features ?? []).map((f) => normalize(f, now)).filter((v): v is Vessel => v !== null);
  all.sort((a, b) => (a.seen < b.seen ? 1 : a.seen > b.seen ? -1 : 0));
  const vessels = all.slice(0, limit);
  const sources = new Set(vessels.map((v) => v.source).filter((s): s is string => Boolean(s)));
  return {
    vessels,
    total: all.length,
    truncated: Boolean(body.truncated) || all.length > vessels.length,
    bbox,
    maxArea: area,
    attribution: credits(body.attribution ?? {}, sources),
    fetchedAt: new Date(now).toISOString(),
  };
}

const queryKey = (query: VesselsQuery, limit: number) =>
  query.bbox ? `${query.bbox.join(",")}|${limit}` : query.mmsi ? `m:${query.mmsi.join(",")}` : `q:${query.q.toLowerCase()}|${limit}`;

/**
 * Vessels for a query: a fresh cached answer, else one upstream call within
 * the budget (callers asking the same at once share it), else the last answer
 * for that query. Throws VesselsError when there is none.
 */
export async function fetchVessels(query: VesselsQuery, limit = DEFAULT_LIMIT): Promise<VesselsResponse> {
  const key = queryKey(query, limit);
  const now = Date.now();
  const cached = state.cache.get(key);
  if (cached && now - cached.at < TTL_MS) return cached.body;

  let pending = state.inflight.get(key);
  if (!pending) {
    if (!takeBudget(now)) {
      if (cached) return cached.body;
      throw new VesselsError("Vessel data is busy, try again in a minute", 503, 30);
    }
    // Not tied to one caller's signal: other callers may be waiting on the same promise.
    pending = load(query, limit, maxArea(), new AbortController().signal);
    state.inflight.set(key, pending);
    pending.finally(() => state.inflight.delete(key)).catch(() => undefined);
  }

  try {
    const body = await pending;
    state.cache.set(key, { at: Date.now(), body });
    if (state.cache.size > MAX_ENTRIES) {
      const oldest = [...state.cache.entries()].sort((a, b) => a[1].at - b[1].at).slice(0, state.cache.size - MAX_ENTRIES);
      oldest.forEach(([k]) => state.cache.delete(k));
    }
    return body;
  } catch (e) {
    if (cached) return cached.body;
    console.warn("[vessels]", JSON.stringify({ key, status: e instanceof VesselsError ? e.status : 0, error: e instanceof Error ? e.message : String(e) }));
    if (e instanceof VesselsError) throw e;
    throw new VesselsError("Could not reach Open Waters AIS", 0);
  }
}
