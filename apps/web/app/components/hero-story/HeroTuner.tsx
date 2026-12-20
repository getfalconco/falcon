"use client";

/**
 * Step 1's chart tuner: development only, on the home page with ?tune=1
 * (HeroStory loads it). Every change redraws the chart live; Save rewrites
 * hero-chart-config.ts through the dev-only route app/api/dev/hero-chart.
 */

import { useState } from "react";
import { HERO_CHART_GROUPS, LINE_COLOR_COUNT, type HeroChartConfig, type NumberField } from "./hero-chart-schema";

const decimals = (step: number) => (String(step).split(".")[1] ?? "").length;
const clampTo = (f: NumberField, v: number) => {
  const c = Math.min(f.max, Math.max(f.min, v));
  return f.int ? Math.round(c) : Number(c.toFixed(decimals(f.step)));
};

export default function HeroTuner({ chart, saved, onChange }: { chart: HeroChartConfig; saved: HeroChartConfig; onChange: (c: HeroChartConfig) => void }) {
  const [open, setOpen] = useState(true);
  const [status, setStatus] = useState("");

  const flash = (text: string) => {
    setStatus(text);
    window.setTimeout(() => setStatus((s) => (s === text ? "" : s)), 2000);
  };

  const setNum = (f: NumberField, raw: string) => {
    const v = Number(raw);
    if (raw.trim() === "" || !Number.isFinite(v)) return;
    onChange({ ...chart, [f.key]: clampTo(f, v) });
  };

  const save = async () => {
    setStatus("Saving");
    try {
      const res = await fetch("/api/dev/hero-chart", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(chart) });
      flash(res.ok ? "Saved" : `Not saved (${res.status})`);
    } catch {
      flash("Not saved");
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(chart, null, 2));
      flash("Copied");
    } catch {
      flash("Copy blocked");
    }
  };

  const dirty = JSON.stringify(chart) !== JSON.stringify(saved);
  const btn = "h-7 rounded-md border border-black/10 px-2 transition-colors hover:bg-black/[0.05]";

  return (
    <div
      role="dialog"
      aria-label="Hero chart"
      className="fixed bottom-4 right-4 z-[60] w-[316px] rounded-xl border border-black/10 bg-white/95 text-[12px] text-[#1d1b1b] shadow-[0_8px_24px_rgba(0,0,0,0.08)] backdrop-blur"
      style={{ fontFamily: "var(--font-inter), sans-serif" }}
    >
      <div className="flex items-center justify-between px-3 py-2">
        <span className="font-medium">
          Hero chart{dirty ? <span className="text-[#e85d24]"> (unsaved)</span> : null}
        </span>
        <button type="button" onClick={() => setOpen((o) => !o)} className="text-black/50 hover:text-black">
          {open ? "Hide" : "Show"}
        </button>
      </div>

      {open ? (
        <>
          <div className="max-h-[min(70vh,640px)] overflow-y-auto px-3 pb-2">
            {HERO_CHART_GROUPS.map((g) => (
              <div key={g.title} className="border-t border-black/5 py-2">
                <div className="pb-1 text-[11px] uppercase tracking-wide text-black/40">{g.title}</div>
                {g.fields.map((f) => (
                  <div key={f.key} className="flex items-center gap-2 py-[3px]">
                    <span className="w-[108px] shrink-0 text-black/70">{f.label}</span>
                    <input
                      type="range"
                      aria-label={f.label}
                      min={f.min}
                      max={f.max}
                      step={f.step}
                      value={chart[f.key]}
                      onChange={(e) => setNum(f, e.target.value)}
                      className="h-4 min-w-0 flex-1 accent-[#e85d24]"
                    />
                    <input
                      type="number"
                      aria-label={`${f.label} value`}
                      min={f.min}
                      max={f.max}
                      step={f.step}
                      value={chart[f.key]}
                      onChange={(e) => setNum(f, e.target.value)}
                      className="h-6 w-[64px] shrink-0 rounded border border-black/10 bg-transparent px-1 text-right font-mono text-[11px]"
                    />
                  </div>
                ))}
                {g.title === "Shape" ? (
                  <button type="button" onClick={() => onChange({ ...chart, seed: Math.floor(Math.random() * 1000000) })} className={`${btn} mt-1 w-full`}>
                    Random seed
                  </button>
                ) : null}
              </div>
            ))}

            <div className="border-t border-black/5 py-2">
              <div className="pb-1 text-[11px] uppercase tracking-wide text-black/40">Line colors</div>
              <label className="flex items-center gap-2 py-[3px]">
                <input
                  type="color"
                  value={chart.topColor}
                  onChange={(e) => onChange({ ...chart, topColor: e.target.value })}
                  className="h-6 w-7 shrink-0 cursor-pointer rounded border border-black/10 bg-transparent p-0"
                />
                <span className="flex-1 text-black/70">Top line</span>
                <span className="font-mono text-[11px] uppercase text-black/40">{chart.topColor}</span>
              </label>
              {Array.from({ length: LINE_COLOR_COUNT }, (_, i) => (
                <label key={i} className="flex items-center gap-2 py-[3px]">
                  <input
                    type="color"
                    value={chart.lineColors[i]}
                    onChange={(e) => onChange({ ...chart, lineColors: chart.lineColors.map((c, j) => (j === i ? e.target.value : c)) })}
                    className="h-6 w-7 shrink-0 cursor-pointer rounded border border-black/10 bg-transparent p-0"
                  />
                  <span className="flex-1 text-black/70">Line {i + 1}</span>
                  <span className="font-mono text-[11px] uppercase text-black/40">{chart.lineColors[i]}</span>
                </label>
              ))}
              <p className="pt-1 text-[11px] leading-[15px] text-black/40">Line 1 is the bottom one. With more than 9 layers the colors repeat.</p>
            </div>
          </div>

          <div className="flex items-center gap-2 border-t border-black/5 px-3 py-2">
            <button type="button" onClick={() => onChange(saved)} className={btn} title="Back to the saved values">
              Reset
            </button>
            <button type="button" onClick={() => void copy()} className={btn}>
              Copy JSON
            </button>
            <span className="min-w-0 flex-1 truncate text-right text-black/50">{status}</span>
            <button type="button" onClick={() => void save()} className="h-7 rounded-md bg-[#1d1b1b] px-3 text-white transition-colors hover:bg-black">
              Save
            </button>
          </div>
        </>
      ) : null}
    </div>
  );
}
