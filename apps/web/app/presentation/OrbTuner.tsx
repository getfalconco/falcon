"use client";

import { useEffect, useState } from "react";
import { ORB_COLOR_KEYS, ORB_DEFAULT_COLORS, type OrbColors } from "@/components/ui/orb";

/**
 * The cover orb's colour tuner: only with `?tune=1` in the URL, where the
 * T key shows and hides it. Values persist in localStorage.
 */

const STORAGE_KEY = "falcon-presentation-orb-colors";

const LABELS: Record<keyof OrbColors, string> = {
  warmOuter: "Warm outer",
  warmInner: "Warm inner",
  coolOuter: "Blue outer",
  coolInner: "Blue inner",
  rim: "Rim",
};

const isHex = (v: unknown): v is string => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v);

/** The orb colours plus the tuner's state: `tune` is on only with ?tune=1. */
export function useOrbTuning() {
  const [tune, setTune] = useState(false);
  const [open, setOpen] = useState(true);
  const [colors, setColors] = useState<OrbColors>(ORB_DEFAULT_COLORS);

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("tune") !== "1") return;
    setTune(true);
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as Partial<OrbColors> | null;
      if (saved) {
        setColors((c) => {
          const next = { ...c };
          for (const k of ORB_COLOR_KEYS) if (isHex(saved[k])) next[k] = saved[k] as string;
          return next;
        });
      }
    } catch {
      // A bad saved value falls back to the defaults.
    }
  }, []);

  useEffect(() => {
    if (!tune) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable='true']")) return;
      if (e.key.toLowerCase() === "t" && !e.metaKey && !e.ctrlKey && !e.altKey) setOpen((o) => !o);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tune]);

  const update = (next: OrbColors) => {
    setColors(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Storage off: the change still applies for this visit.
    }
  };

  return { colors, tune, open, update };
}

export default function OrbTuner({ colors, onChange }: { colors: OrbColors; onChange: (c: OrbColors) => void }) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    const snippet = `{\n${ORB_COLOR_KEYS.map((k) => `  ${k}: "${colors[k]}",`).join("\n")}\n}`;
    try {
      await navigator.clipboard.writeText(snippet);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard blocked: nothing to show.
    }
  };

  return (
    <div
      role="dialog"
      aria-label="Orb colours"
      className="fixed bottom-4 right-4 z-50 w-[232px] rounded-xl border border-line/10 bg-surface/95 p-3 text-[12px] text-fore shadow-[0_8px_24px_rgba(0,0,0,0.08)] backdrop-blur"
    >
      <div className="flex items-center justify-between pb-2">
        <span className="font-medium">Orb colours</span>
        <span className="text-faint">T to hide</span>
      </div>
      <div className="space-y-1.5">
        {ORB_COLOR_KEYS.map((k) => (
          <label key={k} className="flex items-center gap-2">
            <input
              type="color"
              value={colors[k]}
              onChange={(e) => onChange({ ...colors, [k]: e.target.value })}
              className="h-6 w-7 shrink-0 cursor-pointer rounded border border-line/10 bg-transparent p-0"
            />
            <span className="flex-1 text-fore-3">{LABELS[k]}</span>
            <span className="font-mono text-[11px] uppercase text-quiet">{colors[k]}</span>
          </label>
        ))}
      </div>
      <div className="mt-3 flex gap-2">
        <button
          type="button"
          onClick={() => onChange(ORB_DEFAULT_COLORS)}
          className="h-7 flex-1 rounded-md border border-line/10 transition-colors hover:bg-line/[0.05]"
        >
          Reset
        </button>
        <button
          type="button"
          onClick={() => void copy()}
          className="h-7 flex-1 rounded-md bg-solid text-solid-ink transition-colors hover:bg-solid-hover"
        >
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
    </div>
  );
}
