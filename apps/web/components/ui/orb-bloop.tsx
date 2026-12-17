"use client";

/**
 * OrbBloop: an animated orb (WebGL2, with a Canvas 2D fallback) whose color
 * bands drift and whose motion follows a state: idle, listen, think, speak.
 *
 * The public props follow the shadcn "orb-bloop" component. The drawing is
 * this repo's own: one shared WebGL2 renderer draws every orb on the page
 * (see orb-bloop-utils/bloop-renderer.ts), nothing starts until the orb is
 * near the screen, drawing pauses off screen and in a hidden tab, small orbs
 * run at a lower frame rate, and `animate={false}` draws one still frame. The
 * microphone is never used: "ambient" is a built-in pulse and "element"
 * follows an <audio> element.
 */

import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";
import { bloopRenderer, type BloopTarget } from "@/components/ui/orb-bloop-utils/bloop-renderer";
import { attachGpuGate, deferUntilVisible } from "@/components/ui/orb-bloop-utils/gpu-runtime";
import { hashString, rgbCss } from "@/components/ui/orb-bloop-utils/palettes";
import { BloopState, type OrbBloopProps, type Rgb } from "@/components/ui/orb-bloop-utils/types";
import { useOrbAudio } from "@/components/ui/orb-bloop-utils/use-orb-audio";

export { BloopState };
export type { OrbBloopProps };

/** A still CSS orb in the same colors, shown until the first frame is drawn (and with no JavaScript). */
function cssOrb(main: Rgb, low: Rgb, mid: Rgb, high: Rgb): string {
  return [
    `radial-gradient(circle at 34% 30%, rgba(255,255,255,0.35), rgba(255,255,255,0) 32%)`,
    `radial-gradient(circle at 62% 64%, ${rgbCss(high, 0.75)}, ${rgbCss(high, 0)} 38%)`,
    `radial-gradient(circle at 50% 50%, ${rgbCss(main)} 0%, ${rgbCss(mid)} 30%, ${rgbCss(low)} 42%, rgba(0,0,0,0) 43%)`,
  ].join(", ");
}

export function OrbBloop({
  audioMode = "ambient",
  audioElement,
  audioSrc,
  state = BloopState.idle,
  bloopColorMain = [0.1, 0.5, 1.0],
  bloopColorLow = [0.1, 0.2, 0.8],
  bloopColorMid = [0.2, 0.4, 0.9],
  bloopColorHigh = [0.5, 0.8, 1.0],
  size = 144,
  watercolorStrength = 0.5,
  watercolorAnimated = false,
  animate = true,
  className = "",
  style,
  label,
}: OrbBloopProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const targetRef = useRef<BloopTarget | null>(null);
  const audioRef = useOrbAudio(audioMode, audioElement, audioSrc);
  const propsRef = useRef({ state, audioMode, bloopColorMain, bloopColorLow, bloopColorMid, bloopColorHigh, watercolorStrength, watercolorAnimated, animate });
  propsRef.current = { state, audioMode, bloopColorMain, bloopColorLow, bloopColorMid, bloopColorHigh, watercolorStrength, watercolorAnimated, animate };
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
      const css = size ?? (canvas.clientWidth || 144);
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const gate = attachGpuGate(canvas);
      disposeGate = gate.dispose;
      const px = Math.max(32, Math.min(gate.state.lowPower ? 96 : 256, Math.round(css * dpr)));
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
          let level = 0;
          let next = [0, 0, 0, 0];
          const a = audioRef.current;
          if (a) {
            a.update();
            next = [a.allAvg / 255, a.lowAvg / 255, a.midAvg / 255, a.highAvg / 255];
            level = next[0]!;
          } else if (p.audioMode === "ambient") {
            level = Math.sin(time * 2.0) * 0.1 + 0.1;
            next = [level, level * 0.6, level * 0.4, level];
          }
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
            waterTime: p.watercolorAnimated ? time : 0,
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
  }, [size, seedKey, audioRef]);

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
      width={size ?? 144}
      height={size ?? 144}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cn("aspect-square", className)}
      style={{
        width: size !== undefined ? `${size}px` : "100%",
        height: size !== undefined ? `${size}px` : "100%",
        backgroundImage: cssOrb(bloopColorMain, bloopColorLow, bloopColorMid, bloopColorHigh),
        ...style,
      }}
    />
  );
}

export default OrbBloop;
