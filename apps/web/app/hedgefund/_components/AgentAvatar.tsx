/**
 * Placeholder agent avatar: a soft generative orb whose palette is random
 * but stable per agent (seeded by the agent id). One file on purpose, so the
 * real avatar component can replace it: keep the props (seed, name, size,
 * colors) and swap the body.
 */

import { useId } from "react";

export type AvatarPalette = [string, string, string];

/** FNV-1a: a stable 32-bit hash of a string. */
function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function rng(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Three colors from a seed: a base hue, a neighbour and a contrasting accent, kept rich but not neon. */
export function paletteFor(seed: string): AvatarPalette {
  const r = rng(hash(seed));
  const h = Math.floor(r() * 360);
  const near = (h + 25 + Math.floor(r() * 50)) % 360;
  const far = (h + 150 + Math.floor(r() * 80)) % 360;
  return [`hsl(${h} 72% ${48 + Math.floor(r() * 10)}%)`, `hsl(${near} 78% ${60 + Math.floor(r() * 12)}%)`, `hsl(${far} 65% ${36 + Math.floor(r() * 12)}%)`];
}

export default function AgentAvatar({
  seed,
  name,
  size = 48,
  colors,
  className,
}: {
  seed: string;
  name: string;
  size?: number;
  colors?: AvatarPalette;
  className?: string;
}) {
  const uid = useId().replace(/:/g, "");
  const [a, b, c] = colors ?? paletteFor(seed);
  const r = rng(hash(`${seed}/shape`));
  const spots = [0, 1, 2].map(() => ({ x: 20 + r() * 60, y: 20 + r() * 60, s: 38 + r() * 30 }));
  const initials = name
    .split(/\s+/)
    .map((p) => p[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" className={className} role="img" aria-label={name}>
      <defs>
        <clipPath id={`clip-${uid}`}>
          <circle cx="50" cy="50" r="50" />
        </clipPath>
        <filter id={`blur-${uid}`} x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="11" />
        </filter>
        <radialGradient id={`shine-${uid}`} cx="32%" cy="26%" r="70%">
          <stop offset="0%" stopColor="#fff" stopOpacity="0.55" />
          <stop offset="45%" stopColor="#fff" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={`shade-${uid}`} cx="50%" cy="50%" r="50%">
          <stop offset="70%" stopColor="#000" stopOpacity="0" />
          <stop offset="100%" stopColor="#000" stopOpacity="0.28" />
        </radialGradient>
      </defs>
      <g clipPath={`url(#clip-${uid})`}>
        <rect width="100" height="100" fill={c} />
        <g filter={`url(#blur-${uid})`}>
          <circle cx={spots[0]!.x} cy={spots[0]!.y} r={spots[0]!.s} fill={a} />
          <circle cx={spots[1]!.x} cy={spots[1]!.y} r={spots[1]!.s * 0.7} fill={b} />
          <circle cx={spots[2]!.x} cy={spots[2]!.y} r={spots[2]!.s * 0.5} fill={c} opacity="0.85" />
        </g>
        <rect width="100" height="100" fill={`url(#shade-${uid})`} />
        <rect width="100" height="100" fill={`url(#shine-${uid})`} />
      </g>
      {size >= 40 ? (
        <text x="50" y="50" dy="0.35em" textAnchor="middle" fill="#fff" fillOpacity="0.92" style={{ font: "600 26px var(--font-inter), sans-serif", letterSpacing: "0.04em" }}>
          {initials}
        </text>
      ) : null}
    </svg>
  );
}
