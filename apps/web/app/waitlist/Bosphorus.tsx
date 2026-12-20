"use client";

/**
 * Bosphorus dot art: a 336 x 189 grid of 4-bit levels (public/waitlist/bosphorus.json)
 * drawn as ink dots. Everything above the waterline is drawn once; the
 * reflections below it sway on a slow wave and the sky dust twinkles.
 */

import { useEffect, useRef } from "react";

const INK = [38, 52, 86];
const BG = "#FAFAF8";
/** Grid row where the reflections start (below the hull). */
const WATER_ROW = 137;
/** Share of empty sky cells that get a faint dot. */
const SKY_DUST = 0.0025;
/** Entrance: every dot flies in from a loose scatter and settles; ms until the last one lands, and each one's flight. */
const INTRO = 2600;
const FLIGHT = 1100;

export default function Bosphorus() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    let cancelled = false;
    let cleanup = () => {};

    fetch("/waitlist/bosphorus.json")
      .then((r) => r.json() as Promise<{ cols: number; rows: number; b64: string }>)
      .then((DATA) => {
        if (cancelled) return;
        const C = DATA.cols;
        const R = DATA.rows;
        const raw = atob(DATA.b64);
        const N = C * R;
        const level = new Float32Array(N);
        const phase = new Float32Array(N);
        const grain = new Float32Array(N);
        for (let i = 0; i < N; i++) {
          const b = raw.charCodeAt(i >> 1);
          const q = i & 1 ? b & 15 : b >> 4;
          level[i] = q / 15;
          phase[i] = Math.random() * Math.PI * 2;
          grain[i] = 0.82 + 0.18 * Math.random();
        }
        // Faint dust in the empty sky.
        const dust: number[] = [];
        for (let y = 0; y < 128; y++)
          for (let x = 0; x < C; x++) {
            const i = y * C + x;
            if (level[i] === 0 && Math.random() < SKY_DUST) dust.push(i);
          }

        // Entrance: where each dot starts (offset in cells) and when it leaves, left to right with some spread.
        const cells: number[] = [];
        for (let i = 0; i < N; i++) if (level[i]! > 0) cells.push(i);
        const sx = new Float32Array(N);
        const sy = new Float32Array(N);
        const wait = new Float32Array(N);
        for (const i of cells) {
          const a = Math.random() * Math.PI * 2;
          const d = 20 + Math.random() * 70;
          sx[i] = Math.cos(a) * d;
          sy[i] = Math.sin(a) * d * 0.6;
          wait[i] = ((i % C) / C) * (INTRO - FLIGHT) * 0.6 + Math.random() * (INTRO - FLIGHT) * 0.4;
        }
        let t0 = -1;

        const still = document.createElement("canvas");
        const sctx = still.getContext("2d")!;
        const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
        let w = 0;
        let h = 0;
        let cell = 1;
        let ox = 0;
        let oy = 0;
        let visible = true;

        const dot = (c: CanvasRenderingContext2D, px: number, py: number, v: number, g = 1) => {
          const s = cell * 0.8 * Math.sqrt(v) * g;
          c.fillStyle = `rgba(${INK[0]},${INK[1]},${INK[2]},${0.3 + 0.7 * v})`;
          c.fillRect(px - s / 2, py - s / 2, s, s);
        };
        // Left-edge fade so the water lines dissolve into the page.
        const fade = (x: number) => Math.min(1, x / (C * 0.12));

        const size = () => {
          const dpr = Math.min(devicePixelRatio || 1, 2);
          const r = cv.getBoundingClientRect();
          w = r.width;
          h = r.height;
          for (const c of [cv, still]) {
            c.width = Math.round(w * dpr);
            c.height = Math.round(h * dpr);
          }
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          sctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          cell = Math.max(w / C, h / R);
          // Flush right: any overflow is cropped on the left, where the art fades out anyway.
          ox = w - C * cell;
          oy = (h - R * cell) / 2;
          // Static layer: everything above the water, drawn once.
          sctx.fillStyle = BG;
          sctx.fillRect(0, 0, w, h);
          for (let y = 0; y < WATER_ROW; y++)
            for (let x = 0; x < C; x++) {
              const v = level[y * C + x]!;
              if (v > 0) dot(sctx, ox + (x + 0.5) * cell, oy + (y + 0.5) * cell, v * fade(x), grain[y * C + x]);
            }
        };

        const ease = (x: number) => 1 - Math.pow(1 - x, 3);
        /** The entrance frame; false once every dot has landed. */
        const drawIntro = (t: number) => {
          const el = t - t0;
          if (t0 < 0 || el >= INTRO + 50) return false;
          ctx.fillStyle = BG;
          ctx.fillRect(0, 0, w, h);
          for (const i of cells) {
            const k = Math.min(1, Math.max(0, (el - wait[i]!) / FLIGHT));
            if (k <= 0) continue;
            const e = ease(k);
            const x = i % C;
            const y = (i / C) | 0;
            const px = ox + (x + 0.5 + sx[i]! * (1 - e)) * cell;
            const py = oy + (y + 0.5 + sy[i]! * (1 - e)) * cell;
            dot(ctx, px, py, level[i]! * fade(x) * Math.min(1, k * 2), grain[i]);
          }
          return true;
        };

        const draw = (t: number) => {
          if (drawIntro(t)) return;
          ctx.drawImage(still, 0, 0, w, h);
          // Sky dust twinkles.
          for (const i of dust) {
            const x = i % C;
            const y = (i / C) | 0;
            const v = 0.12 + 0.1 * Math.sin(t * 0.0008 + phase[i]!);
            dot(ctx, ox + (x + 0.5) * cell, oy + (y + 0.5) * cell, v);
          }
          // Water: each row slides sideways on a slow wave, stronger further down.
          for (let y = WATER_ROW; y < R; y++) {
            const depth = (y - WATER_ROW) / (R - WATER_ROW);
            const shift = reduce
              ? 0
              : Math.sin(y * 0.42 + t * 0.0011) * cell * (0.6 + 3.2 * depth) +
                Math.sin(y * 0.13 - t * 0.0006) * cell * 1.2 * depth;
            for (let x = 0; x < C; x++) {
              const i = y * C + x;
              let v = level[i]!;
              if (v <= 0) continue;
              if (!reduce) v *= 0.75 + 0.25 * Math.sin(t * 0.0017 + phase[i]! + x * 0.05);
              dot(ctx, ox + (x + 0.5) * cell + shift, oy + (y + 0.5) * cell, v * fade(x), grain[i]);
            }
          }
        };

        let last = 0;
        let raf = 0;
        const loop = (t: number) => {
          // The entrance runs at full frame rate; the water after it at ~30 fps.
          if (visible && (t - t0 < INTRO + 50 || t - last > 33)) {
            draw(t);
            last = t;
          }
          raf = requestAnimationFrame(loop);
        };
        const onResize = () => {
          size();
          draw(performance.now());
        };
        addEventListener("resize", onResize);
        const io = new IntersectionObserver((es) => {
          visible = !!es[0]?.isIntersecting;
        });
        io.observe(cv);
        size();
        if (reduce) draw(0);
        else {
          t0 = performance.now();
          ctx.fillStyle = BG;
          ctx.fillRect(0, 0, w, h);
          raf = requestAnimationFrame(loop);
        }
        cleanup = () => {
          cancelAnimationFrame(raf);
          removeEventListener("resize", onResize);
          io.disconnect();
        };
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      cleanup();
    };
  }, []);

  return (
    <section className="relative ml-auto aspect-[16/9] w-full max-w-[1600px] overflow-hidden">
      <canvas ref={ref} aria-hidden className="absolute inset-0 block h-full w-full" />
    </section>
  );
}
