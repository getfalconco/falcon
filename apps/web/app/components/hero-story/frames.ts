/**
 * The hero's two frames: for every dot, a target position, size and color.
 * Both are drawn from one generated chart, never from market data. Pure and
 * seeded, so the server's static first frame and the canvas agree.
 *
 * Colors: 0 ink, 1 the top line, 2 faint ink, 3.. the chart's lines.
 */

import { HERO_CHART } from "./hero-chart-config";
import type { HeroChartConfig } from "./hero-chart-schema";

export const DOTS = 4500;
export const STEPS = 2;

export type Frame = { x: Float32Array; y: Float32Array; r: Float32Array; c: Uint8Array };

type Pt = { x: number; y: number; r: number; c: number };

export function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Approximately normal, from the sum of three uniforms (no transcendental functions, so every engine agrees). */
function gauss(rng: () => number): number {
  return (rng() + rng() + rng() - 1.5) * 2;
}

/** Points sampled along a polyline by length, with normal scatter. */
function alongLine(poly: readonly [number, number][], n: number, sx: number, sy: number, r: number, c: number, rng: () => number): Pt[] {
  const cum = [0];
  for (let i = 1; i < poly.length; i++) cum.push(cum[i - 1]! + Math.hypot(poly[i]![0] - poly[i - 1]![0], poly[i]![1] - poly[i - 1]![1]));
  const L = cum[cum.length - 1]!;
  const out: Pt[] = [];
  let seg = 1;
  for (let i = 0; i < n; i++) {
    const s = ((i + rng()) / n) * L;
    while (seg < cum.length - 1 && cum[seg]! < s) seg++;
    const a = poly[seg - 1]!;
    const b = poly[seg]!;
    const f = (s - cum[seg - 1]!) / Math.max(1e-9, cum[seg]! - cum[seg - 1]!);
    out.push({ x: a[0] + (b[0] - a[0]) * f + gauss(rng) * sx, y: a[1] + (b[1] - a[1]) * f + gauss(rng) * sy, r, c });
  }
  return out;
}

/** Evenly spaced points on a segment. */
function segment(x0: number, y0: number, x1: number, y1: number, n: number, r: number, c: number): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const f = n === 1 ? 0.5 : i / (n - 1);
    out.push({ x: x0 + (x1 - x0) * f, y: y0 + (y1 - y0) * f, r, c });
  }
  return out;
}

/** Exactly n points: extra ones dropped evenly, missing ones repeated with a small jitter. */
function fit(pts: Pt[], n: number, rng: () => number, jitter: number): Pt[] {
  if (pts.length === n) return pts;
  if (pts.length > n) {
    const out: Pt[] = [];
    for (let i = 0; i < n; i++) out.push(pts[Math.floor((i * pts.length) / n)]!);
    return out;
  }
  const out = [...pts];
  let i = 0;
  while (out.length < n && pts.length) {
    const p = pts[i++ % pts.length]!;
    out.push({ ...p, x: p.x + gauss(rng) * jitter, y: p.y + gauss(rng) * jitter });
  }
  return out;
}

function toFrame(pts: Pt[]): Frame {
  pts.sort((a, b) => a.x - b.x || a.y - b.y);
  const f: Frame = { x: new Float32Array(DOTS), y: new Float32Array(DOTS), r: new Float32Array(DOTS), c: new Uint8Array(DOTS) };
  for (let i = 0; i < DOTS; i++) {
    const p = pts[i]!;
    f.x[i] = p.x;
    f.y[i] = p.y;
    f.r[i] = p.r;
    f.c[i] = p.c;
  }
  return f;
}

function scale(lo: number, hi: number, a: number, b: number) {
  return (v: number) => a + ((v - lo) / (hi - lo || 1)) * (b - a);
}

/** Smoothed random walk of n samples in 0..1, seeded. */
function walk(n: number, rng: () => number, rough: number): number[] {
  const raw: number[] = [];
  let v = 0;
  let dv = 0;
  for (let i = 0; i < n; i++) {
    dv = dv * 0.82 + gauss(rng) * rough;
    v += dv;
    raw.push(v);
  }
  const lo = Math.min(...raw);
  const hi = Math.max(...raw);
  return raw.map((x) => (x - lo) / (hi - lo || 1));
}

function smooth01(t: number): number {
  const u = Math.min(1, Math.max(0, t));
  return u * u * (3 - 2 * u);
}

/**
 * Step 1 in unit coordinates (0..1 on both axes; y = 1 is the separator it
 * sits on): a generated chart, not market data. Stacked random-walk layers
 * read as one dense shape: each ridge is a line of ink dots, the bands between
 * them are faint, and the top ridge is orange.
 */
export function heroUnitPoints(cfg: HeroChartConfig = HERO_CHART): { x: number; y: number; c: number }[] {
  const rng = mulberry32(cfg.seed);
  const N = cfg.samples;
  const LAYERS = cfg.layers;
  const xs = Array.from({ length: N }, (_, i) => i / (N - 1));
  // A price chart: a jagged random walk with an upward drift, filled down to the separator.
  const price: number[] = [];
  let v = 0;
  for (let i = 0; i < N; i++) {
    // Choppy: rallies and sell-offs in turn, a small net gain, the odd gap either way.
    const regime = Math.sin((i / N) * Math.PI * cfg.swingSpeed + 0.3) * cfg.swingSize + Math.sin((i / N) * Math.PI * cfg.swing2Speed + 1.1) * cfg.swing2Size;
    v += cfg.drift + regime + gauss(rng) * cfg.noise + (rng() < cfg.jumpChance ? (rng() < 0.5 ? -1 : 1) * cfg.jumpSize * rng() : 0);
    price.push(v);
  }
  const plo = Math.min(...price);
  const phi = Math.max(...price);
  // Every layer starts from one point at the bottom left and fans out into the chart.
  const FAN = cfg.fanWidth;
  const env = price.map((p, i) => (cfg.floor + (1 - cfg.floor) * ((p - plo) / (phi - plo || 1))) * Math.pow(smooth01(xs[i]! / FAN), cfg.fanCurve));
  const tops: number[][] = [];
  let base = xs.map(() => 1);
  for (let k = 0; k < LAYERS; k++) {
    const w = walk(N, rng, cfg.layerWobble);
    const share = 0.97 / LAYERS;
    const top = base.map((b, i) => b - env[i]! * share * (1 - cfg.layerSpread / 2 + cfg.layerSpread * w[i]!));
    tops.push(top);
    base = top;
  }
  // Stretch so the summit sits just under the box's top edge.
  const summit = Math.min(...tops[LAYERS - 1]!);
  const fit = (y: number) => 1 - ((1 - y) * cfg.height) / (1 - summit || 1);
  for (const t of tops) for (let i = 0; i < N; i++) t[i] = fit(t[i]!);

  const out: { x: number; y: number; c: number }[] = [];
  const ridge = (top: number[], n: number, c: number, sy: number) => {
    const poly = top.map((y, i) => [xs[i]!, y] as [number, number]);
    for (const p of alongLine(poly, n, 0.0016, sy, 1, c, rng)) out.push({ x: p.x, y: Math.min(1, p.y), c });
  };
  // The top line, the price itself, is orange; the layers under it are ink.
  const ORANGE = LAYERS - 1;
  // The lines take at most 85% of the dots; past that, fewer per line.
  const want = cfg.topDots + cfg.lineDots * (LAYERS - 1);
  const cut = want > DOTS * 0.85 ? (DOTS * 0.85) / want : 1;
  const topN = cut === 1 ? cfg.topDots : Math.round(cfg.topDots * cut);
  const lineN = cut === 1 ? cfg.lineDots : Math.round(cfg.lineDots * cut);
  // Each line its own color: 3.. in HeroStory's FILL (lineColors, repeating past the last).
  for (let k = 0; k < LAYERS; k++) ridge(tops[k]!, k === ORANGE ? topN : lineN, k === ORANGE ? 1 : 3 + (k % cfg.lineColors.length), k === ORANGE ? cfg.topBlur : cfg.lineBlur);

  // The bands: faint dots fill the mountain, so the layers read as one solid shape.
  const left = DOTS - out.length;
  const weights = Array.from({ length: LAYERS }, (_, k) => LAYERS - k);
  const wsum = weights.reduce((a, b) => a + b, 0);
  for (let k = 0; k < LAYERS; k++) {
    const n = k === LAYERS - 1 ? DOTS - out.length : Math.round((left * weights[k]!) / wsum);
    const lower = k === 0 ? xs.map(() => 1) : tops[k - 1]!;
    for (let j = 0; j < n; j++) {
      const t = rng() * (N - 1);
      const i = Math.floor(t);
      const f = t - i;
      const lo = lower[i]! + (lower[i + 1 === N ? i : i + 1]! - lower[i]!) * f;
      const hi = tops[k]![i]! + (tops[k]![i + 1 === N ? i : i + 1]! - tops[k]![i]!) * f;
      out.push({ x: t / (N - 1), y: hi + (lo - hi) * rng(), c: 2 });
    }
  }
  return out;
}

/** The server's static first frame: per color (ink, orange, faint), one SVG path of zero-length round-capped strokes in a 1000 x 1000 box. */
export function heroPlaceholderPaths(cfg: HeroChartConfig = HERO_CHART): string[] {
  const paths = Array.from({ length: 3 + cfg.lineColors.length }, () => "");
  for (const p of heroUnitPoints(cfg)) paths[p.c] += `M${(p.x * 1000).toFixed(1)} ${(p.y * 1000).toFixed(1)}h0`;
  return paths;
}

export function buildFrames(W: number, H: number, chart: HeroChartConfig = HERO_CHART): Frame[] {
  const mobile = W < 520;
  const R = mobile ? 0.95 : 1.1;
  const R1 = mobile ? chart.dotSizeMobile : chart.dotSize;
  const rng = mulberry32(11);
  const mx = W * 0.04;
  const unit = heroUnitPoints(chart);

  // 1. The hero: a generated chart sitting on the separator (the box's bottom edge), not market data.
  const hero = toFrame(unit.map((p) => ({ x: p.x * W, y: p.y * (H - 2), r: R1, c: p.c })));

  // 2. What the hero rests partway toward (HOLD_F in HeroStory): 60 points of the same chart's top line, and a dotted marker right of it.
  const top = unit.filter((p) => p.c === 1);
  const line = Array.from({ length: 60 }, (_, i) => top[Math.floor((i * top.length) / 60)]!.y);
  const sx = scale(0, 69, mx, W - mx);
  const sy = scale(Math.max(...line), Math.min(...line), H * 0.88, H * 0.5);
  const xMarker = sx(59.5);
  const nMarker = Math.round((H * 0.84) / (R * 5));
  const pts = [
    ...segment(xMarker, H * 0.08, xMarker, H * 0.92, nMarker, R, 0),
    ...alongLine(
      line.map((y, i) => [sx(i), sy(y)] as [number, number]),
      DOTS - nMarker,
      W * 0.003,
      H * 0.007,
      R,
      0,
      rng,
    ),
  ];
  return [hero, toFrame(fit(pts, DOTS, rng, 1))];
}
