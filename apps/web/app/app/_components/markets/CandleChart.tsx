"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  createChart,
  createSeriesMarkers,
  type IChartApi,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
} from "lightweight-charts";
import { CHART_RANGES, MARKETS, RANGE_QUERY, localDate, sessionStatus, tradedToday, type ChartRange, type MarketId } from "@/lib/markets/exchanges";
import { MARKETS_DEMO } from "@/lib/features";
import { askCandle, askIndexMove, longDate } from "@/lib/markets/ask";
import { useChart, useNow } from "@/lib/markets/feed";
import { demoBuyPoints, newsDots, type NewsDot } from "@/lib/markets/fixture";
import type { Candle, ChartData, IndexQuote } from "@/lib/markets/types";
import { askFalconAI } from "../lab/app-bridge";
import { AskWhy, DemoTag, FOCUS, compact, num, pct, signed, tone } from "./parts";

/**
 * The Markets page's chart: exchange tabs (the member's markets first), the
 * last price and the day's change, then candles with volume under them
 * (TradingView Lightweight Charts). Hover shows a candle's open, high, low and
 * close; a click on any candle offers to ask Falcon AI why it moved. Dots mark
 * the biggest moves in view; with MARKETS_DEMO on they carry Falcon's sample
 * note and triangles mark sample buys. Live every 15 s while the exchange is
 * open (lib/markets/feed.ts); "Closed" with the last close otherwise.
 */

type Props = {
  tabs: MarketId[];
  own: ReadonlySet<MarketId>;
  market: MarketId;
  onMarket: (id: MarketId) => void;
  quote: IndexQuote | null;
  /** The member's tickers on the selected market, for the buy points. */
  heldHere: string[];
  /** No portfolio at all: the buy points show two sample names. */
  samplePortfolio: boolean;
};

export function CandleChart({ tabs, own, market, onMarket, quote, heldHere, samplePortfolio }: Props) {
  const [range, setRange] = useState<ChartRange>("1D");
  const { data, error, loading } = useChart(market, range);
  const now = useNow(30_000);
  const session = sessionStatus(market, now);
  // "Why today?" once the exchange has traded today; before that, its last session (the quote's day).
  const traded = tradedToday(market, now);
  const moveDay = traded || !quote?.time ? localDate(market, now) : localDate(market, quote.time);
  const [hint, setHint] = useState<{ x: number; y: number; flip: boolean } | null>(null);
  const [hover, setHover] = useState<Candle | null>(null);
  const [sel, setSel] = useState<Candle | null>(null);
  useEffect(() => setSel(null), [market, range]);

  const candles = data && data.market === market && data.range === range ? data.candles : null;
  const dots = useMemo(() => (candles ? newsDots(candles) : []), [candles]);
  const buys = useMemo(() => (candles && MARKETS_DEMO ? demoBuyPoints(candles, heldHere, samplePortfolio) : []), [candles, heldHere, samplePortfolio]);
  const last = candles?.[candles.length - 1] ?? null;
  const price = quote?.price ?? last?.close ?? null;

  return (
    <section aria-label="Market chart" className="min-w-0 rounded-xl border border-line/[0.08] bg-surface">
      <div role="tablist" aria-label="Exchanges" className="flex gap-1 overflow-x-auto border-b border-line/[0.08] px-3 pt-2 [scrollbar-width:none]">
        {tabs.map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={id === market}
            onClick={() => onMarket(id)}
            className={`relative inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap px-2.5 text-fs-13 transition-colors ${FOCUS} ${
              id === market ? "font-semibold text-fore after:absolute after:inset-x-2 after:-bottom-px after:h-0.5 after:rounded-full after:bg-fore" : "text-quiet hover:text-fore"
            }`}
          >
            {own.has(id) ? <span aria-label="Your market" title="You invest here" className="h-1.5 w-1.5 rounded-full bg-iris" /> : null}
            {MARKETS[id].label}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-end justify-between gap-3 px-4 pt-3 sm:px-5">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-fs-12 text-quiet">
            <span>{MARKETS[market].label}</span>
            <SessionChip state={session.state} />
          </div>
          <div className="mt-0.5 flex flex-wrap items-baseline gap-x-3 tabular-nums">
            <span className="text-fs-28 font-semibold leading-fs-34 text-fore">{price !== null ? num(price) : "–"}</span>
            {quote ? (
              <span className={`text-fs-15 font-semibold ${tone(quote.changePct)}`}>
                {signed(quote.change)} ({pct(quote.changePct)})
              </span>
            ) : null}
            <span className="text-fs-12 text-quiet">today</span>
            <AskWhy
              variant="chip"
              className="self-center"
              label={traded ? "Ask Falcon: why today?" : "Ask Falcon: why the last session?"}
              onClick={() => askFalconAI(askIndexMove({ market: MARKETS[market].label, changePct: quote?.changePct ?? null, date: longDate(moveDay), today: traded }))}
            />
          </div>
        </div>
        <div role="radiogroup" aria-label="Range" className="flex gap-1">
          {CHART_RANGES.map((r) => (
            <button
              key={r}
              type="button"
              role="radio"
              aria-checked={r === range}
              onClick={() => setRange(r)}
              className={`h-7 min-w-9 rounded-full px-2 text-fs-12 font-medium tabular-nums transition-colors ${FOCUS} ${
                r === range ? "bg-fore text-surface" : "text-quiet hover:bg-line/[0.06] hover:text-fore"
              }`}
            >
              {RANGE_LABEL[r]}
            </button>
          ))}
        </div>
      </div>

      <div className="relative mt-2 h-[340px] px-1 max-sm:h-[280px]">
        <div className="pointer-events-none absolute left-4 top-1 z-[2] flex flex-wrap gap-x-3 text-fs-11 tabular-nums text-quiet sm:left-5">
          {hover ? (
            <>
              <span>O <b className="font-medium text-fore">{num(hover.open)}</b></span>
              <span>H <b className="font-medium text-fore">{num(hover.high)}</b></span>
              <span>L <b className="font-medium text-fore">{num(hover.low)}</b></span>
              <span>C <b className={`font-medium ${hover.close >= hover.open ? "text-up" : "text-down"}`}>{num(hover.close)}</b></span>
              {hover.volume > 0 ? <span>Vol <b className="font-medium text-fore">{compact(hover.volume)}</b></span> : null}
            </>
          ) : null}
        </div>
        <ChartCanvas key={`${market}|${range}`} data={candles ? (data as ChartData) : null} intraday={RANGE_QUERY[range].intraday} dots={dots} buys={buys} onHover={(c, at) => {
            setHover(c);
            setHint(at);
          }} onPick={setSel} />
        {hint && !sel ? (
          // Next to the pointer on a mouse (a touch screen has none; a tap opens the note): the chart answers clicks.
          <span
            aria-hidden
            className="pointer-events-none absolute z-[2] whitespace-nowrap rounded-md border border-line/[0.12] bg-surface px-1.5 py-0.5 text-fs-11 font-medium text-iris shadow-[0_2px_8px_rgba(0,0,0,0.08)] dark:bg-raised [@media(pointer:coarse)]:hidden"
            style={{ left: hint.flip ? hint.x - 8 : hint.x + 16, top: hint.y + 14, transform: hint.flip ? "translateX(-100%)" : undefined }}
          >
            Click to ask why
          </span>
        ) : null}
        {!candles ? (
          <div className="absolute inset-0 flex items-center justify-center text-fs-13 text-quiet">{loading ? "Loading chart…" : error ?? "No chart data."}</div>
        ) : candles.length === 0 ? (
          <div className="absolute inset-0 flex items-center justify-center text-fs-13 text-quiet">No trades in this range yet.</div>
        ) : null}
        {sel ? (
          <CandleNote
            candle={sel}
            dot={dots.find((d) => d.time === sel.time) ?? null}
            intraday={RANGE_QUERY[range].intraday}
            zone={zoneCity(MARKETS[market].timeZone)}
            onAsk={() => askFalconAI(askCandle({ market: MARKETS[market].label, when: candleWhen(sel, RANGE_QUERY[range].intraday), zone: zoneCity(MARKETS[market].timeZone), candle: CANDLE_SIZE[range], open: sel.open, close: sel.close }))}
            onClose={() => setSel(null)}
          />
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line/[0.06] px-4 py-2.5 text-fs-11 text-quiet sm:px-5">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-iris" /> Big moves · click any candle to ask why {MARKETS_DEMO ? <DemoTag title="The dots sit on real candles; Falcon's explanation is sample text for now" /> : null}
        </span>
        {MARKETS_DEMO ? (
          <span className="inline-flex items-center gap-1.5">
            <span className="text-[9px] leading-none text-up">▲</span> Your buys{buys.length ? `: ${[...new Set(buys.map((b) => b.ticker.replace(/\.[A-Z]+$/, "")))].join(", ")}` : " (none on this market)"} <DemoTag title="Brokers do not send purchase dates yet; these points are samples" />
          </span>
        ) : null}
        <span className="ml-auto">
          {data?.stale ? "Showing the last saved prices · " : ""}
          {data?.note}
        </span>
      </div>
    </section>
  );
}

const RANGE_LABEL: Record<ChartRange, string> = { "1D": "1D", "5D": "5D", "1M": "1M", "6M": "6M", "1Y": "1Y", "5Y": "5Y" };

function SessionChip({ state }: { state: "open" | "pre" | "closed" }) {
  if (state === "open")
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-up/[0.1] px-2 py-0.5 text-fs-11 font-medium text-up">
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-up" /> Live
      </span>
    );
  return <span className="rounded-full bg-line/[0.06] px-2 py-0.5 text-fs-11 font-medium text-quiet">{state === "pre" ? "Pre-market · last close" : "Closed · last close"}</span>;
}

const CANDLE_SIZE: Record<ChartRange, string> = { "1D": "5-minute", "5D": "15-minute", "1M": "1-hour", "6M": "daily", "1Y": "daily", "5Y": "weekly" };

/** A candle's time on the exchange's own clock (candles are shifted to it): "Dec 18, 2026 10:20" or "Dec 18, 2026". */
function candleWhen(c: Candle, intraday: boolean): string {
  return new Date(c.time * 1000).toLocaleString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric", ...(intraday ? { hour: "2-digit", minute: "2-digit", hour12: false } : {}) });
}

/** "America/New_York" -> "New York". */
function zoneCity(tz: string): string {
  return (tz.split("/").pop() ?? tz).replace(/_/g, " ");
}

/** The clicked candle: its move, Falcon's sample note on a big-move dot (demo only), and "Why did this move happen?". */
function CandleNote({ candle, dot, intraday, zone, onAsk, onClose }: { candle: Candle; dot: NewsDot | null; intraday: boolean; zone: string; onAsk: () => void; onClose: () => void }) {
  const move = candle.open ? ((candle.close - candle.open) / candle.open) * 100 : 0;
  return (
    <div role="dialog" aria-label="This candle" className="absolute right-3 top-2 z-[3] w-[280px] max-w-[calc(100%-24px)] rounded-xl border border-line/[0.1] bg-surface p-3 shadow-[0_4px_16px_rgba(0,0,0,0.08)] dark:bg-raised">
      <div className="flex items-center justify-between gap-2">
        <span className="text-fs-12 font-semibold tabular-nums text-fore">{candleWhen(candle, intraday)}{intraday ? ` · ${zone} time` : ""}</span>
        <button type="button" aria-label="Close" onClick={onClose} className={`-mr-1 inline-flex h-6 w-6 items-center justify-center rounded-full text-quiet hover:bg-line/[0.06] hover:text-fore ${FOCUS}`}>
          <X size={14} />
        </button>
      </div>
      <p className={`mt-0.5 text-fs-12 font-medium tabular-nums ${tone(move)}`}>
        {pct(move)} · {num(candle.open)} → {num(candle.close)}
      </p>
      {MARKETS_DEMO && dot ? (
        <div className="mt-2 border-t border-line/[0.06] pt-2">
          <span className="flex items-center gap-2 text-fs-11 font-semibold text-quiet">
            Why this move <DemoTag />
          </span>
          <p className="mt-1 text-fs-13 leading-fs-20 text-fore-4">{dot.why}</p>
        </div>
      ) : null}
      <AskWhy className="-ml-1.5 mt-1.5" label="Why did this move happen?" onClick={onAsk} />
    </div>
  );
}

/* ------------------------------------------------------------------ the canvas */

const rgb = (name: string, alpha = 1) => {
  const v = getComputedStyle(document.documentElement).getPropertyValue(`--f-${name}`).trim().split(/\s+/).join(", ");
  return v ? `rgba(${v}, ${alpha})` : `rgba(0, 0, 0, ${alpha})`;
};

function palette() {
  return { up: rgb("up"), down: rgb("down"), upSoft: rgb("up", 0.35), downSoft: rgb("down", 0.35), text: rgb("quiet"), grid: rgb("line", 0.05), iris: rgb("iris") };
}

type CanvasProps = {
  data: ChartData | null;
  intraday: boolean;
  dots: NewsDot[];
  buys: { time: number; ticker: string }[];
  /** The candle under the pointer and where the pointer is (in the chart box), null off the candles. */
  onHover: (c: Candle | null, at: { x: number; y: number; flip: boolean } | null) => void;
  onPick: (c: Candle | null) => void;
};

/** One chart per exchange and range (keyed by the parent): the first answer draws it whole, later ones only add or replace the last candles. */
function ChartCanvas({ data, intraday, dots, buys, onHover, onPick }: CanvasProps) {
  const el = useRef<HTMLDivElement>(null);
  const api = useRef<{ chart: IChartApi; candles: ISeriesApi<"Candlestick">; volume: ISeriesApi<"Histogram">; markers: ISeriesMarkersPluginApi<Time> } | null>(null);
  const drawn = useRef<number | null>(null);
  const byTime = useRef(new Map<number, Candle>());
  const cb = useRef({ onHover, onPick });
  cb.current = { onHover, onPick };

  useEffect(() => {
    const host = el.current;
    if (!host) return;
    const p = palette();
    const chart = createChart(host, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: p.text, fontSize: 11, fontFamily: "inherit", attributionLogo: true },
      grid: { vertLines: { visible: false }, horzLines: { color: p.grid } },
      rightPriceScale: { borderVisible: false },
      timeScale: { borderVisible: false, timeVisible: intraday, secondsVisible: false, rightOffset: 2 },
      crosshair: { mode: CrosshairMode.Normal },
      // The page is English; without this the crosshair's date follows the browser's language.
      localization: { locale: "en-US" },
      // The wheel scrolls the page, not the chart (it sits in a long page); dragging pans and pinching zooms.
      handleScroll: { vertTouchDrag: false, mouseWheel: false },
      handleScale: { mouseWheel: false },
    });
    const candles = chart.addSeries(CandlestickSeries, { upColor: p.up, downColor: p.down, wickUpColor: p.up, wickDownColor: p.down, borderVisible: false, priceLineVisible: true });
    candles.priceScale().applyOptions({ scaleMargins: { top: 0.1, bottom: 0.26 } });
    const volume = chart.addSeries(HistogramSeries, { priceFormat: { type: "volume" }, priceScaleId: "", lastValueVisible: false, priceLineVisible: false });
    volume.priceScale().applyOptions({ scaleMargins: { top: 0.8, bottom: 0 } });
    const markers = createSeriesMarkers(candles, []);
    api.current = { chart, candles, volume, markers };

    chart.subscribeCrosshairMove((param) => {
      const t = typeof param.time === "number" ? param.time : null;
      const c = t !== null && param.point ? byTime.current.get(t) ?? null : null;
      // The box sits 4px in (px-1); near the right edge the hint goes to the left of the pointer.
      cb.current.onHover(c, c && param.point ? { x: param.point.x + 4, y: param.point.y, flip: param.point.x > host.clientWidth - 140 } : null);
    });
    chart.subscribeClick((param) => {
      const t = typeof param.time === "number" ? param.time : null;
      cb.current.onPick(t !== null ? byTime.current.get(t) ?? null : null);
    });

    // Dark/light switch: html's class changes; recolour from the tokens.
    const mo = new MutationObserver(() => {
      const q = palette();
      chart.applyOptions({ layout: { textColor: q.text }, grid: { horzLines: { color: q.grid } } });
      candles.applyOptions({ upColor: q.up, downColor: q.down, wickUpColor: q.up, wickDownColor: q.down });
    });
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });

    // A wider or narrower pane (sidebar, split view, rotation) spreads the candles over the new width again.
    let width = host.clientWidth;
    const ro = new ResizeObserver(() => {
      if (Math.abs(host.clientWidth - width) < 2) return;
      width = host.clientWidth;
      requestAnimationFrame(() => chart.timeScale().fitContent());
    });
    ro.observe(host);

    return () => {
      ro.disconnect();
      mo.disconnect();
      chart.remove();
      api.current = null;
      drawn.current = null;
    };
  }, [intraday]);

  // Candles: whole on the first answer, then only what is new (the live candle and any that follow it).
  useEffect(() => {
    const a = api.current;
    if (!a || !data) return;
    const p = palette();
    const bar = (c: Candle) => ({ time: c.time as UTCTimestamp, open: c.open, high: c.high, low: c.low, close: c.close });
    const vol = (c: Candle) => ({ time: c.time as UTCTimestamp, value: c.volume, color: c.close >= c.open ? p.upSoft : p.downSoft });
    for (const c of data.candles) byTime.current.set(c.time, c);
    const lastDrawn = drawn.current;
    if (lastDrawn === null) {
      a.candles.setData(data.candles.map(bar));
      a.volume.setData(data.candles.map(vol));
      a.chart.timeScale().fitContent();
    } else {
      for (const c of data.candles) {
        if (c.time < lastDrawn) continue;
        a.candles.update(bar(c));
        a.volume.update(vol(c));
      }
    }
    drawn.current = data.candles.length ? data.candles[data.candles.length - 1]!.time : lastDrawn;
  }, [data]);

  // News dots above their candles, buy points below.
  useEffect(() => {
    const a = api.current;
    if (!a) return;
    const p = palette();
    const marks: SeriesMarker<Time>[] = [
      ...dots.map((d) => ({ time: d.time as UTCTimestamp, position: "aboveBar" as const, shape: "circle" as const, color: p.iris, size: 1, id: `dot:${d.time}` })),
      // No text on the arrows (close buys overlap); the legend under the chart names them.
      ...buys.map((b) => ({ time: b.time as UTCTimestamp, position: "belowBar" as const, shape: "arrowUp" as const, color: p.up, size: 1, id: `buy:${b.ticker}` })),
    ].sort((x, y) => (x.time as number) - (y.time as number));
    a.markers.setMarkers(marks);
  }, [dots, buys]);

  return <div ref={el} className="h-full w-full" />;
}
