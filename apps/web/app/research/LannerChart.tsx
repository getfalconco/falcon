"use client";

import { useEffect, useRef } from "react";

/**
 * The Lanner card's picture: the home page grid carried on. Square cells
 * cover the whole box, one per investor, each a plain grey square with no
 * stroke. Half of them, picked at random (seeded), are filled with dots: the
 * Falcon group. No accent color, the result is not in yet.
 * Optional intro: the squares come in one by one in random order, like coin flips.
 */

const COLS = 16;
const ROWS = 9;
const N = COLS * ROWS;
const INKS = ["rgba(38,52,86,0.9)", "rgba(78,90,118,0.8)", "rgba(117,127,150,0.75)"];
const SQUARE = "rgba(38, 52, 86, 0.06)";
/** Dots per side inside a filled square (before jitter). */
const DOTS_PER_SIDE = 9;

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

type Cell = { treated: boolean; order: number; dots: { x: number; y: number; ink: number }[] };

function buildCells(): Cell[] {
  const rng = mulberry32(100);
  // Coin flips with exactly 50 heads: shuffle the 100 squares and take the first half.
  const idx = Array.from({ length: N }, (_, i) => i);
  for (let i = idx.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [idx[i], idx[j]] = [idx[j]!, idx[i]!];
  }
  const treated = new Set(idx.slice(0, N / 2));
  // Intro order: another shuffle, so filled and outlined squares arrive mixed.
  const order = Array.from({ length: N }, (_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  const rank = new Array<number>(N);
  order.forEach((c, r) => (rank[c] = r));
  return Array.from({ length: N }, (_, c) => {
    const dots: Cell["dots"] = [];
    if (treated.has(c)) {
      for (let gy = 0; gy < DOTS_PER_SIDE; gy++)
        for (let gx = 0; gx < DOTS_PER_SIDE; gx++) {
          if (rng() < 0.06) continue;
          dots.push({
            x: (gx + 0.5 + (rng() - 0.5) * 0.7) / DOTS_PER_SIDE,
            y: (gy + 0.5 + (rng() - 0.5) * 0.7) / DOTS_PER_SIDE,
            ink: Math.floor(rng() * INKS.length),
          });
        }
    }
    return { treated: treated.has(c), order: rank[c]! / (N - 1), dots };
  });
}

export default function LannerChart({ intro }: { intro?: { delay: number; duration: number } }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const box = boxRef.current;
    const canvas = canvasRef.current;
    if (!box || !canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const cells = buildCells();
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    // 0..1 through the intro; each square fades in over a short window at its turn.
    let reveal = intro && !reduced ? 0 : 1;
    const FADE = 0.12;

    const draw = () => {
      const w = box.clientWidth;
      const h = box.clientHeight;
      if (!w || !h) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      // Square cells edge to edge, with the same gap at the box edges as between cells.
      const gap = Math.max(2, w * 0.006);
      const size = Math.min((w - (COLS + 1) * gap) / COLS, (h - (ROWS + 1) * gap) / ROWS);
      const ox = (w - COLS * size - (COLS - 1) * gap) / 2;
      const oy = (h - ROWS * size - (ROWS - 1) * gap) / 2;
      const inset = size * 0.1;
      const r = Math.max(0.6, Math.min(1.1, size / 28));

      cells.forEach((cell, c) => {
        const k = reveal >= 1 ? 1 : Math.min(1, Math.max(0, (reveal * (1 + FADE) - cell.order) / FADE));
        if (k <= 0) return;
        const x = ox + (c % COLS) * (size + gap);
        const y = oy + Math.floor(c / COLS) * (size + gap);
        ctx.globalAlpha = k;
        ctx.fillStyle = SQUARE;
        ctx.fillRect(x, y, size, size);
        if (cell.treated) {
          for (const d of cell.dots) {
            ctx.fillStyle = INKS[d.ink]!;
            ctx.beginPath();
            ctx.arc(x + inset + d.x * (size - 2 * inset), y + inset + d.y * (size - 2 * inset), r, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      });
      ctx.globalAlpha = 1;
    };

    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(box);

    let raf = 0;
    if (reveal < 1 && intro) {
      const t0 = performance.now() + intro.delay * 1000;
      const step = (now: number) => {
        reveal = Math.min(1, Math.max(0, (now - t0) / (intro.duration * 1000)));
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
