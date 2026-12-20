"use client";

/**
 * "Our system": a dark band with a neural network made of dots on the left and
 * the copy on the right (on phones the copy comes first). Seven layers of
 * neurons, each neuron a small turning cluster of dots, narrow from left to
 * right to one output neuron. Every neuron connects to every neuron in the
 * next layer by a faint dotted curve, and particles run along those curves
 * left to right; a slow wave of activity brightens the layers in turn. Every
 * particle's position is a pure function of time, so the loop never drifts.
 *
 * The network is fed from the section above: as the visitor scrolls down, the
 * dots sitting in the "Why individual investors" grid (hero-story/transfer.ts,
 * stage p2) leave their squares, fall onto a fixed overlay, turn light as they
 * cross into this dark band and dissolve into the input layer, while the
 * network fills from the left. Scrolling back up reverses it. Nothing is
 * pinned: progress follows the scroll position, smoothed with a spring. The
 * output neuron is where the Founder portrait's dots set off (stage 3).
 * Drawing pauses off screen; reduced motion draws one still frame and leaves
 * the grid filled.
 */

import { useEffect, useRef } from "react";
import { useMotionValue, useReducedMotion, useSpring } from "framer-motion";
import { mulberry32 } from "./hero-story/frames";
import { TARGETS, TRAVELLERS, gridGeometry, transfer, travelT, travelT2 } from "./hero-story/transfer";

const SERIF = "var(--font-libre-baskerville), Georgia, serif";
const BG = "#0f1420";
const TAU = Math.PI * 2;

/** Neurons per layer and each layer's x (share of the canvas width). */
const LAYERS = [5, 8, 10, 10, 7, 4, 1];
const LX = [0.05, 0.2, 0.35, 0.5, 0.65, 0.8, 0.94];
/** How much of the canvas height each layer spans. */
const SPAN = [0.6, 0.78, 0.86, 0.86, 0.72, 0.46, 0];
/** Neuron cluster radius, in canvas heights. */
const NODE_R = 0.027;
const OUT_R = 0.02;
const NODE_DOTS = 40;
const OUT_DOTS = 90;
const N_TRAVEL = 3400;
const AMBIENT = 180;

/** Dot inks on the dark ground: warm whites, then the hero's blue-grey tints. */
const INKS: [number, number, number, number][] = [
  [243, 242, 238, 0.92],
  [243, 242, 238, 0.6],
  [243, 242, 238, 0.32],
  [156, 164, 182, 0.6],
  [117, 127, 150, 0.7],
];
/** Each ink in four alpha steps, so fades still batch into a few paths. */
const LEVELS = 4;
const STYLES = INKS.flatMap(([r, g, b, a]) =>
  Array.from({ length: LEVELS }, (_, l) => `rgba(${r}, ${g}, ${b}, ${((a * (l + 1)) / LEVELS).toFixed(3)})`),
);
/** The grid's inks (WhyInvestors) and the light ink each one turns into on the dark ground. */
const GRID_INKS = ["rgba(38, 52, 86, 0.9)", "#4e5a76", "#757f96", "#9ca4b6"];
const LIGHT_OF = [0, 1, 3, 4];

const clamp01 = (t: number) => Math.min(1, Math.max(0, t));
const smooth = (a: number, b: number, t: number) => {
  const x = clamp01((t - a) / (b - a));
  return x * x * (3 - 2 * x);
};

/** Neurons (x share of width, y in heights from the middle) and the connections between adjacent layers. */
const NET = (() => {
  const rng = mulberry32(17);
  const nx: number[] = [];
  const ny: number[] = [];
  const first: number[] = [];
  LAYERS.forEach((n, k) => {
    first.push(nx.length);
    for (let j = 0; j < n; j++) {
      nx.push(LX[k]!);
      ny.push(n === 1 ? 0 : ((j + 0.5) / n - 0.5) * SPAN[k]!);
    }
  });
  const ea: number[] = [];
  const eb: number[] = [];
  const ew: number[] = [];
  for (let k = 0; k < LAYERS.length - 1; k++) {
    for (let a = 0; a < LAYERS[k]!; a++) {
      for (let b = 0; b < LAYERS[k + 1]!; b++) {
        ea.push(first[k]! + a);
        eb.push(first[k + 1]! + b);
        // Most connections are faint, a few carry most of the traffic.
        ew.push(Math.pow(rng(), 2.2));
      }
    }
  }
  const cum = new Float32Array(ew.length);
  let sum = 0;
  ew.forEach((w, i) => {
    sum += 0.15 + w;
    cum[i] = sum;
  });
  return { nx, ny, ea, eb, ew, cum, total: sum };
})();
const OUT = NET.nx.length - 1;

/** A connection's point at u: an S-curve that leaves and enters its neurons level. */
const edgeX = (x0: number, x1: number, u: number) => x0 + (x1 - x0) * (1.5 * u * (1 - u) + u * u * u);
const edgeY = (y0: number, y1: number, u: number) => y0 + (y1 - y0) * u * u * (3 - 2 * u);

/** Particles running along the connections, picked by weight. */
const TRAVEL = (() => {
  const rng = mulberry32(23);
  const edge = new Uint16Array(N_TRAVEL);
  const u0 = new Float32Array(N_TRAVEL);
  const dur = new Float32Array(N_TRAVEL);
  const ink = new Uint8Array(N_TRAVEL);
  const r = new Float32Array(N_TRAVEL);
  for (let i = 0; i < N_TRAVEL; i++) {
    const pick = rng() * NET.total;
    let lo = 0;
    let hi = NET.cum.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (NET.cum[mid]! < pick) lo = mid + 1;
      else hi = mid;
    }
    edge[i] = lo;
    u0[i] = rng();
    dur[i] = 2.6 + rng() * 1.8;
    const w = rng();
    ink[i] = w < 0.3 ? 0 : w < 0.62 ? 1 : w < 0.8 ? 3 : w < 0.92 ? 2 : 4;
    r[i] = rng() < 0.05 ? 1.3 : 0.6 + rng() * 0.4;
  }
  return { edge, u0, dur, ink, r };
})();

/** The dots of each neuron's cluster. */
const NODE = (() => {
  const rng = mulberry32(5);
  const owner: number[] = [];
  const rad: number[] = [];
  const th: number[] = [];
  const ink: number[] = [];
  const r: number[] = [];
  NET.nx.forEach((_, n) => {
    const count = n === OUT ? OUT_DOTS : NODE_DOTS;
    for (let j = 0; j < count; j++) {
      owner.push(n);
      rad.push(Math.sqrt(rng()));
      th.push(rng() * TAU);
      const w = rng();
      ink.push(w < 0.45 ? 0 : w < 0.75 ? 1 : w < 0.9 ? 3 : 2);
      r.push(rng() < 0.08 ? 1.3 : 0.6 + rng() * 0.45);
    }
  });
  return {
    n: owner.length,
    owner: Uint16Array.from(owner),
    rad: Float32Array.from(rad),
    th: Float32Array.from(th),
    ink: Uint8Array.from(ink),
    r: Float32Array.from(r),
  };
})();

/** Where each grid dot comes down: inside one of the input neurons (offsets in canvas heights). */
const LAND = (() => {
  const rng = mulberry32(29);
  const ox = new Float32Array(TRAVELLERS);
  const oy = new Float32Array(TRAVELLERS);
  for (let s = 0; s < TRAVELLERS; s++) {
    const a = rng() * TAU;
    const d = Math.sqrt(rng()) * NODE_R * 1.3;
    ox[s] = Math.cos(a) * d;
    oy[s] = Math.sin(a) * d;
  }
  return { ox, oy };
})();

/** Faint still scatter behind everything, like the hero's. */
const SCATTER = (() => {
  const rng = mulberry32(41);
  return Array.from({ length: AMBIENT }, () => ({ x: rng(), y: rng(), r: 0.45 + rng() * 0.5, ph: rng() * TAU }));
})();

export default function OurSystem() {
  const sectionRef = useRef<HTMLElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const reduced = useReducedMotion() ?? false;

  const raw = useMotionValue(0);
  const progress = useSpring(raw, { stiffness: 70, damping: 20, mass: 1, restDelta: 0.0005 });

  // Raw hand-off progress: starts when the grid's center has risen to 45% of the screen
  // height, done when the network's center sits at 60%; the scroll distance between the two.
  useEffect(() => {
    const update = () => {
      const box = boxRef.current;
      const g = transfer.gridBox?.getBoundingClientRect();
      const b = box?.getBoundingClientRect();
      // Until both boxes are laid out (the grid above the network) nothing has left the grid.
      if (!g || !b || !g.height || !b.height || b.top <= g.top) {
        raw.set(0);
        return;
      }
      const vh = window.innerHeight;
      const flowMid = b.top + b.height / 2;
      const gridMid = g.top + g.height / 2;
      raw.set(clamp01((vh * 0.45 - gridMid) / Math.max(vh * 0.1, flowMid - gridMid - vh * 0.15)));
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, [raw]);

  // The grid reads p2 too, even while this section's drawing is paused.
  useEffect(() => {
    if (reduced) {
      transfer.p2 = 0;
      return;
    }
    const unsub = progress.on("change", (v) => {
      transfer.p2 = clamp01(v);
    });
    transfer.p2 = clamp01(progress.get());
    return () => {
      unsub();
      transfer.p2 = 0;
    };
  }, [progress, reduced]);

  useEffect(() => {
    const section = sectionRef.current;
    const box = boxRef.current;
    const canvas = canvasRef.current;
    const overlay = overlayRef.current;
    if (!section || !box || !canvas || !overlay) return;
    const ctx = canvas.getContext("2d");
    const octx = overlay.getContext("2d");
    if (!ctx || !octx) return;
    let W = 0;
    let H = 0;
    let raf = 0;
    let running = false;
    let overlayDrawn = false;
    const t0 = performance.now();
    transfer.flowBox = box;
    transfer.flowOut = { x: NET.nx[OUT]!, y: 0.5 + NET.ny[OUT]! };
    /** The connections' faint dotted lines, laid out for the current size (CSS px). */
    let wires = { x: new Float32Array(0), y: new Float32Array(0), lvl: new Uint8Array(0), ink: new Uint8Array(0) };

    const layWires = () => {
      const xs: number[] = [];
      const ys: number[] = [];
      const lv: number[] = [];
      const ik: number[] = [];
      for (let e = 0; e < NET.ea.length; e++) {
        const a = NET.ea[e]!;
        const b = NET.eb[e]!;
        const w = NET.ew[e]!;
        const len = Math.hypot((NET.nx[b]! - NET.nx[a]!) * W, (NET.ny[b]! - NET.ny[a]!) * H);
        const n = Math.max(5, Math.round(len / (w > 0.4 ? 4.5 : 7)));
        for (let m = 1; m < n; m++) {
          const u = m / n;
          xs.push(edgeX(NET.nx[a]!, NET.nx[b]!, u) * W);
          ys.push((0.5 + edgeY(NET.ny[a]!, NET.ny[b]!, u)) * H);
          lv.push(w > 0.5 ? 2 : w > 0.15 ? 1 : 0);
          ik.push(w > 0.5 ? 2 : 4);
        }
      }
      wires = { x: Float32Array.from(xs), y: Float32Array.from(ys), lvl: Uint8Array.from(lv), ink: Uint8Array.from(ik) };
    };

    /** The grid's dots on their way down (CSS px on a fixed, full-screen overlay). */
    const drawFlights = (p2: number) => {
      const gridBox = transfer.gridBox;
      if (!gridBox || !transfer.gridW) return;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      if (overlay.width !== Math.round(vw * dpr) || overlay.height !== Math.round(vh * dpr)) {
        overlay.width = Math.round(vw * dpr);
        overlay.height = Math.round(vh * dpr);
      }
      octx.setTransform(dpr, 0, 0, dpr, 0, 0);
      octx.clearRect(0, 0, vw, vh);
      const from = gridBox.getBoundingClientRect();
      const to = box.getBoundingClientRect();
      const dark = section.getBoundingClientRect().top;
      const { dot, target } = gridGeometry(transfer.gridW);
      const paths = new Map<string, Path2D>();
      for (let s = 0; s < TRAVELLERS; s++) {
        const t = travelT2(s, p2);
        if (t <= 0 || t >= 1) continue;
        // Only dots that have landed in the grid can leave it.
        if (travelT(s, transfer.p) < 1) continue;
        const a = target(s);
        const fromX = from.left + a.x;
        const fromY = from.top + a.y;
        const n = s % LAYERS[0]!;
        const toX = to.left + NET.nx[n]! * W + LAND.ox[s]! * H;
        const toY = to.top + (0.5 + NET.ny[n]! + LAND.oy[s]!) * H;
        const x = fromX + (toX - fromX) * t + Math.sin(t * Math.PI) * TARGETS.bend[s]! * 140;
        const y = fromY + (toY - fromY) * t;
        if (y < -10 || y > vh + 10) continue;
        const r = TARGETS.radius[s]! * dot * (1 - t) + 0.85 * t;
        const c = TARGETS.color[s]!;
        let color: string;
        if (y < dark) color = GRID_INKS[c]!;
        else {
          // Light once over the dark band; dissolves into the input layer on arrival.
          const alpha = 1 - smooth(0.8, 1, t);
          if (alpha <= 0.02) continue;
          color = STYLES[LIGHT_OF[c]! * LEVELS + Math.min(LEVELS - 1, Math.floor(alpha * LEVELS))]!;
        }
        let path = paths.get(color);
        if (!path) paths.set(color, (path = new Path2D()));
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

    const draw = (time: number, fill: number) => {
      if (!W) return;
      const dpr = canvas.width / W;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      const paths = STYLES.map(() => new Path2D());
      const put = (ink: number, alpha: number, px: number, py: number, r: number) => {
        if (alpha <= 0.03) return;
        const path = paths[ink * LEVELS + Math.min(LEVELS - 1, Math.floor(alpha * LEVELS))]!;
        // Under 3 device pixels a square reads as a dot and costs half an arc.
        if (r * dpr < 1.5) path.rect(px - r, py - r, 2 * r, 2 * r);
        else {
          path.moveTo(px + r, py);
          path.arc(px, py, r, 0, TAU);
        }
      };

      for (const p of SCATTER) {
        put(2, 0.28, p.x * W + Math.sin(time * 0.15 + p.ph) * 2, p.y * H + Math.cos(time * 0.12 + p.ph) * 2, p.r);
      }

      // The filled frontier (CSS px): nothing shows right of it yet.
      const fx = fill * 1.04 * W;
      const edge = 0.04 * W;
      const lit = (x: number) => 1 - smooth(0, edge, x - fx);

      // Wires.
      for (let i = 0; i < wires.x.length; i++) {
        const x = wires.x[i]!;
        if (x > fx + edge) continue;
        put(wires.ink[i]!, ((wires.lvl[i]! + 1) / LEVELS) * lit(x) - 0.01, x, wires.y[i]!, 0.5);
      }

      // A slow wave of activity runs through the layers, left to right.
      const wave = ((time / 6) % 1) * 1.3 - 0.15;

      // Particles along the connections; phones draw fewer.
      const share = Math.min(1, Math.max(0.35, (W * H) / 290000));
      const nTravel = Math.round(N_TRAVEL * share);
      for (let i = 0; i < nTravel; i++) {
        const e = TRAVEL.edge[i]!;
        const a = NET.ea[e]!;
        const b = NET.eb[e]!;
        const u = (TRAVEL.u0[i]! + time / TRAVEL.dur[i]!) % 1;
        const x = edgeX(NET.nx[a]!, NET.nx[b]!, u) * W;
        if (x > fx + edge) continue;
        const y = (0.5 + edgeY(NET.ny[a]!, NET.ny[b]!, u)) * H;
        const pulse = Math.exp(-(((x / W - wave) / 0.08) ** 2));
        const alpha = (0.55 + 0.45 * pulse) * smooth(0, 0.1, u) * (1 - smooth(0.9, 1, u)) * lit(x);
        put(TRAVEL.ink[i]!, alpha, x, y, TRAVEL.r[i]!);
      }

      // Neurons: small turning clusters, brighter as the wave passes.
      for (let i = 0; i < NODE.n; i++) {
        const n = NODE.owner[i]!;
        const cx = NET.nx[n]! * W;
        if (cx > fx + edge) continue;
        const out = n === OUT;
        const R = (out ? OUT_R : NODE_R) * H * (1 + 0.07 * Math.sin(time * 1.2 + n));
        const th = NODE.th[i]! + time * (n % 2 ? 0.35 : -0.35);
        const d = NODE.rad[i]! * R;
        const boost = Math.exp(-(((NET.nx[n]! - wave) / 0.07) ** 2));
        const alpha = (out ? 1 : 0.6 + 0.4 * boost) * lit(cx);
        put(boost > 0.5 || out ? 0 : NODE.ink[i]!, alpha, cx + Math.cos(th) * d, (0.5 + NET.ny[n]!) * H + Math.sin(th) * d, NODE.r[i]!);
      }

      for (let k = 0; k < STYLES.length; k++) {
        ctx.fillStyle = STYLES[k]!;
        ctx.fill(paths[k]!);
      }

      // The output neuron's core: one small, tight point in the same light ink.
      const on = lit(NET.nx[OUT]! * W);
      if (on > 0.03) {
        ctx.fillStyle = `rgba(243, 242, 238, ${(0.95 * on).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(NET.nx[OUT]! * W, 0.5 * H, Math.max(1.6, Math.min(2.4, W * 0.003)), 0, TAU);
        ctx.fill();
      }
    };

    const clearOverlay = () => {
      if (!overlayDrawn) return;
      octx.setTransform(1, 0, 0, 1, 0, 0);
      octx.clearRect(0, 0, overlay.width, overlay.height);
      overlayDrawn = false;
    };

    const frame = (now: number) => {
      raf = 0;
      const p2 = clamp01(progress.get());
      // Off screen the loop stops, but never while the hand-off is under way or still settling.
      const moving = (p2 > 0 && p2 < 1) || progress.isAnimating();
      if (!running && !moving) {
        clearOverlay();
        return;
      }
      // The network fills as the first dots arrive at the input layer.
      if (running) draw((now - t0) / 1000, smooth(0.3, 1, p2));
      if (W && p2 > 0 && p2 < 1) drawFlights(p2);
      else clearOverlay();
      raf = requestAnimationFrame(frame);
    };
    const kick = () => {
      if (!raf) raf = requestAnimationFrame(frame);
    };

    const fit = () => {
      const w = Math.round(box.clientWidth);
      const h = Math.round(box.clientHeight);
      if (w < 10 || h < 10) return;
      W = w;
      H = h;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      layWires();
      // A still frame, everything filled.
      if (reduced) draw(2.2, 1);
    };
    const ro = new ResizeObserver(fit);
    ro.observe(box);
    fit();
    if (reduced) {
      return () => {
        ro.disconnect();
        transfer.flowBox = null;
      };
    }
    // Any movement of the spring restarts the loop, wherever the section is.
    const unsub = progress.on("change", kick);

    const io = new IntersectionObserver(
      ([entry]) => {
        running = !!entry?.isIntersecting;
        kick();
      },
      // Runs from a screen above, where the grid's dots set off.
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
      transfer.flowBox = null;
    };
  }, [progress, reduced]);

  return (
    <section ref={sectionRef} aria-labelledby="our-system-title" className="relative py-20 md:py-28" style={{ background: BG }}>
      <canvas ref={overlayRef} aria-hidden className="pointer-events-none fixed inset-0 z-40 h-full w-full" />
      <div className="mx-auto flex max-w-[1440px] flex-col gap-10 px-6 sm:px-8 md:grid md:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)] md:items-center md:gap-16 lg:gap-20 lg:px-10">
        <figure className="order-2 w-full md:order-1">
          <div ref={boxRef} className="relative aspect-[16/10] w-full md:aspect-[2/1]">
            <canvas ref={canvasRef} aria-hidden className="absolute inset-0 h-full w-full" />
          </div>
        </figure>

        <div className="order-1 md:order-2 md:max-w-[560px]">
          <h2
            id="our-system-title"
            className="text-[22px] leading-[1.25] md:text-[clamp(22px,1.9vw,30px)]"
            style={{ fontFamily: SERIF, fontWeight: 400, color: "#f3f2ee" }}
          >
            Our system
          </h2>
          <div
            className="mt-5 space-y-5 text-[14px] leading-[23px] md:text-[15px] md:leading-[26px] lg:text-[16px] lg:leading-[28px]"
            style={{ fontFamily: SERIF, color: "rgba(243, 242, 238, 0.72)" }}
          >
            <p>
              Falcon isn&rsquo;t a single model answering questions. It&rsquo;s a system of specialized LLMs, each doing one part of an analyst&rsquo;s job and checked against the others before anything reaches an investor. Three rules hold everywhere: numbers come from code, not from a language model. Every claim points to its source. Nothing reads as a buy or sell call.
            </p>
            <p>We change the system only when a test shows the change helps.</p>
          </div>
        </div>
      </div>
    </section>
  );
}
