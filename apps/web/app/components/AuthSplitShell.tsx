"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import dynamic from "next/dynamic";
import { animate, motion, useMotionValue, useReducedMotion } from "framer-motion";
import { EASE } from "@meridian/ui";

const ShaderBackground = dynamic(
  () => import("@/components/ui/silk-shader").then((m) => m.ShaderBackground),
  { ssr: false },
);

/**
 * The welcome played once an account is created: the shader panel grows over
 * the form while it turns light, "Hello <Name>" shows alone and blurs away,
 * "Welcome to Falcon" takes its place and blurs away, the panel fades, then
 * `onDone` (the caller shows the onboarding steps).
 */
export type AuthCelebration = {
  firstName: string | null;
  onDone: () => void;
};

type Props = {
  children: React.ReactNode;
  celebration?: AuthCelebration | null;
};

// Tailwind's lg breakpoint: the split layout and its glass start here.
const DESKTOP_QUERY = "(min-width: 1024px)";

function subscribeDesktop(onChange: () => void) {
  const mq = window.matchMedia(DESKTOP_QUERY);
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}

type Phase = "idle" | "expand" | "hello" | "welcome" | "textOut" | "exit" | "done";

/**
 * The pacing of one variant, in ms: when the first line comes in, how long
 * each line stays (its fade in plus the hold), how long "Welcome" waits for
 * "Hello" to blur away before it comes in, then the exit.
 */
type Beats = { start: number; line: number; swap: number; exitAfter: number; doneAfter: number };

// Desktop: the panel grows (1.15s) while tinting, then the lines, then the panel fades.
const FULL_BEATS: Beats = { start: 1250, line: 2050, swap: 350, exitAfter: 600, doneAfter: 950 };
// Below lg there is no panel: the form fades and the lines play alone.
const NO_PANEL_BEATS: Beats = { start: 450, line: 2050, swap: 350, exitAfter: 600, doneAfter: 0 };
// prefers-reduced-motion: opacity only, kept short.
const REDUCED_BEATS: Beats = { start: 300, line: 1300, swap: 250, exitAfter: 350, doneAfter: 0 };

/** When each phase starts, in ms from the celebration's start. Without a name there is no "Hello". */
function buildTimeline(b: Beats, withHello: boolean): [Phase, number][] {
  const steps: [Phase, number][] = [];
  let t = b.start;
  if (withHello) {
    steps.push(["hello", t]);
    t += b.line;
  }
  steps.push(["welcome", t]);
  t += b.line + (withHello ? b.swap : 0);
  steps.push(["textOut", t]);
  t += b.exitAfter;
  steps.push(["exit", t]);
  t += b.doneAfter;
  steps.push(["done", t]);
  return steps;
}

const PHASE_ORDER: Phase[] = ["idle", "expand", "hello", "welcome", "textOut", "exit", "done"];
const reached = (phase: Phase, step: Phase) => PHASE_ORDER.indexOf(phase) >= PHASE_ORDER.indexOf(step);

/** Panel growth: a slow-in, slow-out curve so the slab settles into the gap. */
const EXPAND_MS = 1150;
const EXPAND_EASE = "cubic-bezier(0.76, 0, 0.24, 1)";
/** The gap left on the left edge, the same as the shell's p-4 inset. */
const EXPANDED_LEFT = 16;

/**
 * Full-viewport auth layout: the form on the left, the "Silk" shader on the
 * right as an inset, rounded slab. Below lg there is no glass at all:
 * the form fills the screen and the WebGL canvas is never mounted.
 */
export default function AuthSplitShell({ children, celebration = null }: Props) {
  const reducedMotion = useReducedMotion() ?? false;
  const isDesktop = useSyncExternalStore(
    subscribeDesktop,
    () => window.matchMedia(DESKTOP_QUERY).matches,
    () => false,
  );
  const tint = useMotionValue(0);
  const [phase, setPhase] = useState<Phase>("idle");
  const celebrating = celebration !== null;
  const onDoneRef = useRef(celebration?.onDone);
  onDoneRef.current = celebration?.onDone;
  const firstName = celebration?.firstName?.trim() || null;

  useEffect(() => {
    if (!celebrating) return;
    const beats = reducedMotion ? REDUCED_BEATS : isDesktop ? FULL_BEATS : NO_PANEL_BEATS;
    setPhase("expand");
    const tintAnimation =
      isDesktop && !reducedMotion ? animate(tint, 1, { duration: 1.4, ease: [0.65, 0, 0.35, 1] }) : null;
    const timers = buildTimeline(beats, firstName !== null).map(([next, at]) =>
      window.setTimeout(() => {
        setPhase(next);
        if (next === "done") onDoneRef.current?.();
      }, at),
    );
    return () => {
      timers.forEach((id) => window.clearTimeout(id));
      tintAnimation?.stop();
    };
    // The timeline is fixed once it starts; a resize or motion change mid-way does not restart it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [celebrating]);

  const active = phase !== "idle";
  const formColumnRef = useRef<HTMLDivElement>(null);
  // Nothing behind the welcome stays focusable or clickable (React 18 has no `inert` prop).
  useEffect(() => {
    formColumnRef.current?.toggleAttribute("inert", active);
  }, [active]);

  const animatedPanel = active && !reducedMotion;
  const panelGone = reducedMotion ? active : reached(phase, "exit");
  // Each line mounts when its phase comes and blurs away when the next one does;
  // both sit in the same grid cell, so "Welcome" takes the place of "Hello".
  const lines = [
    firstName ? { key: "hello", text: `Hello ${firstName}`, from: "hello" as Phase, until: "welcome" as Phase, delay: 0 } : null,
    {
      key: "welcome",
      text: "Welcome to Falcon",
      from: "welcome" as Phase,
      until: "textOut" as Phase,
      delay: firstName ? (reducedMotion ? REDUCED_BEATS : FULL_BEATS).swap / 1000 : 0,
    },
  ].filter((line): line is NonNullable<typeof line> => line !== null && reached(phase, line.from));

  return (
    <div className="absolute inset-0 overflow-hidden bg-background font-sans">
      <div className="flex h-full w-full flex-col lg:flex-row">
        <motion.div
          className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto bg-background lg:order-1"
          initial={false}
          animate={active ? { opacity: 0, x: reducedMotion ? 0 : -28 } : { opacity: 1, x: 0 }}
          transition={{ duration: reducedMotion ? 0.25 : 0.55, ease: EASE }}
          ref={formColumnRef}
          aria-hidden={active || undefined}
        >
          {children}
        </motion.div>
        {/* Holds the right half so the form column never reflows; the slab
            itself is positioned over it below and can grow past it. */}
        <div aria-hidden className="hidden shrink-0 lg:order-2 lg:block lg:w-1/2" />
      </div>

      <motion.div
        aria-hidden
        className="absolute bottom-4 right-4 top-4 hidden overflow-hidden rounded-xl bg-[#160b0b] lg:block"
        style={{
          left: animatedPanel ? EXPANDED_LEFT : "50%",
          transition: `left ${EXPAND_MS}ms ${EXPAND_EASE}`,
        }}
        initial={false}
        animate={panelGone ? { opacity: 0, scale: reducedMotion ? 1 : 1.035 } : { opacity: 1, scale: 1 }}
        transition={{ duration: reducedMotion ? 0.25 : 0.9, ease: [0.4, 0, 0.2, 1] }}
      >
        {isDesktop ? (
          <div className="absolute inset-0">
            <ShaderBackground
              className="absolute inset-0 h-full w-full"
              paused={reducedMotion}
              tint={tint}
              pinRight={animatedPanel}
            />
          </div>
        ) : null}
      </motion.div>

      {active ? (
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center px-8 text-center font-baskerville text-[2rem] font-medium leading-[1.25] tracking-[0.01em] text-[#1d1b1b]"
        >
          <div className="grid max-w-full place-items-center">
            {lines.map((line) => {
              const gone = reached(phase, line.until);
              return (
                <motion.span
                  key={line.key}
                  aria-hidden={gone || undefined}
                  className="block max-w-full truncate [grid-area:1/1]"
                  initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 14, filter: "blur(10px)" }}
                  animate={
                    gone
                      ? reducedMotion
                        ? { opacity: 0 }
                        : { opacity: 0, y: -6, filter: "blur(12px)" }
                      : reducedMotion
                        ? { opacity: 1 }
                        : { opacity: 1, y: 0, filter: "blur(0px)" }
                  }
                  transition={
                    gone
                      ? { duration: reducedMotion ? 0.3 : 0.6, ease: [0.4, 0, 1, 1] }
                      : { duration: reducedMotion ? 0.3 : 0.8, ease: EASE, delay: line.delay }
                  }
                >
                  {line.text}
                </motion.span>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}
