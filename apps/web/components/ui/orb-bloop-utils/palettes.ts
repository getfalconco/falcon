import type { Rgb } from "./types";

export type BloopPalette = { main: Rgb; low: Rgb; mid: Rgb; high: Rgb };

export const BLOOP_PALETTES = {
  blue: { main: [0.1, 0.5, 1.0], low: [0.1, 0.2, 0.8], mid: [0.2, 0.4, 0.9], high: [0.5, 0.8, 1.0] },
  ember: { main: [0.95, 0.42, 0.16], low: [0.62, 0.12, 0.08], mid: [0.9, 0.3, 0.12], high: [1.0, 0.78, 0.45] },
  moss: { main: [0.3, 0.66, 0.42], low: [0.08, 0.32, 0.22], mid: [0.22, 0.55, 0.36], high: [0.75, 0.92, 0.6] },
  dusk: { main: [0.55, 0.38, 0.9], low: [0.22, 0.12, 0.5], mid: [0.45, 0.28, 0.8], high: [0.95, 0.65, 0.85] },
} as const satisfies Record<string, BloopPalette>;

export type BloopPaletteName = keyof typeof BLOOP_PALETTES;

/** HSL (hue in degrees, saturation and lightness 0..1) to RGB 0..1. Pure. */
export function hslToRgb(h: number, s: number, l: number): Rgb {
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0), f(8), f(4)];
}

/** FNV-1a: a stable 32-bit hash of a string. Pure. */
export function hashString(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** A small seeded random generator (mulberry32). Pure given the seed. */
export function seededRandom(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A palette built around a base hue: a deep low tone, a mid tone and a light
 * accent from a neighbouring hue, with seeded variation so every seed looks
 * its own. Pure.
 */
export function paletteFromHue(hue: number, seed: string): BloopPalette {
  const r = seededRandom(hashString(seed));
  const sat = 0.62 + r() * 0.25;
  const turn = (r() < 0.5 ? -1 : 1) * (25 + r() * 35);
  const accent = (hue + turn + 360) % 360;
  return {
    main: hslToRgb(hue, sat, 0.55 + r() * 0.08),
    low: hslToRgb((hue - 12 + 360) % 360, Math.min(1, sat + 0.1), 0.26 + r() * 0.08),
    mid: hslToRgb((hue + turn / 3 + 360) % 360, sat, 0.45 + r() * 0.08),
    high: hslToRgb(accent, 0.85, 0.74 + r() * 0.1),
  };
}

/** CSS color from RGB 0..1. Pure. */
export function rgbCss([r, g, b]: Rgb, alpha = 1): string {
  return `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}, ${alpha})`;
}
