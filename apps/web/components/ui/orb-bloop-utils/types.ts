import type { CSSProperties } from "react";

/** What the orb is doing; each state moves differently. */
export const BloopState = {
  idle: "idle",
  listen: "listen",
  think: "think",
  speak: "speak",
} as const;
export type BloopState = (typeof BloopState)[keyof typeof BloopState];

/** A color as red, green, blue in 0..1. */
export type Rgb = [number, number, number];

/**
 * Where the orb's motion comes from: "ambient" is a gentle built-in pulse,
 * "element" follows an <audio> element (or `audioSrc`), "none" holds still
 * apart from the state motion. The microphone is never used.
 */
export type AudioMode = "ambient" | "element" | "none";

export type OrbBloopProps = {
  audioMode?: AudioMode;
  audioElement?: HTMLAudioElement | null;
  audioSrc?: string;
  state?: BloopState;
  bloopColorMain?: Rgb;
  bloopColorLow?: Rgb;
  bloopColorMid?: Rgb;
  bloopColorHigh?: Rgb;
  /** CSS pixels; undefined fills the parent. */
  size?: number;
  /** 0..1: paper grain and pigment pooling at the rim. */
  watercolorStrength?: number;
  /** Lets the watercolor grain drift; off by default. */
  watercolorAnimated?: boolean;
  /** Animate continuously (default). False draws one still frame, for small list avatars. */
  animate?: boolean;
  className?: string;
  style?: CSSProperties;
  /** Accessible name; without it the orb is decorative. */
  label?: string;
};
