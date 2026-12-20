"use client";

/**
 * "Why individual investors": copy on the left, a 20 x 10 grid of grey
 * squares on the right. Once the visitor has scrolled half of the hero above
 * it, all of the hero chart's dots (hero-story/transfer.ts) pour down
 * into 40 of the 200 squares (1 in 5) over about one more flick of
 * scrolling; scrolling back up sends them back into the chart. Nothing is
 * pinned: progress follows the page's scroll position, smoothed with a
 * spring. Dots in flight are drawn on a fixed overlay, landed ones on the
 * grid's own canvas. Further down, OurSystem carries the same dots on into
 * its flow (transfer.p2); dots that have left are no longer drawn here.
 * Reduced motion draws the settled grid and leaves the hero chart whole.
 */

import { useEffect, useRef } from "react";
import { motion, useMotionValue, useReducedMotion, useSpring, useTransform } from "framer-motion";
import { COLS, ROWS, TAIL_COLORS, TAIL_HC, TARGETS, TRAVELLERS, gridGeometry, transfer, travelT, travelT2 } from "./hero-story/transfer";

const SERIF = "var(--font-libre-baskerville), Georgia, serif";
const TAU = Math.PI * 2;
const INKS = ["rgba(38, 52, 86, 0.9)", "#4e5a76", "#757f96", "#9ca4b6"];
const SQUARE = "rgba(38, 52, 86, 0.06)";
/** The transfer runs over this share of the viewport's height of scrolling: about one flick. */
const START = 0.85;
const WINDOW = 0.22;

const clamp01 = (t: number) => Math.min(1, Math.max(0, t));

export default function WhyInvestors() {
  const sectionRef = useRef<HTMLElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const reduced = useReducedMotion() ?? false;

  const raw = useMotionValue(0);
  const progress = useSpring(raw, { stiffness: 70, damping: 20, mass: 1, restDelta: 0.0005 });
  // The caption arrives once the squares have filled.
  const captionOpacity = useTransform(progress, [0.8, 1], [0, 1]);
  const captionY = useTransform(progress, [0.8, 1], [12, 0]);

  // Raw progress: 0 until the section's heading has risen to START of the screen
  // height (the hero's text mostly scrolled away), then 0 to 1 over the next WINDOW.
  useEffect(() => {
    const update = () => {
      const section = sectionRef.current;
      if (!section) return;
      const top = section.getBoundingClientRect().top;
      raw.set(clamp01((window.innerHeight * START - top) / (window.innerHeight * WINDOW)));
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
    const grid = gridRef.current;
    const overlay = overlayRef.current;
    if (!section || !box || !grid || !overlay) return;
    const gctx = grid.getContext("2d");
    const octx = overlay.getContext("2d");
    if (!gctx || !octx) return;
    let W = 0;
    let H = 0;
    let lastP = -1;
    let lastP2 = -1;
    let overlayDrawn = false;
    let raf = 0;
    let running = false;

    const drawGrid = (p: number, p2: number) => {
      const dpr = grid.width / W;
      gctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      gctx.clearRect(0, 0, W, H);
      const { gap, size, dot, target } = gridGeometry(W);
      gctx.fillStyle = SQUARE;
      gctx.beginPath();
      for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < COLS; c++) gctx.rect(c * (size + gap), r * (size + gap), size, size);
      }
      gctx.fill();
      // Landed dots. Without the hero (or with reduced motion) they simply appear in place.
      const handoff = transfer.ready && !reduced;
      const paths = INKS.map(() => new Path2D());
      for (let s = 0; s < TRAVELLERS; s++) {
        const t = travelT(s, p);
        if (handoff ? t < 1 : t <= 0) continue;
        // Gone on down into the "Our system" flow (OurSystem draws it from here).
        if (p2 > 0 && travelT2(s, p2) > 0) continue;
        const { x, y } = target(s);
        const r = TARGETS.radius[s]! * dot;
        const path = paths[TARGETS.color[s]!]!;
        if (r * dpr < 1.5) path.rect(x - r, y - r, 2 * r, 2 * r);
        else {
          path.moveTo(x + r, y);
          path.arc(x, y, r, 0, TAU);
        }
      }
      for (let k = INKS.length - 1; k >= 0; k--) {
        gctx.fillStyle = INKS[k]!;
        gctx.fill(paths[k]!);
      }
    };

    const drawOverlay = (p: number) => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      if (overlay.width !== Math.round(vw * dpr) || overlay.height !== Math.round(vh * dpr)) {
        overlay.width = Math.round(vw * dpr);
        overlay.height = Math.round(vh * dpr);
      }
      octx.setTransform(dpr, 0, 0, dpr, 0, 0);
      octx.clearRect(0, 0, vw, vh);
      const hero = transfer.heroCanvas!.getBoundingClientRect();
      const home = box.getBoundingClientRect();
      const { dot, target } = gridGeometry(W);
      const paths = new Map<string, Path2D>();
      for (let s = 0; s < TRAVELLERS; s++) {
        const t = travelT(s, p);
        // The hero canvas draws its own dots until they leave; the lead-in's are drawn here from the start.
        if (t >= 1 || (t <= 0 && !transfer.isTail[s])) continue;
        const fromX = hero.left + transfer.hx[s]!;
        const fromY = hero.top + transfer.hy[s]!;
        const to = target(s);
        const toX = home.left + to.x;
        const toY = home.top + to.y;
        // A gentle sideways sway on the way down.
        const x = fromX + (toX - fromX) * t + Math.sin(t * Math.PI) * TARGETS.bend[s]! * 90;
        const y = fromY + (toY - fromY) * t;
        if (y < -10 || y > vh + 10) continue;
        const r = transfer.hr[s]! + (TARGETS.radius[s]! * dot - transfer.hr[s]!) * t;
        const hc = transfer.hc[s]!;
        const from = hc >= TAIL_HC ? TAIL_COLORS[hc - TAIL_HC] : transfer.heroFill[hc];
        const color = t < 0.5 ? from ?? INKS[0]! : INKS[TARGETS.color[s]!]!;
        let path = paths.get(color);
        if (!path) paths.set(color, (path = new Path2D()));
        // Under 3 device pixels a square reads as a dot and costs half an arc.
        if (r * dpr < 1.5) path.rect(x - r, y - r, 2 * r, 2 * r);
        else {
          path.moveTo(x + r, y);
          path.arc(x, y, r, 0, TAU);
        }
      }
      paths.forEach((path, color) => {
        octx.fillStyle = color;
        octx.fill(path);
      });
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
      const p = reduced ? 1 : clamp01(progress.get());
      transfer.p = reduced ? 0 : p;
      // Off screen the loop stops, but never while the transfer is under way or still settling.
      const moving = !reduced && ((p > 0 && p < 1) || progress.isAnimating());
      if (!running && !moving) {
        clearOverlay();
        return;
      }
      const p2 = reduced ? 0 : transfer.p2;
      if (W && (p !== lastP || p2 !== lastP2)) {
        drawGrid(p, p2);
        lastP = p;
        lastP2 = p2;
      }
      // In flight between the two sections: follows the real scroll every frame.
      if (W && !reduced && transfer.ready && transfer.heroCanvas && p > 0 && p < 1) drawOverlay(p);
      else clearOverlay();
      raf = requestAnimationFrame(frame);
    };
    const kick = () => {
      if (!raf) raf = requestAnimationFrame(frame);
    };
    // Any movement of the spring restarts the loop, wherever the section is.
    const unsub = progress.on("change", kick);

    const fit = () => {
      const w = Math.round(box.clientWidth);
      const h = Math.round(box.clientHeight);
      if (w < 10 || h < 10) return;
      W = w;
      H = h;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      grid.width = Math.round(W * dpr);
      grid.height = Math.round(H * dpr);
      transfer.gridBox = box;
      transfer.gridW = W;
      lastP = -1;
    };
    const ro = new ResizeObserver(fit);
    ro.observe(box);
    fit();
    // Run while the section is within a screen of the viewport (the hero sits right above it).
    const io = new IntersectionObserver(
      ([entry]) => {
        running = !!entry?.isIntersecting;
        if (running) lastP = -1;
        kick();
      },
      { rootMargin: "100% 0px 100% 0px" },
    );
    io.observe(section);
    return () => {
      running = false;
      unsub();
      if (raf) cancelAnimationFrame(raf);
      clearOverlay();
      ro.disconnect();
      io.disconnect();
      transfer.p = 0;
      transfer.gridBox = null;
    };
  }, [progress, reduced]);

  return (
    // Pulled up into the hero's empty lower band: on desktop the heading starts 48px
    // above the fold (the hero separator sits at 66svh), so it peeks in on the first screen.
    // On phones it follows the hero's paragraph (which ends about 60svh + 270px down).
    <section
      ref={sectionRef}
      aria-labelledby="why-investors-title"
      className="relative -mt-[max(0px,calc(40svh-300px))] bg-[#FAFAF8] pb-24 md:-mt-12 md:pb-36"
    >
      <canvas ref={overlayRef} aria-hidden className="pointer-events-none fixed inset-0 z-40 h-full w-full" />
      <div className="mx-auto flex max-w-[1440px] flex-col gap-8 px-6 sm:px-8 md:grid md:grid-cols-2 md:items-start md:gap-16 lg:gap-24 lg:px-10">
        {/* On phones the grid sits between the heading and the text. */}
        <div className="contents md:block md:max-w-[640px]">
          <h2
            id="why-investors-title"
            className="order-1 text-[22px] leading-[1.25] md:text-[clamp(22px,1.9vw,30px)]"
            style={{ fontFamily: SERIF, fontWeight: 400, color: "rgb(29, 27, 27)" }}
          >
            Why individual investors
          </h2>
          <div
            className="order-3 space-y-5 text-[14px] leading-[23px] md:mt-5 md:text-[15px] md:leading-[26px] lg:text-[16px] lg:leading-[28px]"
            style={{ fontFamily: SERIF, color: "rgb(58, 56, 56)" }}
          >
            <p>
              Only about 1 in 5 individual investors consistently beats the market. The median investor spends about six minutes researching a stock before buying it, often because it was in the news. On the other side of the trade, a fund has analysts reading every filing and tracking every supplier.
            </p>
            <p>
              Language models could close that gap, but not on their own. They misread filings, mix up numbers, and sound just as confident when they&rsquo;re wrong. So we built Falcon around what can be checked: numbers come from code, and every claim points to its source. Whether that is enough to make someone a better investor is what we&rsquo;re testing.
            </p>
          </div>
        </div>

        <figure className="order-2 w-full md:ml-auto md:mt-1.5 md:max-w-[680px]">
          <div ref={boxRef} className="relative aspect-[2/1] w-full">
            <canvas ref={gridRef} aria-hidden className="absolute inset-0 h-full w-full" />
          </div>
          <motion.figcaption
            className="mt-4 text-[14px] leading-[22px] md:text-[15px] md:leading-[24px]"
            style={{ fontFamily: SERIF, color: "rgb(29, 27, 27)", opacity: reduced ? 1 : captionOpacity, y: reduced ? 0 : captionY }}
          >
            Coval, Hirshleifer &amp; Shumway
          </motion.figcaption>
        </figure>
      </div>
    </section>
  );
}
