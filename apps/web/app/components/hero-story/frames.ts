/**
 * The scroll story's eight frames: for every dot, a target position, size and
 * color per step, all drawn from the invented example (example.ts), never from
 * market data. Pure and seeded, so the server's static first frame and the
 * canvas agree.
 *
 * Colors: 0 ink, 1 step 1's top line, 2 faint ink, 3.. step 1's chart lines, then ACCENT.
 */

import { HERO_CHART } from "./hero-chart-config";
import type { HeroChartConfig } from "./hero-chart-schema";
import type { Example } from "./example";

export const DOTS = 4500;
export const STEPS = 8;
/** The color index of what each step is about, orange in HeroStory's FILL. */
export const ACCENT = 3 + HERO_CHART.lineColors.length;

export type Frame = { x: Float32Array; y: Float32Array; r: Float32Array; c: Uint8Array };
export type Anchor = { x: number; y: number };
/** Overlay anchors per step, in canvas pixels. */
export type Anchors = {
  quote?: Anchor & { width: number };
  marker?: Anchor;
  axis?: { left: Anchor; zero: Anchor; right: Anchor; range: number };
  scale?: { lo: Anchor; hi: Anchor; half: Anchor };
  own?: Anchor;
  implied?: Anchor;
  model?: Anchor;
  bars?: { label: Anchor; value: Anchor }[];
  caption?: Anchor;
  tags?: Anchor[];
  card?: Anchor & { width: number };
};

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

/** Word lengths of a text laid out as lines of dot segments inside a box. */
function textLines(text: string, x0: number, y0: number, w: number, h: number, perLine: number, budget: number, r: number, c: number): Pt[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: { start: number; len: number }[][] = [[]];
  let col = 0;
  for (const word of words) {
    const len = word.length;
    if (col > 0 && col + len > perLine) {
      lines.push([]);
      col = 0;
    }
    lines[lines.length - 1]!.push({ start: col, len });
    col += len + 1;
  }
  const cw = w / perLine;
  const lineH = h / Math.max(lines.length, 1);
  let total = 0;
  for (const line of lines) for (const wd of line) total += Math.max(cw * 0.6, wd.len * cw - cw * 0.35);
  const rows = 2;
  const gap = Math.max(r * 2.2, (total * rows) / budget);
  const out: Pt[] = [];
  lines.forEach((line, li) => {
    const yMid = y0 + lineH * (li + 0.5);
    for (const wd of line) {
      const sx = x0 + wd.start * cw;
      const len = Math.max(cw * 0.6, wd.len * cw - cw * 0.35);
      const n = Math.max(1, Math.round(len / gap));
      for (let row = 0; row < rows; row++) {
        const y = yMid + (row - (rows - 1) / 2) * r * 2.4;
        out.push(...segment(sx, y, sx + len, y, n, r, c));
      }
    }
  });
  return out;
}

/** Dots filling a rectangle on a grid of spacing s. */
function fillRect(x0: number, y0: number, w: number, h: number, s: number, r: number, c: number): Pt[] {
  const out: Pt[] = [];
  const nx = Math.max(1, Math.round(w / s));
  const ny = Math.max(1, Math.round(h / s));
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) out.push({ x: x0 + (i + 0.5) * (w / nx), y: y0 + (j + 0.5) * (h / ny), r, c });
  return out;
}

/** A small disc of m dots (sunflower layout). */
function disc(cx: number, cy: number, rad: number, m: number, r: number, c: number): Pt[] {
  const out: Pt[] = [];
  const golden = 2.399963229728653;
  for (let k = 0; k < m; k++) {
    const d = rad * Math.sqrt((k + 0.5) / m);
    out.push({ x: cx + d * Math.cos(k * golden), y: cy + d * Math.sin(k * golden), r, c });
  }
  return out;
}

/** Points uniformly inside a triangle. */
function inTriangle(a: [number, number], b: [number, number], c3: [number, number], n: number, r: number, c: number, rng: () => number): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    let u = rng();
    let v = rng();
    if (u + v > 1) {
      u = 1 - u;
      v = 1 - v;
    }
    out.push({ x: a[0] + u * (b[0] - a[0]) + v * (c3[0] - a[0]), y: a[1] + u * (b[1] - a[1]) + v * (c3[1] - a[1]), r, c });
  }
  return out;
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

export function buildFrames(view: Example, W: number, H: number, chart: HeroChartConfig = HERO_CHART): { frames: Frame[]; anchors: Anchors[] } {
  const mobile = W < 520;
  const R = mobile ? 0.95 : 1.1;
  const R1 = mobile ? chart.dotSizeMobile : chart.dotSize;
  const rng = mulberry32(11);
  const mx = W * 0.04;
  const frames: Frame[] = [];
  const anchors: Anchors[] = [];
  const pre = view.closes.slice(0, view.eventIndex + 1);
  const ev = view.eventIndex;
  const slots = view.closes.length - 1;

  // 1. The hero: a generated chart sitting on the separator (the box's bottom edge), not market data.
  frames.push(toFrame(heroUnitPoints(chart).map((p) => ({ x: p.x * W, y: p.y * (H - 2), r: R1, c: p.c }))));
  anchors.push({});

  // 2. The event: the line makes room after the release; a dotted marker drops at it.
  {
    const lo = Math.min(...pre);
    const hi = Math.max(...pre);
    const sx = scale(0, slots, mx, W - mx);
    const sy = scale(lo, hi, H * 0.88, H * 0.5);
    const mxEv = sx(ev + 0.5);
    const markerTop = H * 0.08;
    const nMarker = Math.round((H * 0.84) / (R * 5));
    const pts = [
      ...segment(mxEv, markerTop, mxEv, H * 0.92, nMarker, R, 0),
      ...alongLine(
        pre.map((c, i) => [sx(i), sy(c)] as [number, number]),
        DOTS - nMarker,
        W * 0.003,
        H * 0.007,
        R,
        0,
        rng,
      ),
    ];
    frames.push(toFrame(fit(pts, DOTS, rng, 1)));
    const qw = Math.min(mobile ? W * 0.8 : W * 0.56, 440, mxEv - 14 - mx);
    anchors.push({ quote: { x: mxEv - 14 - qw, y: markerTop, width: qw }, marker: { x: mxEv, y: H * 0.92 } });
  }

  // 3. The analyst: part of the dots line up as the summary's words; the rest stay on the chart, faint.
  {
    const budget = Math.round(DOTS * 0.45);
    const words = textLines(view.summary, mx + W * 0.02, H * 0.08, W - 2 * mx - W * 0.04, H * 0.38, mobile ? 30 : 46, budget, R, 0);
    const lo = Math.min(...pre);
    const hi = Math.max(...pre);
    const sx = scale(0, slots, mx, W - mx);
    const sy = scale(lo, hi, H * 0.92, H * 0.62);
    const chart = alongLine(
      pre.map((c, i) => [sx(i), sy(c)] as [number, number]),
      DOTS - Math.min(words.length, budget),
      W * 0.003,
      H * 0.006,
      R,
      2,
      rng,
    );
    frames.push(toFrame(fit([...fit(words, Math.min(words.length, budget), rng, 0.5), ...chart], DOTS, rng, 1)));
    anchors.push({});
  }

  // 4. The test: each past outcome a small disc in its bin, this event one orange disc; the hit rate's interval as a bracket.
  {
    const out = view.test.outcomes;
    const sorted = [...out].map(Math.abs).sort((a, b) => a - b);
    const q = sorted[Math.floor(sorted.length * 0.97)] ?? 0.2;
    const range = Math.max(0.05, Math.ceil(Math.max(q, Math.abs(view.test.thisEvent)) * 20) / 20);
    const nb = mobile ? 16 : 24;
    const x0 = mx + W * 0.04;
    const x1 = W - mx - W * 0.04;
    const binW = (x1 - x0) / nb;
    const binOf = (v: number) => Math.min(nb - 1, Math.max(0, Math.floor(((v + range) / (2 * range)) * nb)));
    const counts = new Array<number>(nb).fill(0);
    for (const v of out) counts[binOf(v)]!++;
    const ownBin = binOf(view.test.thisEvent);
    const tallest = Math.max(...counts.map((n, i) => n + (i === ownBin ? 1 : 0)));
    const base = H * 0.62;
    const D = Math.min(binW * 0.92, (H * 0.5) / tallest);
    const reserve = 420;
    const m = Math.max(4, Math.min(16, Math.floor((DOTS - reserve) / (out.length + 1))));
    const rc = Math.max(0.6, Math.min(R, D * 0.1));
    const pts: Pt[] = [];
    counts.forEach((n, b) => {
      const cx = x0 + (b + 0.5) * binW;
      for (let j = 0; j < n; j++) pts.push(...disc(cx, base - (j + 0.5) * D, D * 0.4, m, rc, 0));
      if (b === ownBin) pts.push(...disc(cx, base - (n + 0.5) * D, D * 0.4, m, rc, ACCENT));
    });
    const used = pts.length;
    const left = DOTS - used;
    const axisY = base + D * 0.35 + 4;
    const zeroX = x0 + (x1 - x0) / 2;
    const sLo = W * (mobile ? 0.12 : 0.22);
    const sHi = W * (mobile ? 0.88 : 0.78);
    const sY = H * 0.82;
    const sx = (p: number) => sLo + p * (sHi - sLo);
    const nAxis = Math.round(left * 0.35);
    const nScale = Math.round(left * 0.3);
    const nTicks = Math.round(left * 0.1);
    const nBracket = left - nAxis - nScale - nTicks;
    pts.push(...segment(x0, axisY, x1, axisY, nAxis, R * 0.9, 2));
    pts.push(...segment(sLo, sY, sHi, sY, nScale, R * 0.9, 2));
    const tick = Math.floor(nTicks / 3);
    pts.push(...segment(zeroX, axisY + 3, zeroX, axisY + 12, tick, R * 0.9, 2));
    pts.push(...segment(sx(0.5), sY - 7, sx(0.5), sY + 7, nTicks - tick, R * 0.9, 2));
    const bY = sY - 10;
    const ends = Math.floor(nBracket * 0.2);
    pts.push(...segment(sx(view.test.lo), bY, sx(view.test.hi), bY, nBracket - 2 * ends, R, 0));
    pts.push(...segment(sx(view.test.lo), bY, sx(view.test.lo), bY + 7, ends, R, 0));
    pts.push(...segment(sx(view.test.hi), bY, sx(view.test.hi), bY + 7, ends, R, 0));
    frames.push(toFrame(fit(pts, DOTS, rng, 0.6)));
    anchors.push({
      axis: { left: { x: x0, y: axisY + 14 }, zero: { x: zeroX, y: axisY + 14 }, right: { x: x1, y: axisY + 14 }, range },
      scale: { lo: { x: sx(view.test.lo), y: bY - 8 }, hi: { x: sx(view.test.hi), y: bY - 8 }, half: { x: sx(0.5), y: sY + 12 } },
      own: { x: x0 + (ownBin + 0.5) * binW, y: base - Math.max(counts[ownBin]! + 1, counts[ownBin - 1] ?? 0, counts[ownBin + 1] ?? 0) * D - 6 },
    });
  }

  // 5. The options read: the line returns; a cone for the implied move and a tighter orange one for Falcon's.
  {
    const baseClose = pre[pre.length - 1]!;
    const I = view.options.implied;
    const M = view.options.model;
    const lo = Math.min(...pre, baseClose * (1 - I * 1.06));
    const hi = Math.max(...pre, baseClose * (1 + I * 1.06));
    const xe = W * (mobile ? 0.56 : 0.6);
    // Room right of the cones for their labels.
    const xEnd = W - mx - (mobile ? 72 : 100);
    const sx = scale(0, pre.length - 1, mx, xe);
    const sy = scale(lo, hi, H * 0.86, H * 0.14);
    const p0: [number, number] = [xe, sy(baseClose)];
    const iUp: [number, number] = [xEnd, sy(baseClose * (1 + I))];
    const iDn: [number, number] = [xEnd, sy(baseClose * (1 - I))];
    const mUp: [number, number] = [xEnd, sy(baseClose * (1 + M))];
    const mDn: [number, number] = [xEnd, sy(baseClose * (1 - M))];
    const edgeI = Math.round(Math.hypot(iUp[0] - p0[0], iUp[1] - p0[1]) / (R * 4.2));
    const edgeM = Math.round(Math.hypot(mUp[0] - p0[0], mUp[1] - p0[1]) / (R * 3.2));
    const pts: Pt[] = [
      ...segment(p0[0], p0[1], iUp[0], iUp[1], edgeI, R, 0),
      ...segment(p0[0], p0[1], iDn[0], iDn[1], edgeI, R, 0),
      ...segment(iUp[0], iUp[1], iDn[0], iDn[1], Math.round((iDn[1] - iUp[1]) / (R * 4.2)), R, 2),
      ...segment(p0[0], p0[1], mUp[0], mUp[1], edgeM, R, ACCENT),
      ...segment(p0[0], p0[1], mDn[0], mDn[1], edgeM, R, ACCENT),
      ...inTriangle(p0, mUp, mDn, 260, R * 0.85, ACCENT, rng),
      ...inTriangle(p0, iUp, iDn, 320, R * 0.85, 2, rng),
    ];
    pts.push(...alongLine(pre.map((c, i) => [sx(i), sy(c)] as [number, number]), DOTS - pts.length, W * 0.003, H * 0.006, R, 0, rng));
    frames.push(toFrame(fit(pts, DOTS, rng, 1)));
    anchors.push({ implied: { x: iUp[0] + 10, y: iUp[1] }, model: { x: mUp[0] + 10, y: mUp[1] } });
  }

  // 6. The portfolio: five bars of the demo weights, this stock's bar orange.
  {
    const rows = view.portfolio;
    const top = H * 0.2;
    const pitch = (H * 0.56) / rows.length;
    const bh = Math.min(pitch * 0.48, 30);
    const x0 = mx + (mobile ? 54 : 72);
    const maxLen = W - x0 - mx - (mobile ? 52 : 64);
    const maxW = Math.max(...rows.map((r) => r.weight));
    const lens = rows.map((r) => (r.weight / maxW) * maxLen);
    const area = lens.reduce((a, l) => a + l * bh, 0);
    const s = Math.sqrt(area / DOTS);
    const pts: Pt[] = [];
    const bars: { label: Anchor; value: Anchor }[] = [];
    rows.forEach((row, i) => {
      const y = top + pitch * (i + 0.5) - bh / 2;
      pts.push(...fillRect(x0, y, lens[i]!, bh, s, R, row.ticker === view.ticker ? ACCENT : 0));
      bars.push({ label: { x: x0 - 12, y: y + bh / 2 }, value: { x: x0 + lens[i]! + 10, y: y + bh / 2 } });
    });
    frames.push(toFrame(fit(pts, DOTS, rng, 0.5)));
    anchors.push({ bars, caption: { x: x0, y: top + pitch * rows.length + 8 } });
  }

  // 7. The check: each number so far, small, beside its source tag.
  {
    const per = Math.floor(DOTS / 4);
    const x0 = mx;
    const x1 = W * (mobile ? 0.36 : 0.34);
    const w = x1 - x0;
    const rowH = H * 0.16;
    const centers = [0.2, 0.4, 0.6, 0.8].map((f) => H * f);
    const pts: Pt[] = [];
    // The quoted sentence's words.
    {
      const qText = `${view.quote.before}${view.quote.key}${view.quote.after}`;
      pts.push(...fit(textLines(qText, x0, centers[0]! - rowH * 0.35, w, rowH * 0.7, mobile ? 22 : 30, per, R * 0.9, 0), per, rng, 0.4));
    }
    // The price line.
    {
      const lo = Math.min(...pre);
      const hi = Math.max(...pre);
      const sx = scale(0, pre.length - 1, x0, x1);
      const sy = scale(lo, hi, centers[1]! + rowH * 0.35, centers[1]! - rowH * 0.35);
      pts.push(...alongLine(pre.map((c, i) => [sx(i), sy(c)] as [number, number]), per, w * 0.004, rowH * 0.02, R * 0.9, 0, rng));
    }
    // The past outcomes as a small histogram.
    {
      const nb = 14;
      const range = Math.max(...view.test.outcomes.map(Math.abs), 0.05);
      const counts = new Array<number>(nb).fill(0);
      for (const v of view.test.outcomes) counts[Math.min(nb - 1, Math.max(0, Math.floor(((v + range) / (2 * range)) * nb)))]!++;
      const tallest = Math.max(...counts);
      const bw = w / nb;
      const hb = rowH * 0.7;
      const bottom = centers[2]! + rowH * 0.35;
      const area = counts.reduce((a, n) => a + (n / tallest) * hb * bw * 0.7, 0);
      const s = Math.sqrt(area / per);
      const h: Pt[] = [];
      counts.forEach((n, b) => {
        const bhh = (n / tallest) * hb;
        if (bhh > 0) h.push(...fillRect(x0 + b * bw + bw * 0.15, bottom - bhh, bw * 0.7, bhh, s, R * 0.9, 0));
      });
      pts.push(...fit(h, per, rng, 0.4));
    }
    // The two cones.
    {
      const cy = centers[3]!;
      const p0: [number, number] = [x0, cy];
      const half = rowH * 0.4;
      const iMax = view.options.implied;
      const mh = half * (view.options.model / iMax);
      const c: Pt[] = [
        ...segment(p0[0], p0[1], x1, cy - half, 90, R * 0.9, 0),
        ...segment(p0[0], p0[1], x1, cy + half, 90, R * 0.9, 0),
        ...segment(p0[0], p0[1], x1, cy - mh, 90, R * 0.9, 0),
        ...segment(p0[0], p0[1], x1, cy + mh, 90, R * 0.9, 0),
      ];
      c.push(...inTriangle(p0, [x1, cy - half], [x1, cy + half], DOTS - 3 * per - c.length, R * 0.8, 2, rng));
      pts.push(...c);
    }
    frames.push(toFrame(fit(pts, DOTS, rng, 0.5)));
    anchors.push({ tags: centers.map((y) => ({ x: x1 + W * 0.05, y })) });
  }

  // 8. The note: one card of dots, its body lines the summary's words; the headline is real text over it.
  {
    const cx0 = mobile ? W * 0.03 : W * 0.08;
    const cx1 = W - cx0;
    const cy0 = H * 0.06;
    const cy1 = H - cy0;
    const cw = cx1 - cx0;
    const ch = cy1 - cy0;
    const rad = 14;
    const pts: Pt[] = [];
    // Border with rounded corners.
    const perim: [number, number][] = [];
    const arc = (cx: number, cy: number, a0: number) => {
      for (let k = 0; k <= 8; k++) {
        const a = a0 + (k / 8) * (Math.PI / 2);
        perim.push([cx + rad * Math.cos(a), cy + rad * Math.sin(a)]);
      }
    };
    arc(cx1 - rad, cy0 + rad, -Math.PI / 2);
    arc(cx1 - rad, cy1 - rad, 0);
    arc(cx0 + rad, cy1 - rad, Math.PI / 2);
    arc(cx0 + rad, cy0 + rad, Math.PI);
    perim.push(perim[0]!);
    let L = 0;
    for (let i = 1; i < perim.length; i++) L += Math.hypot(perim[i]![0] - perim[i - 1]![0], perim[i]![1] - perim[i - 1]![1]);
    pts.push(...alongLine(perim, Math.round(L / (R * 3)), 0, 0, R, 0, rng));
    // Rule under the headline: a short orange lead, then faint.
    // The headline's lines, at about half its font size a letter: the rule and the body stay below all of them.
    const [font, line] = mobile ? [17, 23] : [22, 30];
    const lines = Math.ceil((view.note.headline.length * font * 0.54) / (cw - 48));
    const ruleY = cy0 + Math.max(ch * (mobile ? 0.36 : 0.28), 22 + 15 + 8 + lines * line + 12);
    const lead = Math.min(64, cw * 0.18);
    pts.push(...segment(cx0 + 24, ruleY, cx0 + 24 + lead, ruleY, Math.round(lead / (R * 2.6)), R, ACCENT));
    pts.push(...segment(cx0 + 24 + lead + 6, ruleY, cx1 - 24, ruleY, Math.round((cw - 54 - lead) / (R * 3)), R * 0.9, 2));
    // Body lines.
    const body = textLines(view.summary, cx0 + 24, ruleY + ch * 0.06, cw - 48, cy1 - ruleY - ch * 0.12, mobile ? 30 : 52, DOTS - pts.length, R * 0.95, 0);
    pts.push(...fit(body, DOTS - pts.length, rng, 0.4));
    frames.push(toFrame(fit(pts, DOTS, rng, 0.5)));
    anchors.push({ card: { x: cx0 + 24, y: cy0 + 22, width: cw - 48 } });
  }

  return { frames, anchors };
}
