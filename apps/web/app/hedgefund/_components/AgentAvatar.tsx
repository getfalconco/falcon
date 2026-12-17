"use client";

/**
 * An agent's avatar: the original OrbBloop (components/ui/orb-bloop.tsx, the
 * 21st.dev component, drawn with WebGPU) in the agent's own four colors,
 * moving with what the agent is doing: working thinks, sending a message
 * speaks, waiting listens, idle and sleeping rest.
 *
 * Colors are stable per agent. The base hue comes from the agent's place in
 * the roster, spread by the golden angle so the 21 agents never look alike;
 * the rest of the palette (saturation, the accent's direction and distance)
 * is seeded by the agent id.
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
import { hashString, paletteFromHue, type BloopPalette } from "@/components/ui/orb-bloop-fallback/colors";
import { claimLiveSlot, onSlotFree, paintStill, webgpuAvailable } from "./orb-stills";
import { AGENTS } from "../../../../../packages/engine/src/fund/roster.ts";

export type AvatarPalette = BloopPalette;

const GOLDEN_ANGLE = 137.508;

/** The agent's palette: hue by roster place (golden angle), details seeded by id. Pure. */
export function paletteFor(seed: string): AvatarPalette {
  const i = AGENTS.findIndex((a) => a.id === seed);
  const hue = i >= 0 ? (20 + i * GOLDEN_ANGLE) % 360 : hashString(seed) % 360;
  return paletteFromHue(hue, seed);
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
function OrbStill({ palette, state, size, seed, strength }: { palette: BloopPalette; state: BloopState; size: number; seed: string; strength: number }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const key = `${palette.main.join()}|${palette.low.join()}|${palette.mid.join()}|${palette.high.join()}`;
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const px = Math.min(128, Math.round(size * Math.min(2, window.devicePixelRatio || 1)));
    canvas.width = px;
    canvas.height = px;
    // The idle orb grows to full size over its first ~40 s and its opacity pulses every 1.4 s, so each
    // agent is caught past a minute in, at a pulse peak (0.35 + 1.4k s), on its own beat so the shapes differ.
    paintStill({ canvas, palette, state, time: 0.35 + 1.4 * (43 + (hashString(seed) % 20)), strength });
    // palette is captured by key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, state, size, seed, strength]);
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
  const state = stateFor(status, speaking);
  const moving = animate ?? size >= 56;
  const strength = size >= 56 ? 0.5 : 0.3;
  const gpu = useWebgpu();
  const live = useLiveSlot(gpu === "yes" && moving);

  let orb: ReactNode;
  if (gpu === "yes" && live) {
    orb = (
      <OrbBloop
        size={size}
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
    orb = <OrbStill palette={p} state={state} size={size} seed={seed} strength={strength} />;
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
    <span role="img" aria-label={name} className={cn("inline-block", className)} style={{ width: size, height: size }}>
      {orb}
    </span>
  );
}
