"use client";

import { useState } from "react";
import type { FundView } from "@/lib/fund/server";
import { MONO, dayLabel, signedPct } from "./format";

type Point = FundView["performance"]["series"][number];

const W = 640;
const H = 260;
const PAD = { l: 44, r: 16, t: 16, b: 28 };

/** Fund and S&P 500 returns since inception, one point per close (white on the shader). */
export default function PerformanceChart({ series }: { series: Point[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const pts = series.length ? series : [];
  if (pts.length < 2) {
    return (
      <div className="flex h-full min-h-[220px] flex-col justify-between text-white">
        <Legend />
        <div className="flex flex-1 items-center justify-center text-center text-[14px] text-white/75">
          <p className="max-w-xs">The line starts at the first close. The fund is valued every trading day at 16:00 New York and compared with SPY over the same span.</p>
        </div>
      </div>
    );
  }
  const vals = pts.flatMap((p) => [p.fund, p.spy]);
  let lo = Math.min(0, ...vals);
  let hi = Math.max(0, ...vals);
  const span = Math.max(hi - lo, 0.004);
  lo -= span * 0.1;
  hi += span * 0.1;
  const x = (i: number) => PAD.l + (i / (pts.length - 1)) * (W - PAD.l - PAD.r);
  const y = (v: number) => PAD.t + (1 - (v - lo) / (hi - lo)) * (H - PAD.t - PAD.b);
  const line = (k: "fund" | "spy") => pts.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p[k]).toFixed(1)}`).join("");
  const ticks = [lo + (hi - lo) * 0.15, (lo + hi) / 2, hi - (hi - lo) * 0.15];
  const h = hover !== null ? pts[hover] : null;
  return (
    <div className="text-white">
      <Legend />
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="mt-2 h-auto w-full"
        role="img"
        aria-label={`Fund ${signedPct(pts[pts.length - 1]!.fund)} against S&P 500 ${signedPct(pts[pts.length - 1]!.spy)} since inception`}
        onMouseLeave={() => setHover(null)}
        onMouseMove={(e) => {
          const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
          const px = ((e.clientX - r.left) / r.width) * W;
          const i = Math.round(((px - PAD.l) / (W - PAD.l - PAD.r)) * (pts.length - 1));
          setHover(Math.max(0, Math.min(pts.length - 1, i)));
        }}
      >
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(t)} y2={y(t)} stroke="rgba(255,255,255,0.12)" />
            <text x={PAD.l - 8} y={y(t)} dy="0.32em" textAnchor="end" fontSize="11" fill="rgba(255,255,255,0.6)" style={{ fontFamily: MONO }}>
              {signedPct(t, 1)}
            </text>
          </g>
        ))}
        <line x1={PAD.l} x2={W - PAD.r} y1={y(0)} y2={y(0)} stroke="rgba(255,255,255,0.35)" strokeDasharray="3 4" />
        <path d={line("spy")} fill="none" stroke="rgba(255,255,255,0.55)" strokeWidth="2" strokeDasharray="5 5" />
        <path d={line("fund")} fill="none" stroke="#ffffff" strokeWidth="2.5" strokeLinejoin="round" />
        <text x={PAD.l} y={H - 6} fontSize="11" fill="rgba(255,255,255,0.6)" style={{ fontFamily: MONO }}>
          {dayLabel(pts[0]!.day)}
        </text>
        <text x={W - PAD.r} y={H - 6} textAnchor="end" fontSize="11" fill="rgba(255,255,255,0.6)" style={{ fontFamily: MONO }}>
          {dayLabel(pts[pts.length - 1]!.day)}
        </text>
        {h && hover !== null ? (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={PAD.t} y2={H - PAD.b} stroke="rgba(255,255,255,0.4)" />
            <circle cx={x(hover)} cy={y(h.fund)} r="4" fill="#fff" />
            <circle cx={x(hover)} cy={y(h.spy)} r="3.5" fill="rgba(255,255,255,0.6)" />
          </g>
        ) : null}
      </svg>
      <p className="mt-1 h-5 text-[12px] text-white/75" style={{ fontFamily: MONO }}>
        {h ? `${dayLabel(h.day)}: fund ${signedPct(h.fund)}, S&P 500 ${signedPct(h.spy)}` : ""}
      </p>
    </div>
  );
}

function Legend() {
  return (
    <div className="flex items-center gap-5 text-[12px] text-white/80" style={{ fontFamily: MONO }}>
      <span className="inline-flex items-center gap-2">
        <span className="h-[2.5px] w-5 bg-white" aria-hidden />
        FALCON FUND
      </span>
      <span className="inline-flex items-center gap-2">
        <span className="h-0 w-5 border-t-2 border-dashed border-white/60" aria-hidden />
        S&amp;P 500 (SPY)
      </span>
    </div>
  );
}
