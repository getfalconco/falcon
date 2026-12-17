"use client";

/**
 * An agent's avatar: the original OrbBloop (components/ui/orb-bloop.tsx, the
 * 21st.dev component, drawn with WebGPU) in the agent's own four colors,
 * moving with what the agent is doing: working thinks, sending a message
 * speaks, waiting listens, idle and sleeping rest.
 *
 * Colors are stable per agent: one of the original Bloop palettes (picked by
 * the agent id) turned to a hue from the agent's place in the roster, spread
 * by the golden angle so the 21 agents never look alike. Turning keeps each
 * palette's light, airy ramp.
 *
 * The bloop circle covers about 80% of its canvas, so the canvas is drawn a
 * little larger than the avatar box to fill it. Idle agents show the settled
 * listening circle: the original's idle shape starts from nothing and grows
 * for half a minute, which reads as an empty avatar.
 *
 * Avatars passed `animate` (by default those of 56 px and up) run the live
 * OrbBloop, at most eight at once since each opens its own GPU device; the
 * rest show a still frame of the same shader (orb-stills.ts). Without WebGPU
 * the fallback orb (components/ui/orb-bloop-fallback) draws instead, so an
 * avatar is never blank. Before the browser is known, a CSS orb holds the place.
 */

import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { OrbBloop } from "@/components/ui/orb-bloop";
import { BloopState } from "@/components/ui/orb-bloop-utils/types";
import { OrbBloopFallback, cssOrb } from "@/components/ui/orb-bloop-fallback";
import { BLOOP_PALETTES, BloopPaletteName } from "@/components/ui/orb-bloop-utils/palettes";
import { hashString, rgbToOklch, rotatePalette, type BloopPalette } from "@/components/ui/orb-bloop-fallback/colors";
import { claimLiveSlot, onSlotFree, paintStill, webgpuAvailable } from "./orb-stills";
import { AGENTS } from "../../../../../packages/engine/src/fund/roster.ts";

export type AvatarPalette = BloopPalette;

const GOLDEN_ANGLE = 137.508;

/** The original palettes with a clear hue; greyscale, charcoal, white and black are left out. */
const FAMILIES = [
  BloopPaletteName.blue,
  BloopPaletteName.darkBlue,
  BloopPaletteName.green,
  BloopPaletteName.yellow,
  BloopPaletteName.orange,
  BloopPaletteName.amber,
  BloopPaletteName.pink,
  BloopPaletteName.purple,
].map((name) => ({ palette: BLOOP_PALETTES[name], hue: rgbToOklch(BLOOP_PALETTES[name].low)[2] }));

/** Signed distance between two hues, -180..180. Pure. */
const hueDelta = (to: number, from: number) => ((((to - from) % 360) + 540) % 360) - 180;

/**
 * OKLCH hues that stay clean: between orange and yellow (about 62 to 82) and
 * between yellow and green (about 90 to 128) the ramps turn mustard and olive.
 */
const CLEAR_HUES: readonly [number, number][] = [
  [0, 62],
  [82, 90],
  [128, 360],
];

/** Maps 0..1 onto the clear hues, evenly. Pure. */
function clearHue(t: number): number {
  const total = CLEAR_HUES.reduce((sum, [a, b]) => sum + (b - a), 0);
  let left = t * total;
  for (const [a, b] of CLEAR_HUES) {
    if (left <= b - a) return a + left;
    left -= b - a;
  }
  return 0;
}

/**
 * The agent's palette. Pure. The roster place sets a hue (golden angle); the
 * original palette whose deep tone is nearest that hue (ties broken by id) is
 * turned the rest of the way, keeping its lightness ramp, with chroma eased a
 * little so the set reads calm.
 */
export function paletteFor(seed: string): AvatarPalette {
  const i = AGENTS.findIndex((a) => a.id === seed);
  const hue = clearHue(i >= 0 ? ((250 + i * GOLDEN_ANGLE) % 360) / 360 : (hashString(seed) % 1000) / 1000);
  // Yellow turns muddy (mustard, olive) once it leaves its own hue, so it only takes hues right next to it.
  const fits = FAMILIES.filter((f) => f.palette !== BLOOP_PALETTES[BloopPaletteName.yellow] || Math.abs(hueDelta(hue, f.hue)) <= 10);
  const ranked = [...fits].sort((x, y) => Math.abs(hueDelta(hue, x.hue)) - Math.abs(hueDelta(hue, y.hue)));
  const near = ranked.filter((f) => Math.abs(hueDelta(hue, f.hue)) <= Math.abs(hueDelta(hue, ranked[0]!.hue)) + 12);
  const family = near[hashString(seed) % near.length]!;
  return rotatePalette(family.palette, hueDelta(hue, family.hue), 0.85);
}

/** The shape an avatar shows: idle and sleeping agents show the calm listening circle. Pure. */
function shapeFor(state: BloopState): BloopState {
  return state === BloopState.idle ? BloopState.listen : state;
}

/** How much of the canvas the avatar box shows: the round shapes are cropped to fill it, think and speak reach the edges. Pure. */
function viewFor(state: BloopState): number {
  return state === BloopState.listen ? 0.88 : 1;
}

export type AvatarStatus = "working" | "waiting" | "idle" | "sleeping";

/** Agent status to orb state. Pure. */
export function stateFor(status: AvatarStatus | undefined, speaking: boolean | undefined): BloopState {
  if (status === "working") return BloopState.think;
  if (speaking) return BloopState.speak;
  if (status === "waiting") return BloopState.listen;
  return BloopState.idle;
}

/** "unknown" until the browser has been asked, then whether WebGPU can draw. */
function useWebgpu(): "unknown" | "yes" | "no" {
  const [gpu, setGpu] = useState<"unknown" | "yes" | "no">("unknown");
  useEffect(() => {
    let on = true;
    void webgpuAvailable().then((ok) => {
      if (on) setGpu(ok ? "yes" : "no");
    });
    return () => {
      on = false;
    };
  }, []);
  return gpu;
}

/** Holds one of the live-orb slots while `want` is true; false while none is free. */
function useLiveSlot(want: boolean): boolean {
  const [has, setHas] = useState(false);
  useEffect(() => {
    if (!want) return;
    let release: (() => void) | null = null;
    let unsubscribe = () => {};
    const tryClaim = () => {
      if (release) return;
      release = claimLiveSlot();
      if (release) {
        unsubscribe();
        setHas(true);
      }
    };
    unsubscribe = onSlotFree(tryClaim);
    tryClaim();
    return () => {
      unsubscribe();
      release?.();
      setHas(false);
    };
  }, [want]);
  return has;
}

/** One still frame of the real orb, redrawn when the colors, state or size change. */
function OrbStill({ palette, state, size, seed }: { palette: BloopPalette; state: BloopState; size: number; seed: string }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const key = `${palette.main.join()}|${palette.low.join()}|${palette.mid.join()}|${palette.high.join()}`;
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const px = Math.round(size * Math.max(2, window.devicePixelRatio || 1));
    canvas.width = px;
    canvas.height = px;
    // A minute in, every entry animation has settled; each agent is caught at its own moment of the
    // watercolor's drift, so no two stills share a pattern.
    paintStill({ canvas, palette, state, time: 60 + (hashString(seed) % 900) / 10, strength: 0.5, view: viewFor(state) });
    // palette is captured by key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, state, size, seed]);
  return <canvas ref={ref} width={size} height={size} className="block" style={{ width: size, height: size, backgroundImage: cssOrb(palette.main, palette.low, palette.mid, palette.high) }} />;
}

export default function AgentAvatar({
  seed,
  name,
  size = 48,
  colors,
  status,
  speaking,
  animate,
  className,
}: {
  seed: string;
  name: string;
  size?: number;
  colors?: AvatarPalette;
  status?: AvatarStatus;
  speaking?: boolean;
  /** Move continuously; defaults to on for avatars of 56 px and up. */
  animate?: boolean;
  className?: string;
}) {
  const p = colors ?? paletteFor(seed);
  const state = shapeFor(stateFor(status, speaking));
  const moving = animate ?? size >= 56;
  const strength = 0.5;
  const gpu = useWebgpu();
  const live = useLiveSlot(gpu === "yes" && moving);

  let orb: ReactNode;
  if (gpu === "yes" && live) {
    // Drawn larger than the box and centered, so the circle fills it; the overhang is transparent and lets clicks through.
    const drawn = Math.round(size / viewFor(state));
    orb = (
      <OrbBloop
        size={drawn}
        style={{ position: "absolute", left: (size - drawn) / 2, top: (size - drawn) / 2, pointerEvents: "none" }}
        state={state}
        audioMode="ambient"
        bloopColorMain={p.main}
        bloopColorLow={p.low}
        bloopColorMid={p.mid}
        bloopColorHigh={p.high}
        watercolorStrength={strength}
        watercolorAnimated={false}
        className="block"
      />
    );
  } else if (gpu === "yes") {
    orb = <OrbStill palette={p} state={state} size={size} seed={seed} />;
  } else if (gpu === "no") {
    orb = (
      <OrbBloopFallback
        size={size}
        state={state}
        animate={moving}
        bloopColorMain={p.main}
        bloopColorLow={p.low}
        bloopColorMid={p.mid}
        bloopColorHigh={p.high}
        watercolorStrength={strength}
        className="block"
      />
    );
  } else {
    orb = <span className="block" style={{ width: size, height: size, backgroundImage: cssOrb(p.main, p.low, p.mid, p.high) }} />;
  }

  return (
    <span role="img" aria-label={name} className={cn("relative inline-block", className)} style={{ width: size, height: size }}>
      {orb}
    </span>
  );
}
