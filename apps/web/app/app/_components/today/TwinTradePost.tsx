"use client";

import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { ArrowDownRight, ArrowUpRight, MoreHorizontal } from "lucide-react";
import { fullTime, relativeTime } from "@/lib/today/feed";
import { paragraphsOf, PAPER_LABEL, type FeedItemView, type FeedPayload, type TwinTradeView } from "@/lib/today/feed-items";
import { authHeaders } from "@/lib/workspace/api-auth";
import { compactNumber, HIDDEN, money, priceText, qtyText } from "@/lib/workspace/positions-view";
import { FalconBadge } from "../lab/FalconMark";
import { ICON_STROKE } from "../Sidebar";
import { PositionLogo } from "../tabs/PositionLogo";
import { useHiddenValues } from "./TodayPositions";

/**
 * A Falcon Duo trade in the Today feed (feed_items kind twin_trade with
 * data.trade; the engine's Twin round writes one post per trade). Top to
 * bottom: Falcon's header with Falcon Duo's return when it was posted, the
 * title and text from the round (figures from code, never the model), then a
 * card for the trade: the ticker, its price now and the move since the
 * trade, a Bought or Sold badge, the price line (grey before the trade, green
 * or red after, a dotted line at the fill price, a mark at the trade), and
 * the fill with Falcon Duo's gain or loss on it since. "On paper, not
 * advice" stays under it. The price line is Falcon's daily closes
 * (/api/stock/[symbol]/chart); the price now a quote
 * (/api/portfolio/holdings?tickers=), else the last close. The card's eye
 * hides the share count and the dollar gain.
 */

const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-line/20";
const PARAGRAPH = "text-fs-14 leading-fs-22 text-fore-3";
/** Sessions of history shown before the trade. */
const BEFORE_SESSIONS = 30;
const CHART_H = 150;

type Point = { day: string; close: number };

/** The ticker's daily closes (oldest first), and its price now; both null until read. */
function usePrices(ticker: string): { points: Point[] | null; now: number | null } {
  const [state, setState] = useState<{ ticker: string; points: Point[] | null; now: number | null }>({ ticker, points: null, now: null });
  useEffect(() => {
    const ctrl = new AbortController();
    void (async () => {
      const chart = await fetch(`/api/stock/${encodeURIComponent(ticker)}/chart`, { signal: ctrl.signal })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null);
      const points: Point[] = Array.isArray(chart?.points) ? (chart.points as [string, number][]).filter((p) => typeof p[0] === "string" && Number.isFinite(p[1])).map(([day, close]) => ({ day, close })) : [];
      const quotes = await fetch(`/api/portfolio/holdings?tickers=${encodeURIComponent(ticker)}&sizes=0`, { signal: ctrl.signal, cache: "no-store", headers: await authHeaders() })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null);
      const q = quotes?.quotes?.[ticker]?.price;
      if (ctrl.signal.aborted) return;
      setState({ ticker, points, now: typeof q === "number" && q > 0 ? q : (points[points.length - 1]?.close ?? null) });
    })();
    return () => ctrl.abort();
  }, [ticker]);
  return state.ticker === ticker ? state : { points: null, now: null };
}

/** "Nov 24". */
function shortDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" });
}

/** "$1.33K": compact money for the gain pill. */
function compactMoney(n: number): string {
  const abs = Math.abs(n);
  return abs < 1000 ? money(abs, "USD", { digits: 2 }) : `$${compactNumber(abs)}`;
}

export function TwinTradePost({ item, trade, now, articleRef, onDismiss }: { item: FeedItemView; trade: TwinTradeView; now: number; articleRef: RefObject<HTMLElement>; onDismiss: (id: string) => void }) {
  const at = Date.parse(item.at);
  const headingId = `feed-${item.id}`;
  const ret = item.bookReturn ?? null;
  return (
    <article ref={articleRef} aria-labelledby={item.title ? headingId : undefined} className="group/post py-5 first:pt-0">
      <div className="flex items-center gap-2.5">
        <FalconBadge size={36} />
        <span className="text-fs-14 font-semibold text-fore">Falcon</span>
        {ret !== null ? <ReturnTriangle pct={ret * 100} /> : null}
        {item.read ? null : <span aria-label="New" title="New" className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#257de0] dark:bg-[#338ced]" />}
        {Number.isFinite(at) ? (
          <time dateTime={item.at} title={fullTime(at)} className="ml-auto shrink-0 text-fs-13 tabular-nums text-quiet">
            {relativeTime(at, now)}
          </time>
        ) : null}
        <PostMenu onHide={() => onDismiss(item.id)} alone={!Number.isFinite(at)} />
      </div>
      {item.title ? (
        <h2 id={headingId} className="mt-3 text-fs-16 font-semibold leading-fs-22 text-fore">
          {item.title}
        </h2>
      ) : null}
      <div className={`${item.title ? "mt-1.5" : "mt-3"} space-y-3`}>
        {paragraphsOf(item.body).map((t, i) => (
          <p key={i} className={PARAGRAPH}>
            {t}
          </p>
        ))}
      </div>
      <TradeCard trade={trade} />
      <p className="mt-2.5 text-fs-12 leading-fs-18 text-quiet">{item.label ?? PAPER_LABEL}</p>
    </article>
  );
}

/** Falcon Duo's return when the post was written: a small triangle and the percentage, in the move's colour. */
function ReturnTriangle({ pct }: { pct: number }) {
  const flat = Math.abs(pct) < 0.005;
  const up = pct > 0;
  return (
    <span title="Falcon Duo's return when this was posted" className={`inline-flex items-center gap-1 text-fs-13 font-semibold tabular-nums ${flat ? "text-quiet" : up ? "text-up" : "text-down"}`}>
      {flat ? null : (
        <svg width={9} height={8} viewBox="0 0 9 8" aria-hidden>
          <path d={up ? "M4.5 0L9 8H0z" : "M4.5 8L0 0h9z"} fill="currentColor" />
        </svg>
      )}
      {Math.abs(flat ? 0 : pct).toFixed(2)}%
    </span>
  );
}

/** The post's menu: hide it. */
function PostMenu({ onHide, alone }: { onHide: () => void; alone: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  return (
    <div ref={ref} className={`relative -mr-1 shrink-0 ${alone ? "ml-auto" : ""}`}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label="More"
        aria-haspopup="menu"
        aria-expanded={open}
        className={`inline-flex h-7 w-7 items-center justify-center rounded-md text-quiet transition-colors hover:bg-line/[0.06] hover:text-fore ${FOCUS}`}
      >
        <MoreHorizontal width={16} height={16} strokeWidth={ICON_STROKE} aria-hidden />
      </button>
      {open ? (
        <div role="menu" className="absolute right-0 top-8 z-10 min-w-[150px] rounded-lg border border-line/[0.1] bg-white p-1 shadow-[0_4px_16px_rgba(0,0,0,0.08)] dark:bg-raised">
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onHide();
            }}
            className={`block w-full rounded-md px-2.5 py-1.5 text-left text-fs-13 text-fore hover:bg-line/[0.06] ${FOCUS}`}
          >
            Hide this post
          </button>
        </div>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ the trade's card */

function TradeCard({ trade }: { trade: TwinTradeView }) {
  const hidden = useHiddenValues();
  const { points, now } = usePrices(trade.ticker);
  const buy = trade.side === "buy";
  const move = now !== null ? now - trade.fillPrice : null;
  const movePct = move !== null ? move / trade.fillPrice : null;
  // Falcon Duo's gain on the trade since: on a buy the shares it bought, on a sale the shares it no longer holds.
  const pnl = move !== null ? (buy ? move : -move) * trade.shares : null;
  const good = pnl === null ? null : pnl >= 0;
  const tradeDay = new Date(trade.at).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  return (
    <div className="mt-3.5 overflow-hidden rounded-xl border border-line/[0.1] bg-surface dark:bg-raised">
      <div className="flex items-start justify-between gap-3 px-3.5 pt-3">
        <div className="min-w-0">
          <p className="truncate text-fs-12.5 leading-fs-18 text-quiet">{trade.name ?? trade.ticker}</p>
          <p className="mt-0.5 text-fs-24 font-semibold leading-fs-28 tabular-nums text-fore">{now !== null ? priceText(now) : <span className="inline-block h-6 w-24 animate-pulse rounded bg-line/[0.07] align-middle" />}</p>
          {move !== null && movePct !== null ? (
            <p className="mt-1 flex items-center gap-1 text-fs-13 leading-fs-18 tabular-nums">
              <span className={`inline-flex items-center gap-0.5 font-semibold ${move >= 0 ? "text-up" : "text-down"}`}>
                {move >= 0 ? <ArrowUpRight width={13} height={13} strokeWidth={2.5} aria-hidden /> : <ArrowDownRight width={13} height={13} strokeWidth={2.5} aria-hidden />}
                {money(Math.abs(move))} ({(Math.abs(movePct) * 100).toFixed(2)}%)
              </span>
              <span className="text-quiet">since {shortDate(trade.at)}</span>
            </p>
          ) : null}
        </div>
        <span className={`shrink-0 rounded-md px-2 py-0.5 text-fs-13 font-semibold leading-fs-20 ${buy ? "bg-up/[0.12] text-up" : "bg-down/[0.12] text-down"}`}>{buy ? "Bought" : "Sold"}</span>
      </div>
      <PriceLine points={points} tradeDay={tradeDay} fillPrice={trade.fillPrice} buy={buy} good={good} />
      <div className="flex items-center gap-3 border-t border-line/[0.08] px-3.5 py-2.5">
        <PositionLogo row={{ kind: "stock", ticker: trade.ticker, symbol: trade.ticker, label: trade.name ?? trade.ticker }} size={28} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-fs-14 font-medium leading-fs-20 text-fore">{trade.ticker}</p>
          <p className="truncate text-fs-12.5 leading-fs-18 tabular-nums text-quiet">
            {buy ? "Buy" : "Sell"} {hidden ? HIDDEN : qtyText(Number(trade.shares.toFixed(2)))} @ {priceText(trade.fillPrice)}
          </p>
        </div>
        {pnl !== null ? (
          <span
            title={buy ? "Falcon Duo's gain or loss on these shares since the trade" : "What Falcon Duo saved or missed by selling, since the trade"}
            className={`inline-flex shrink-0 items-center gap-0.5 rounded-md px-2 py-1 text-fs-13 font-semibold leading-fs-18 tabular-nums text-white ${good ? "bg-up" : "bg-down"}`}
          >
            {good ? <ArrowUpRight width={13} height={13} strokeWidth={2.5} aria-hidden /> : <ArrowDownRight width={13} height={13} strokeWidth={2.5} aria-hidden />}
            {hidden ? HIDDEN : compactMoney(pnl)}
          </span>
        ) : null}
      </div>
    </div>
  );
}

/**
 * The price line: the sessions before the trade in grey, from the trade on
 * in the gain's colour, a dotted line at the fill price, a mark at the
 * trade (plus on a buy, minus on a sale). Stretches to the card's width.
 */
function PriceLine({ points, tradeDay, fillPrice, buy, good }: { points: Point[] | null; tradeDay: string; fillPrice: number; buy: boolean; good: boolean | null }) {
  const shape = useMemo(() => {
    if (!points || points.length < 2) return null;
    let at = points.findIndex((p) => p.day >= tradeDay);
    if (at < 0) at = points.length - 1;
    const shown = points.slice(Math.max(0, at - BEFORE_SESSIONS));
    const i = at - Math.max(0, at - BEFORE_SESSIONS);
    // The trade sits at its fill price on the line.
    const line = shown.map((p, k) => (k === i ? { ...p, close: fillPrice } : p));
    const vals = [...line.map((p) => p.close), fillPrice];
    const lo = Math.min(...vals);
    const hi = Math.max(...vals);
    const pad = (hi - lo) * 0.12 || hi * 0.02 || 1;
    const x = (k: number) => (line.length === 1 ? 50 : (k / (line.length - 1)) * 100);
    const y = (v: number) => 100 - ((v - (lo - pad)) / (hi + pad - (lo - pad))) * 100;
    const path = (from: number, to: number) =>
      line
        .slice(from, to + 1)
        .map((p, k) => `${k ? "L" : "M"}${x(from + k).toFixed(3)} ${y(p.close).toFixed(3)}`)
        .join("");
    return { before: i > 0 ? path(0, i) : "", after: i < line.length - 1 ? path(i, line.length - 1) : "", mark: { x: x(i), y: y(fillPrice) }, base: y(fillPrice) };
  }, [points, tradeDay, fillPrice]);
  if (!shape) return <div aria-hidden className="mx-3.5 my-3 animate-pulse rounded bg-line/[0.05]" style={{ height: CHART_H - 24 }} />;
  const color = good === false ? "text-down" : "text-up";
  return (
    <div className="relative mt-2" style={{ height: CHART_H }} role="img" aria-label={`Price since ${buy ? "the buy" : "the sale"}`}>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible">
        <line x1={0} x2={100} y1={shape.base} y2={shape.base} className="text-quiet" stroke="currentColor" strokeOpacity={0.5} strokeWidth={1} strokeDasharray="2 3" vectorEffect="non-scaling-stroke" />
        {shape.before ? <path d={shape.before} fill="none" className="text-quiet" stroke="currentColor" strokeOpacity={0.7} strokeWidth={1.5} strokeLinejoin="round" vectorEffect="non-scaling-stroke" /> : null}
        {shape.after ? <path d={shape.after} fill="none" className={color} stroke="currentColor" strokeWidth={1.75} strokeLinejoin="round" vectorEffect="non-scaling-stroke" /> : null}
      </svg>
      <span
        aria-hidden
        className={`absolute flex h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full ring-2 ring-surface dark:ring-raised ${buy ? "bg-up" : "bg-down"}`}
        style={{ left: `${shape.mark.x}%`, top: `${shape.mark.y}%` }}
      >
        <svg width={8} height={8} viewBox="0 0 8 8">
          <path d={buy ? "M4 1v6M1 4h6" : "M1 4h6"} stroke="white" strokeWidth={1.6} strokeLinecap="round" />
        </svg>
      </span>
    </div>
  );
}

/* ------------------------------------------------------------------ the preview's fixture */

/** Development only: `twin=1` in the preview's address adds a Falcon Duo trade post to the feed (fixture text and figures). */
export function fixtureTwinPayload(signedIn: boolean): FeedPayload | null {
  if (signedIn || process.env.NODE_ENV !== "development" || typeof window === "undefined") return null;
  if (new URLSearchParams(window.location.search).get("twin") !== "1") return null;
  const at = new Date(Date.now() - 3 * 3_600_000).toISOString();
  const item: FeedItemView = {
    id: "fixture-twin-trade",
    kind: "twin_trade",
    title: "Putting $14k into KKR",
    body: "I put $14k into KKR, now 9.8% of Falcon Duo. Fee earnings per share rose 23% to a record while the stock is down 23% this year. It gives Falcon Duo steady management fees that do not depend on cloud spending.",
    at,
    read: false,
    label: PAPER_LABEL,
    tickers: ["KKR"],
    level: null,
    url: null,
    notify: false,
    replies: [],
    trade: { ticker: "KKR", name: "KKR & Co. Inc.", side: "buy", action: "add", shares: 150.3, fillPrice: 93.12, notional: 13_995.94, at: "2026-11-24T15:30:00Z" },
    bookReturn: 0.118,
  };
  return { items: [item], meet: null, unread: 1, nextShowAt: null };
}
