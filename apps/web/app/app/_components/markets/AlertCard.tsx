"use client";

import { useState } from "react";
import { X } from "lucide-react";
import { askAlert, longDate } from "@/lib/markets/ask";
import type { MarketAlert } from "@/lib/markets/alerts";
import { askFalconAI } from "../lab/app-bridge";
import { AskWhy, FOCUS } from "./parts";

const KEY = "falcon.markets.alerts.closed";

/** Alert ids the member closed, kept in this browser (each id carries its day). */
export function useClosedAlerts(): [ReadonlySet<string>, (id: string) => void] {
  const [closed, setClosed] = useState<Set<string>>(() => {
    if (typeof window === "undefined") return new Set();
    try {
      return new Set(JSON.parse(localStorage.getItem(KEY) ?? "[]") as string[]);
    } catch {
      return new Set();
    }
  });
  const close = (id: string) =>
    setClosed((prev) => {
      const next = new Set(prev).add(id);
      try {
        // The last 30 are plenty: old days never come back.
        localStorage.setItem(KEY, JSON.stringify([...next].slice(-30)));
      } catch {
        /* private mode: closed for this visit only */
      }
      return next;
    });
  return [closed, close];
}

/** The one card at the top of the page on a day that matters (lib/markets/alerts.ts); closed, it stays away for the day. */
export function AlertCard({ alert, onClose }: { alert: MarketAlert; onClose: () => void }) {
  const tone = alert.kind === "holding-move" || alert.kind === "index-move" ? "border-caution/30 bg-caution/[0.06]" : "border-iris/25 bg-iris/[0.05]";
  return (
    <section role="status" aria-label="Today for you" className={`relative flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-xl border px-4 py-3 pr-11 sm:px-5 ${tone}`}>
      <div className="min-w-0 flex-1">
        <p className="text-fs-15 font-semibold text-fore">{alert.title}</p>
        <p className="mt-0.5 text-fs-13 text-quiet">{alert.detail}</p>
      </div>
      <AskWhy
        label="Ask for details"
        className="h-8 border border-iris/25 bg-surface px-2.5 dark:bg-raised"
        onClick={() => askFalconAI(askAlert({ what: alert.context.what, market: alert.context.market, date: longDate(alert.context.date) }))}
      />
      <button type="button" aria-label="Close for today" title="Close for today" onClick={onClose} className={`absolute right-2.5 top-2.5 inline-flex h-7 w-7 items-center justify-center rounded-full text-quiet hover:bg-line/[0.06] hover:text-fore ${FOCUS}`}>
        <X size={15} />
      </button>
    </section>
  );
}
