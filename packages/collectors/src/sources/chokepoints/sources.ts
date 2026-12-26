/**
 * The two sources of the chokepoint nowcast.
 *
 * Open Waters AIS (https://openwaters.io/api/ais/): area snapshots
 * (GET /v1/vessels?bbox=...) and per-ship tracks
 * (GET /v1/vessels/{mmsi}/track). No key needed: 120 requests a minute per
 * address and 100 square degrees per area call; we stay at OW_PER_MIN.
 * Every request names the app and a contact in the User-Agent, as Open
 * Waters asks (OPENWATERS_USER_AGENT overrides it). OPENWATERS_API_KEY, a
 * free personal token, is sent when set. Personal use is free; commercial
 * use needs an agreement with Open Waters.
 *
 * IMF PortWatch (Daily_Chokepoints_Data on ArcGIS, open): daily transit
 * calls per chokepoint, to calibrate against.
 */

import { envValue, type Env } from "../../shared/env.ts";
import type { Fix } from "./geo.ts";

const OW = "https://ais.openwaters.io/v1";
export const OW_DEFAULT_UA = "Falcon/1.0 (+https://getfalcon.co)";
/** Our pace, under Open Waters' 120 a minute per address. */
export const OW_PER_MIN = 90;

export type Ship = {
  mmsi: number;
  lon: number;
  lat: number;
  /** Epoch ms of the position. */
  t: number;
  sog: number | null;
  cog: number | null;
  type: number | null;
  length: number | null;
  beam: number | null;
  name: string | null;
};

export class OpenWatersError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** A paced Open Waters client: at most OW_PER_MIN calls a minute, counted. */
export class OpenWaters {
  calls = 0;
  private next = 0;
  private readonly spacing: number;
  private readonly headers: Record<string, string>;

  constructor(env: Env = {}, perMin = OW_PER_MIN) {
    this.spacing = Math.ceil(60_000 / perMin);
    this.headers = { "User-Agent": envValue(env, "OPENWATERS_USER_AGENT") || OW_DEFAULT_UA, Accept: "application/json" };
    const key = envValue(env, "OPENWATERS_API_KEY");
    if (key) this.headers.Authorization = `Bearer ${key}`;
  }

  private async slot(): Promise<void> {
    const now = Date.now();
    const at = Math.max(now, this.next);
    this.next = at + this.spacing;
    if (at > now) await new Promise((r) => setTimeout(r, at - now));
  }

  private async get(url: string): Promise<unknown> {
    for (let attempt = 0; ; attempt++) {
      await this.slot();
      this.calls++;
      let res: Response;
      try {
        res = await fetch(url, { headers: this.headers, signal: AbortSignal.timeout(20_000) });
      } catch (e) {
        if (attempt < 2) continue;
        throw new OpenWatersError(e instanceof Error ? e.message : String(e), 0);
      }
      if (res.ok) return res.json();
      if ((res.status === 429 || res.status >= 500) && attempt < 2) {
        const wait = Number(res.headers.get("retry-after"));
        await new Promise((r) => setTimeout(r, (Number.isFinite(wait) && wait > 0 ? wait : 10) * 1000));
        continue;
      }
      const text = (await res.text().catch(() => "")).slice(0, 160).trim();
      throw new OpenWatersError(text || `HTTP ${res.status}`, res.status);
    }
  }

  /**
   * Ships in a box ([west, south, east, north]) last heard within `maxAge`
   * ("75m", "7d"), AIS types 70 to 89 unless `types` says otherwise.
   */
  async area(box: [number, number, number, number], maxAge: string, types = "70-89"): Promise<{ ships: Ship[]; truncated: boolean }> {
    const [w, s, e, n] = box;
    const qs = new URLSearchParams({ bbox: `${s},${w},${n},${e}`, kind: "vessel", max_age: maxAge, max_age_moving: maxAge });
    if (types) qs.set("type", types);
    const body = (await this.get(`${OW}/vessels?${qs}`)) as { features?: Feature[]; truncated?: boolean };
    return { ships: (body.features ?? []).map(ship).filter((x): x is Ship => x !== null), truncated: Boolean(body.truncated) };
  }

  /** Ships by MMSI (at most 10 a call without a key), wherever they are, last heard within `maxAge`. */
  async byMmsi(mmsi: number[], maxAge: string): Promise<Ship[]> {
    const qs = new URLSearchParams({ mmsi: mmsi.join(","), max_age: maxAge, max_age_moving: maxAge });
    const body = (await this.get(`${OW}/vessels?${qs}`)) as { features?: Feature[] };
    return (body.features ?? []).map(ship).filter((x): x is Ship => x !== null);
  }

  /** One ship's positions between two times (shape-simplified by Open Waters, up to 1,000). */
  async track(mmsi: number, from: number, to: number): Promise<Fix[]> {
    const qs = new URLSearchParams({ from: new Date(from).toISOString(), to: new Date(to).toISOString() });
    const body = (await this.get(`${OW}/vessels/${mmsi}/track?${qs}`)) as { geometry?: { type?: string; coordinates?: unknown } | null; properties?: { times?: unknown[] } };
    const g = body.geometry;
    const times = body.properties?.times ?? [];
    if (!g || !Array.isArray(g.coordinates)) return [];
    const coords = (g.type === "Point" ? [g.coordinates] : g.coordinates) as unknown[];
    const out: Fix[] = [];
    coords.forEach((c, i) => {
      const lon = Array.isArray(c) ? num(c[0]) : null;
      const lat = Array.isArray(c) ? num(c[1]) : null;
      const t = typeof times[i] === "string" ? Date.parse(times[i] as string) : NaN;
      if (lon !== null && lat !== null && Number.isFinite(t)) out.push({ lon, lat, t });
    });
    return out.sort((a, b) => a.t - b.t);
  }
}

type Feature = { geometry?: { coordinates?: unknown } | null; properties?: Record<string, unknown> };

function ship(f: Feature): Ship | null {
  const p = f.properties ?? {};
  const c = f.geometry?.coordinates;
  const lon = Array.isArray(c) ? num(c[0]) : null;
  const lat = Array.isArray(c) ? num(c[1]) : null;
  const mmsi = num(p.mmsi);
  const t = typeof p.seen === "string" ? Date.parse(p.seen) : NaN;
  if (lon === null || lat === null || mmsi === null || !Number.isFinite(t)) return null;
  const sog = num(p.sog);
  const cog = num(p.cog);
  return {
    mmsi,
    lon,
    lat,
    t,
    sog: sog !== null && sog < 102.3 ? sog : null,
    cog: cog !== null && cog < 360 ? cog : null,
    type: num(p.type),
    length: num(p.length) || null,
    beam: num(p.beam) || null,
    name: typeof p.name === "string" ? p.name.replace(/@+$/g, "").trim() || null : null,
  };
}

/* ---------------------------------------------------------------- PortWatch */

const PW_DAILY = "https://services9.arcgis.com/weJ1QsnbMYJlCHdG/arcgis/rest/services/Daily_Chokepoints_Data/FeatureServer/0/query";

export type PortWatchRow = { id: string; date: string; total: number; tanker: number };

/** PortWatch's daily rows from `from` (YYYY-MM-DD) on, every chokepoint. */
export async function portWatchDaily(from: string): Promise<PortWatchRow[]> {
  const out: PortWatchRow[] = [];
  for (let offset = 0; offset < 40_000; offset += 4000) {
    const qs = new URLSearchParams({
      f: "json",
      where: `date >= DATE '${from}'`,
      outFields: "date,portid,n_total,n_tanker",
      orderByFields: "date,portid",
      returnGeometry: "false",
      resultRecordCount: "4000",
      resultOffset: String(offset),
    });
    const res = await fetch(`${PW_DAILY}?${qs}`, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`PortWatch answered HTTP ${res.status}`);
    const body = (await res.json()) as { features?: { attributes: Record<string, unknown> }[]; exceededTransferLimit?: boolean; error?: { message?: string } };
    if (body.error) throw new Error(`PortWatch: ${body.error.message ?? "query failed"}`);
    for (const f of body.features ?? []) {
      const a = f.attributes;
      const d = a.date;
      const date = typeof d === "string" ? d.slice(0, 10) : typeof d === "number" ? new Date(d).toISOString().slice(0, 10) : null;
      const total = num(a.n_total);
      if (typeof a.portid !== "string" || !date || total === null) continue;
      out.push({ id: a.portid, date, total, tanker: num(a.n_tanker) ?? 0 });
    }
    if (!body.exceededTransferLimit) break;
  }
  return out;
}
