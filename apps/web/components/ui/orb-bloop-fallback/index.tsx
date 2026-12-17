"use client";

/**
 * Fallback only: the orb for browsers without WebGPU, where the real OrbBloop
 * (components/ui/orb-bloop.tsx) cannot draw. A look-alike in the same four
 * colors and states, drawn by one shared WebGL2 context (Canvas 2D without
 * it). Nothing starts until the orb is near the screen, drawing pauses off
 * screen and in a hidden tab, and `animate={false}` draws one still frame.
 * Written for this repo.
 */

import { useEffect, useRef, type CSSProperties } from "react";
import { cn } from "@/lib/utils";
import { BloopState } from "@/components/ui/orb-bloop-utils/types";
import { bloopRenderer, type BloopTarget } from "./renderer";
import { attachGpuGate, deferUntilVisible } from "./gate";
import { hashString, rgbCss, type Rgb } from "./colors";

export type OrbBloopFallbackProps = {
  state?: BloopState;
  bloopColorMain: Rgb;
  bloopColorLow: Rgb;
  bloopColorMid: Rgb;
  bloopColorHigh: Rgb;
  size: number;
  watercolorStrength?: number;
  /** Animate continuously (default). False draws one still frame. */
  animate?: boolean;
  className?: string;
  style?: CSSProperties;
};

/** A still CSS orb in the same colors, shown until the first frame is drawn. */
export function cssOrb(main: Rgb, low: Rgb, mid: Rgb, high: Rgb): string {
  return [
    `radial-gradient(circle at 34% 30%, rgba(255,255,255,0.35), rgba(255,255,255,0) 32%)`,
    `radial-gradient(circle at 62% 64%, ${rgbCss(high, 0.75)}, ${rgbCss(high, 0)} 38%)`,
    `radial-gradient(circle at 50% 50%, ${rgbCss(main)} 0%, ${rgbCss(mid)} 30%, ${rgbCss(low)} 42%, rgba(0,0,0,0) 43%)`,
  ].join(", ");
}

export function OrbBloopFallback({
  state = BloopState.idle,
  bloopColorMain,
  bloopColorLow,
  bloopColorMid,
  bloopColorHigh,
  size,
  watercolorStrength = 0.5,
  animate = true,
  className = "",
  style,
}: OrbBloopFallbackProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const targetRef = useRef<BloopTarget | null>(null);
  const propsRef = useRef({ state, bloopColorMain, bloopColorLow, bloopColorMid, bloopColorHigh, watercolorStrength, animate });
  propsRef.current = { state, bloopColorMain, bloopColorLow, bloopColorMid, bloopColorHigh, watercolorStrength, animate };
  const seedKey = `${bloopColorMain.join()}|${bloopColorHigh.join()}`;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const seed = (hashString(seedKey) % 1000) / 37;
    const start = performance.now();
    const tracked = { state: propsRef.current.state, since: 0 };
    const avg = [0, 0, 0, 0];
    let last = start;
    let target: BloopTarget | null = null;
    let disposeGate: (() => void) | undefined;

    const mount = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const gate = attachGpuGate(canvas);
      disposeGate = gate.dispose;
      const px = Math.max(32, Math.min(gate.state.lowPower ? 96 : 256, Math.round(size * dpr)));
      canvas.width = px;
      canvas.height = px;
      target = {
        canvas,
        animate: propsRef.current.animate && !gate.state.reducedMotion,
        gate,
        dirty: true,
        lastDraw: 0,
        uniforms: (nowMs) => {
          const p = propsRef.current;
          const time = (nowMs - start) / 1000;
          if (tracked.state !== p.state) {
            tracked.state = p.state;
            tracked.since = time;
          }
          // The same built-in pulse as the original's "ambient" audio mode.
          const level = Math.sin(time * 2.0) * 0.1 + 0.1;
          const next = [level, level * 0.6, level * 0.4, level];
          const dt = Math.min(nowMs - last, 100) / 1000;
          last = nowMs;
          for (let i = 0; i < 4; i++) avg[i]! += (next[i]! - avg[i]!) * Math.min(1, 0.55 * 60 * dt);
          return {
            time,
            seed,
            main: p.bloopColorMain,
            low: p.bloopColorLow,
            mid: p.bloopColorMid,
            high: p.bloopColorHigh,
            state: [p.state === BloopState.listen ? 1 : 0, p.state === BloopState.think ? 1 : 0, p.state === BloopState.speak ? 1 : 0, p.state === BloopState.idle ? 0 : time - tracked.since],
            level,
            avg: [avg[0]!, avg[1]!, avg[2]!, avg[3]!],
            water: gate.state.lowPower ? p.watercolorStrength * 0.5 : p.watercolorStrength,
            waterTime: 0,
          };
        },
      };
      targetRef.current = target;
      bloopRenderer().add(target);
    };

    const disposeDefer = deferUntilVisible(canvas, mount);
    return () => {
      disposeDefer();
      if (target) bloopRenderer().remove(target);
      targetRef.current = null;
      disposeGate?.();
    };
    // The renderer reads the latest props through propsRef; it restarts only for a new size or color seed.
  }, [size, seedKey]);

  // A still orb redraws when its colors or state change; a live one follows them on its next frame.
  useEffect(() => {
    const t = targetRef.current;
    if (!t) return;
    t.animate = animate;
    t.dirty = true;
  }, [state, animate, bloopColorMain, bloopColorLow, bloopColorMid, bloopColorHigh, watercolorStrength]);

  return (
    <canvas
      ref={canvasRef}
      width={size}
      height={size}
      aria-hidden
      className={cn("aspect-square", className)}
      style={{
        width: `${size}px`,
        height: `${size}px`,
        backgroundImage: cssOrb(bloopColorMain, bloopColorLow, bloopColorMid, bloopColorHigh),
        ...style,
      }}
    />
  );
}
