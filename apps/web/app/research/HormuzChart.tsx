"use client";

import { useEffect, useRef } from "react";

/**
 * The Saker card's picture: the Strait of Hormuz from above, in the same dot
 * language as the Kestrel chart. Land is dense navy dots, the sea is empty.
 * Coastlines come from approximate real coordinates, roughened with seeded
 * midpoint displacement, and the dots thin out along the shore so the edge
 * frays instead of being a clean cut. Ships sit on the two lanes as small dot
 * clusters: solid navy ones are visible (AIS on), faint patchy ones are dark.
 * Deterministic (seeded), redrawn on resize.
 */

/** Frame in degrees, sized to 16:9 at this latitude (equirectangular, cos(26.56) scaling). */
const LON0 = 55.0;
const LON1 = 58.1;
const LAT0 = 25.78;
const LAT1 = 27.34;

type LonLat = readonly [number, number];
type Pt = { x: number; y: number };

/** Iran's coast, west to east, closed along the top of the frame (off frame). */
const IRAN: LonLat[] = [
  [54.8, 26.55], [54.88, 26.57], [54.95, 26.6], [55.02, 26.61], [55.1, 26.66], [55.16, 26.68],
  [55.22, 26.72], [55.28, 26.75], [55.35, 26.8], [55.42, 26.83], [55.5, 26.88], [55.55, 26.9],
  [55.6, 26.95], [55.66, 26.955], [55.72, 26.98], [55.78, 26.99], [55.85, 27.02], [55.92, 27.035],
  [56.0, 27.07], [56.06, 27.085], [56.12, 27.12], [56.17, 27.14], [56.22, 27.17], [56.26, 27.175],
  [56.3, 27.19], [56.35, 27.18], [56.4, 27.18], [56.46, 27.165], [56.52, 27.16], [56.58, 27.15],
  [56.65, 27.13], [56.7, 27.12], [56.75, 27.1], [56.8, 27.07], [56.83, 27.06], [56.85, 27.02],
  [56.88, 27.0], [56.93, 26.93], [56.96, 26.9], [57.0, 26.83], [57.03, 26.8], [57.05, 26.72],
  [57.06, 26.66], [57.08, 26.6], [57.095, 26.54], [57.11, 26.48], [57.13, 26.41], [57.15, 26.35],
  [57.17, 26.28], [57.2, 26.2], [57.23, 26.12], [57.26, 26.05], [57.29, 25.99], [57.33, 25.92],
  [57.37, 25.87], [57.42, 25.82], [57.48, 25.78], [57.55, 25.74], [57.62, 25.71], [57.68, 25.68],
  [57.72, 25.66], [57.76, 25.63], [57.79, 25.645], [57.82, 25.66], [57.88, 25.68], [57.95, 25.69],
  [58.3, 25.68], [58.3, 27.5], [54.8, 27.5],
];

/** Qeshm, the long island off Bandar Abbas; the Khuran strait runs between it and the mainland. */
const QESHM: LonLat[] = [
  [55.27, 26.66], [55.3, 26.7], [55.35, 26.73], [55.4, 26.765], [55.45, 26.79], [55.51, 26.83],
  [55.58, 26.865], [55.64, 26.89], [55.7, 26.905], [55.76, 26.9], [55.81, 26.89], [55.85, 26.9],
  [55.92, 26.885], [55.98, 26.88], [56.04, 26.885], [56.1, 26.9], [56.15, 26.92], [56.2, 26.94],
  [56.24, 26.955], [56.27, 26.97], [56.3, 26.94], [56.28, 26.9], [56.25, 26.87], [56.2, 26.835],
  [56.15, 26.8], [56.1, 26.77], [56.05, 26.74], [56.0, 26.72], [55.95, 26.7], [55.9, 26.685],
  [55.85, 26.67], [55.78, 26.645], [55.72, 26.62], [55.66, 26.6], [55.6, 26.58], [55.53, 26.575],
  [55.47, 26.57], [55.41, 26.58], [55.35, 26.6], [55.3, 26.625],
];

/**
 * UAE coast and Oman's Musandam peninsula: up the Gulf side, into Khasab bay
 * and the Khawr ash Sham fjord, round the northern tip, into Ghubbat Ghazirah,
 * and down the Gulf of Oman side (off frame at the bottom).
 */
const MUSANDAM: LonLat[] = [
  [55.3, 25.5], [55.55, 25.56], [55.62, 25.6], [55.7, 25.65], [55.78, 25.69], [55.85, 25.73],
  [55.95, 25.79], [55.98, 25.83], [56.0, 25.87], [56.03, 25.92], [56.05, 25.96], [56.07, 26.0],
  [56.08, 26.03], [56.1, 26.065], [56.12, 26.09], [56.15, 26.12], [56.16, 26.14], [56.19, 26.16],
  // Khasab bay (inlets are a little wider than life so they read at this scale)
  [56.21, 26.15], [56.235, 26.155], [56.245, 26.175], [56.24, 26.195], [56.26, 26.21],
  // Khawr ash Sham, a fjord running east toward the Maqlab isthmus
  [56.275, 26.215], [56.3, 26.2], [56.32, 26.19], [56.345, 26.185], [56.35, 26.2],
  [56.335, 26.215], [56.315, 26.225], [56.3, 26.24], [56.285, 26.255],
  // the northern block, with small coves
  [56.29, 26.275], [56.305, 26.29], [56.3, 26.305], [56.32, 26.32], [56.33, 26.34], [56.35, 26.355],
  [56.365, 26.375], [56.385, 26.395], [56.4, 26.39], [56.41, 26.375], [56.4, 26.358], [56.42, 26.345],
  [56.435, 26.33], [56.45, 26.31], [56.46, 26.285], [56.455, 26.27],
  // Ghubbat Ghazirah, running back west to the isthmus
  [56.44, 26.262], [56.42, 26.255], [56.4, 26.24], [56.39, 26.22], [56.395, 26.205],
  [56.415, 26.21], [56.435, 26.22], [56.455, 26.218], [56.475, 26.215],
  // down the east coast
  [56.48, 26.205], [56.485, 26.18], [56.47, 26.155], [56.475, 26.13], [56.46, 26.1], [56.455, 26.07],
  [56.44, 26.04], [56.445, 26.0], [56.43, 25.97], [56.41, 25.94], [56.405, 25.9], [56.385, 25.86],
  [56.37, 25.82], [56.34, 25.76], [56.32, 25.71], [56.3, 25.68], [56.27, 25.62], [56.3, 25.5],
];

/** Small islands as rough ellipses: center lon/lat and radii in degrees. */
const ISLANDS = [
  { c: [56.46, 27.06], rx: 0.04, ry: 0.035 }, // Hormuz
  { c: [56.36, 26.86], rx: 0.055, ry: 0.032 }, // Larak
  { c: [55.9, 26.62], rx: 0.035, ry: 0.025 }, // Hengam
  { c: [55.31, 26.26], rx: 0.026, ry: 0.02 }, // Greater Tunb
  { c: [55.15, 26.24], rx: 0.014, ry: 0.012 }, // Lesser Tunb
  { c: [55.03, 25.875], rx: 0.03, ry: 0.028 }, // Abu Musa
  { c: [56.51, 26.5], rx: 0.009, ry: 0.008 }, // Quoin (Didamar)
] as const;

/** Shipping lane centerline, Persian Gulf (west, between the Tunbs and Abu Musa) round Musandam's tip to the Gulf of Oman. */
const LANE: LonLat[] = [
  [54.95, 26.08], [55.4, 26.16], [55.8, 26.33], [56.1, 26.46], [56.35, 26.57], [56.55, 26.6],
  [56.68, 26.47], [56.75, 26.3], [56.82, 26.1], [56.92, 25.92], [57.08, 25.74],
];

/** Ships: lane (+1 one side, -1 the other), place along it (0..1), dark (AIS off), size in dot columns. */
const SHIPS: { lane: 1 | -1; t: number; dark?: boolean; cols: number }[] = [
  { lane: 1, t: 0.04, cols: 5 },
  { lane: 1, t: 0.19, dark: true, cols: 6 },
  { lane: 1, t: 0.52, cols: 6 },
  { lane: 1, t: 0.68, dark: true, cols: 5 },
  { lane: 1, t: 0.79, cols: 5 },
  { lane: 1, t: 0.93, cols: 5 },
  { lane: -1, t: 0.1, dark: true, cols: 5 },
  { lane: -1, t: 0.26, cols: 6 },
  { lane: -1, t: 0.43, cols: 5 },
  { lane: -1, t: 0.58, dark: true, cols: 6 },
  { lane: -1, t: 0.74, dark: true, cols: 6 },
  { lane: -1, t: 0.96, cols: 5 },
];

/** Grid of land dots across the frame width. */
const COLS = 170;
const ROWS = Math.round((COLS * 9) / 16);
/** Half the gap between the two lanes, in frame units (the frame is 16 x 9). */
const LANE_GAP = 0.17;
/** Coast roughness: midpoint displacement rounds, and how far each midpoint may move (share of its edge). */
const ROUGH_LEVELS = 5;
const ROUGH = 0.42;

const NAVY = [38, 52, 86] as const;
const MID = [94, 106, 136] as const;
const LIGHT = [150, 158, 178] as const;

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Lon/lat to frame units: x 0..16 left to right, y 0..9 top to bottom. */
const project = ([lon, lat]: LonLat): Pt => ({
  x: ((lon - LON0) / (LON1 - LON0)) * 16,
  y: ((LAT1 - lat) / (LAT1 - LAT0)) * 9,
});

/**
 * Midpoint displacement: each round splits every edge and pushes the new
 * point sideways by a random share of the edge's length, so the outline gets
 * ragged at every scale. Long off-frame closing edges are capped so they stay put.
 */
function roughen(poly: Pt[], rng: () => number): Pt[] {
  let pts = poly;
  for (let level = 0; level < ROUGH_LEVELS; level++) {
    const next: Pt[] = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i]!;
      const b = pts[(i + 1) % pts.length]!;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy) || 1;
      const push = (rng() - 0.5) * 2 * ROUGH * Math.min(len, 0.3);
      next.push(a, { x: (a.x + b.x) / 2 - (dy / len) * push, y: (a.y + b.y) / 2 + (dx / len) * push });
    }
    pts = next;
  }
  return pts;
}

function ellipse(c: LonLat, rx: number, ry: number, rng: () => number): LonLat[] {
  const n = 9;
  return Array.from({ length: n }, (_, i) => {
    const t = (i / n) * Math.PI * 2;
    const k = 0.8 + 0.35 * rng();
    return [c[0] + Math.cos(t) * rx * k, c[1] + Math.sin(t) * ry * k] as const;
  });
}

function inPolygon(p: Pt, poly: Pt[]) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

type Dot = { x: number; y: number; a: number; mid: boolean };
type Ship = { x: number; y: number; ang: number; cols: number; dark: boolean };

function buildScene() {
  const shape = mulberry32(4242);
  const outlines = [IRAN, QESHM, MUSANDAM, ...ISLANDS.map((s) => ellipse(s.c, s.rx, s.ry, shape))];
  const polys = outlines.map((p) => roughen(p.map(project), shape));
  // Bounding boxes, so most points skip most polygons.
  const boxes = polys.map((poly) => ({
    x0: Math.min(...poly.map((p) => p.x)),
    x1: Math.max(...poly.map((p) => p.x)),
    y0: Math.min(...poly.map((p) => p.y)),
    y1: Math.max(...poly.map((p) => p.y)),
  }));
  const isLand = (p: Pt) =>
    polys.some((poly, i) => {
      const b = boxes[i]!;
      return p.x >= b.x0 && p.x <= b.x1 && p.y >= b.y0 && p.y <= b.y1 && inPolygon(p, poly);
    });

  // Land: a jittered grid, kept only where it falls on land.
  const rng = mulberry32(1987);
  const cell = 16 / COLS;
  const W = COLS + 1;
  const H = ROWS + 1;
  const pos: Pt[] = [];
  const land: boolean[] = [];
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      const p = { x: (i + 0.5 + (rng() - 0.5) * 0.5) * cell, y: (j + 0.5 + (rng() - 0.5) * 0.5) * cell };
      pos.push(p);
      land.push(isLand(p));
    }
  }
  // Shoreline: dots with water next to them thin out, the next ring in a little less, so the edge frays.
  const waterWithin = (i: number, j: number, r: number) => {
    for (let dj = -r; dj <= r; dj++) {
      for (let di = -r; di <= r; di++) {
        const ii = i + di;
        const jj = j + dj;
        if (ii >= 0 && ii < W && jj >= 0 && jj < H && !land[jj * W + ii]) return true;
      }
    }
    return false;
  };
  const dots: Dot[] = [];
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      const p = pos[j * W + i]!;
      const roll = rng();
      const a = 0.5 + 0.42 * rng();
      const mid = rng() < 0.18;
      if (!land[j * W + i] || p.x < 0 || p.x > 16 || p.y < 0 || p.y > 9) continue;
      const edge = waterWithin(i, j, 1) ? 0.35 : waterWithin(i, j, 2) ? 0.1 : 0;
      if (roll < edge) continue;
      dots.push({ x: p.x, y: p.y, a: edge ? a * 0.8 : a, mid: mid || edge > 0.3 });
    }
  }

  // Lanes: the centerline pushed to either side.
  const center = LANE.map(project);
  const lane = (side: number) =>
    center.map((p, i) => {
      const a = center[Math.max(0, i - 1)]!;
      const b = center[Math.min(center.length - 1, i + 1)]!;
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      return { x: p.x - ((b.y - a.y) / len) * LANE_GAP * side, y: p.y + ((b.x - a.x) / len) * LANE_GAP * side };
    });
  const at = (path: Pt[], t: number) => {
    const seg = path.slice(1).map((p, i) => Math.hypot(p.x - path[i]!.x, p.y - path[i]!.y));
    let d = t * seg.reduce((s, v) => s + v, 0);
    for (let i = 0; i < seg.length; i++) {
      const a = path[i]!;
      const b = path[i + 1]!;
      if (d <= seg[i]! || i === seg.length - 1) {
        const k = Math.min(1, d / seg[i]!);
        return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, ang: Math.atan2(b.y - a.y, b.x - a.x) };
      }
      d -= seg[i]!;
    }
    return { x: path[0]!.x, y: path[0]!.y, ang: 0 };
  };
  const ships: Ship[] = SHIPS.map((s) => ({ ...at(lane(s.lane), s.t), cols: s.cols, dark: !!s.dark }));

  return { dots, ships };
}

const rgba = (c: readonly number[], a: number) => `rgba(${c[0]},${c[1]},${c[2]},${a.toFixed(3)})`;

/** Optional entrance: land sweeps in from the left, then the ships fade in. */
export default function HormuzChart({ intro }: { intro?: { delay: number; duration: number } }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const box = boxRef.current;
    const canvas = canvasRef.current;
    if (!box || !canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const { dots, ships } = buildScene();
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const animate = !!intro && !reduced;
    // Sweep (0..1 across the box) and the ships' opacity.
    let reveal = animate ? 0 : 1;
    let shipsIn = animate ? 0 : 1;
    const FRONT = 0.08;

    const draw = () => {
      const w = box.clientWidth;
      const h = box.clientHeight;
      if (!w || !h) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const r = Math.max(0.8, Math.min(1.3, w / 600));
      const s = w / 16; // frame units to pixels
      const front = reveal * (1 + FRONT);
      const seen = (x: number) => (reveal >= 1 ? 1 : Math.max(0, Math.min(1, (front - x / 16) / FRONT)));

      for (const d of dots) {
        const k = seen(d.x);
        if (k <= 0) continue;
        ctx.fillStyle = rgba(d.mid ? MID : NAVY, d.a * k);
        ctx.beginPath();
        ctx.arc(d.x * s, d.y * s, r, 0, Math.PI * 2);
        ctx.fill();
      }

      // Ships: a short cluster of dots along the lane, two rows with single dots at bow and
      // stern. Visible ones are solid navy; dark ones are the same shape, faint and sparser.
      const sp = Math.max(2.2, w * 0.0052);
      ships.forEach((ship, n) => {
        const k = shipsIn * seen(ship.x);
        if (k <= 0) return;
        const cx = ship.x * s;
        const cy = ship.y * s;
        const half = ((ship.cols - 1) / 2) * sp;
        const cos = Math.cos(ship.ang);
        const sin = Math.sin(ship.ang);
        ctx.fillStyle = ship.dark ? rgba(LIGHT, 0.55 * k) : rgba(NAVY, 0.95 * k);
        let idx = 0;
        for (let c = 0; c < ship.cols; c++) {
          const u = -half + c * sp;
          for (const v of c === 0 || c === ship.cols - 1 ? [0] : [-0.475 * sp, 0.475 * sp]) {
            // Dark ships drop a dot here and there (fixed per ship), so they look patchy.
            if (ship.dark && (idx++ * 7 + n * 3) % 5 === 0) continue;
            ctx.beginPath();
            ctx.arc(cx + u * cos - v * sin, cy + u * sin + v * cos, r, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      });
    };

    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(box);

    let raf = 0;
    if (animate && intro) {
      const t0 = performance.now() + intro.delay * 1000;
      const dur = intro.duration;
      const ease = (x: number) => 1 - Math.pow(1 - x, 3);
      const clamp = (x: number) => Math.min(1, Math.max(0, x));
      const step = (now: number) => {
        const e = (now - t0) / 1000;
        reveal = ease(clamp(e / dur));
        shipsIn = ease(clamp((e - dur * 0.7) / 0.6));
        draw();
        if (shipsIn < 1) raf = requestAnimationFrame(step);
      };
      raf = requestAnimationFrame(step);
    }
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [intro]);

  return (
    <div ref={boxRef} aria-hidden className="relative aspect-[16/9] w-full bg-[#EFEFEC]">
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />
    </div>
  );
}
