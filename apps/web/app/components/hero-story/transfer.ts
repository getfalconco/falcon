/**
 * The hand-off between the hero chart and the "Why individual investors"
 * grid below it. Every one of the hero chart's dots (travellers) leaves the
 * chart and settles into 40 of the grid's 200 squares as the visitor scrolls,
 * so the chart is empty once the transfer completes.
 *
 * HeroStory writes each traveller's current spot on its canvas here and stops
 * drawing a traveller once it has left; WhyInvestors sets the progress `p`,
 * draws the dots in flight on a fixed overlay and the landed ones in its grid.
 * A second stage (p2) carries the same dots on from the grid down into the
 * "Our system" flow; OurSystem draws those flights.
 */

import { DOTS, mulberry32, type Frame } from "./frames";

export const COLS = 20;
export const ROWS = 10;
/** 1 in 5 of the 200 squares. */
export const FILLED = 40;
/**
 * The hero's lead-in along the separator: a few lines that wander a little
 * around the rule and meet at the right end, where the chart starts. Dots in a
 * 1000 x 40 box (the rule at y 32), one color index each. They travel too.
 */
export const TAIL_COLORS = ["rgb(38, 52, 86)", "rgb(78, 90, 118)", "rgb(117, 127, 150)", "rgb(156, 164, 182)"];
export const TAIL = (() => {
  const rng = mulberry32(77);
  const g = () => (rng() + rng() + rng() - 1.5) / 1.5;
  const BASE = 32;
  const xs: number[] = [];
  const ys: number[] = [];
  const cs: number[] = [];
  TAIL_COLORS.forEach((_, k) => {
    const dot = (x: number, y: number) => {
      xs.push(x);
      ys.push(Math.min(BASE + 4, y));
      cs.push(k);
    };
    let y = 0;
    let dy = 0;
    const n = 220;
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      dy = dy * 0.75 + g() * 0.9;
      y = y * 0.9 + dy;
      // Thin and close to the rule on the left; toward the chart it gets denser and
      // lifts off the rule, so it runs into the chart's scattered edge without a step.
      const grow = Math.pow(t, 2.2);
      if (rng() < 0.45 - 0.35 * grow) continue;
      const env = Math.min(1, t / 0.08) * (0.6 + 0.2 * k) * (1 + 1.5 * grow);
      const stray = rng() < 0.06 ? (rng() - 0.5) * 14 : (rng() - 0.5) * 4 * (1 - grow) - rng() * 14 * grow;
      dot((i / (n - 1)) * 1000 + (rng() - 0.5) * 6, BASE + Math.max(-7, Math.min(5, y * env)) + stray * Math.min(1, t / 0.05));
    }
    // Extra dots over the last stretch, thicker and higher the closer they are to the chart.
    for (let j = 0; j < 70; j++) {
      const t = 1 - Math.sqrt(rng()) * 0.4;
      const lift = Math.pow((t - 0.6) / 0.4, 1.6);
      dot(t * 1000, BASE - Math.pow(rng(), 1.4) * 24 * lift + (rng() - 0.5) * 2);
    }
  });
  return { x: Float32Array.from(xs), y: Float32Array.from(ys), c: Uint8Array.from(cs), n: xs.length };
})();

/** All of the hero chart's dots, then the lead-in's. */
export const TRAVELLERS = DOTS + TAIL.n;
/** hc values from TAIL_HC up are lead-in colors (TAIL_COLORS), below it the hero canvas's fills. */
export const TAIL_HC = 200;
/** Each filled square is a jittered STRATA x STRATA stipple, partly occupied. */
const STRATA = Math.ceil(Math.sqrt(Math.ceil(TRAVELLERS / FILLED) / 0.9));
/** Share of the progress each dot spends in flight; the rest is its stagger. */
const SPAN = 0.6;

const clamp01 = (t: number) => Math.min(1, Math.max(0, t));
export const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

/** The 40 filled squares: the leftmost four columns, so every row reads "4 in 20". */
function pickCells(): number[] {
  const cells: number[] = [];
  for (let row = 0; row < ROWS; row++) for (let c = 0; c < FILLED / ROWS; c++) cells.push(row * COLS + c);
  return cells;
}

/** Where each traveller (slot) lands and when it leaves. Layout independent. */
export const TARGETS = (() => {
  const cells = pickCells();
  const rng = mulberry32(11);
  const cell = new Uint8Array(TRAVELLERS);
  const gx = new Float32Array(TRAVELLERS);
  const gy = new Float32Array(TRAVELLERS);
  const delay = new Float32Array(TRAVELLERS);
  const bend = new Float32Array(TRAVELLERS);
  const color = new Uint8Array(TRAVELLERS);
  const radius = new Float32Array(TRAVELLERS);
  let i = 0;
  cells.forEach((c, k) => {
    // Spread the dots evenly over the squares.
    const n = Math.floor(((k + 1) * TRAVELLERS) / FILLED) - Math.floor((k * TRAVELLERS) / FILLED);
    const spots = Array.from({ length: STRATA * STRATA }, (_, j) => j);
    for (let j = 0; j < n; j++) {
      const m = j + Math.floor(rng() * (spots.length - j));
      [spots[j], spots[m]] = [spots[m]!, spots[j]!];
      const spot = spots[j]!;
      cell[i] = c;
      // Inside the square, 0..1, jittered off the even stipple.
      gx[i] = ((spot % STRATA) + 0.5 + (rng() - 0.5) * 0.6) / STRATA;
      gy[i] = (Math.floor(spot / STRATA) + 0.5 + (rng() - 0.5) * 0.6) / STRATA;
      // Fills from the left, column by column, with a little per-dot spread.
      delay[i] = (((c % COLS) + gx[i]!) / (FILLED / ROWS)) * 0.32 + rng() * 0.06;
      bend[i] = rng() - 0.5;
      const r = rng();
      color[i] = r < 0.5 ? 0 : r < 0.72 ? 1 : r < 0.88 ? 2 : 3;
      radius[i] = 0.75 + rng() * 0.3;
      i++;
    }
  });
  // Slots left to right by where they land, to pair with hero dots left to right.
  const ux = (s: number) => (cell[s]! % COLS) + gx[s]!;
  const byX = Array.from({ length: TRAVELLERS }, (_, s) => s).sort((a, b) => ux(a) - ux(b));
  return { cell, gx, gy, delay, bend, color, radius, byX };
})();

export const transfer = {
  /** 0 = every dot in the hero chart, 1 = every traveller landed. */
  p: 0,
  heroCanvas: null as HTMLCanvasElement | null,
  heroFill: [] as string[],
  /** Hero dot index to slot + 1; 0 for dots that stay in the chart. */
  slotOf: new Int16Array(DOTS),
  /** Lead-in dot index to slot. */
  tailSlot: new Int16Array(TAIL.n),
  /** 1 for slots that start in the lead-in (drawn by the hero's SVG until the transfer starts). */
  isTail: new Uint8Array(TRAVELLERS),
  /** Each slot's last drawn spot on the hero canvas (CSS px), radius and color index. */
  hx: new Float32Array(TRAVELLERS),
  hy: new Float32Array(TRAVELLERS),
  hr: new Float32Array(TRAVELLERS),
  hc: new Uint8Array(TRAVELLERS),
  ready: false,
  /**
   * Second stage: 0 = every traveller in the grid, 1 = all of them gone down
   * into the "Our system" flow. OurSystem sets it; WhyInvestors stops drawing
   * a grid dot once it has left.
   */
  p2: 0,
  /** The grid's box and width (CSS px), set by WhyInvestors, for OurSystem to fly from. */
  gridBox: null as HTMLElement | null,
  gridW: 0,
  /**
   * Third stage: the "Our system" machine's box and its output point (shares of
   * the box's width and height), set by OurSystem, for Founder's portrait dots
   * to fly from.
   */
  flowBox: null as HTMLElement | null,
  flowOut: { x: 0.94, y: 0.5 },
};

/** Grid geometry for a box W wide (CSS px); the squares fill a 2:1 box. */
export function gridGeometry(W: number) {
  const gap = Math.max(2, W * 0.0065);
  const size = (W - (COLS - 1) * gap) / COLS;
  const inset = size * 0.08;
  const dot = Math.min(1, Math.max(0.6, size / 30));
  const target = (s: number) => {
    const c = TARGETS.cell[s]!;
    return {
      x: (c % COLS) * (size + gap) + inset + TARGETS.gx[s]! * (size - 2 * inset),
      y: Math.floor(c / COLS) * (size + gap) + inset + TARGETS.gy[s]! * (size - 2 * inset),
    };
  };
  return { gap, size, dot, target };
}

/** Second stage: bottom rows leave the grid first, with a little per-dot spread. */
const SPAN2 = 0.6;
const DELAY2 = (() => {
  const rng = mulberry32(13);
  const d = new Float32Array(TRAVELLERS);
  for (let s = 0; s < TRAVELLERS; s++) {
    const row = Math.floor(TARGETS.cell[s]! / COLS);
    d[s] = ((ROWS - 1 - row + TARGETS.gy[s]!) / ROWS) * 0.28 + rng() * 0.1;
  }
  return d;
})();

/** How far slot `s` is along its flight from the grid into the flow at p2: 0 in the grid, 1 arrived. */
export const travelT2 = (s: number, p2: number) => (p2 <= 0 ? 0 : ease(clamp01((p2 - DELAY2[s]!) / SPAN2)));

/** How far slot `s` is along its flight at progress p: 0 still in the chart, 1 landed. */
export const travelT = (s: number, p: number) => (p <= 0 ? 0 : ease(clamp01((p - TARGETS.delay[s]!) / SPAN)));

/**
 * Pair the hero's dots with the landing slots, both left to right, so the
 * chart pours down instead of criss-crossing. The lead-in sits left of the
 * chart, so its dots take the leftmost slots.
 */
export function pickTravellers(frame: Frame) {
  const tailOrder = Array.from({ length: TAIL.n }, (_, j) => j).sort((a, b) => TAIL.x[a]! - TAIL.x[b]!);
  const chosen = Array.from({ length: DOTS }, (_, i) => i).sort((a, b) => frame.x[a]! - frame.x[b]!);
  transfer.slotOf.fill(0);
  transfer.isTail.fill(0);
  tailOrder.forEach((j, k) => {
    const s = TARGETS.byX[k]!;
    transfer.tailSlot[j] = s;
    transfer.isTail[s] = 1;
    transfer.hr[s] = 1;
    transfer.hc[s] = TAIL_HC + TAIL.c[j]!;
  });
  chosen.forEach((dot, k) => {
    const s = TARGETS.byX[TAIL.n + k]!;
    transfer.slotOf[dot] = s + 1;
    transfer.hx[s] = frame.x[dot]!;
    transfer.hy[s] = frame.y[dot]!;
    transfer.hr[s] = frame.r[dot]!;
    transfer.hc[s] = frame.c[dot]!;
  });
  transfer.ready = true;
}

/** Where the lead-in's dots sit on the hero canvas (CSS px), given the SVG's and the canvas's boxes. */
export function placeTail(svg: DOMRect, canvas: DOMRect) {
  const shown = svg.width > 0;
  for (let j = 0; j < TAIL.n; j++) {
    const s = transfer.tailSlot[j]!;
    // On phones the lead-in is hidden: its dots start from the chart's left foot instead.
    transfer.hx[s] = shown ? svg.left - canvas.left + (TAIL.x[j]! / 1000) * svg.width : (TAIL.x[j]! / 1000) * 30;
    transfer.hy[s] = shown ? svg.top - canvas.top + (TAIL.y[j]! / 40) * svg.height : canvas.height - 2;
  }
}
