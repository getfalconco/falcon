import { NextResponse } from "next/server";
import { clientIp, rateLimit, tooManyRequests } from "@/lib/rate-limit";
import {
  ANON_MAX_AREA,
  KEY_MAX_AREA,
  navStatusLabel,
  vesselCategory,
  vesselTypeLabel,
  type Vessel,
  type VesselsResponse,
} from "@/lib/vessels";

export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * Live vessel positions from Open Waters AIS (GET https://ais.openwaters.io/v1/vessels):
 *
 *   GET /api/vessels?bbox=west,south,east,north[&limit=2000]
 *   GET /api/vessels?mmsi=235009590[,...]   up to 10 vessels by MMSI (the map card)
 *   -> 200 VesselsResponse (lib/vessels.ts), newest report first
 *   -> 400 { error, maxArea } on a bad box or one larger than maxArea square degrees
 *   -> 429 / 502 / 503 when Open Waters refuses, fails or our call budget is spent
 *
 * Reads work without a key (100 square degrees a call, 120 calls a minute per
 * address). OPENWATERS_API_KEY, a free personal token, raises the box to 400
 * square degrees; it stays on the server. Open Waters asks every client to
 * send a User-Agent naming the app and a contact (OPENWATERS_USER_AGENT).
 *
 * Calls are made on demand only. Each answer is kept here for 20 seconds and
 * on the CDN for 30 (the browser snaps boxes to a grid so neighbours share
 * them), and this instance makes at most UPSTREAM_PER_MIN calls a minute,
 * serving the last answer for a box while that budget is spent.
 */

const UPSTREAM = "https://ais.openwaters.io/v1/vessels";
const DEFAULT_UA = "Falcon/1.0 (+https://getfalcon.co)";
const DEFAULT_LIMIT = 2000;
const MAX_LIMIT = 5000;
const TTL_MS = 20_000;
const MAX_ENTRIES = 60;
const UPSTREAM_PER_MIN = 90;
const ODBL_NOTICE = "Contains information from the Open Waters AIS volunteer database (ODbL)";
const DEFAULT_CREDIT = "Open Waters AIS (https://openwaters.io/ais/)";

const CACHE_OK = "public, max-age=15, s-maxage=30, stale-while-revalidate=60";
const VARY = "query=bbox|limit|mmsi";
const MAX_MMSI = 10;

type Entry = { at: number; body: VesselsResponse };
const cache = new Map<string, Entry>();
const inflight = new Map<string, Promise<VesselsResponse>>();
let calls: number[] = [];

class UpstreamError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly retryAfter?: number,
  ) {
    super(message);
  }
}

const bad = (error: string, maxArea: number) =>
  NextResponse.json({ error, maxArea }, { status: 400, headers: { "Cache-Control": "public, max-age=60, s-maxage=300", "Netlify-Vary": VARY } });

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
  calls = calls.filter((t) => now - t < 60_000);
  if (calls.length >= UPSTREAM_PER_MIN) return false;
  calls.push(now);
  return true;
}

type Query = { bbox: [number, number, number, number]; mmsi?: undefined } | { bbox: null; mmsi: number[] };

async function load(query: Query, limit: number, maxArea: number, signal: AbortSignal): Promise<VesselsResponse> {
  const { bbox } = query;
  const url = new URL(UPSTREAM);
  if (bbox) {
    const [west, south, east, north] = bbox;
    url.searchParams.set("bbox", `${south},${west},${north},${east}`);
    url.searchParams.set("kind", "vessel");
  } else {
    url.searchParams.set("mmsi", query.mmsi.join(","));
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
    throw new UpstreamError(text || `Open Waters answered HTTP ${res.status}`, res.status, Number.isFinite(retry) && retry > 0 ? retry : undefined);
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
    maxArea,
    attribution: credits(body.attribution ?? {}, sources),
    fetchedAt: new Date(now).toISOString(),
  };
}

export async function GET(request: Request) {
  const limited = rateLimit(`vessels:${clientIp(request)}`, { limit: 40, windowMs: 60_000 });
  if (!limited.ok) return tooManyRequests(limited.retryAfter);

  const maxArea = process.env.OPENWATERS_API_KEY?.trim() ? KEY_MAX_AREA : ANON_MAX_AREA;
  const params = new URL(request.url).searchParams;
  const limitParam = Number(params.get("limit") ?? DEFAULT_LIMIT);
  const limit = Number.isFinite(limitParam) ? Math.min(MAX_LIMIT, Math.max(1, Math.floor(limitParam))) : DEFAULT_LIMIT;

  const mmsiParam = params.get("mmsi");
  if (mmsiParam !== null) {
    const list = [...new Set(mmsiParam.split(",").map((s) => s.trim()).filter(Boolean))];
    if (!list.length || list.length > MAX_MMSI || list.some((s) => !/^[0-9]{1,9}$/.test(s))) return bad(`mmsi is a comma list of at most ${MAX_MMSI} MMSI numbers`, maxArea);
    return answer({ bbox: null, mmsi: list.map(Number) }, `m:${list.join(",")}`, limit, maxArea);
  }

  const parts = (params.get("bbox") ?? "").split(",").map((s) => Number(s.trim()));
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return bad("Use ?bbox=west,south,east,north in degrees", maxArea);
  const [west, south, east, north] = parts.map((n) => Math.round(n * 1000) / 1000);
  if (west < -180 || east > 180 || south < -90 || north > 90 || west >= east || south >= north) {
    return bad("bbox must be west,south,east,north with -180 <= west < east <= 180 and -90 <= south < north <= 90", maxArea);
  }
  const area = (east - west) * (north - south);
  if (area > maxArea + 1e-6) return bad(`The box covers ${Math.round(area)} square degrees; the limit is ${maxArea}. Zoom in.`, maxArea);

  const bbox: [number, number, number, number] = [west, south, east, north];
  return answer({ bbox }, `${bbox.join(",")}|${limit}`, limit, maxArea);
}

async function answer(query: Query, key: string, limit: number, maxArea: number) {
  const now = Date.now();

  const cached = cache.get(key);
  const ok = (body: VesselsResponse) => NextResponse.json(body, { headers: { "Cache-Control": CACHE_OK, "Netlify-Vary": VARY } });
  if (cached && now - cached.at < TTL_MS) return ok(cached.body);

  let pending = inflight.get(key);
  if (!pending) {
    if (!takeBudget(now)) {
      if (cached) return ok(cached.body);
      return NextResponse.json({ error: "Vessel data is busy, try again in a minute" }, { status: 503, headers: { "Retry-After": "30", "Cache-Control": "no-store" } });
    }
    // Not tied to this request's signal: other callers may be waiting on the same promise.
    pending = load(query, limit, maxArea, new AbortController().signal);
    inflight.set(key, pending);
    pending.finally(() => inflight.delete(key)).catch(() => undefined);
  }

  try {
    const body = await pending;
    cache.set(key, { at: Date.now(), body });
    if (cache.size > MAX_ENTRIES) {
      const oldest = [...cache.entries()].sort((a, b) => a[1].at - b[1].at).slice(0, cache.size - MAX_ENTRIES);
      oldest.forEach(([k]) => cache.delete(k));
    }
    return ok(body);
  } catch (e) {
    if (cached) return ok(cached.body);
    const status = e instanceof UpstreamError ? e.status : 0;
    console.warn("[api/vessels]", JSON.stringify({ key, status, error: e instanceof Error ? e.message : String(e) }));
    if (status === 429) return tooManyRequests(e instanceof UpstreamError && e.retryAfter ? e.retryAfter : 60);
    if (status === 400 || status === 403) return NextResponse.json({ error: e instanceof Error ? e.message : "Open Waters refused the request" }, { status: 400, headers: { "Cache-Control": "no-store" } });
    return NextResponse.json({ error: "Could not reach Open Waters AIS" }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}
