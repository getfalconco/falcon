/**
 * Geometry for the dotted globe (components/ui/geo-globe.tsx): the land outline from Natural Earth's 1:110m land
 * (public/geo/land-110m.json, TopoJSON from world-atlas@2.0.2, public domain), a land mask rasterised from it, the
 * land-dot lattice and an orthographic projection. No dependencies; the TopoJSON is decoded here.
 */

export const DEG = Math.PI / 180;

export interface LatLon {
  readonly lat: number;
  readonly lon: number;
}

/** A ring of [lon, lat] pairs, flattened. */
export type Ring = Float32Array;

/** The land: its outline rings and a 0.25 degree land mask. */
export interface Land {
  readonly rings: readonly Ring[];
  readonly mask: Uint8Array;
}

const MASK_W = 1440;
const MASK_H = 720;

interface Topology {
  type: "Topology";
  transform?: { scale: [number, number]; translate: [number, number] };
  arcs: number[][][];
  objects: Record<string, { type: string; geometries?: TopoGeometry[] } & TopoGeometry>;
}

interface TopoGeometry {
  type: string;
  arcs?: number[][] | number[][][];
}

let landPromise: Promise<Land> | null = null;

/** Loads and decodes the land once per page. */
export function loadLand(url = "/geo/land-110m.json"): Promise<Land> {
  landPromise ??= fetch(url)
    .then((res) => {
      if (!res.ok) throw new Error(`land data: HTTP ${res.status}`);
      return res.json() as Promise<Topology>;
    })
    .then(decodeLand)
    .catch((error) => {
      landPromise = null;
      throw error;
    });
  return landPromise;
}

/** Decodes the "land" object of a TopoJSON topology into rings, and rasterises the mask. */
export function decodeLand(topology: Topology): Land {
  const { arcs: rawArcs, transform } = topology;
  const [kx, ky] = transform?.scale ?? [1, 1];
  const [dx, dy] = transform?.translate ?? [0, 0];
  // quantized, delta-encoded arcs to absolute lon/lat
  const arcs = rawArcs.map((arc) => {
    const out: number[] = [];
    let x = 0;
    let y = 0;
    for (const point of arc) {
      if (transform) {
        x += point[0];
        y += point[1];
        out.push(x * kx + dx, y * ky + dy);
      } else {
        out.push(point[0], point[1]);
      }
    }
    return out;
  });

  const rings: Ring[] = [];
  const ringFromArcs = (indexes: number[]) => {
    const coords: number[] = [];
    for (const index of indexes) {
      const arc = arcs[index < 0 ? ~index : index];
      const points = index < 0 ? reversePairs(arc) : arc;
      // consecutive arcs share their joining point
      const start = coords.length ? 2 : 0;
      for (let i = start; i < points.length; i++) coords.push(points[i]);
    }
    if (coords.length >= 6) rings.push(new Float32Array(coords));
  };
  const visit = (geometry: TopoGeometry) => {
    if (geometry.type === "Polygon") for (const ring of geometry.arcs as number[][]) ringFromArcs(ring);
    else if (geometry.type === "MultiPolygon")
      for (const polygon of geometry.arcs as number[][][]) for (const ring of polygon) ringFromArcs(ring);
  };
  const land = topology.objects.land;
  if (land?.type === "GeometryCollection") for (const geometry of land.geometries ?? []) visit(geometry);
  else if (land) visit(land);

  return { rings, mask: rasterise(rings) };
}

function reversePairs(arc: number[]) {
  const out: number[] = [];
  for (let i = arc.length - 2; i >= 0; i -= 2) out.push(arc[i], arc[i + 1]);
  return out;
}

/**
 * Even-odd scanline fill of the rings on a 0.25 degree grid (rows from 90N down), one ring at a time, XORed in.
 *
 * world-atlas 2 keeps polygons whole across the antimeridian (Fiji, Chukotka, Wrangel Island) instead of cutting them
 * there, so an edge can jump from lon 179.4 to -180. Read as a flat edge it runs the whole way round the map, and the
 * row it crosses filled with land from about 0 to 180 degrees. Each ring is unwrapped to continuous longitudes first,
 * and spans past +-180 wrap around the mask. Antarctica's ring circles the pole (its longitudes run through 360
 * degrees), so it is closed along the pole before filling.
 */
function rasterise(rings: readonly Ring[]) {
  const mask = new Uint8Array(MASK_W * MASK_H);
  const crossings: number[] = [];
  for (const ring of rings) {
    const n = ring.length / 2;
    const lon: number[] = [ring[0]];
    const lat: number[] = [ring[1]];
    for (let i = 1; i < n; i++) {
      let step = ring[i * 2] - ring[i * 2 - 2];
      if (step > 180) step -= 360;
      else if (step < -180) step += 360;
      lon.push(lon[i - 1] + step);
      lat.push(ring[i * 2 + 1]);
    }
    const turn = lon[n - 1] - lon[0];
    if (Math.abs(turn) > 180) {
      const pole = lat.reduce((sum, value) => sum + value, 0) < 0 ? -90 : 90;
      lon.push(lon[n - 1], lon[0]);
      lat.push(pole, pole);
    }
    const count = lon.length;
    let top = -90;
    let bottom = 90;
    for (const value of lat) {
      top = Math.max(top, value);
      bottom = Math.min(bottom, value);
    }
    const firstRow = Math.max(0, Math.floor(((90 - top) / 180) * MASK_H));
    const lastRow = Math.min(MASK_H - 1, Math.ceil(((90 - bottom) / 180) * MASK_H));
    for (let row = firstRow; row <= lastRow; row++) {
      const y = 90 - (row + 0.5) * (180 / MASK_H);
      crossings.length = 0;
      for (let i = 0, j = count - 1; i < count; j = i++) {
        if (lat[i] > y === lat[j] > y) continue;
        crossings.push(lon[i] + ((y - lat[i]) / (lat[j] - lat[i])) * (lon[j] - lon[i]));
      }
      crossings.sort((p, q) => p - q);
      for (let k = 0; k + 1 < crossings.length; k += 2) {
        const from = Math.ceil(((crossings[k] + 180) / 360) * MASK_W - 0.5);
        const to = Math.floor(((crossings[k + 1] + 180) / 360) * MASK_W - 0.5);
        for (let col = from; col <= to && col < from + MASK_W; col++) {
          mask[row * MASK_W + (((col % MASK_W) + MASK_W) % MASK_W)] ^= 1;
        }
      }
    }
  }
  return mask;
}

export function isLand(land: Land, lat: number, lon: number) {
  const row = Math.min(MASK_H - 1, Math.max(0, Math.floor(((90 - lat) / 180) * MASK_H)));
  const col = ((Math.floor(((lon + 180) / 360) * MASK_W) % MASK_W) + MASK_W) % MASK_W;
  return land.mask[row * MASK_W + col] === 1;
}

/** Land dots as unit vectors (x, y, z per dot), in rows of latitude `spacing` degrees apart. */
export function landLattice(land: Land, spacing: number): Float32Array {
  const out: number[] = [];
  let row = 0;
  for (let lat = -90 + spacing / 2; lat < 90; lat += spacing, row++) {
    const count = Math.max(1, Math.round((360 * Math.cos(lat * DEG)) / spacing));
    const step = 360 / count;
    const offset = row % 2 ? step / 2 : 0;
    const cosLat = Math.cos(lat * DEG);
    const sinLat = Math.sin(lat * DEG);
    for (let i = 0; i < count; i++) {
      const lon = -180 + offset + i * step;
      if (!isLand(land, lat, lon)) continue;
      out.push(cosLat * Math.cos(lon * DEG), cosLat * Math.sin(lon * DEG), sinLat);
    }
  }
  return new Float32Array(out);
}

/** The view basis for a centre point: east, north and towards the viewer, as 9 numbers. */
export function viewBasis(center: LatLon, out = new Float64Array(9)) {
  const lat = center.lat * DEG;
  const lon = center.lon * DEG;
  const sinLat = Math.sin(lat);
  const cosLat = Math.cos(lat);
  const sinLon = Math.sin(lon);
  const cosLon = Math.cos(lon);
  // east
  out[0] = -sinLon;
  out[1] = cosLon;
  out[2] = 0;
  // north
  out[3] = -sinLat * cosLon;
  out[4] = -sinLat * sinLon;
  out[5] = cosLat;
  // towards the viewer
  out[6] = cosLat * cosLon;
  out[7] = cosLat * sinLon;
  out[8] = sinLat;
  return out;
}

export function toVector(lat: number, lon: number): [number, number, number] {
  const cosLat = Math.cos(lat * DEG);
  return [cosLat * Math.cos(lon * DEG), cosLat * Math.sin(lon * DEG), Math.sin(lat * DEG)];
}

export const smoothstep = (edge0: number, edge1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

export const wrapLongitude = (lon: number) => ((((lon + 180) % 360) + 360) % 360) - 180;
