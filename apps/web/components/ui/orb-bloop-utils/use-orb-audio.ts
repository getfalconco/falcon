"use client";

/**
 * Audio levels for the orb from an <audio> element or a URL, through a Web
 * Audio analyser. Never asks for the microphone. Returns a ref that holds
 * the analyser (null in "ambient" or "none" mode, or before playback).
 */

import { useEffect, useRef, type MutableRefObject } from "react";
import type { AudioMode } from "./types";
import { logger } from "./logger";

export type OrbAnalyzer = { update: () => void; allAvg: number; lowAvg: number; midAvg: number; highAvg: number };

function analyzerFor(el: HTMLAudioElement): { analyzer: OrbAnalyzer; close: () => void } {
  const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new Ctx();
  const source = ctx.createMediaElementSource(el);
  const node = ctx.createAnalyser();
  node.fftSize = 256;
  source.connect(node);
  node.connect(ctx.destination);
  const bins = new Uint8Array(node.frequencyBinCount);
  const avg = (from: number, to: number) => {
    let s = 0;
    for (let i = from; i < to; i++) s += bins[i]!;
    return s / Math.max(1, to - from);
  };
  const analyzer: OrbAnalyzer = {
    allAvg: 0,
    lowAvg: 0,
    midAvg: 0,
    highAvg: 0,
    update() {
      node.getByteFrequencyData(bins);
      const n = bins.length;
      analyzer.allAvg = avg(0, n);
      analyzer.lowAvg = avg(0, Math.floor(n * 0.15));
      analyzer.midAvg = avg(Math.floor(n * 0.15), Math.floor(n * 0.5));
      analyzer.highAvg = avg(Math.floor(n * 0.5), n);
    },
  };
  return { analyzer, close: () => void ctx.close().catch(() => undefined) };
}

export function useOrbAudio(mode: AudioMode = "ambient", audioElement?: HTMLAudioElement | null, audioSrc?: string): MutableRefObject<OrbAnalyzer | null> {
  const ref = useRef<OrbAnalyzer | null>(null);
  useEffect(() => {
    if (mode !== "element") return;
    let el = audioElement ?? null;
    let own = false;
    if (!el && audioSrc) {
      el = new Audio();
      el.crossOrigin = "anonymous";
      el.src = audioSrc;
      own = true;
    }
    if (!el) return;
    let close: (() => void) | null = null;
    const start = () => {
      if (close) return;
      try {
        const a = analyzerFor(el!);
        ref.current = a.analyzer;
        close = a.close;
      } catch (err) {
        logger.warn("OrbBloop: audio analyser unavailable", err);
      }
    };
    el.addEventListener("play", start);
    return () => {
      el?.removeEventListener("play", start);
      ref.current = null;
      close?.();
      if (own) el?.pause();
    };
  }, [mode, audioElement, audioSrc]);
  return ref;
}

/** A URL ready for the analyser: same-origin URLs as they are, others marked for CORS. */
export function useCorsAudioSrc(src: string | undefined): string | undefined {
  if (!src) return undefined;
  if (typeof window === "undefined") return src;
  try {
    const u = new URL(src, window.location.href);
    return u.origin === window.location.origin ? u.pathname + u.search : u.toString();
  } catch {
    return src;
  }
}
