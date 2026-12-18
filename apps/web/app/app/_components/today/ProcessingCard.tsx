"use client";

import { useEffect, useRef, type CSSProperties } from "react";
import { Wallet } from "lucide-react";
import type { Broker } from "@/lib/integrations";
import { useCalmMotion } from "../lab/motion";
import { useOfficeRun } from "./office-run";

/**
 * Today's "Your portfolio is being processed" card (TodayHome.tsx card
 * stack): shown while the member's office reads their portfolio in the
 * background (office-run.tsx). No button and no X: it leaves by itself when
 * the run ends (onFinished, the stack's close). On wide cards the broker of
 * the member's first account sits on its right as a small tilted card in
 * perspective, fading into the surface, with a slow sway (still under
 * reduced motion).
 */
export function ProcessingCard({ surface, onFinished }: { surface: string; onFinished: () => void }) {
  const office = useOfficeRun();
  const onFinishedRef = useRef(onFinished);
  onFinishedRef.current = onFinished;
  useEffect(() => {
    if (office.status === "done") onFinishedRef.current();
  }, [office.status]);
  return (
    <section aria-labelledby="today-processing-title" aria-busy={office.status === "running"} className={`${surface} relative flex min-h-[124px] items-center overflow-hidden rounded-xl p-5 [container-type:inline-size]`}>
      <div aria-hidden className="pointer-events-none absolute inset-y-0 right-6 hidden w-[220px] [@container(min-width:600px)]:block" style={STAGE}>
        <BrokerCard3D broker={office.broker} />
      </div>
      <div className="relative max-w-[500px] pr-8 [@container(min-width:600px)]:pr-0">
        <h2 id="today-processing-title" className="text-fs-16 font-semibold leading-fs-22 text-fore">
          Your portfolio is being processed
        </h2>
        <p className="mt-1.5 text-fs-13.5 leading-fs-20 text-quiet">You&apos;ll be able to see your review once the analysis is finished.</p>
      </div>
    </section>
  );
}

/** The stage: perspective for the card, and a soft fade on every side so the card and its shadow melt into the surface. */
const STAGE: CSSProperties = {
  perspective: 600,
  maskImage: "radial-gradient(ellipse 50% 56% at 50% 50%, #000 62%, transparent 100%)",
  WebkitMaskImage: "radial-gradient(ellipse 50% 56% at 50% 50%, #000 62%, transparent 100%)",
};

/** The resting tilt: laid back on the card and turned, like the connect card's icon plane; the sway lifts and turns it a little. */
const TILT = "rotateX(42deg) rotateZ(-30deg)";
const SWAY = "rotateX(36deg) rotateZ(-24deg) translateZ(6px)";
const SIZE = 74;
/** Layers behind the face that make its thickness. */
const DEPTH = [1, 2, 3, 4, 5];

/** The broker's app icon as a tilted card with depth: an edge behind it, a sheen across it and a shadow under it. */
function BrokerCard3D({ broker }: { broker: Broker | null }) {
  const calm = useCalmMotion();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || calm) return;
    const a = el.animate([{ transform: TILT }, { transform: SWAY }], { duration: 6400, iterations: Infinity, direction: "alternate", easing: "ease-in-out" });
    return () => a.cancel();
  }, [calm]);
  const icon = broker?.icon;
  const face = icon?.kind === "app" && icon.bg ? icon.bg : "#FFFFFF";
  return (
    <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2" style={{ width: SIZE, height: SIZE, transformStyle: "preserve-3d" }}>
      <div ref={ref} className="relative h-full w-full" style={{ transform: TILT, transformStyle: "preserve-3d" }}>
        {/* The shadow it casts, on the plane below it. */}
        <div className="absolute inset-[6%] rounded-[22%] bg-black/35 blur-[10px] dark:bg-black/70" style={{ transform: "translate3d(8px, 10px, -14px)" }} />
        {/* Its thickness: the face itself, darkened, a pixel apart. */}
        {DEPTH.map((z) => (
          <div key={z} className="absolute inset-0 overflow-hidden rounded-[22%]" style={{ transform: `translateZ(${-z}px)`, background: face, filter: "brightness(0.62)" }}>
            {icon?.kind === "app" && !icon.inset ? (
              // eslint-disable-next-line @next/next/no-img-element -- the same small icon as the face.
              <img src={icon.src} alt="" width={SIZE} height={SIZE} decoding="async" className="h-full w-full object-cover" style={icon.zoom ? { transform: `scale(${icon.zoom})` } : undefined} />
            ) : null}
          </div>
        ))}
        <div className="absolute inset-0 overflow-hidden rounded-[22%] border border-black/[0.06] dark:border-white/[0.08]" style={{ background: face }}>
          {icon?.kind === "app" ? (
            // eslint-disable-next-line @next/next/no-img-element -- a small same-origin icon; next/image adds nothing here.
            <img
              src={icon.src}
              alt=""
              width={SIZE}
              height={SIZE}
              decoding="async"
              className={icon.inset ? "absolute inset-[18%] h-[64%] w-[64%] object-contain" : "h-full w-full object-cover"}
              style={icon.zoom ? { transform: `scale(${icon.zoom})` } : undefined}
            />
          ) : icon?.kind === "letter" ? (
            <svg viewBox={icon.viewBox} className="absolute inset-[22%] h-[56%] w-[56%]">
              <image href={icon.src} width={icon.width} height={icon.height} />
            </svg>
          ) : (
            <span className="flex h-full w-full items-center justify-center bg-[#F4F4F2] text-fore-3 dark:bg-surface-3">
              <Wallet width={30} height={30} strokeWidth={1.5} />
            </span>
          )}
          {/* A sheen from the top left, as light on a glossy card. */}
          <div className="absolute inset-0 bg-[linear-gradient(135deg,rgba(255,255,255,0.5)_0%,rgba(255,255,255,0.12)_32%,rgba(255,255,255,0)_55%)]" />
        </div>
      </div>
    </div>
  );
}
