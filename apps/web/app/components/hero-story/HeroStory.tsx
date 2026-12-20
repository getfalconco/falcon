"use client";

/**
 * The landing page's scroll story: one canvas of dots, pinned while the
 * visitor scrolls through eight steps of what Falcon does with one real
 * event. Every shape and number comes from public/hero/story.json (see
 * view.ts and frames.ts); the text is real HTML, the canvas is decoration.
 *
 * Scroll progress (framer-motion useScroll over the section) maps to a step
 * position f in 0..7; between steps every dot eases from its target in one
 * frame to the next, so scrolling back plays it in reverse. Drawing pauses
 * while the section is off screen. With reduced motion each step's final
 * frame is drawn as a still image.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { useMotionValueEvent, useReducedMotion, useScroll } from "framer-motion";
import GetStartedButton from "../GetStartedButton";
import { DOTS, STEPS, buildFrames, mulberry32, type Anchors, type Frame } from "./frames";
import type { StoryView } from "./view";

const SERIF = "var(--font-libre-baskerville), Georgia, serif";
const SANS = "var(--font-inter), sans-serif";
const INK = "rgb(38, 52, 86)";
const ORANGE = "rgb(232, 93, 36)";
const FILL = ["rgba(38, 52, 86, 0.88)", ORANGE, "rgba(38, 52, 86, 0.2)"];
const TAU = Math.PI * 2;

const smooth = (a: number, b: number, t: number) => {
  const x = Math.min(1, Math.max(0, (t - a) / (b - a)));
  return x * x * (3 - 2 * x);
};
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

function Check() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden className="mt-[3px] shrink-0">
      <path d="M2 6.4 4.8 9 10 3.4" fill="none" stroke={ORANGE} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export default function HeroStory({ view, placeholder }: { view: StoryView; placeholder: string[] }) {
  const sectionRef = useRef<HTMLElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fRef = useRef(0);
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
      setLayout({ W, H, frames, anchors });
      dirtyRef.current = true;
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(box);
    return () => ro.disconnect();
  }, [view]);

  // Draw while the section is on screen.
  useEffect(() => {
    const section = sectionRef.current;
    const canvas = canvasRef.current;
    if (!section || !canvas || !layout) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    let raf = 0;
    let running = false;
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
      const paths = [new Path2D(), new Path2D(), new Path2D()];
      for (let i = 0; i < DOTS; i++) {
        const t = e <= 0 ? 0 : e >= 1 ? 1 : ease(Math.min(1, Math.max(0, (e - delay[i]!) / 0.7)));
        const ph = phase[i]!;
        const x = A.x[i]! + (B.x[i]! - A.x[i]!) * t + drift * 0.7 * Math.sin(time * 0.5 + ph);
        const y = A.y[i]! + (B.y[i]! - A.y[i]!) * t + drift * 0.7 * Math.cos(time * 0.42 + ph * 1.3);
        const r = A.r[i]! + (B.r[i]! - A.r[i]!) * t;
        const p = paths[t < 0.5 ? A.c[i]! : B.c[i]!]!;
        // Under 3 device pixels a square reads as a dot and costs half an arc.
        if (r * dpr < 1.5) p.rect(x - r, y - r, 2 * r, 2 * r);
        else {
          p.moveTo(x + r, y);
          p.arc(x, y, r, 0, TAU);
        }
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, L.W, L.H);
      for (const c of [2, 0, 1]) {
        ctx.fillStyle = FILL[c]!;
        ctx.fill(paths[c]!);
      }
    };

    const loop = (now: number) => {
      if (!running) return;
      if ((!reduced && fRef.current < 0.7) || dirtyRef.current) {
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
      <h1 className="relative z-10 text-[28px] leading-[1.2] md:w-[min(820px,58vw)] md:text-[clamp(28px,2.8vw,40px)]" style={{ fontFamily: SERIF, fontWeight: 400, color: "rgb(29, 27, 27)" }}>
        With Falcon, every investor gets an analyst team.
      </h1>
      <p className="mt-3 max-w-[580px] text-[15px] leading-[24px] md:mt-6 md:text-[17px] md:leading-[28px]" style={{ fontFamily: SERIF, color: "rgb(58, 56, 56)" }}>
        We believe every investor should have an analyst that reads everything and shows its work. Investing is also the hardest test of whether AI can be trusted: every claim can be checked, and the market keeps score.
      </p>
    </>,
    <>
      {label(
        // Keep the form name ("8-K") whole: browsers may break a line at its hyphen.
        <>
          {view.step2Label.slice(0, view.step2Label.lastIndexOf(" ") + 1)}
          <span className="whitespace-nowrap">{view.step2Label.slice(view.step2Label.lastIndexOf(" ") + 1)}</span>
        </>,
      )}
      {body("Falcon reads it the moment it lands.")}
      <blockquote className="sr-only" cite={view.quote.url}>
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
      {label(`Is this unusual? Falcon checks ${view.test.nLabel} similar events.`)}
      {body(`In the past, ${view.test.hitLabel} moved the same way. The range: ${view.test.loLabel} to ${view.test.hiLabel}.`)}
    </>,
    <>
      {label(`Options price a ${view.options.impliedLabel}% move. Falcon's model expects ${view.options.modelLabel}%.`)}
      {body(`Tested on ${view.testedOnLabel} earnings reports.`)}
    </>,
    <>
      {label(`${view.ticker} is ${view.weightLabel}% of your portfolio.`)}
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
        <div className="relative mx-auto flex h-full max-w-[1440px] flex-col px-6 sm:px-8 md:flex-row md:items-center md:gap-10 lg:gap-14 lg:px-10">
          {/* The separator under step 1's chart: the canvas box's bottom edge, across the header's width. */}
          <div
            aria-hidden
            className="pointer-events-none absolute left-6 right-6 top-[60svh] h-px sm:left-8 sm:right-8 md:top-[calc(50%+min(43%,410px))] lg:left-10 lg:right-10"
            style={{ ...show(0), background: "rgba(29, 27, 27, 0.15)" }}
          />
          {/* Text: every step in reading order; the current one shows. */}
          <ol className="order-2 grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] items-start pt-4 md:order-1 md:h-full md:w-[50%] md:flex-none md:items-start md:pt-[18svh]">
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
          <div aria-hidden className="relative order-1 h-[60svh] shrink-0 md:order-2 md:h-[min(86%,820px)] md:flex-1">
            <div ref={boxRef} className="absolute inset-0">
              {/* Step 1 before the canvas draws; its y = 1000 is the canvas's H - 2, just above the separator. */}
              <svg
                viewBox="0 0 1000 1000"
                preserveAspectRatio="none"
                className="absolute inset-x-0 top-0 h-[calc(100%-2px)] w-full overflow-visible"
                style={{ opacity: drawn ? 0 : 1 }}
              >
                {[2, 0, 1].map((c) => (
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
                      Morning note, {view.note.dayLabel}, {view.note.time}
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
