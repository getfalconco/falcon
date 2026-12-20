"use client";

import { MARKETS, WORLD_STRIP, sessionStatus, type MarketId } from "@/lib/markets/exchanges";
import type { IndexQuote } from "@/lib/markets/types";
import { FOCUS, num, pct, tone } from "./parts";

/** The world's most followed indices at the foot of the page; a card moves the chart above to that exchange. */
export function WorldStrip({ quotes, selected, onPick, nowMs }: { quotes: Partial<Record<MarketId, IndexQuote | null>>; selected: MarketId; onPick: (id: MarketId) => void; nowMs: number }) {
  return (
    <section aria-label="World markets">
      <h2 className="mb-2 text-fs-15 font-semibold text-fore">World markets</h2>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(124px,1fr))] gap-2">
        {WORLD_STRIP.map((id) => {
          const q = quotes[id] ?? null;
          const open = sessionStatus(id, nowMs).state === "open";
          return (
            <button
              key={id}
              type="button"
              onClick={() => onPick(id)}
              aria-pressed={id === selected}
              className={`rounded-[10px] border px-3 py-2.5 text-left transition-colors ${FOCUS} ${
                id === selected ? "border-fore/40 bg-line/[0.03]" : "border-line/[0.08] hover:border-line/[0.18]"
              }`}
            >
              <div className="flex items-center justify-between gap-1 text-fs-12 text-quiet">
                <span className="truncate">{MARKETS[id].label}</span>
                <span title={open ? "Open now" : "Closed"} className={`h-1.5 w-1.5 shrink-0 rounded-full ${open ? "bg-up" : "bg-line/[0.18]"}`} />
              </div>
              <div className="mt-0.5 text-fs-15 font-semibold tabular-nums text-fore">{q ? num(q.price) : "–"}</div>
              <div className={`text-fs-12 font-semibold tabular-nums ${tone(q?.changePct ?? null)}`}>{pct(q?.changePct ?? null)}</div>
            </button>
          );
        })}
      </div>
    </section>
  );
}
