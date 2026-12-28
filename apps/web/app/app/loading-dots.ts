/**
 * The dots of the chart's loading state: the layered dotted chart of the home page's first screen, moving like a slow
 * wave until the data is there, and then gliding onto the chart's own line. Numbers only; useLoadingDots draws.
 */
import { heroUnitPoints, mulberry32 } from "../components/hero-story/frames";
import { HERO_CHART } from "../components/hero-story/hero-chart-config";

const TAU = Math.PI * 2;
/** How far the dots of a line stray from it: the home page shows its chart slightly loosened too. */
const LOOSE = 0.007;

export type Dots = {
  count: number;
  /** Its place in the dotted chart, 0 to 1 from the left and from the top. */
  x: Float32Array;
  y: Float32Array;
  /** Index into COLORS. */
  color: Uint8Array;
  /** For the dots between the lines, how far from the zero line to the curve they end up; 1 on a line. */
  reach: Float32Array;
  /** When it sets off, 0 to 0.3 of the way through a move, and where it is in its own small drift. */
  delay: Float32Array;
  phase: Float32Array;
};

type Color = [r: number, g: number, b: number, a: number];
export const hex = (color: string, alpha = 1): Color => [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16)).concat(alpha) as Color;
/** Those of the home page: the faint dots between the lines, the lines from the bottom up, and the top line. */
export const COLORS: Color[] = [[38, 52, 86, 0.2], ...HERO_CHART.lineColors.map((c) => hex(c)), hex(HERO_CHART.topColor)];

/** The same dots every time. */
export function makeDots(): Dots {
  const points = heroUnitPoints();
  const random = mulberry32(3);
  const numbers = () => new Float32Array(points.length);
  const dots: Dots = { count: points.length, x: numbers(), y: numbers(), color: new Uint8Array(points.length), reach: numbers(), delay: numbers(), phase: numbers() };
  points.forEach(({ x, y, c }, i) => {
    // heroUnitPoints counts 1 for the top line, 2 for the dots between the lines, and 3 and up for the other lines.
    const between = c === 2;
    dots.x[i] = Math.min(1, Math.max(0, x));
    dots.y[i] = between ? y : y + (random() + random() - 1) * LOOSE * 2;
    dots.color[i] = between ? 0 : c === 1 ? COLORS.length - 1 : c - 2;
    dots.reach[i] = between ? random() : 1;
    dots.delay[i] = random() * 0.3;
    dots.phase[i] = random() * TAU;
  });
  return dots;
}

export const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
export const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
/** A dot's own part of a move that is `progress` through. */
export const eased = (progress: number, delay: number) => ease(clamp01((progress - delay) / 0.7));

/** Where the chart's line runs, in pixels: `ys` holds one height per point from the point `begin` on. Without data it is the zero line. */
export type Curve = { width: number; height: number; perPoint: number; begin: number; ys: number[]; zero: number };

/** Where a dot rests on the finished chart: on the line, or in the area between it and zero. */
export function restingPlace(dots: Dots, i: number, { width, perPoint, begin, ys, zero }: Curve): [x: number, y: number] {
  if (ys.length < 2) return [dots.x[i] * width, zero];
  const at = dots.x[i] * (ys.length - 1);
  const n = Math.min(ys.length - 2, Math.floor(at));
  const line = ys[n] + (ys[n + 1] - ys[n]) * (at - n);
  return [1 + (begin + at) * perPoint, zero + (line - zero) * dots.reach[i]];
}

/** Where a dot is in the wave at a time in seconds: the whole chart swells and sinks from left to right. */
export function wavePlace(dots: Dots, i: number, { width, height }: Curve, seconds: number): [x: number, y: number] {
  const x = dots.x[i];
  const swell = 0.84 + 0.1 * Math.sin(x * 7 - seconds * 2.2) + 0.05 * Math.sin(x * 15 - seconds * 3.1 + 1);
  const phase = dots.phase[i];
  return [x * width + 0.7 * Math.sin(seconds * 0.5 + phase), height * (1 - (1 - dots.y[i]) * swell) + 0.7 * Math.cos(seconds * 0.42 + phase * 1.3) - 1];
}
