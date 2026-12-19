"use client";

import { useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { ArrowDownRight, ArrowUpRight, ChevronDown, Eye, EyeOff } from "lucide-react";
import { PAPER_ACCOUNT_ID } from "@/lib/portfolio-holdings";
import { marketStatus } from "@/lib/workspace/market-status";
import {
  HIDDEN,
  cashRows,
  currencySymbol,
  money,
  overviewModel,
  pctText,
  positionRows,
  signedMoney,
  tone,
  weightText,
  type CashRow,
  type LinePart,
  type OverviewModel,
  type OverviewRow,
} from "@/lib/workspace/positions-view";
import { useWorkspace } from "../context";
import { ICON_STROKE } from "../Sidebar";
import { PositionLogo } from "../tabs/PositionLogo";

/**
 * The Today page's positions card, beside the main column on wide panes
 * (under it on narrow ones; placed by TodayHome). The same stored holdings,
 * live prices and logos as the rest of the app (useWorkspace().holdings,
 * lib/workspace/holdings.ts), shaped by lib/workspace/positions-view.ts: the
 * total (positions plus cash) with the gain since cost beside it (else the
 * day's move), the one line built from the numbers (never by a model), then
 * the holdings grouped by kind (collapsible, with each group's value and
 * weight) and the cash: Value, the day's change and Weight per row. Every
 * figure stays in this browser's memory; the eye hides the money amounts
 * (percentages stay), remembered in this browser.
 */

const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-line/20";
const TONE_CLASS = { up: "text-up", down: "text-down", flat: "text-quiet" } as const;
/** Name, Value, Day, Weight: fixed number columns so every group lines up. */
const COLS = "grid grid-cols-[minmax(0,1fr)_76px_54px_42px] items-center gap-x-2.5";

/* ------------------------------------------------------------ hide values */

const HIDE_KEY = "falcon.positions.hide-values.v1";
const hideListeners = new Set<() => void>();
let hideMemory: boolean | null = null;

function readHidden(): boolean {
  if (hideMemory !== null) return hideMemory;
  try {
    return localStorage.getItem(HIDE_KEY) === "1";
  } catch {
    return false;
  }
}

function writeHidden(next: boolean) {
  hideMemory = next;
  try {
    localStorage.setItem(HIDE_KEY, next ? "1" : "0");
  } catch {
    // Kept in memory for this visit.
  }
  hideListeners.forEach((l) => l());
}

function subscribeHidden(l: () => void) {
  hideListeners.add(l);
  return () => hideListeners.delete(l);
}

/* ------------------------------------------------------------------ model */

export type TodayPositionsModel = OverviewModel;

/**
 * The overview of the member's holdings, or null when there is nothing to
 * show: no portfolio yet (the setup's first step, the connect card), a ticker
 * list without sizes, or holdings still loading (`pending` while a held
 * portfolio's holdings have not answered yet).
 */
export function useTodayPositions(): { model: TodayPositionsModel | null; pending: boolean } {
  const { holdings, portfolio, portfolioLoaded } = useWorkspace();
  const test = holdings.test;
  const data = holdings.data;
  const accounts = useMemo(() => data?.accounts ?? [], [data?.accounts]);
  // The ⌘P portfolio stands alone: the real ticker list stays out of it.
  const names = useMemo(() => (test ? {} : Object.fromEntries(portfolio.map((p) => [p.ticker, p.name]))), [portfolio, test]);
  const tickers = useMemo(() => (test ? [] : portfolio.map((p) => p.ticker)), [portfolio, test]);
  const rows = useMemo(() => positionRows(data?.positions ?? [], { tickers, quotes: data?.quotes ?? {}, names }), [data?.positions, data?.quotes, names, tickers]);
  const mainCurrency = data?.weightCurrency ?? accounts.find((a) => a.cash !== null)?.currency ?? null;
  const cash = useMemo(() => {
    const cur = mainCurrency ?? "USD";
    const withCash = accounts.filter((a) => a.cash !== null && (a.currency ?? "USD") === cur);
    return withCash.length ? withCash.reduce((s, a) => s + (a.cash ?? 0), 0) : null;
  }, [accounts, mainCurrency]);
  const cashByCurrency = useMemo(() => cashRows(accounts, mainCurrency), [accounts, mainCurrency]);
  const paper = accounts.some((a) => a.id === PAPER_ACCOUNT_ID);
  // "Today" and whether the market is open are judged at the answer's time, so the line follows the quotes.
  const model = useMemo(() => {
    const at = data?.at ?? Date.now();
    return overviewModel({ rows, cash, cashByCurrency, mainCurrency, paper, market: data?.market ?? {}, marketOpen: marketStatus(at).state === "open", nowMs: at });
  }, [cash, cashByCurrency, data?.at, data?.market, mainCurrency, paper, rows]);
  const held = portfolioLoaded && (portfolio.length > 0 || test);
  return { model: held && data && model.sized && model.total !== null ? model : null, pending: held && !data && holdings.status === "loading" };
}

/* ------------------------------------------------------------------- card */

/**
 * `column`: beside the main column, where the card is held to the window's height and its table scrolls under a
 * sticky header; else full width under the main column, the company names shown beside the tickers.
 */
export function TodayPositions({ model, surface, column }: { model: TodayPositionsModel; surface: string; column: boolean }) {
  const { openTicker } = useWorkspace();
  const hidden = useSyncExternalStore(subscribeHidden, readHidden, () => false);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const toggle = (id: string) =>
    setCollapsed((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const cur = model.currency;
  const total = model.total ?? 0;
  const day = model.indicator?.today ?? null;
  const dayLabel = day?.when === "last session" ? "Last session" : "Today";
  return (
    <section aria-label="Positions" className={`flex min-h-0 flex-col rounded-xl ${surface}`}>
      <div className="px-4 pt-3.5">
        <div className="flex items-center justify-between">
          <h2 className="text-fs-12 font-semibold uppercase tracking-[0.06em] text-quiet">Positions</h2>
          <button
            type="button"
            onClick={() => writeHidden(!hidden)}
            aria-pressed={hidden}
            aria-label={hidden ? "Show values" : "Hide values"}
            title={hidden ? "Show values" : "Hide values"}
            className={`-mr-1.5 inline-flex h-7 w-7 items-center justify-center rounded-md text-quiet transition-colors hover:bg-line/[0.06] hover:text-fore ${FOCUS}`}
          >
            {hidden ? <EyeOff width={15} height={15} strokeWidth={ICON_STROKE} aria-hidden /> : <Eye width={15} height={15} strokeWidth={ICON_STROKE} aria-hidden />}
          </button>
        </div>
        <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className="text-fs-24 font-semibold leading-fs-32 text-fore tabular-nums">{hidden ? HIDDEN : money(total, cur)}</span>
          <Change model={model} hidden={hidden} />
        </div>
        {model.line && !hidden ? (
          <p className="mt-1 text-fs-13 leading-fs-20 text-quiet">
            <Line parts={model.line} />
          </p>
        ) : null}
      </div>

      <div role="table" aria-label="Holdings" className={`mt-3 px-4 pb-3 text-fs-13 leading-fs-20 tabular-nums ${column ? "min-h-0 flex-1 overflow-y-auto" : ""}`}>
        <div role="row" className={`${COLS} pb-1 text-fs-12 text-quiet ${column ? "sticky top-0 z-[1] bg-surface dark:bg-raised" : ""}`}>
          <span role="columnheader">Name</span>
          <span role="columnheader" className="text-right">
            Value
          </span>
          <span role="columnheader" className="text-right" title={`${dayLabel}'s change`}>
            {day?.when === "last session" ? "Day" : "Today"}
          </span>
          <span role="columnheader" className="text-right">
            Weight
          </span>
        </div>
        {model.groups.map((g) => (
          <Group key={g.id} label={g.label} count={g.rows.length} value={sum(g.rows, cur)} weight={sumWeight(g.rows)} currency={cur} hidden={hidden} open={!collapsed.has(g.id)} onToggle={() => toggle(g.id)}>
            {g.rows.map((r) => (
              <Row key={r.key} r={r} hidden={hidden} withName={!column} openTicker={openTicker} />
            ))}
          </Group>
        ))}
        {model.cash.length ? (
          <Group
            label="Cash"
            count={model.cash.length}
            value={model.cash.length === 1 && model.cash[0]!.currency === cur ? model.cash[0]!.amount : null}
            weight={model.cash.reduce<number | null>((s, c) => (c.weight == null ? s : (s ?? 0) + c.weight), null)}
            currency={cur}
            hidden={hidden}
            open={!collapsed.has("cash")}
            onToggle={() => toggle("cash")}
          >
            {model.cash.map((c) => (
              <CashLine key={c.currency} row={c} hidden={hidden} />
            ))}
          </Group>
        ) : null}
      </div>
    </section>
  );
}

/** The group's value in the main currency (rows in another currency left out); null when none has one. */
function sum(rows: readonly OverviewRow[], currency: string): number | null {
  const own = rows.filter((r) => r.value !== null && r.currency === currency);
  return own.length ? own.reduce((s, r) => s + r.value!, 0) : null;
}

function sumWeight(rows: readonly OverviewRow[]): number | null {
  const w = rows.filter((r) => r.weight !== null);
  return w.length ? w.reduce((s, r) => s + r.weight!, 0) : null;
}

/** Beside the total: the gain since cost ("+$X ↗ +Y%"), else the day's move; the amount hidden with the values. */
function Change({ model, hidden }: { model: TodayPositionsModel; hidden: boolean }) {
  const c = model.indicator;
  const move = c?.sinceBought ?? c?.today ?? null;
  if (!move) return null;
  const t = move.tone;
  const Arrow = t === "down" ? ArrowDownRight : ArrowUpRight;
  const title = c?.sinceBought ? "Since what you paid" : c?.today?.when === "last session" ? "Last session" : "Today";
  return (
    <span className={`inline-flex items-center gap-1 text-fs-13 font-medium tabular-nums ${TONE_CLASS[t]}`} title={title}>
      {hidden ? null : signedMoney(t === "flat" ? 0 : move.amount, model.currency)}
      {t === "flat" ? null : <Arrow width={13} height={13} strokeWidth={2.25} aria-hidden />}
      {pctText(t === "flat" ? 0 : move.pct, 2)}
    </span>
  );
}

function Line({ parts }: { parts: readonly LinePart[] }) {
  return (
    <>
      {parts.map((p, i) =>
        p.em ? (
          <span key={i} className={`font-medium ${p.tone ? TONE_CLASS[p.tone] : "text-fore-4"}`}>
            {p.text}
          </span>
        ) : (
          <span key={i}>{p.text}</span>
        ),
      )}
    </>
  );
}

function Group({
  label,
  count,
  value,
  weight,
  currency,
  hidden,
  open,
  onToggle,
  children,
}: {
  label: string;
  count: number;
  value: number | null;
  weight: number | null;
  currency: string;
  hidden: boolean;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <div role="rowgroup">
      <div role="row" className={`${COLS} mt-1.5 min-h-[28px] text-fs-12`}>
        <span role="cell" className="min-w-0">
          <button type="button" onClick={onToggle} aria-expanded={open} className={`-mx-1 inline-flex items-center gap-1.5 rounded px-1 py-0.5 font-medium text-fore-4 transition-colors hover:text-fore ${FOCUS}`}>
            <ChevronDown width={13} height={13} strokeWidth={2.25} aria-hidden className={`transition-transform ${open ? "" : "-rotate-90"}`} />
            {label}
            <span className="font-normal text-quiet">{count}</span>
          </button>
        </span>
        <span role="cell" className="text-right text-quiet">
          {value === null ? "" : hidden ? HIDDEN : money(value, currency, { digits: 0 })}
        </span>
        <span role="cell" aria-hidden />
        <span role="cell" className="text-right text-quiet">
          {weight === null ? "" : weightText(weight)}
        </span>
      </div>
      {open ? children : null}
    </div>
  );
}

function Row({ r, hidden, withName, openTicker }: { r: OverviewRow; hidden: boolean; withName: boolean; openTicker: (t: string) => void }) {
  const onOpen = r.ticker ? () => openTicker(r.ticker!) : null;
  const pctTone = r.changePct === null ? "text-quiet" : TONE_CLASS[tone(r.changePct)];
  return (
    <div role="row" onClick={onOpen ?? undefined} className={`${COLS} -mx-2 min-h-[34px] rounded-lg px-2 ${onOpen ? "cursor-pointer hover:bg-line/[0.035]" : ""}`}>
      <span role="cell" className="flex min-w-0 items-center gap-2">
        <PositionLogo row={r} size={16} />
        {onOpen ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpen();
            }}
            className={`min-w-0 truncate rounded font-semibold text-fore ${withName ? "shrink-0" : ""} ${FOCUS}`}
            title={r.name ? `${r.label}, ${r.name}` : r.label}
          >
            {r.label}
          </button>
        ) : (
          <span className={`min-w-0 truncate font-semibold text-fore ${withName ? "shrink-0" : ""}`} title={r.name || undefined}>
            {r.label}
          </span>
        )}
        {withName && r.name ? <span className="min-w-0 truncate text-quiet">{r.name}</span> : null}
      </span>
      <span role="cell" className={`text-right ${r.value === null ? "text-quiet" : "text-fore"}`}>
        {r.value === null ? "" : hidden ? HIDDEN : money(r.value, r.currency, { digits: 0 })}
      </span>
      <span role="cell" className={`text-right ${pctTone}`}>
        {r.changePct === null ? "" : pctText(r.changePct, 1)}
      </span>
      <span role="cell" className={`text-right ${r.weight === null ? "text-quiet" : "text-fore-4"}`}>
        {r.weight === null ? "" : weightText(r.weight)}
      </span>
    </div>
  );
}

/** Cash in one currency: its symbol in a small tile and its code, the amount and its share of the account. */
function CashLine({ row, hidden }: { row: CashRow; hidden: boolean }) {
  const sym = currencySymbol(row.currency) ?? row.currency.slice(0, 1);
  return (
    <div role="row" className={`${COLS} -mx-2 min-h-[34px] rounded-lg px-2`}>
      <span role="cell" className="flex min-w-0 items-center gap-2">
        <span aria-hidden className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded bg-line/[0.07] text-[9.5px] font-semibold leading-none text-fore-4">
          {sym.slice(-1)}
        </span>
        <span className="min-w-0 truncate font-semibold text-fore">{row.currency}</span>
      </span>
      <span role="cell" className="text-right text-fore">
        {hidden ? HIDDEN : money(row.amount, row.currency, { digits: 0 })}
      </span>
      <span role="cell" aria-hidden />
      <span role="cell" className="text-right text-fore-4">
        {row.weight == null ? "" : weightText(row.weight)}
      </span>
    </div>
  );
}
