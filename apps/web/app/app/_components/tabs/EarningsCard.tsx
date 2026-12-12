"use client";

import { useEffect, useState, type CSSProperties } from "react";
import { Info } from "lucide-react";
import type { EarningsMoveCard } from "@/lib/earnings-move";

/**
 * The ticker page's earnings card, top right: Falcon's expected move through
 * the next report (Falcon v2, lib/earnings-move.ts), its likely (50%) range
 * and what the options market prices for the report day alone, with a track
 * from 0% marking both over the 80% range (light band) and the 50% range
 * (darker band). Loaded after the page (/api/earnings-move); nothing
 * is drawn unless the report is within 10 trading days and every input is
 * there, the straddle included (the daily job's stored OPRA snapshot). The
 * info line ends with that snapshot's time.
 */

/** The card for a ticker, null until loaded and when there is none. */
export function useEarningsMove(ticker: string): EarningsMoveCard | null {
  return useEarningsMoveState(ticker) ?? null;
}

/** As useEarningsMove, but undefined until the request has answered (null: no card). */
export function useEarningsMoveState(ticker: string): EarningsMoveCard | null | undefined {
  const [state, setState] = useState<{ ticker: string; card: EarningsMoveCard | null } | null>(null);
  useEffect(() => {
    const ctrl = new AbortController();
    fetch(`/api/earnings-move?ticker=${encodeURIComponent(ticker)}`, { signal: ctrl.signal })
      .then((r) => (r.ok ? (r.json() as Promise<{ card: EarningsMoveCard | null }>) : { card: null }))
      .then((j) => setState({ ticker, card: j.card ?? null }))
      .catch(() => {
        if (!ctrl.signal.aborted) setState({ ticker, card: null });
      });
    return () => ctrl.abort();
  }, [ticker]);
  return state?.ticker === ticker ? state.card : undefined;
}

const NOTE = "A statistical estimate of the move's size, not its direction. Not investment advice.";

function Row({ label, value, big = false }: { label: string; value: string; big?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-t border-line/[0.08] py-2.5">
      <span className="text-fs-13 text-quiet">{label}</span>
      <span className={`tabular-nums text-fore ${big ? "text-fs-22 font-semibold leading-fs-28 tracking-[-0.01em]" : "text-fs-13.5 font-medium"}`}>{value}</span>
    </div>
  );
}

/** Where a label sits under its mark: centred, or held inside the track at the ends. */
function labelStyle(pct: number): CSSProperties {
  if (pct < 12) return { left: 0 };
  if (pct > 88) return { right: 0 };
  return { left: `${pct}%`, transform: "translateX(-50%)" };
}

function Track({ card }: { card: EarningsMoveCard }) {
  const at = (x: number) => Math.min(100, Math.max(0, (x / card.trackMax) * 100));
  const band = (lo: number, hi: number): CSSProperties => ({ left: `${at(lo)}%`, width: `${Math.max(0, at(hi) - at(lo))}%` });
  const falcon = at(card.expected);
  const market = at(card.traders);
  // Labels too close to sit apart: Falcon's goes to the left of its mark, Market's to the right (or the other way round).
  const close = Math.abs(falcon - market) < 22;
  const falconLeft = falcon <= market;
  const side = (pct: number, left: boolean): CSSProperties => (left ? { right: `${100 - pct}%`, marginRight: -4 } : { left: `${pct}%`, marginLeft: -4 });
  return (
    <div className="border-t border-line/[0.08] pb-1 pt-4" aria-hidden>
      <div className="relative mx-1.5 h-4">
        <div className="absolute inset-x-0 top-1/2 h-[3px] -translate-y-1/2 rounded-full bg-line/[0.08]" />
        {/* The 80% range, then the 50% range inside it. */}
        <div className="absolute top-1/2 h-2 -translate-y-1/2 rounded-full bg-line/[0.10]" style={band(card.low, card.high)} />
        <div className="absolute top-1/2 h-2 -translate-y-1/2 rounded-full bg-line/[0.22]" style={band(card.low50, card.high50)} />
        <div className="absolute top-1/2 h-4 w-[2px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-quiet" style={{ left: `${market}%` }} />
        <div className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-fore ring-2 ring-raised" style={{ left: `${falcon}%` }} />
      </div>
      <div className="relative mx-1.5 mt-1.5 h-4 text-fs-11 leading-fs-16">
        <span className="absolute whitespace-nowrap font-medium text-fore" style={close ? side(falcon, falconLeft) : labelStyle(falcon)}>
          Falcon
        </span>
        <span className="absolute whitespace-nowrap text-quiet" style={close ? side(market, !falconLeft) : labelStyle(market)}>
          Market
        </span>
      </div>
      <div className="mt-0.5 flex justify-between text-fs-11 tabular-nums text-faint">
        <span>0%</span>
        <span>{card.text.trackMax}</span>
      </div>
    </div>
  );
}

export function EarningsCard({ card }: { card: EarningsMoveCard }) {
  return (
    <section
      aria-label="Earnings"
      className="w-full rounded-2xl border border-line/[0.08] bg-raised px-4 pb-3 pt-3.5 shadow-[0_1px_2px_rgba(0,0,0,0.05),0_8px_24px_-6px_rgba(0,0,0,0.10)] sm:w-[300px]"
    >
      <div className="pb-3">
        <p className="text-fs-12 text-quiet">Earnings</p>
        <p className="mt-0.5 text-fs-14 font-semibold leading-fs-20 text-fore">{card.when}</p>
      </div>
      <Row label="Expected move" value={card.text.expected.startsWith("<") ? card.text.expected : `~${card.text.expected}`} big />
      <Row label="Likely range" value={`${card.text.low} to ${card.text.high}`} />
      <Row label="Market expects" value={card.text.traders} />
      <Track card={card} />
      <p className="mt-2 flex items-start gap-1.5 text-fs-10.5 leading-fs-15 text-faint">
        <Info size={11} strokeWidth={1.75} className="mt-[2px] shrink-0" aria-hidden />
        <span>
          {NOTE}
          {card.text.optionsAsOf ? ` ${card.text.optionsAsOf}.` : ""}
        </span>
      </p>
    </section>
  );
}
