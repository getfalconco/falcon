/**
 * Colors for the avatar orbs: the fallback renderer's helpers and the
 * per-agent palette built from a hue. Written for this repo.
 */

/** A color as red, green, blue in 0..1. */
export type Rgb = [number, number, number];

export type BloopPalette = { main: Rgb; low: Rgb; mid: Rgb; high: Rgb };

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

/** CSS color from RGB 0..1. Pure. */
export function rgbCss([r, g, b]: Rgb, alpha = 1): string {
  return `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}, ${alpha})`;
}

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toGamma = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

/** sRGB 0..1 to OKLCH (lightness 0..1, chroma, hue in degrees). Pure. */
export function rgbToOklch([r, g, b]: Rgb): [number, number, number] {
  const [lr, lg, lb] = [toLinear(r), toLinear(g), toLinear(b)];
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [L, Math.hypot(A, B), ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360];
}

function oklabToLinear(L: number, A: number, B: number): [number, number, number] {
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

/** OKLCH to sRGB 0..1, lowering chroma until the color fits the sRGB gamut. Pure. */
export function oklchToRgb(L: number, C: number, h: number): Rgb {
  const rad = (h * Math.PI) / 180;
  let c = C;
  for (let i = 0; i < 24; i++) {
    const lin = oklabToLinear(L, c * Math.cos(rad), c * Math.sin(rad));
    if (lin.every((v) => v >= -0.0005 && v <= 1.0005) || c < 0.001) {
      return lin.map((v) => Math.min(1, Math.max(0, toGamma(Math.min(1, Math.max(0, v)))))) as Rgb;
    }
    c *= 0.9;
  }
  return [L, L, L];
}

/**
 * Turns every color of a palette by `degrees` of OKLCH hue, keeping each
 * color's perceived lightness, and scales chroma by `chroma`. Pure.
 */
export function rotatePalette(p: BloopPalette, degrees: number, chroma = 1): BloopPalette {
  const turn = (c: Rgb): Rgb => {
    const [L, C, h] = rgbToOklch(c);
    return oklchToRgb(L, C * chroma, (((h + degrees) % 360) + 360) % 360);
  };
  return { main: turn(p.main), low: turn(p.low), mid: turn(p.mid), high: turn(p.high) };
}
