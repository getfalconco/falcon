// Original source, unmodified below this header. Bloop Orb by Space UI (MIT License,
// Copyright (c) 2026 Space UI), published on 21st.dev as adrielzimbril/orb-bloop.
// Space UI original (the 21st.dev version below drops its demoMode prop): https://github.com/usespaceui/ui/blob/6489d244d1652470efdc810a79a289ebd966c177/src/registry/components/orb/bloop/index.tsx
// This file, as the 21st.dev registry installs it: https://github.com/Vinstroom/DevSampler/blob/911152984ea620dd401d502b88653e722ae50ee9/data/sources/adrielzimbril/orb-bloop/src/components/ui/orb-bloop.tsx
// @ts-nocheck: the original does not pass this repo's strict null checks (canvas inside the hoisted mount()); the code is kept as published.
/* eslint-disable react-hooks/exhaustive-deps -- kept as published */

"use client";

import React, { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";
import {
  attachGpuGate,
  deferUntilVisible,
} from "@/components/ui/orb-bloop-utils/gpu-runtime";
import { logger } from "@/components/ui/orb-bloop-utils/logger";
import {
  BloopState,
  type OrbBloopProps,
} from "@/components/ui/orb-bloop-utils/types";
import { useOrbAudio } from "@/components/ui/orb-bloop-utils/use-orb-audio";
import { BLOOP_WGSL } from "@/components/ui/orb-bloop-utils/bloop-wgsl";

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
  steadySize = false,
  className = "",
  style,
}: OrbBloopProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioAnalyzerRef = useOrbAudio(audioMode, audioElement, audioSrc);
  const startTime = useRef(Date.now());
  const stateTrackingRef = useRef({ current: state, enteredAt: 0 });
  const audioAverageRef = useRef([0, 0, 0, 0]);
  const cumulativeAudioRef = useRef([0, 0, 0, 0]);
  const lastTimeRef = useRef(Date.now());
  const propsRef = useRef({
    state,
    audioMode,
    bloopColorMain,
    bloopColorLow,
    bloopColorMid,
    bloopColorHigh,
    watercolorStrength,
    watercolorAnimated,
    steadySize,
  });
  propsRef.current = {
    state,
    audioMode,
    bloopColorMain,
    bloopColorLow,
    bloopColorMid,
    bloopColorHigh,
    watercolorStrength,
    watercolorAnimated,
    steadySize,
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let cancelled = false;
    let stop: (() => void) | undefined;
    let disposeGpu: (() => void) | undefined;
    let disposeGate: (() => void) | undefined;
    let disposeDefer: (() => void) | undefined;

    async function mount() {
      const { init, effect, surface, frameLoop } = await import("vgpu");
      if (cancelled || !canvasRef.current) return;
      const gpu = await init();
      if (cancelled) {
        gpu.dispose();
        return;
      }

      const gate = attachGpuGate(canvas);
      disposeGate = gate.dispose;
      if (gate.state.lowPower) {
        canvas.width = 160;
        canvas.height = 160;
      }
      const canvasSurface = surface(gpu, canvasRef.current, {
        format: "bgra8unorm",
        alphaMode: "premultiplied",
        ...(gate.state.lowPower ? { dpr: 1 } : {}),
      });
      const fx = effect(gpu, BLOOP_WGSL, { blend: "premultiplied" });
      let lastDraw = 0;
      const loop = frameLoop(gpu, (frame) => {
        if (gate.state.paused) return;
        const now = Date.now();
        if (gate.frameMs && now - lastDraw < gate.frameMs) return;
        lastDraw = now;
        const time = (now - startTime.current) / 1000;
        let avg = [0, 0, 0, 0];
        let micLevel = 0;
        if (audioAnalyzerRef.current) {
          audioAnalyzerRef.current.update();
          const a = audioAnalyzerRef.current;
          avg = [
            a.allAvg / 255,
            a.lowAvg / 255,
            a.midAvg / 255,
            a.highAvg / 255,
          ];
          micLevel = avg[0];
        } else if (propsRef.current.audioMode === "ambient") {
          micLevel = Math.sin(time * 2.0) * 0.1 + 0.1;
          avg = [micLevel, micLevel * 0.6, micLevel * 0.4, micLevel];
        }
        // Falcon (steadySize): the listen radius is 0.38 + 0.05 * micLevel + 0.03 * (sin(time) * 0.5 + 0.5) in the
        // shader (listenDist); this micLevel cancels the breathing and the level term, so the size holds still. The
        // swirl inside still moves with the averages above.
        if (propsRef.current.steadySize) micLevel = -(Math.sin(time) * 0.5 + 0.5) * 0.6;
        const dt = Math.min(now - lastTimeRef.current, 100) / 1000;
        lastTimeRef.current = now;
        for (let i = 0; i < 4; i++) {
          audioAverageRef.current[i] +=
            (avg[i] - audioAverageRef.current[i]) * 0.55;
          cumulativeAudioRef.current[i] +=
            audioAverageRef.current[i] * (60 * dt) * 0.25;
        }
        const p = propsRef.current;
        const activeState = p.state;
        if (stateTrackingRef.current.current !== activeState) {
          stateTrackingRef.current.current = activeState;
          stateTrackingRef.current.enteredAt = time;
        }
        const enteredAt = stateTrackingRef.current.enteredAt;

        fx.set({
          ubo: {
            time,
            micLevel,
            stateListen: activeState === BloopState.listen ? 1 : 0,
            listenTimestamp: activeState === BloopState.listen ? enteredAt : 0,
            stateThink: activeState === BloopState.think ? 1 : 0,
            thinkTimestamp: activeState === BloopState.think ? enteredAt : 0,
            stateSpeak: activeState === BloopState.speak ? 1 : 0,
            speakTimestamp: activeState === BloopState.speak ? enteredAt : 0,
            avgMag: audioAverageRef.current,
            cumulativeAudio: cumulativeAudioRef.current,
            viewport: [
              canvasRef.current?.width || size,
              canvasRef.current?.height || size,
            ],
            watercolorStrength: gate.state.lowPower ? 0 : p.watercolorStrength,
            watercolorAnimated: 0,
            bloopColorMain: [...p.bloopColorMain, 1],
            bloopColorLow: [...p.bloopColorLow, 1],
            bloopColorMid: [...p.bloopColorMid, 1],
            bloopColorHigh: [...p.bloopColorHigh, 1],
          },
        });
        frame.pass({ target: canvasSurface, clear: [0, 0, 0, 0] }, fx);
      });
      stop = () => loop.stop();
      disposeGpu = () => gpu.dispose();
    }

    disposeDefer = deferUntilVisible(canvas, () => {
      mount().catch((error) =>
        logger.error("OrbBloop WebGPU init failed:", error),
      );
    });
    return () => {
      cancelled = true;
      disposeDefer?.();
      stop?.();
      disposeGate?.();
      disposeGpu?.();
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      width={512}
      height={512}
      className={cn("aspect-square", className)}
      style={{
        width: size !== undefined ? `${size}px` : "100%",
        height: size !== undefined ? `${size}px` : "100%",
        ...style,
      }}
    />
  );
}

export default OrbBloop;
