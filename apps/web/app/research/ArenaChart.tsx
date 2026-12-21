"use client";

import { useEffect, useRef } from "react";

/**
 * The Arena card's picture: three dotted lines in the home page chart's dot
 * language. They leave one point on the left and fan out to the right, each
 * one blurring into a wider, fainter cloud as it goes (the outcome is unknown).
 * Deterministic (seeded), static, redrawn on resize.
 */

const SAMPLES = 240;
const X0 = 0;
const X1 = 1;
const START_Y = 0.6;
/** Where each line ends (share of height from the top) and its color. */
const SERIES = [
  { end: 0.14, color: [38, 52, 86] },
  { end: 0.42, color: [94, 106, 136] },
  { end: 0.8, color: [150, 158, 178] },
] as const;
/** Dots per sample: the line itself, and the cloud around it. */
const LINE_DOTS = 2;
const CLOUD_DOTS = 7;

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

type Dot = { x: number; y: number; a: number; c: number };

function buildDots(): Dot[] {
  const rng = mulberry32(2027);
  const gauss = () => {
    let u = 0;
    while (u === 0) u = rng();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng());
  };
  const dots: Dot[] = [];
  SERIES.forEach((s, c) => {
    // A random walk pinned to the shared start and to this line's end.
    const walk = [0];
    for (let i = 1; i < SAMPLES; i++) walk.push(walk[i - 1]! + gauss() * 0.008);
    const last = walk[SAMPLES - 1]!;
    for (let i = 0; i < SAMPLES; i++) {
      const t = i / (SAMPLES - 1);
      const mean = START_Y + (s.end - START_Y) * t + (walk[i]! - last * t) * Math.min(1, t * 6);
      const x = X0 + (X1 - X0) * t;
      // Uncertainty grows along the line: tight at the start, a wide haze at the end.
      const line = 0.0025 + 0.03 * t * t;
      const cloud = 0.004 + 0.24 * Math.pow(t, 1.6);
      const fade = 1 - 0.6 * t;
      for (let k = 0; k < LINE_DOTS; k++) {
        dots.push({ x: x + (rng() - 0.5) * 0.002, y: mean + gauss() * line, a: 0.95 * fade + 0.05, c });
      }
      for (let k = 0; k < CLOUD_DOTS; k++) {
        dots.push({ x: x + (rng() - 0.5) * 0.004, y: mean + gauss() * cloud, a: (0.55 - 0.3 * t) * (0.5 + 0.5 * rng()), c });
      }
    }
  });
  return dots.filter((d) => d.y > 0 && d.y < 1 && d.x > 0 && d.x < 1);
}

/** Optional entrance: the dots sweep in from the left. Delay and length in seconds. */
export default function ArenaChart({ intro }: { intro?: { delay: number; duration: number } }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const box = boxRef.current;
    const canvas = canvasRef.current;
    if (!box || !canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const dots = buildDots();
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    // How far the sweep has got (0..1 across the box); 1 = everything drawn.
    let reveal = intro && !reduced ? 0 : 1;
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
      const front = reveal * (1 + FRONT);
      for (const d of dots) {
        // Dots just behind the sweep's front fade in; dots ahead of it are not drawn yet.
        const k = reveal >= 1 ? 1 : Math.min(1, (front - d.x) / FRONT);
        if (k <= 0) continue;
        const [cr, cg, cb] = SERIES[d.c]!.color;
        ctx.fillStyle = `rgba(${cr},${cg},${cb},${(d.a * k).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(d.x * w, d.y * h, r, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(box);

    let raf = 0;
    if (reveal < 1 && intro) {
      const t0 = performance.now() + intro.delay * 1000;
      const ease = (x: number) => 1 - Math.pow(1 - x, 3);
      const step = (now: number) => {
        reveal = ease(Math.min(1, Math.max(0, (now - t0) / (intro.duration * 1000))));
        draw();
        if (reveal < 1) raf = requestAnimationFrame(step);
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
