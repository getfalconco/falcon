import { useId, type CSSProperties } from "react";

/**
 * Falcon Duo's mark on the Activate popup (TodayHome.tsx DuoCard): two
 * interlocking rings on the Today top cards' tilted plane (TiltedTiles.tsx:
 * laid back 35 degrees and turned 40, perspective 1000), made of the same
 * flat white material with a hairline edge (a raised dark surface in dark),
 * raised off the plane with a thin side and a soft shadow under them (as the
 * processing card's broker card), and faded into the card on every side.
 * The left ring passes over the right one at the top and under it at the
 * bottom, each casting a soft shade where it passes over. Static; pointer
 * events off.
 */

/** Screen-aligned fade on the flat container: the rings melt into the card at every edge. */
const STAGE: CSSProperties = {
  perspective: 1000,
  maskImage: "radial-gradient(ellipse 50% 56% at 50% 50%, #000 58%, transparent 100%)",
  WebkitMaskImage: "radial-gradient(ellipse 50% 56% at 50% 50%, #000 58%, transparent 100%)",
};
/** The tiles' plane, kept in 3D so the rings can stand a little off it. */
const PLANE: CSSProperties = {
  transform: "translate(-50%, -50%) rotateX(35deg) rotateZ(-40deg)",
  transformStyle: "preserve-3d",
};

const W = 220;
const H = 160;
/** Ring centres, radius and band width in the 220 x 160 drawing. */
const A = { x: 80, y: 80 };
const B = { x: 140, y: 80 };
const R = 50;
const BAND = 20;
/** Height of the rings above the plane, and the layers that make their side. */
const LIFT = 12;
const SIDE_LAYERS = [2, 4, 6, 8, 10];

export function DuoRings({ show }: { show: string }) {
  const uid = useId().replace(/:/g, "");
  const face = `duo-face-${uid}`;
  const lower = `duo-lower-${uid}`;
  const soft = `duo-soft-${uid}`;
  // The lower crossing of the two rings, where the right ring passes over the left.
  const dy = Math.sqrt(R * R - ((B.x - A.x) / 2) ** 2);
  const cross = { x: (A.x + B.x) / 2, y: A.y + dy };
  return (
    <div aria-hidden className={`pointer-events-none absolute inset-y-0 right-0 hidden w-[300px] ${show}`} style={STAGE}>
      <div className="absolute left-1/2 top-1/2" style={{ width: W, height: H, ...PLANE }}>
        {/* The shadow on the plane, under and a little behind the rings. */}
        <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="absolute inset-0 overflow-visible text-black/[0.14] blur-[9px] dark:text-black/60" style={{ transform: "translate3d(10px, 12px, 0)" }}>
          <Ring c={A} stroke="currentColor" />
          <Ring c={B} stroke="currentColor" />
        </svg>
        {/* The side: the same rings stacked a few px apart, a warm grey (a deeper grey in dark). */}
        {SIDE_LAYERS.map((z) => (
          <svg key={z} width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="absolute inset-0 overflow-visible text-[#DEDCD5] dark:text-[#1C1C1F]" style={{ transform: `translateZ(${z}px)` }}>
            <Ring c={A} stroke="currentColor" />
            <Ring c={B} stroke="currentColor" />
          </svg>
        ))}
        {/* The face: white with a faint warm fall-off and a hairline edge, the left ring over the right at the top and under it at the bottom. */}
        <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="absolute inset-0 overflow-visible" style={{ transform: `translateZ(${LIFT}px)` }}>
          <defs>
            <linearGradient id={face} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" className="[stop-color:#FFFFFF] dark:[stop-color:#38383C]" />
              <stop offset="60%" className="[stop-color:#FAFAF8] dark:[stop-color:#2C2C30]" />
              <stop offset="100%" className="[stop-color:#EFEEEA] dark:[stop-color:#252528]" />
            </linearGradient>
            <filter id={soft} x="-20%" y="-20%" width="140%" height="140%">
              <feGaussianBlur stdDeviation="2.2" />
            </filter>
            <clipPath id={lower}>
              <rect x={cross.x - BAND * 1.6} y={cross.y - BAND * 1.4} width={BAND * 3.2} height={BAND * 2.8} />
            </clipPath>
          </defs>
          {/* Each ring that passes over casts a soft shade on the one under it, so the crossing reads in depth. */}
          <FaceRing c={B} fill={`url(#${face})`} />
          <Shade c={A} filter={soft} />
          <FaceRing c={A} fill={`url(#${face})`} />
          <g clipPath={`url(#${lower})`}>
            <Shade c={B} filter={soft} />
            <FaceRing c={B} fill={`url(#${face})`} />
          </g>
        </svg>
      </div>
    </div>
  );
}

/** The soft shade a ring casts on the one it passes over. */
function Shade({ c, filter }: { c: { x: number; y: number }; filter: string }) {
  return <circle cx={c.x + 1.5} cy={c.y + 2.5} r={R} fill="none" strokeWidth={BAND + 3} filter={`url(#${filter})`} className="stroke-black/[0.13] dark:stroke-black/50" />;
}

function Ring({ c, stroke }: { c: { x: number; y: number }; stroke: string }) {
  return <circle cx={c.x} cy={c.y} r={R} fill="none" stroke={stroke} strokeWidth={BAND} />;
}

/** One ring's face: the band and its two hairline edges (black 6%, white 8% in dark). */
function FaceRing({ c, fill }: { c: { x: number; y: number }; fill: string }) {
  return (
    <g>
      <circle cx={c.x} cy={c.y} r={R} fill="none" stroke={fill} strokeWidth={BAND} />
      <circle cx={c.x} cy={c.y} r={R + BAND / 2} fill="none" strokeWidth={1} className="stroke-black/[0.1] dark:stroke-white/[0.1]" />
      <circle cx={c.x} cy={c.y} r={R - BAND / 2} fill="none" strokeWidth={1} className="stroke-black/[0.1] dark:stroke-white/[0.1]" />
    </g>
  );
}
