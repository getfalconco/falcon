"use client";

import { useMemo, useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react";
import { ArrowDownRight, ArrowUpRight, ChevronDown, Eye, EyeOff } from "lucide-react";
import { PAPER_ACCOUNT_ID, type PortfolioImport, type PortfolioPosition } from "@/lib/portfolio-holdings";
import type { HoldingsData } from "@/lib/portfolio-client";
import { marketStatus } from "@/lib/workspace/market-status";
import {
  HIDDEN,
  allTimeResult,
  cashRows,
  currencySymbol,
  missingCosts,
  money,
  overviewModel,
  pctText,
  positionRows,
  pricesNote,
  signedMoney,
  tone,
  weightText,
  type AllTime,
  type CashRow,
  type LinePart,
  type MissingCost,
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
 * total (positions plus cash) with the day's move and the all-time result
 * beside it, the one line built from the numbers (never by a model), then
 * the holdings grouped by kind (collapsible, with each group's value and
 * weight) and the cash: Value, the day's change and Weight per row. Under the
 * table: the positions without a cost basis (with a small form to add what
 * was paid, on screenshot and CSV accounts) and which prices the values use.
 * Every figure stays in this browser's memory; the eye hides the money
 * amounts (percentages stay), remembered in this browser.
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

export type TodayPositionsModel = OverviewModel & {
  /** Since the member bought, beside the day's change (allTimeResult). */
  allTime: AllTime | null;
  /** "Prices: Friday close" (pricesNote). */
  prices: string | null;
  /** Held positions without a cost basis (missingCosts). */
  missing: MissingCost[];
};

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
  const model = useMemo((): TodayPositionsModel => {
    const at = data?.at ?? Date.now();
    const marketOpen = marketStatus(at).state === "open";
    const base = overviewModel({ rows, cash, cashByCurrency, mainCurrency, paper, market: data?.market ?? {}, marketOpen, nowMs: at });
    const positions = data?.positions ?? [];
    return {
      ...base,
      allTime: allTimeResult(positions, accounts, base.currency),
      prices: pricesNote(rows, data?.market ?? {}, at, marketOpen),
      missing: missingCosts(positions, base.currency),
    };
  }, [accounts, cash, cashByCurrency, data?.at, data?.market, data?.positions, mainCurrency, paper, rows]);
  const held = portfolioLoaded && (portfolio.length > 0 || test);
  return { model: held && data && model.sized && model.total !== null ? model : null, pending: held && !data && holdings.status === "loading" };
}

/* ------------------------------------------------------------------- card */

/**
 * `column`: beside the main column, where the card is held to the window's height and its table scrolls under a
 * sticky header; else full width under the main column, the company names shown beside the tickers.
 */
export function TodayPositions({ model, surface, column }: { model: TodayPositionsModel; surface: string; column: boolean }) {
  const { openTicker, holdings, saveImport } = useWorkspace();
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
  const editable = model.missing.filter((m) => m.editable);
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
        <div className="mt-1 text-fs-24 font-semibold leading-fs-32 text-fore tabular-nums">{hidden ? HIDDEN : money(total, cur)}</div>
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
          <DayChange model={model} hidden={hidden} />
          <AllTimeChange allTime={model.allTime} currency={cur} hidden={hidden} />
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

      {model.missing.length || model.prices ? (
        <div className="border-t border-line/[0.06] px-4 py-2.5 text-fs-12 leading-fs-18 text-quiet">
          {model.missing.length ? <MissingCostNote missing={model.missing} editable={editable} data={holdings.data} saveImport={saveImport} /> : null}
          {model.prices ? (
            <p className={model.missing.length ? "mt-1" : undefined} title="Values use these prices, so they can differ a little from your broker's app.">
              {model.prices}
            </p>
          ) : null}
        </div>
      ) : null}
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

/** "+$55.12 ↗ +0.41%" and a quiet "last session" or "today"; the amount hidden with the values. */
function DayChange({ model, hidden }: { model: TodayPositionsModel; hidden: boolean }) {
  const move = model.indicator?.today ?? null;
  if (!move) return null;
  const word = move.when === "last session" ? "last session" : "today";
  return <Move amount={move.amount} pct={move.pct} t={move.tone} currency={model.currency} hidden={hidden} word={word} title={move.when === "last session" ? "Last session" : "Today"} />;
}

/** "-$125.67 ↘ -2.30%" and a quiet "all time": since what was paid at the current prices, or the total the screenshot showed. */
function AllTimeChange({ allTime, currency, hidden }: { allTime: AllTime | null; currency: string; hidden: boolean }) {
  if (!allTime) return null;
  const t = tone(Math.abs(allTime.amount) < 0.005 ? 0 : allTime.amount);
  const shownOn = allTime.asOf ? new Date(allTime.asOf).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : null;
  const title = allTime.source === "live" ? "All time: since what you paid, at the prices below" : `All time: as your screenshot showed it${shownOn ? ` on ${shownOn}` : ""}`;
  return <Move amount={allTime.amount} pct={allTime.pct} t={t} currency={currency} hidden={hidden} word="all time" title={title} />;
}

function Move({ amount, pct, t, currency, hidden, word, title }: { amount: number; pct: number | null; t: "up" | "down" | "flat"; currency: string; hidden: boolean; word: string; title: string }) {
  const Arrow = t === "down" ? ArrowDownRight : ArrowUpRight;
  return (
    <span className="inline-flex items-center gap-1 text-fs-13 tabular-nums" title={title}>
      <span className={`inline-flex items-center gap-1 font-medium ${TONE_CLASS[t]}`}>
        {hidden ? (pct === null ? HIDDEN : null) : signedMoney(t === "flat" ? 0 : amount, currency)}
        {t === "flat" ? null : <Arrow width={13} height={13} strokeWidth={2.25} aria-hidden />}
        {pct === null ? null : pctText(t === "flat" ? 0 : pct, 2)}
      </span>
      <span className="text-quiet">{word}</span>
    </span>
  );
}

/** "AMD and VOO", "AMD, VOO and 2 more". */
function names(list: readonly MissingCost[]): string {
  const labels = list.map((m) => m.label);
  if (labels.length <= 3) return labels.length <= 1 ? labels.join("") : `${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]}`;
  return `${labels.slice(0, 2).join(", ")} and ${labels.length - 2} more`;
}

/** What the member typed as the total paid: a positive amount, "$1,234.50" read too; null otherwise. */
function paidAmount(raw: string): number | null {
  const n = Number(raw.replace(/[$,\s]/g, ""));
  return raw.trim() && Number.isFinite(n) && n > 0 && n < 1e13 ? n : null;
}

/**
 * The positions without a cost basis, named, with the ones whose screenshot
 * figures did not agree; "Add" opens one field per position (on screenshot
 * and CSV accounts) for the total paid. Saved as average cost (total / shares)
 * through the same import save as the screenshot (merged by symbol).
 */
function MissingCostNote({
  missing,
  editable,
  data,
  saveImport,
}: {
  missing: readonly MissingCost[];
  editable: readonly MissingCost[];
  data: HoldingsData | null;
  saveImport: (imp: PortfolioImport, opts?: { keepInMemory?: boolean }) => Promise<{ stored: boolean }>;
}) {
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const flagged = missing.filter((m) => m.flagged);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (busy || !data) return;
    const paid = new Map<string, number>();
    for (const m of editable) {
      const raw = values[m.key] ?? "";
      if (!raw.trim()) continue;
      const n = paidAmount(raw);
      if (n === null) return setError(`Enter what you paid for ${m.label} as an amount, like 1250.`);
      paid.set(m.key, n);
    }
    if (!paid.size) return setError("Enter what you paid for at least one.");
    setBusy(true);
    setError(null);
    try {
      // One import per account touched, with all of its positions, so it merges as a screenshot or CSV does.
      const touched = new Set(data.positions.filter((p) => paid.has(p.key)).map((p) => p.accountId));
      for (const id of Array.from(touched)) {
        const account = data.accounts.find((a) => a.id === id);
        if (!account || (account.source !== "screenshot" && account.source !== "csv")) continue;
        const positions: PortfolioPosition[] = data.positions
          .filter((p) => p.accountId === id)
          .map((p) => {
            const total = paid.get(p.key);
            const base: PortfolioPosition = { ...p };
            if (total === undefined || p.quantity === null || !(p.quantity > 0)) return base;
            return { ...base, avgCost: total / p.quantity, unrealizedPnl: null, costFlag: null };
          });
        await saveImport({ source: account.source, accounts: [account], positions }, { keepInMemory: true });
      }
      setOpen(false);
      setValues({});
    } catch (err) {
      setError(err instanceof Error ? err.message : "That couldn't be saved.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <p>
        No cost basis for <span className="font-medium text-fore-4">{names(missing)}</span>.
        {flagged.length ? ` The screenshot's gain and percent for ${names(flagged)} didn't match, so ${flagged.length === 1 ? "it was" : "they were"} left out.` : null}
        {editable.length && !open ? (
          <>
            {" "}
            <button type="button" onClick={() => setOpen(true)} className={`rounded font-medium text-fore-4 underline-offset-2 hover:text-fore hover:underline ${FOCUS}`}>
              Add what you paid
            </button>
          </>
        ) : null}
      </p>
      {open ? (
        <form onSubmit={(e) => void save(e)} noValidate className="mt-2 flex flex-col gap-1.5">
          {editable.map((m) => (
            <label key={m.key} className="flex items-center gap-2">
              <span className="w-12 shrink-0 truncate font-semibold text-fore">{m.label}</span>
              <input
                inputMode="decimal"
                autoComplete="off"
                placeholder="Total paid"
                aria-label={`What you paid for ${m.label} in total`}
                value={values[m.key] ?? ""}
                onChange={(e) => setValues((v) => ({ ...v, [m.key]: e.target.value }))}
                className={`h-7 min-w-0 flex-1 rounded-md border border-line/[0.1] bg-transparent px-2 text-fs-12 text-fore tabular-nums placeholder:text-quiet ${FOCUS}`}
              />
            </label>
          ))}
          {error ? <p className="text-down">{error}</p> : null}
          <div className="mt-0.5 flex items-center gap-2">
            <button type="submit" disabled={busy} className={`h-7 rounded-md bg-fore px-2.5 font-medium text-surface disabled:opacity-60 ${FOCUS}`}>
              {busy ? "Saving" : "Save"}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setOpen(false);
                setError(null);
              }}
              className={`h-7 rounded-md px-2 font-medium text-quiet hover:text-fore ${FOCUS}`}
            >
              Cancel
            </button>
          </div>
        </form>
      ) : null}
    </div>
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
