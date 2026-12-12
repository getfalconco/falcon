"use client";

import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { ArrowDataTransferVerticalIcon, Cancel01Icon, MoreHorizontalIcon, Share08Icon } from "@hugeicons/core-free-icons";
import { resolveEdition } from "@/lib/today/market-session";
import { useWorkspace } from "../context";
import { ICON_BUTTON } from "../shell/ui";
import { FIELD_SURFACE } from "../Sidebar";
import { PositionLogo } from "../tabs/PositionLogo";

/**
 * The stock page's right frame: an order ticket. Nothing here places an
 * order or calls a broker: with no brokerage connected (always, for now) the
 * Place Order button is disabled. The amount and shares fields follow each
 * other through the last price (shares = amount / price, 4 decimals for
 * fractional shares); the swap button puts the other one on top as the main
 * input. Last price: the live quote the holdings already carry for the
 * ticker, else the latest stored close (GET /api/prices?latest=1). Fees are
 * the broker's, so none is shown. Execution: "Real time" in regular New York
 * hours (lib/today/market-session.ts), else "At next open".
 */

const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-line/20";

type Side = "buy" | "sell";
type Field = "usd" | "shares";
type OrdersView = "active" | "recent";

/** A Hugeicons free icon drawn at 32 and fitted to `px`, like the sidebar's icons. */
function Hi({ icon, px, className }: { icon: IconSvgElement; px: number; className?: string }) {
  return <HugeiconsIcon icon={icon} size={32} strokeWidth={2} color="currentColor" className={className} style={{ width: px, height: px }} aria-hidden />;
}

/** Digits and one decimal point only, at most `decimals` after it. */
function cleanNumber(raw: string, decimals: number): string {
  const s = raw.replace(/,/g, ".").replace(/[^\d.]/g, "");
  const dot = s.indexOf(".");
  if (dot === -1) return s.slice(0, 12);
  return `${s.slice(0, Math.min(dot, 12))}.${s.slice(dot + 1).replace(/\./g, "").slice(0, decimals)}`;
}

/** Shares for a dollar amount: 4 decimals, trailing zeros dropped; "" when either is missing. */
function sharesFor(amount: string, price: number | null): string {
  const a = Number(amount);
  if (!amount || !price || !Number.isFinite(a)) return "";
  return String(Math.round((a / price) * 10_000) / 10_000);
}

/** Dollars for a number of shares, to the cent; "" when either is missing. */
function amountFor(shares: string, price: number | null): string {
  const s = Number(shares);
  if (!shares || !price || !Number.isFinite(s)) return "";
  return (Math.round(s * price * 100) / 100).toFixed(2);
}

const USD = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Latest stored closes already fetched this page visit (null: none). */
const closes = new Map<string, number | null>();

/** The last price: a live quote from the holdings when there is one, else the latest stored close. `undefined` while loading, null when unknown. */
function useLastPrice(ticker: string): number | null | undefined {
  const { holdings } = useWorkspace();
  const live = holdings.data?.quotes[ticker]?.price ?? null;
  const [close, setClose] = useState<{ ticker: string; value: number | null } | null>(() => (closes.has(ticker) ? { ticker, value: closes.get(ticker)! } : null));
  useEffect(() => {
    if (closes.has(ticker)) {
      setClose({ ticker, value: closes.get(ticker)! });
      return;
    }
    const controller = new AbortController();
    fetch(`/api/prices?ticker=${encodeURIComponent(ticker)}&latest=1`, { signal: controller.signal })
      .then(async (res) => {
        const body = res.ok ? ((await res.json()) as { close?: unknown }) : null;
        const value = typeof body?.close === "number" && body.close > 0 ? body.close : null;
        if (res.ok) closes.set(ticker, value);
        if (!controller.signal.aborted) setClose({ ticker, value });
      })
      .catch(() => {
        if (!controller.signal.aborted) setClose({ ticker, value: null });
      });
    return () => controller.abort();
  }, [ticker]);
  if (typeof live === "number" && live > 0) return live;
  return close?.ticker === ticker ? close.value : undefined;
}

/** Regular New York hours right now; rechecked every minute. */
function useMarketOpen(): boolean {
  const [open, setOpen] = useState(() => resolveEdition(Date.now()).edition === "open");
  useEffect(() => {
    const t = setInterval(() => setOpen(resolveEdition(Date.now()).edition === "open"), 60_000);
    return () => clearInterval(t);
  }, []);
  return open;
}

/** A full-width two-way switch in the settings' segmented style (track, raised choice); arrow keys move the choice. */
function Switch2<T extends string>({ label, value, options, onChange, tone }: { label: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; tone?: (v: T) => string }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKey = (e: KeyboardEvent, i: number) => {
    const delta = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!delta) return;
    e.preventDefault();
    const next = (i + delta + options.length) % options.length;
    onChange(options[next]!.value);
    refs.current[next]?.focus();
  };
  return (
    <div role="radiogroup" aria-label={label} className="flex h-9 items-center gap-0.5 rounded-[10px] bg-line/[0.05] p-[3px]">
      {options.map((o, i) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={on ? 0 : -1}
            onClick={() => onChange(o.value)}
            onKeyDown={(e) => onKey(e, i)}
            className={`h-full flex-1 rounded-[8px] border text-fs-13.5 font-medium transition-colors ${FOCUS} ${
              on
                ? `border-line/[0.12] bg-surface shadow-[0_1px_2px_rgba(0,0,0,0.06)] dark:bg-line/[0.1] dark:shadow-none ${tone ? tone(o.value) : "text-fore"}`
                : "border-transparent text-fore-3 hover:text-fore"
            }`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/** One of the two order fields: what it counts on the left, the number on the right. */
function OrderField({ lead, value, onChange, label, placeholder, decimals }: { lead: React.ReactNode; value: string; onChange: (v: string) => void; label: string; placeholder: string; decimals: number }) {
  return (
    <label className={`flex h-14 cursor-text items-center gap-3 ${FIELD_SURFACE} rounded-xl px-3 transition-colors hover:border-line/[0.14] has-[:focus-visible]:border-line/[0.18]`}>
      <span className="flex shrink-0 items-center gap-2 text-fs-14 font-medium text-fore">{lead}</span>
      <input
        type="text"
        inputMode="decimal"
        autoComplete="off"
        spellCheck={false}
        aria-label={label}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(cleanNumber(e.target.value, decimals))}
        className="min-w-0 flex-1 bg-transparent text-right text-fs-18 font-medium tabular-nums text-fore outline-none placeholder:text-faint"
      />
    </label>
  );
}

/** `onClose`: shown in a sheet (TradeSheet.tsx), the header gets a close button; `titleId` names the sheet. */
export function OrderPanel({ ticker, onClose, titleId }: { ticker: string; onClose?: () => void; titleId?: string }) {
  const [side, setSide] = useState<Side>("buy");
  const [primary, setPrimary] = useState<Field>("usd");
  const [amount, setAmount] = useState("");
  const [shares, setShares] = useState("");
  const [edited, setEdited] = useState<Field>("usd");
  const [orders, setOrders] = useState<OrdersView>("active");
  const lastPrice = useLastPrice(ticker);
  const price = lastPrice ?? null;
  const marketOpen = useMarketOpen();

  // A price that arrives (or changes) after typing recomputes the other field from the one typed in.
  useEffect(() => {
    if (edited === "usd") setShares(sharesFor(amount, price));
    else setAmount(amountFor(shares, price));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new price; typing updates both fields itself.
  }, [price]);

  const onAmount = (v: string) => {
    setEdited("usd");
    setAmount(v);
    setShares(sharesFor(v, price));
  };
  const onShares = (v: string) => {
    setEdited("shares");
    setShares(v);
    setAmount(amountFor(v, price));
  };

  const usdField = (
    <OrderField
      key="usd"
      label="Amount in US dollars"
      placeholder="0.00"
      decimals={2}
      value={amount}
      onChange={onAmount}
      lead={
        <>
          <span aria-hidden className="flex h-6 w-6 items-center justify-center rounded-full bg-line/[0.07] text-fs-12 font-semibold text-fore-2">
            $
          </span>
          USD
        </>
      }
    />
  );
  const sharesField = (
    <OrderField
      key="shares"
      label={`Number of ${ticker} shares`}
      placeholder="0"
      decimals={4}
      value={shares}
      onChange={onShares}
      lead={
        <>
          <span className="flex h-6 w-6 items-center justify-center overflow-hidden rounded-full">
            <PositionLogo row={{ kind: "stock", ticker, symbol: ticker, label: ticker }} size={22} />
          </span>
          {ticker}
        </>
      }
    />
  );

  const buy = side === "buy";
  const connected = false;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-[54px] shrink-0 items-center gap-3 border-b border-line/[0.08] pl-4 pr-2">
        <h2 id={titleId} className="min-w-0 flex-1 truncate text-fs-14 font-semibold leading-fs-20 text-fore">
          Stock Order
        </h2>
        <div className="flex shrink-0 items-center gap-0.5">
          {/* TODO: share and the order menu; nothing yet. */}
          <button type="button" aria-label="Share" onClick={() => undefined} className={ICON_BUTTON}>
            <Hi icon={Share08Icon} px={16} />
          </button>
          <button type="button" aria-label="More" onClick={() => undefined} className={ICON_BUTTON}>
            <Hi icon={MoreHorizontalIcon} px={18} />
          </button>
          {onClose ? (
            <button type="button" aria-label="Close" onClick={onClose} className={ICON_BUTTON}>
              <Hi icon={Cancel01Icon} px={16} />
            </button>
          ) : null}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-6 pt-4">
        <Switch2<Side>
          label="Order side"
          value={side}
          onChange={setSide}
          options={[
            { value: "buy", label: "Buy" },
            { value: "sell", label: "Sell" },
          ]}
          tone={(v) => (v === "buy" ? "text-up" : "text-down")}
        />

        <div className="mt-5 flex items-center justify-between text-fs-13 leading-fs-20">
          <span className="text-fore-3">Order</span>
          {/* TODO: order details (type, time in force); nothing yet. */}
          <button type="button" onClick={() => undefined} className={`rounded font-medium text-fore-2 underline-offset-2 transition-colors hover:text-fore hover:underline ${FOCUS}`}>
            Details
          </button>
        </div>

        <div className="relative mt-2 flex flex-col gap-1.5">
          {primary === "usd" ? [usdField, sharesField] : [sharesField, usdField]}
          <button
            type="button"
            aria-label={primary === "usd" ? "Enter shares instead" : "Enter a dollar amount instead"}
            onClick={() => setPrimary((p) => (p === "usd" ? "shares" : "usd"))}
            className={`absolute left-1/2 top-1/2 inline-flex h-8 w-8 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-line/[0.12] bg-surface text-fore-2 shadow-[0_1px_2px_rgba(0,0,0,0.06)] transition-colors hover:bg-surface-hover hover:text-fore dark:bg-raised dark:shadow-[0_1px_2px_rgba(0,0,0,0.3)] ${FOCUS}`}
          >
            <Hi icon={ArrowDataTransferVerticalIcon} px={16} />
          </button>
        </div>

        <dl className="mt-5 flex flex-col gap-2.5 text-fs-13.5 leading-fs-20">
          <div className="flex items-center justify-between gap-3">
            <dt className="min-w-0 truncate text-fore-3">Last Traded Price</dt>
            <dd className="whitespace-nowrap tabular-nums text-fore">{lastPrice === undefined ? <span aria-label="Loading" className="inline-block h-3 w-14 animate-pulse rounded bg-line/[0.08] align-middle" /> : lastPrice ? USD.format(lastPrice) : "Unavailable"}</dd>
          </div>
          <div className="flex items-center justify-between gap-3">
            <dt className="min-w-0 truncate text-fore-3">Trading Fee</dt>
            <dd className="whitespace-nowrap text-fore">Set by your broker</dd>
          </div>
          <div className="flex items-center justify-between gap-3">
            <dt className="min-w-0 truncate text-fore-3">Execution Time</dt>
            <dd className="whitespace-nowrap text-fore">{marketOpen ? "Real time" : "At next open"}</dd>
          </div>
        </dl>

        <button
          type="button"
          disabled={!connected}
          aria-describedby={connected ? undefined : `order-connect-${ticker}`}
          className={`mt-5 h-10 w-full rounded-lg text-fs-14 font-medium transition-colors disabled:cursor-not-allowed ${FOCUS} ${
            buy ? "bg-up/[0.12] text-up enabled:hover:bg-up/[0.18]" : "bg-down/[0.12] text-down enabled:hover:bg-down/[0.18]"
          }`}
        >
          {buy ? "Place Order" : "Place Sell Order"}
        </button>
        {connected ? null : (
          <p id={`order-connect-${ticker}`} className="mt-2 text-center text-fs-12 leading-fs-18 text-quiet">
            Connect your brokerage to place orders
          </p>
        )}

        <div className="mt-6 border-t border-line/[0.08] pt-5">
          <Switch2<OrdersView>
            label="Orders"
            value={orders}
            onChange={setOrders}
            options={[
              { value: "active", label: "Active Orders" },
              { value: "recent", label: "Recent Trades" },
            ]}
          />
          <table className="mt-3 w-full border-collapse text-fs-13 leading-fs-20">
            <thead>
              <tr className="border-b border-line/[0.08]">
                <th scope="col" className="h-8 px-1 text-left font-normal text-quiet">
                  Ticker
                </th>
                <th scope="col" className="h-8 px-1 text-right font-normal text-quiet">
                  Price
                </th>
                <th scope="col" className="h-8 px-1 text-right font-normal text-quiet">
                  Change
                </th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td colSpan={3} className="px-1 py-8 text-center text-quiet">
                  {orders === "active" ? "No active orders" : "No recent trades"}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
