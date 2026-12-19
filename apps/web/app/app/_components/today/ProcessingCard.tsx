"use client";

import { useEffect, useLayoutEffect, useRef, type CSSProperties } from "react";
import type { Broker } from "@/lib/integrations";
import { useCalmMotion } from "../lab/motion";
import { useOfficeRun } from "./office-run";
import { CloseButton, FirstLookBody, MorningLine } from "./FirstLookCard";

/**
 * Today's "Your portfolio is being processed" card (TodayHome.tsx card
 * stack): shown while the member's office reads their portfolio in the
 * background (office-run.tsx). No button and no X while it runs. When the
 * run ends with Falcon's first look it expands in place into "Here's what I
 * found" (FirstLookCard.tsx): the card's height glides to the new content,
 * which fades in (instant under reduced motion). Once the member answers its
 * question it shrinks to one line. Without a first look it leaves by itself
 * (onFinished, the stack's close), as does a closed look. On wide cards the
 * broker of the member's first account sits on its right as a small tilted
 * card in perspective, fading into the surface, with a slow sway (still
 * under reduced motion).
 */
export function ProcessingCard({ surface, onFinished }: { surface: string; onFinished: () => void }) {
  const office = useOfficeRun();
  const calm = useCalmMotion();
  const onFinishedRef = useRef(onFinished);
  onFinishedRef.current = onFinished;
  useEffect(() => {
    if (office.status === "done" && !office.look) onFinishedRef.current();
  }, [office.status, office.look]);
  const { present } = office;
  useEffect(() => present(), [present]);
  const phase = office.status === "done" && office.look ? (office.answered ? "line" : "look") : "processing";

  // The height glide between phases: the last settled height (kept by a resize observer) to the new one.
  const ref = useRef<HTMLElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const settled = useRef<number | null>(null);
  const gliding = useRef(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      if (!gliding.current) settled.current = el.offsetHeight;
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const from = settled.current;
    const to = el.offsetHeight;
    settled.current = to;
    if (calm || from === null || from === to) return;
    gliding.current = true;
    const a = el.animate([{ height: `${from}px` }, { height: `${to}px` }], { duration: GLIDE_MS, easing: GLIDE_EASE });
    const b = body.current?.animate([{ opacity: 0, transform: "translateY(4px)" }, { opacity: 1, transform: "none" }], { duration: GLIDE_MS, delay: 80, easing: GLIDE_EASE, fill: "backwards" });
    a.onfinish = () => {
      gliding.current = false;
      settled.current = el.offsetHeight;
    };
    return () => {
      a.cancel();
      b?.cancel();
      gliding.current = false;
    };
  }, [phase, calm]);

  return (
    <section
      ref={ref}
      aria-labelledby="today-processing-title"
      aria-busy={office.status === "running"}
      className={`${surface} relative overflow-hidden rounded-xl p-5 [container-type:inline-size] ${phase === "processing" ? "flex min-h-[124px] items-center" : phase === "line" ? "flex items-center py-4" : ""}`}
    >
      {phase === "processing" ? (
        <>
          <div aria-hidden className="pointer-events-none absolute inset-y-0 right-6 hidden w-[220px] [@container(min-width:600px)]:block" style={STAGE}>
            <BrokerCard3D broker={office.broker} />
          </div>
          <div className="relative max-w-[500px] pr-8 [@container(min-width:600px)]:pr-0">
            <h2 id="today-processing-title" className="text-fs-16 font-semibold leading-fs-22 text-fore">
              Your portfolio is being processed
            </h2>
            <p className="mt-1.5 text-fs-13.5 leading-fs-20 text-quiet">You&apos;ll be able to see your review once the analysis is finished. This may take up to a few minutes.</p>
          </div>
        </>
      ) : (
        <>
          <CloseButton onClick={office.closeLook} />
          <div ref={body} className="w-full">
            {phase === "look" ? <FirstLookBody look={office.look!} onAnswer={office.answer} /> : <MorningLine morningNote={office.look!.morningNote} />}
          </div>
        </>
      )}
    </section>
  );
}

/** The card's height change between phases. */
const GLIDE_MS = 420;
const GLIDE_EASE = "cubic-bezier(0.23, 1, 0.32, 1)";

/** The stage: perspective for the cards, and a soft fade at its edges so the shadows melt into the surface. */
const STAGE: CSSProperties = {
  perspective: 900,
  maskImage: "radial-gradient(ellipse 54% 62% at 50% 50%, #000 70%, transparent 100%)",
  WebkitMaskImage: "radial-gradient(ellipse 54% 62% at 50% 50%, #000 70%, transparent 100%)",
};

/** The resting pose: turned toward the text and tipped back a little; the float lifts it and eases the turn. */
const POSE = "rotateX(16deg) rotateY(-26deg) rotateZ(3deg)";
const FLOAT = "rotateX(12deg) rotateY(-20deg) rotateZ(2deg) translateY(-4px)";
const W = 136;
const H = 86;

/** The account card's face: white with a faint warm fall-off, a hairline edge and a lit top edge (raised in dark). */
const FACE =
  "rounded-[14px] border border-black/[0.06] bg-[linear-gradient(160deg,#FFFFFF_0%,#FAFAF8_55%,#F1F0EC_100%)] shadow-[inset_0_1px_0_rgba(255,255,255,0.9)] " +
  "dark:border-white/[0.08] dark:bg-[linear-gradient(160deg,#2F2F33_0%,#28282B_60%,#232326_100%)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]";

/**
 * The member's account as a small card in perspective: the broker's icon at its top left, two quiet lines where
 * the figures will go, and a slow light sweeping across while the office works. A second card peeks out behind it.
 * Under reduced motion it holds still and the sweep stops.
 */
function BrokerCard3D({ broker }: { broker: Broker | null }) {
  const calm = useCalmMotion();
  const ref = useRef<HTMLDivElement>(null);
  const sweep = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (calm) return;
    const a = ref.current?.animate([{ transform: POSE }, { transform: FLOAT }], { duration: 5200, iterations: Infinity, direction: "alternate", easing: "ease-in-out" });
    const b = sweep.current?.animate([{ transform: "translateX(-120%)" }, { transform: "translateX(220%)" }], { duration: 2600, iterations: Infinity, easing: "cubic-bezier(0.45, 0, 0.25, 1)", delay: 400 });
    return () => {
      a?.cancel();
      b?.cancel();
    };
  }, [calm]);
  return (
    <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2" style={{ width: W, height: H }}>
      <div ref={ref} className="relative h-full w-full" style={{ transform: POSE, transformStyle: "preserve-3d" }}>
        {/* The shadow on the surface below. */}
        <div className="absolute inset-x-[8%] bottom-[-10%] top-[30%] rounded-[18px] bg-black/[0.16] blur-[14px] dark:bg-black/60" style={{ transform: "translate3d(10px, 12px, -30px)" }} />
        {/* The card behind, peeking out up and to the right. */}
        <div className={`absolute inset-0 ${FACE} opacity-80`} style={{ transform: "translate3d(12px, -10px, -18px)" }} />
        {/* The front card. */}
        <div className={`absolute inset-0 overflow-hidden ${FACE} shadow-[0_1px_2px_rgba(0,0,0,0.05),0_10px_24px_-10px_rgba(0,0,0,0.22)]`}>
          <div className="absolute left-3 top-3">
            <Mark broker={broker} />
          </div>
          <div className="absolute bottom-3.5 left-3 right-3 space-y-1.5">
            <div className="h-[5px] w-[58%] rounded-full bg-black/[0.07] dark:bg-white/[0.1]" />
            <div className="h-[5px] w-[34%] rounded-full bg-black/[0.05] dark:bg-white/[0.07]" />
          </div>
          {/* The light passing over it while the office works. */}
          <div ref={sweep} className="absolute inset-y-0 left-0 w-1/2 -translate-x-[120%] bg-[linear-gradient(100deg,rgba(255,255,255,0)_0%,rgba(255,255,255,0.75)_50%,rgba(255,255,255,0)_100%)] dark:bg-[linear-gradient(100deg,rgba(255,255,255,0)_0%,rgba(255,255,255,0.08)_50%,rgba(255,255,255,0)_100%)]" />
        </div>
      </div>
    </div>
  );
}

/** The broker's icon on a small rounded tile; without a known broker, Falcon's own mark. */
function Mark({ broker }: { broker: Broker | null }) {
  const icon = broker?.icon;
  const tile = "relative flex h-7 w-7 items-center justify-center overflow-hidden rounded-[8px] border border-black/[0.06] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.06)] dark:border-white/[0.08]";
  if (icon?.kind === "app")
    return (
      <span className={tile} style={icon.bg ? { background: icon.bg } : undefined}>
        {/* eslint-disable-next-line @next/next/no-img-element -- a small same-origin icon; next/image adds nothing here. */}
        <img src={icon.src} alt="" width={28} height={28} decoding="async" className={icon.inset ? "h-5 w-5 object-contain" : "h-full w-full object-cover"} style={icon.zoom ? { transform: `scale(${icon.zoom})` } : undefined} />
      </span>
    );
  if (icon?.kind === "letter")
    return (
      <span className={tile}>
        <svg viewBox={icon.viewBox} className="h-4 w-4">
          <image href={icon.src} width={icon.width} height={icon.height} />
        </svg>
      </span>
    );
  return (
    <span className={tile}>
      {/* eslint-disable-next-line @next/next/no-img-element -- Falcon's small mark. */}
      <img src="/brand/falcon-icon-on-light.png" alt="" width={28} height={28} decoding="async" className="h-4 w-4 object-contain" />
    </span>
  );
}
