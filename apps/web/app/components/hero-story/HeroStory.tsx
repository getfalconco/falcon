"use client";

/**
 * The landing page's scroll story: one canvas of dots, pinned while the
 * visitor scrolls through eight steps of what Falcon does with one event of
 * an invented company. Every shape and number comes from example.ts, never from
 * market data; the text is real HTML, the canvas is decoration.
 *
 * Scroll progress (framer-motion useScroll over the section) maps to a step
 * position f in 0..7; between steps every dot eases from its target in one
 * frame to the next, so scrolling back plays it in reverse. Drawing pauses
 * while the section is off screen. With reduced motion each step's final
 * frame is drawn as a still image.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { motion, useMotionValueEvent, useReducedMotion, useScroll } from "framer-motion";
import GetStartedButton from "../GetStartedButton";
import { EXAMPLE as view } from "./example";
import { DOTS, STEPS, buildFrames, mulberry32, type Anchors, type Frame } from "./frames";
import { HERO_CHART } from "./hero-chart-config";
import { TAIL, TAIL_COLORS, pickTravellers, placeTail, transfer, travelT } from "./transfer";

const SERIF = "var(--font-libre-baskerville), Georgia, serif";
const SANS = "var(--font-inter), sans-serif";
const INK = "rgb(38, 52, 86)";
const ORANGE = "rgb(232, 93, 36)";
/** Dot colors by index: 0 ink, 1 the top line, 2 faint ink, 3.. step 1's chart lines (hero-chart-config.ts), then ACCENT (frames.ts). */
const FILL = ["rgba(38, 52, 86, 0.88)", HERO_CHART.topColor, "rgba(38, 52, 86, 0.2)", ...HERO_CHART.lineColors, ORANGE];
/** Faint first, the top line last. */
const drawOrder = (n: number) => [2, 0, ...Array.from({ length: n - 3 }, (_, i) => 3 + i), 1];
const TAU = Math.PI * 2;

/** Step 1's lead-in along the separator (TAIL in transfer.ts) as one SVG path per color of zero-length round strokes. */
const TAIL_PATHS = TAIL_COLORS.map((_, k) => {
  let d = "";
  for (let j = 0; j < TAIL.n; j++) if (TAIL.c[j] === k) d += `M${TAIL.x[j]!.toFixed(1)} ${TAIL.y[j]!.toFixed(2)}h0`;
  return d;
});

const smooth = (a: number, b: number, t: number) => {
  const x = Math.min(1, Math.max(0, (t - a) / (b - a)));
  return x * x * (3 - 2 * x);
};
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
/** How far into the step 1 to 2 morph the resting step 1 frame sits (0 = pure step 1). */
const HOLD_F = 0.44;

/**
 * The entrance, in seconds from mount: the headline and paragraph rise in,
 * then one left-to-right sweep reveals the rule, its lead-in and the chart
 * together. Skipped with reduced motion.
 */
const INTRO = { text: 0.1, textGap: 0.15, textDur: 0.9, chart: 0.6, chartDur: 1.8 };
const RISE = [0.22, 1, 0.36, 1] as const;

/** Reports the earnings move model was scored on (research/earnings-forecast/report_v2.md). */
const TESTED_ON = "8,384";

function Check() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden className="mt-[3px] shrink-0">
      <path d="M2 6.4 4.8 9 10 3.4" fill="none" stroke={ORANGE} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export default function HeroStory({ placeholder }: { placeholder: string[] }) {
  const sectionRef = useRef<HTMLElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const sepRef = useRef<HTMLDivElement>(null);
  const tailRef = useRef<SVGSVGElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fRef = useRef(0);
  const introRef = useRef<number | null>(null);
  useEffect(() => {
    introRef.current = performance.now();
  }, []);
  const dirtyRef = useRef(true);
  const reduced = useReducedMotion() ?? false;
  const [active, setActive] = useState(0);
  const [overlay, setOverlay] = useState(0);
  const [drawn, setDrawn] = useState(false);
  const drawnRef = useRef(false);
  const [layout, setLayout] = useState<{ W: number; H: number; frames: Frame[]; anchors: Anchors[] } | null>(null);
  const layoutRef = useRef(layout);
  layoutRef.current = layout;

  const { scrollYProgress } = useScroll({ target: sectionRef, offset: ["start start", "end end"] });
  useMotionValueEvent(scrollYProgress, "change", (p) => {
    const f = Math.min(STEPS - 1, Math.max(0, p * (STEPS - 1)));
    fRef.current = f;
    dirtyRef.current = true;
    const k = Math.round(f);
    setActive(k);
    setOverlay(reduced || Math.abs(f - k) < 0.2 ? k : -1);
  });

  // Per-dot stagger and drift phase, seeded.
  const jitter = useMemo(() => {
    const rng = mulberry32(5);
    const delay = new Float32Array(DOTS);
    const phase = new Float32Array(DOTS);
    for (let i = 0; i < DOTS; i++) {
      delay[i] = rng() * 0.3;
      phase[i] = rng() * TAU;
    }
    return { delay, phase };
  }, []);

  // Size the canvas to its box and lay the frames out for it.
  useEffect(() => {
    const box = boxRef.current;
    const canvas = canvasRef.current;
    if (!box || !canvas) return;
    const fit = () => {
      const W = Math.round(box.clientWidth);
      const H = Math.round(box.clientHeight);
      if (W < 10 || H < 10) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      const { frames, anchors } = buildFrames(view, W, H);
      // Step 1 rests a little way into its morph toward step 2: the loose, scattered
      // look the chart has about 400px into the scroll on a 900px screen.
      {
        const A = frames[0]!;
        const B = frames[1]!;
        const e = smooth(0.2, 0.8, HOLD_F);
        const held: Frame = { x: new Float32Array(DOTS), y: new Float32Array(DOTS), r: new Float32Array(DOTS), c: new Uint8Array(DOTS) };
        for (let i = 0; i < DOTS; i++) {
          const t = ease(Math.min(1, Math.max(0, (e - jitter.delay[i]!) / 0.7)));
          held.x[i] = A.x[i]! + (B.x[i]! - A.x[i]!) * t;
          held.y[i] = A.y[i]! + (B.y[i]! - A.y[i]!) * t;
          held.r[i] = A.r[i]! + (B.r[i]! - A.r[i]!) * t;
          held.c[i] = t < 0.5 ? A.c[i]! : B.c[i]!;
        }
        frames[0] = held;
      }
      // The last step's dots travel down into the grid of the next section (transfer.ts).
      pickTravellers(frames[STEPS - 1]!);
      setLayout({ W, H, frames, anchors });
      dirtyRef.current = true;
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(box);
    return () => ro.disconnect();
  }, [jitter]);

  // Draw while the section is on screen.
  useEffect(() => {
    const section = sectionRef.current;
    const canvas = canvasRef.current;
    if (!section || !canvas || !layout) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    let raf = 0;
    let running = false;
    let lastP = 0;
    const { delay, phase } = jitter;

    const draw = (now: number) => {
      const L = layoutRef.current;
      if (!L) return;
      const dpr = canvas.width / L.W;
      const f = fRef.current;
      let A: Frame;
      let B: Frame;
      let e: number;
      if (reduced) {
        A = B = L.frames[Math.round(f)]!;
        e = 0;
      } else {
        const k = Math.min(STEPS - 2, Math.floor(f));
        A = L.frames[k]!;
        B = L.frames[k + 1]!;
        e = smooth(0.2, 0.8, f - k);
      }
      // Step 1 drifts a little; the drift fades out as the story starts, so the later frames stay crisp.
      const drift = reduced ? 0 : Math.max(0, 1 - f * 1.5);
      const time = now / 1000;
      const paths = FILL.map(() => new Path2D());
      // Entrance: the chart appears left to right; the front is ragged, not a straight edge.
      // One sweep, measured along the rule, so the rule, its lead-in and the chart arrive together.
      let front = Infinity;
      const sep = sepRef.current;
      if (!reduced && introRef.current !== null && sep) {
        const u = Math.min(1, Math.max(0, ((now - introRef.current) / 1000 - INTRO.chart) / INTRO.chartDur));
        const sr = sep.getBoundingClientRect();
        const sweep = u >= 1 ? Infinity : ease(u) * (sr.width + 80) - 40;
        sep.style.clipPath = `inset(-48px ${u >= 1 ? 0 : Math.max(0, sr.width - sweep)}px -12px 0px)`;
        front = sweep - (canvas.getBoundingClientRect().left - sr.left);
      }
      transfer.heroCanvas = canvas;
      transfer.heroFill = FILL;
      const tp = transfer.p;
      lastP = tp;
      // The lead-in's dots travel too: once the transfer starts WhyInvestors draws them all.
      if (tailRef.current) {
        placeTail(tailRef.current.getBoundingClientRect(), canvas.getBoundingClientRect());
        tailRef.current.style.opacity = tp > 0 ? "0" : "";
      }
      for (let i = 0; i < DOTS; i++) {
        const t = e <= 0 ? 0 : e >= 1 ? 1 : ease(Math.min(1, Math.max(0, (e - delay[i]!) / 0.7)));
        const ph = phase[i]!;
        const x = A.x[i]! + (B.x[i]! - A.x[i]!) * t + drift * 0.7 * Math.sin(time * 0.5 + ph);
        const y = A.y[i]! + (B.y[i]! - A.y[i]!) * t + drift * 0.7 * Math.cos(time * 0.42 + ph * 1.3);
        const r = A.r[i]! + (B.r[i]! - A.r[i]!) * t;
        // A traveller: note where it is; once it has left for the grid, WhyInvestors draws it.
        const slot = transfer.slotOf[i]!;
        if (slot) {
          transfer.hx[slot - 1] = x;
          transfer.hy[slot - 1] = y;
          transfer.hr[slot - 1] = r;
          transfer.hc[slot - 1] = t < 0.5 ? A.c[i]! : B.c[i]!;
          if (tp > 0 && travelT(slot - 1, tp) > 0) continue;
        }
        if (x > front + (phase[i]! / TAU - 0.5) * 40) continue;
        const p = paths[t < 0.5 ? A.c[i]! : B.c[i]!]!;
        // Under 3 device pixels a square reads as a dot and costs half an arc.
        if (r * dpr < 1.5) p.rect(x - r, y - r, 2 * r, 2 * r);
        else {
          p.moveTo(x + r, y);
          p.arc(x, y, r, 0, TAU);
        }
      }
      // Past step 1 the lead-in is gone: its dots leave from under the dots of the shape on screen.
      if (f > 0.5) {
        for (let j = 0; j < TAIL.n; j++) {
          const i = Math.floor((j * DOTS) / TAIL.n);
          transfer.hx[transfer.tailSlot[j]!] = A.x[i]! + (B.x[i]! - A.x[i]!) * e;
          transfer.hy[transfer.tailSlot[j]!] = A.y[i]! + (B.y[i]! - A.y[i]!) * e;
        }
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, L.W, L.H);
      for (const c of drawOrder(FILL.length)) {
        ctx.fillStyle = FILL[c]!;
        ctx.fill(paths[c]!);
      }
    };

    const loop = (now: number) => {
      if (!running) return;
      const intro = introRef.current !== null && now - introRef.current < (INTRO.chart + INTRO.chartDur) * 1000 + 100;
      if ((!reduced && (fRef.current < 0.7 || intro || transfer.p !== lastP)) || dirtyRef.current) {
        draw(now);
        dirtyRef.current = false;
        if (!drawnRef.current) {
          drawnRef.current = true;
          setDrawn(true);
        }
      }
      raf = requestAnimationFrame(loop);
    };
    const start = () => {
      if (running) return;
      running = true;
      dirtyRef.current = true;
      raf = requestAnimationFrame(loop);
    };
    const stop = () => {
      running = false;
      cancelAnimationFrame(raf);
    };
    const io = new IntersectionObserver(([entry]) => (entry?.isIntersecting ? start() : stop()), { threshold: 0 });
    io.observe(section);
    return () => {
      io.disconnect();
      stop();
      if (transfer.heroCanvas === canvas) transfer.heroCanvas = null;
    };
  }, [layout, reduced, jitter]);

  // A keyboard user reaching a step's link scrolls the story to that step.
  const goTo = (k: number) => {
    const s = sectionRef.current;
    if (!s || k === active) return;
    const top = s.getBoundingClientRect().top + window.scrollY;
    const range = s.offsetHeight - window.innerHeight;
    window.scrollTo({ top: top + (k / (STEPS - 1)) * range, behavior: "auto" });
  };

  const a = layout?.anchors;
  const pctX = (x: number) => (layout ? `${(x / layout.W) * 100}%` : "0");
  const pctY = (y: number) => (layout ? `${(y / layout.H) * 100}%` : "0");
  const show = (k: number) => ({ opacity: overlay === k ? 1 : 0, transition: reduced ? "none" : "opacity 300ms ease" });
  const small: React.CSSProperties = { fontFamily: SANS, fontSize: 11, lineHeight: "15px", color: "rgba(38, 52, 86, 0.7)" };

  const label = (text: React.ReactNode) => (
    <h2 className="text-[22px] leading-[1.3] md:text-[clamp(24px,2.3vw,32px)]" style={{ fontFamily: SERIF, fontWeight: 400, color: "rgb(29, 27, 27)" }}>
      {text}
    </h2>
  );
  const body = (text: React.ReactNode) => (
    <p className="mt-3 max-w-md text-[14px] leading-[22px] md:mt-5 md:text-[16px] md:leading-[26px]" style={{ fontFamily: SANS, color: "rgb(92, 90, 90)" }}>
      {text}
    </p>
  );

  const steps: React.ReactNode[] = [
    <>
      <motion.h1
        initial={reduced ? false : { opacity: 0, y: 28 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: INTRO.textDur, ease: RISE, delay: INTRO.text }}
        className="relative z-10 text-[26px] leading-[1.2] md:w-[min(760px,54vw)] md:text-[clamp(26px,2.6vw,37px)]" style={{ fontFamily: SERIF, fontWeight: 400, color: "rgb(29, 27, 27)" }}>
        With Falcon, we&apos;re testing AI on real investors, not benchmarks.
      </motion.h1>
      <motion.p
        initial={reduced ? false : { opacity: 0, y: 28 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: INTRO.textDur, ease: RISE, delay: INTRO.text + INTRO.textGap }}
        className="mt-3 max-w-[500px] text-[13px] leading-[21px] md:mt-5 md:text-[14px] md:leading-[23px]" style={{ fontFamily: SERIF, color: "rgb(58, 56, 56)" }}>
        Benchmarks show what a model knows. We measure what changes when an individual investor has an analyst team: how they research, how they trade, and how they hold up when markets fall. Every test is registered first, and every result is published.
      </motion.p>
    </>,
    <>
      {label(
        // Keep the form name ("8-K") whole: browsers may break a line at its hyphen.
        <>
          {view.filed} <span className="whitespace-nowrap">{view.form}.</span>
        </>,
      )}
      {body("Falcon reads it the moment it lands.")}
      <blockquote className="sr-only">
        {view.quote.before}
        {view.quote.key}
        {view.quote.after}
      </blockquote>
    </>,
    <>
      {label("What happened, and why it matters.")}
      {body(view.summary)}
    </>,
    <>
      {label(`Is this unusual? Falcon checks ${view.test.n} similar events.`)}
      {body(`In the past, ${view.test.hitLabel} moved the same way. The range: ${view.test.loLabel} to ${view.test.hiLabel}.`)}
    </>,
    <>
      {label(`Options price a ${view.options.impliedLabel}% move. Falcon's model expects ${view.options.modelLabel}%.`)}
      {body(`Tested on ${TESTED_ON} earnings reports.`)}
    </>,
    <>
      {label(`${view.ticker} is ${view.weightLabel} of your portfolio.`)}
      {body("Falcon knows what you own, so it knows what matters to you.")}
      <p className="sr-only">Demo portfolio: {view.portfolio.map((h) => `${h.ticker} ${h.weightLabel}`).join(", ")}.</p>
    </>,
    <>
      {label("Every number traced to its source.")}
      {body("Numbers come from data, never from the AI.")}
      <ul className="sr-only">
        {view.sources.map((s) => (
          <li key={s.figure}>
            {s.figure}: {s.source}
          </li>
        ))}
      </ul>
    </>,
    <>
      {label(`${view.note.time}. Your note is ready.`)}
      <p className="sr-only">{view.note.headline}</p>
      <div className="mt-5 md:mt-8">
        <GetStartedButton className="h-[45px] gap-6 pl-4 pr-3.5" />
      </div>
    </>,
  ];

  return (
    <section ref={sectionRef} aria-label="How Falcon works" className="relative h-[800svh] bg-[#FAFAF8]">
      <div className="sticky top-0 h-[100svh] overflow-hidden pt-[60px] sm:pt-[72px]">
        <div
          className="relative mx-auto flex h-full max-w-[1440px] flex-col px-6 sm:px-8 md:flex-row md:items-center md:gap-6 lg:px-10"
          style={{ "--hero-box-h": `${HERO_CHART.boxHeight}svh`, "--hero-box-mb": `${HERO_CHART.boxBottom}svh` } as React.CSSProperties}
        >
          {/* The separator under step 1's chart: the canvas box's bottom edge, across the header's width. */}
          <div
            ref={sepRef}
            aria-hidden
            className="pointer-events-none absolute left-6 right-6 top-[60svh] h-px motion-safe:[clip-path:inset(-48px_100%_-12px_0px)] sm:left-8 sm:right-8 md:top-[calc(100%-var(--hero-box-mb))] lg:left-10 lg:right-10"
            style={{ opacity: active === 0 ? 1 : 0, transition: reduced ? "none" : "opacity 300ms ease", background: "rgba(29, 27, 27, 0.15)" }}
          >
            {/* The chart's lines, still joined, run flat along the line from its left end. */}
            {/* Stops where the chart starts (text column + gap). */}
            <svg
              ref={tailRef}
              viewBox="0 0 1000 40"
              preserveAspectRatio="none"
              className="absolute left-0 top-[-32px] hidden h-[40px] w-[calc(38%+24px)] overflow-visible md:block"
            >
              {TAIL_PATHS.map((d, k) => (
                <path key={k} d={d} stroke={TAIL_COLORS[k]} strokeWidth={2} strokeLinecap="round" vectorEffect="non-scaling-stroke" fill="none" />
              ))}
            </svg>
          </div>
          {/* Text: every step in reading order; the current one shows. */}
          <ol className="order-2 grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] items-start pt-4 md:order-1 md:mb-[var(--hero-box-mb)] md:h-[var(--hero-box-h)] md:w-[38%] md:flex-none md:items-center md:self-end md:pt-0">
            {steps.map((content, k) => (
              <li
                key={k}
                onFocusCapture={() => goTo(k)}
                className="[grid-area:1/1] focus-within:!opacity-100"
                style={{
                  opacity: active === k ? 1 : 0,
                  transform: active === k || reduced ? "none" : "translateY(8px)",
                  // The old step leaves quickly; the new one follows, so two never overlap legibly.
                  transition: reduced ? "none" : active === k ? "opacity 380ms ease 160ms, transform 380ms ease 160ms" : "opacity 160ms ease, transform 160ms ease",
                  pointerEvents: active === k ? "auto" : "none",
                }}
              >
                {content}
              </li>
            ))}
          </ol>

          {/* Canvas: decoration drawn from the same data. */}
          <div aria-hidden className="relative order-1 h-[60svh] shrink-0 md:order-2 md:mb-[var(--hero-box-mb)] md:h-[var(--hero-box-h)] md:flex-1 md:self-end">
            <div ref={boxRef} className="absolute inset-0">
              {/* Step 1 before the canvas draws; its y = 1000 is the canvas's H - 2, just above the separator. */}
              <svg
                viewBox="0 0 1000 1000"
                preserveAspectRatio="none"
                className="motion-safe:!opacity-0 absolute inset-x-0 top-0 h-[calc(100%-2px)] w-full overflow-visible"
                style={{ opacity: drawn ? 0 : 1 }}
              >
                {drawOrder(placeholder.length).map((c) => (
                  <path key={c} d={placeholder[c]} stroke={FILL[c]} strokeWidth={2.2} strokeLinecap="round" vectorEffect="non-scaling-stroke" fill="none" />
                ))}
              </svg>
              <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />
            </div>

            {a ? (
              <div className="pointer-events-none absolute inset-0 select-none">
                {/* 2: the quoted sentence beside the marker. */}
                {a[1]?.quote ? (
                  <p className="absolute text-right" style={{ ...show(1), left: pctX(a[1].quote.x), top: pctY(a[1].quote.y), width: a[1].quote.width, fontFamily: SANS, fontSize: 12, lineHeight: "18px", color: INK }}>
                    &ldquo;{view.quote.before}
                    <span style={{ color: ORANGE, fontWeight: 500 }}>{view.quote.key}</span>
                    {view.quote.after}&rdquo;
                  </p>
                ) : null}

                {/* 4: histogram axis, the hit rate's bracket, this event. */}
                {a[3]?.axis && a[3].scale && a[3].own ? (
                  <div style={show(3)}>
                    <span className="absolute" style={{ ...small, left: pctX(a[3].axis.left.x), top: pctY(a[3].axis.left.y) }}>
                      -{Math.round(a[3].axis.range * 100)}%
                    </span>
                    <span className="absolute -translate-x-1/2" style={{ ...small, left: pctX(a[3].axis.zero.x), top: pctY(a[3].axis.zero.y) }}>
                      0
                    </span>
                    <span className="absolute -translate-x-full" style={{ ...small, left: pctX(a[3].axis.right.x), top: pctY(a[3].axis.right.y) }}>
                      +{Math.round(a[3].axis.range * 100)}%
                    </span>
                    <span className="absolute -translate-x-1/2 -translate-y-full" style={{ ...small, left: pctX(a[3].scale.lo.x), top: pctY(a[3].scale.lo.y) }}>
                      {view.test.loLabel}
                    </span>
                    <span className="absolute -translate-x-1/2 -translate-y-full" style={{ ...small, left: pctX(a[3].scale.hi.x), top: pctY(a[3].scale.hi.y) }}>
                      {view.test.hiLabel}
                    </span>
                    <span className="absolute -translate-x-1/2" style={{ ...small, left: pctX(a[3].scale.half.x), top: pctY(a[3].scale.half.y) }}>
                      50%
                    </span>
                    <span className="absolute -translate-x-1/2 -translate-y-full" style={{ ...small, color: ORANGE, fontWeight: 500, left: pctX(a[3].own.x), top: pctY(a[3].own.y) }}>
                      {view.ticker}
                    </span>
                  </div>
                ) : null}

                {/* 5: the two moves at the cones' ends. */}
                {a[4]?.implied && a[4].model ? (
                  <div style={show(4)}>
                    <span className="absolute -translate-y-1/2 whitespace-nowrap" style={{ ...small, left: pctX(a[4].implied.x), top: pctY(a[4].implied.y) }}>
                      Options &plusmn;{view.options.impliedLabel}%
                    </span>
                    <span className="absolute -translate-y-1/2 whitespace-nowrap" style={{ ...small, color: ORANGE, fontWeight: 500, left: pctX(a[4].model.x), top: pctY(a[4].model.y) }}>
                      Falcon &plusmn;{view.options.modelLabel}%
                    </span>
                  </div>
                ) : null}

                {/* 6: the demo weights. */}
                {a[5]?.bars && a[5].caption ? (
                  <div style={show(5)}>
                    {a[5].bars.map((b, i) => {
                      const h = view.portfolio[i]!;
                      const own = h.ticker === view.ticker;
                      return (
                        <div key={h.ticker}>
                          <span className="absolute -translate-x-full -translate-y-1/2" style={{ ...small, fontSize: 12, color: own ? ORANGE : INK, fontWeight: own ? 500 : 400, left: pctX(b.label.x), top: pctY(b.label.y) }}>
                            {h.ticker}
                          </span>
                          <span className="absolute -translate-y-1/2" style={{ ...small, fontSize: 12, color: own ? ORANGE : INK, left: pctX(b.value.x), top: pctY(b.value.y) }}>
                            {h.weightLabel}
                          </span>
                        </div>
                      );
                    })}
                    <span className="absolute" style={{ ...small, left: pctX(a[5].caption.x), top: pctY(a[5].caption.y) }}>
                      Demo portfolio.
                    </span>
                  </div>
                ) : null}

                {/* 7: each number with its source. */}
                {a[6]?.tags ? (
                  <div style={show(6)}>
                    {a[6].tags.map((t, i) => {
                      const s = view.sources[i]!;
                      return (
                        <div key={s.figure} className="absolute flex -translate-y-1/2 gap-2" style={{ left: pctX(t.x), top: pctY(t.y), right: 0 }}>
                          <Check />
                          <div>
                            <div style={{ fontFamily: SANS, fontSize: 13, lineHeight: "18px", color: INK, fontWeight: 500 }}>{s.figure}</div>
                            <div style={small}>{s.source}</div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : null}

                {/* 8: the note's headline, real text over the card. */}
                {a[7]?.card ? (
                  <div className="absolute" style={{ ...show(7), left: pctX(a[7].card.x), top: pctY(a[7].card.y), width: a[7].card.width }}>
                    <div style={small}>
                      Morning note, {view.note.day}, {view.note.time}
                    </div>
                    <div className="mt-2 text-[17px] leading-[1.35] md:text-[22px]" style={{ fontFamily: SERIF, color: "rgb(29, 27, 27)" }}>
                      {view.note.headline}
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </section>
  );
}
