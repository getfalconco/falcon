"use client";

/**
 * The founder: text on the left, a portrait made of dots on the right, on a
 * light grey box, drawn larger than the box and cropped by it. The portrait's 130 x 130 cells (public/founder/portrait.json,
 * 4-bit levels) are navy squares sized by their level. Its dots come from the
 * section above: as the visitor scrolls into this section, they leave the
 * "Our system" network's output neuron (hero-story/transfer.ts, stage 3) on a
 * fixed overlay, light while over the dark band and navy once over this one,
 * and settle into the portrait row by row from the top. Scrolling back up
 * sends them back. Nothing is pinned: progress follows the scroll position,
 * smoothed with a spring. Reduced motion draws the portrait still.
 */

import { useEffect, useRef } from "react";
import { useMotionValue, useReducedMotion, useSpring } from "framer-motion";
import { mulberry32 } from "./hero-story/frames";
import { transfer } from "./hero-story/transfer";
import portrait from "@/public/founder/portrait.json";

const SERIF = "var(--font-libre-baskerville), Georgia, serif";
const LIGHT = "rgba(243, 242, 238, 0.85)";
/** Navy squares, one fill per level 1..15. */
const NAVY = Array.from({ length: 16 }, (_, q) => `rgba(38, 52, 86, ${(0.4 + 0.6 * (q / 15)).toFixed(3)})`);
/** Share of the progress each dot spends in flight; the rest is its stagger. */
const SPAN3 = 0.55;
/** The portrait drawn larger than the box: the hair sits near the top and the shoulders run off the bottom. */
const ZOOM = 1.3;
const TOP = 0.04;

const clamp01 = (t: number) => Math.min(1, Math.max(0, t));
const easeOut = (t: number) => 1 - (1 - t) ** 3;

type Cells = { n: number; x: Uint8Array; y: Uint8Array; q: Uint8Array; g: Float32Array; delay: Float32Array; bend: Float32Array; ox: Float32Array; oy: Float32Array };

/** The non-zero cells, with a size jitter, a stagger (top rows first) and a start spot around the output neuron. */
function decode(): Cells {
  const { cols, rows, b64 } = portrait as { cols: number; rows: number; b64: string };
  const bin = atob(b64);
  const xs: number[] = [];
  const ys: number[] = [];
  const qs: number[] = [];
  for (let i = 0; i < cols * rows; i++) {
    const byte = bin.charCodeAt(i >> 1);
    const q = i & 1 ? byte & 15 : byte >> 4;
    if (!q) continue;
    xs.push(i % cols);
    ys.push(Math.floor(i / cols));
    qs.push(q);
  }
  const n = xs.length;
  const rng = mulberry32(53);
  const g = new Float32Array(n);
  const delay = new Float32Array(n);
  const bend = new Float32Array(n);
  const ox = new Float32Array(n);
  const oy = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    g[i] = 0.85 + rng() * 0.15;
    delay[i] = (ys[i]! / rows) * 0.35 + rng() * 0.1;
    bend[i] = rng() - 0.5;
    const a = rng() * Math.PI * 2;
    const d = Math.sqrt(rng());
    ox[i] = Math.cos(a) * d;
    oy[i] = Math.sin(a) * d;
  }
  return { n, x: Uint8Array.from(xs), y: Uint8Array.from(ys), q: Uint8Array.from(qs), g, delay, bend, ox, oy };
}

const travelT3 = (cells: Cells, i: number, p3: number) => (p3 <= 0 ? 0 : easeOut(clamp01((p3 - cells.delay[i]!) / SPAN3)));

export default function Founder() {
  const sectionRef = useRef<HTMLElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const reduced = useReducedMotion() ?? false;

  const raw = useMotionValue(0);
  const progress = useSpring(raw, { stiffness: 70, damping: 20, mass: 1, restDelta: 0.0005 });

  // Raw progress: starts when the section's top has risen to 85% of the screen height,
  // done when the portrait's center sits at 55%.
  useEffect(() => {
    const update = () => {
      const s = sectionRef.current?.getBoundingClientRect();
      const b = boxRef.current?.getBoundingClientRect();
      if (!s || !b || !s.height || !b.height) {
        raw.set(0);
        return;
      }
      const vh = window.innerHeight;
      const reach = b.top + b.height / 2 - s.top;
      raw.set(clamp01((vh * 0.85 - s.top) / Math.max(vh * 0.1, vh * 0.3 + reach)));
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, [raw]);

  useEffect(() => {
    const section = sectionRef.current;
    const box = boxRef.current;
    const canvas = canvasRef.current;
    const overlay = overlayRef.current;
    if (!section || !box || !canvas || !overlay) return;
    const ctx = canvas.getContext("2d");
    const octx = overlay.getContext("2d");
    if (!ctx || !octx) return;
    const cells = decode();
    const { cols, rows } = portrait as { cols: number; rows: number };
    let W = 0;
    let raf = 0;
    let running = false;
    let lastP = -1;
    let overlayDrawn = false;
    const square = (i: number, cell: number) => cell * 0.88 * Math.sqrt(cells.q[i]! / 15) * cells.g[i]!;
    let topRow = rows;
    for (let i = 0; i < cells.n; i++) topRow = Math.min(topRow, cells.y[i]!);
    /** Cell size and offset in the box, and whether a cell lands inside it. */
    const place = () => {
      const cell = (W * ZOOM) / Math.max(cols, rows);
      const ox = W / 2 - (cols / 2) * cell;
      const oy = W * TOP - topRow * cell;
      return { cell, ox, oy };
    };
    const inside = (i: number, { cell, ox, oy }: { cell: number; ox: number; oy: number }) => {
      const cx = ox + (cells.x[i]! + 0.5) * cell;
      const cy = oy + (cells.y[i]! + 0.5) * cell;
      return cx > -cell && cx < W + cell && cy > -cell && cy < W + cell;
    };

    const drawPortrait = (p3: number) => {
      const dpr = canvas.width / W;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, W);
      const at = place();
      const { cell, ox, oy } = at;
      const paths = NAVY.map(() => new Path2D());
      for (let i = 0; i < cells.n; i++) {
        if (!reduced && travelT3(cells, i, p3) < 1) continue;
        if (!inside(i, at)) continue;
        const s = square(i, cell);
        paths[cells.q[i]!]!.rect(ox + (cells.x[i]! + 0.5) * cell - s / 2, oy + (cells.y[i]! + 0.5) * cell - s / 2, s, s);
      }
      for (let q = 1; q < 16; q++) {
        ctx.fillStyle = NAVY[q]!;
        ctx.fill(paths[q]!);
      }
    };

    /** Dots on their way from the network's output neuron to their cells (CSS px, fixed overlay). */
    const drawFlights = (p3: number) => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      if (overlay.width !== Math.round(vw * dpr) || overlay.height !== Math.round(vh * dpr)) {
        overlay.width = Math.round(vw * dpr);
        overlay.height = Math.round(vh * dpr);
      }
      octx.setTransform(dpr, 0, 0, dpr, 0, 0);
      octx.clearRect(0, 0, vw, vh);
      const top = section.getBoundingClientRect().top;
      const to = canvas.getBoundingClientRect();
      const flow = transfer.flowBox?.getBoundingClientRect();
      // The output neuron; without the network, just above this section's top edge.
      const srcX = flow && flow.height ? flow.left + transfer.flowOut.x * flow.width : to.left + to.width / 2;
      const srcY = flow && flow.height ? flow.top + transfer.flowOut.y * flow.height : top - 40;
      const spread = flow && flow.height ? flow.height * 0.03 : 20;
      const at = place();
      const { cell, ox, oy } = at;
      const light = new Path2D();
      const navy = NAVY.map(() => new Path2D());
      for (let i = 0; i < cells.n; i++) {
        const t = travelT3(cells, i, p3);
        if (t <= 0 || t >= 1) continue;
        // Cells cropped off the box have no dot.
        if (!inside(i, at)) continue;
        const fromX = srcX + cells.ox[i]! * spread;
        // When the network has scrolled away, dots set off from the top of the screen.
        const fromY = Math.max(-40, srcY + cells.oy[i]! * spread);
        const toX = to.left + ox + (cells.x[i]! + 0.5) * cell;
        const toY = to.top + oy + (cells.y[i]! + 0.5) * cell;
        const x = fromX + (toX - fromX) * t + Math.sin(t * Math.PI) * cells.bend[i]! * 120;
        const y = fromY + (toY - fromY) * t;
        if (y < -10 || y > vh + 10) continue;
        const s = 1.6 + (square(i, cell) - 1.6) * t;
        (y < top ? light : navy[cells.q[i]!]!).rect(x - s / 2, y - s / 2, s, s);
      }
      octx.fillStyle = LIGHT;
      octx.fill(light);
      for (let q = 1; q < 16; q++) {
        octx.fillStyle = NAVY[q]!;
        octx.fill(navy[q]!);
      }
      overlayDrawn = true;
    };

    const clearOverlay = () => {
      if (!overlayDrawn) return;
      octx.setTransform(1, 0, 0, 1, 0, 0);
      octx.clearRect(0, 0, overlay.width, overlay.height);
      overlayDrawn = false;
    };

    const frame = () => {
      raf = 0;
      const p3 = clamp01(progress.get());
      // Off screen the loop stops, but never while the dots are under way or still settling.
      const moving = (p3 > 0 && p3 < 1) || progress.isAnimating();
      if (!running && !moving) {
        clearOverlay();
        return;
      }
      if (W && p3 !== lastP) {
        drawPortrait(p3);
        lastP = p3;
      }
      if (W && p3 > 0 && p3 < 1) drawFlights(p3);
      else clearOverlay();
      raf = requestAnimationFrame(frame);
    };
    const kick = () => {
      if (!raf) raf = requestAnimationFrame(frame);
    };

    const fit = () => {
      const w = Math.round(canvas.clientWidth);
      if (w < 10) return;
      W = w;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(W * dpr);
      lastP = -1;
      if (reduced) drawPortrait(1);
    };
    const ro = new ResizeObserver(fit);
    ro.observe(canvas);
    fit();
    if (reduced) return () => ro.disconnect();
    // Any movement of the spring restarts the loop, wherever the section is.
    const unsub = progress.on("change", kick);

    const io = new IntersectionObserver(
      ([entry]) => {
        running = !!entry?.isIntersecting;
        if (running) lastP = -1;
        kick();
      },
      // Runs from a screen above, where the dots set off.
      { rootMargin: "100% 0px 100px 0px" },
    );
    io.observe(section);
    return () => {
      running = false;
      unsub();
      if (raf) cancelAnimationFrame(raf);
      clearOverlay();
      ro.disconnect();
      io.disconnect();
    };
  }, [progress, reduced]);

  return (
    <section ref={sectionRef} aria-labelledby="founder-title" className="relative bg-[#FAFAF8] py-24 md:py-36">
      <canvas ref={overlayRef} aria-hidden className="pointer-events-none fixed inset-0 z-40 h-full w-full" />
      <div className="mx-auto flex max-w-[1440px] flex-col gap-10 px-6 sm:px-8 md:grid md:grid-cols-2 md:items-center md:gap-16 lg:gap-24 lg:px-10">
        <div className="md:max-w-[640px]">
          <h2
            id="founder-title"
            className="text-[22px] leading-[1.25] md:text-[clamp(22px,1.9vw,30px)]"
            style={{ fontFamily: SERIF, fontWeight: 400, color: "rgb(29, 27, 27)" }}
          >
            The Founder
          </h2>
          <div
            className="mt-5 space-y-5 text-[14px] leading-[23px] md:text-[15px] md:leading-[26px] lg:text-[16px] lg:leading-[28px]"
            style={{ fontFamily: SERIF, color: "rgb(58, 56, 56)" }}
          >
            <p>
              Falcon is built by Kuzey Kovalak. He has been writing software since he was eight. He founded a game studio whose games reached more than 100 million plays, and sold games to large companies. He invests his own money, and started Falcon to find out whether AI can actually make someone better at it. He runs Falcon&apos;s research and product end to end.
            </p>
          </div>
        </div>
        <div ref={boxRef} className="w-full overflow-hidden rounded-md bg-[#EFEFEC] md:ml-auto md:max-w-[460px]">
          <canvas
            ref={canvasRef}
            role="img"
            aria-label="Portrait of Kuzey Kovalak made of dots"
            className="block aspect-square w-full"
          />
        </div>
      </div>
    </section>
  );
}
