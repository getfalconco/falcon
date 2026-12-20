"use client";

import type { SectorTile } from "@/lib/markets/types";
import { Card, CardTitle, pct } from "./parts";

/**
 * The 11 S&P 500 sectors by their SPDR funds' change today, largest sector
 * first (Technology spans two tiles). A move of 1% or more is a solid tile,
 * a smaller one a tint, one that rounds to zero grey.
 */
export function SectorHeat({ sectors, loading }: { sectors: SectorTile[] | null; loading: boolean }) {
  return (
    <Card label="Sectors" className="flex-[1_1_320px]">
      <CardTitle right={<span>S&amp;P 500 · today</span>}>Sectors</CardTitle>
      {sectors ? (
        <div className="mt-3 grid grid-cols-3 gap-1.5 text-fs-12 max-[380px]:grid-cols-2">
          {sectors.map((s, i) => (
            <div key={s.symbol} title={`${s.name} (${s.symbol})`} className={`rounded-lg px-2.5 py-3 ${heat(s.changePct)} ${i === 0 ? "col-span-2" : ""}`}>
              <div className="font-semibold leading-tight [overflow-wrap:anywhere]">{s.name}</div>
              <div className="tabular-nums">{pct(s.changePct, 1)}</div>
            </div>
          ))}
        </div>
      ) : (
        <p className="mt-3 text-fs-13 text-quiet">{loading ? "Loading sectors…" : "Sector prices are unavailable right now."}</p>
      )}
    </Card>
  );
}

function heat(v: number | null): string {
  if (v === null) return "bg-line/[0.04] text-quiet";
  // Dark mode's up/down are light tints: dark text there, white in light mode.
  if (v >= 1) return "bg-up text-white dark:text-black/85";
  if (v <= -1) return "bg-down text-white dark:text-black/85";
  if (v >= 0.05) return "bg-up/[0.14] text-up";
  if (v <= -0.05) return "bg-down/[0.12] text-down";
  return "bg-line/[0.05] text-fore-4";
}
