"use client";

import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { Info } from "lucide-react";
import type { EarningsMoveCard } from "@/lib/earnings-move";
import { NO_OPTIONS_REASONS, earningsWhen, pct1, type EarningsCardView, type EarningsEstimateCard } from "@/lib/earnings-estimate";

/**
 * The stock page's earnings card, top right, when a confirmed report is within
 * 10 trading days (about two weeks). Statistics only; every number comes from
 * the server's stats code, shown here with one decimal.
 *
 * With options data (GET /api/earnings-move, Falcon v2, lib/earnings-move.ts):
 * "Earnings Monday, after the close", "Falcon expects a move of about X%",
 * "Likely range: A% to B%" (the 50% range; the 80% range in its tooltip),
 * a small band from 0% marking the 80% range (light), the 50% range (darker),
 * Falcon's estimate (dot) and the options-implied move (tick), then
 * "Options imply Y%". The note ends with the options snapshot's time.
 *
 * Without options data for the report (that route answers "no straddle"),
 * GET /api/earnings-estimate: Falcon's estimate alone, the median of the
 * stock's last 8 earnings moves (lib/earnings-estimate.ts), and a line that
 * there is no options comparison.
 */

/** The card for a ticker, null until loaded and when there is none. */
export function useEarningsMove(ticker: string): EarningsCardView | null {
  return useEarningsMoveState(ticker) ?? null;
}

type Answer<T> = { card: T | null; reason?: string | null };

async function getCard<T>(url: string, signal: AbortSignal): Promise<Answer<T>> {
  const r = await fetch(url, { signal });
  return r.ok ? ((await r.json()) as Answer<T>) : { card: null };
}

/** As useEarningsMove, but undefined until the requests have answered (null: no card). */
export function useEarningsMoveState(ticker: string): EarningsCardView | null | undefined {
  const [state, setState] = useState<{ ticker: string; card: EarningsCardView | null } | null>(null);
  useEffect(() => {
    const ctrl = new AbortController();
    const q = `?ticker=${encodeURIComponent(ticker)}`;
    (async () => {
      const full = await getCard<EarningsMoveCard>(`/api/earnings-move${q}`, ctrl.signal);
      if (full.card) return { kind: "falcon-v2" as const, ...full.card };
      // No options data for a near report: Falcon's estimate alone.
      if (!NO_OPTIONS_REASONS.includes(full.reason ?? "")) return null;
      return (await getCard<EarningsEstimateCard>(`/api/earnings-estimate${q}`, ctrl.signal)).card;
    })()
      .then((card) => setState({ ticker, card: card ?? null }))
      .catch(() => {
        if (!ctrl.signal.aborted) setState({ ticker, card: null });
      });
    return () => ctrl.abort();
  }, [ticker]);
  return state?.ticker === ticker ? state.card : undefined;
}

const NOTE = "A statistical estimate of the move's size, not its direction. Not investment advice.";

/** Where a label sits under its mark: centred, or held inside the track at the ends. */
function labelStyle(pct: number): CSSProperties {
  if (pct < 12) return { left: 0 };
  if (pct > 88) return { right: 0 };
  return { left: `${pct}%`, transform: "translateX(-50%)" };
}

function Band({ card }: { card: EarningsMoveCard }) {
  const at = (x: number) => Math.min(100, Math.max(0, (x / card.trackMax) * 100));
  const band = (lo: number, hi: number): CSSProperties => ({ left: `${at(lo)}%`, width: `${Math.max(0, at(hi) - at(lo))}%` });
  const falcon = at(card.expected);
  const market = at(card.traders);
  // Labels too close to sit apart: Falcon's goes to the left of its mark, Options' to the right (or the other way round).
  const close = Math.abs(falcon - market) < 22;
  const falconLeft = falcon <= market;
  const side = (pct: number, left: boolean): CSSProperties => (left ? { right: `${100 - pct}%`, marginRight: -4 } : { left: `${pct}%`, marginLeft: -4 });
  return (
    <div className="pb-1 pt-3" aria-hidden>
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
          Options
        </span>
      </div>
      <div className="mt-0.5 flex justify-between text-fs-11 tabular-nums text-faint">
        <span>0%</span>
        <span>{`${Math.round(card.trackMax * 100)}%`}</span>
      </div>
    </div>
  );
}

/** The likely range with the 80% range in a tooltip on hover or focus. */
function LikelyRange({ card }: { card: EarningsMoveCard }) {
  const tip = `80% range: ${pct1(card.low)} to ${pct1(card.high)}`;
  return (
    <p className="flex items-center gap-1.5 text-fs-13.5 leading-fs-20 text-fore-2">
      <span className="tabular-nums">{`Likely range: ${pct1(card.low50)} to ${pct1(card.high50)}`}</span>
      <span className="group relative inline-flex">
        <button type="button" aria-label={tip} className="inline-flex rounded-full text-faint outline-none transition-colors hover:text-quiet focus-visible:ring-2 focus-visible:ring-line/20">
          <Info size={12} strokeWidth={1.75} aria-hidden />
        </button>
        <span
          role="tooltip"
          className="pointer-events-none absolute right-0 top-full z-10 mt-1.5 hidden w-max max-w-[220px] rounded-md bg-solid px-2 py-1.5 text-fs-11.5 leading-fs-16 text-solid-ink shadow-md group-focus-within:block group-hover:block"
        >
          {`The likely range is the 50% range. ${tip}.`}
        </span>
      </span>
    </p>
  );
}

function Frame({ when, children }: { when: string; children: ReactNode }) {
  return (
    <section
      aria-label="Earnings"
      className="w-full rounded-2xl border border-line/[0.08] bg-raised px-4 pb-3 pt-3.5 shadow-[0_1px_2px_rgba(0,0,0,0.05),0_8px_24px_-6px_rgba(0,0,0,0.10)] sm:w-[300px]"
    >
      <p className="text-fs-13 font-medium leading-fs-20 text-fore">{when}</p>
      {children}
    </section>
  );
}

function Expected({ x }: { x: number }) {
  return (
    <p className="mt-2 text-fs-15 leading-fs-22 text-fore">
      Falcon expects a move of about <span className="text-fs-18 font-semibold tabular-nums tracking-[-0.01em]">{pct1(x)}</span>
    </p>
  );
}

function Note({ extra }: { extra?: string }) {
  return (
    <p className="mt-2.5 flex items-start gap-1.5 border-t border-line/[0.08] pt-2.5 text-fs-10.5 leading-fs-15 text-faint">
      <Info size={11} strokeWidth={1.75} className="mt-[2px] shrink-0" aria-hidden />
      <span>
        {NOTE}
        {extra ? ` ${extra}.` : ""}
      </span>
    </p>
  );
}

export function EarningsCard({ card }: { card: EarningsCardView }) {
  if (card.kind === "estimate") {
    return (
      <Frame when={earningsWhen(card.date, card.time, card.daysAway)}>
        <Expected x={card.expected} />
        <p className="mt-1 text-fs-12.5 leading-fs-18 text-quiet">{`The median of its last ${card.moves.length} earnings moves.`}</p>
        <p className="mt-2 text-fs-13 leading-fs-20 text-quiet">No options data, so no options comparison.</p>
        <Note />
      </Frame>
    );
  }
  return (
    <Frame when={earningsWhen(card.date, card.time, card.daysAway)}>
      <Expected x={card.expected} />
      <div className="mt-1.5">
        <LikelyRange card={card} />
      </div>
      <Band card={card} />
      <p className="mt-1 text-fs-13.5 leading-fs-20 text-fore-2 tabular-nums">{`Options imply ${pct1(card.traders)}`}</p>
      <Note extra={card.text.optionsAsOf} />
    </Frame>
  );
}
