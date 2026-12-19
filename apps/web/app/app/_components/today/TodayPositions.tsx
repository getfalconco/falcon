"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react";
import { ArrowDownRight, ArrowUpRight, Eye, EyeOff, Info, MoreHorizontal } from "lucide-react";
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
  type MissingCost,
  type OverviewModel,
} from "@/lib/workspace/positions-view";
import { DEFAULT_TWIN_RANGE, TWIN_RANGES, falconTwin, twinCurves, twinRangesOn, twinReturns, twinRows, type FalconAnswer, type TwinHolding, type TwinRange, type TwinRow, type TwinSide } from "@/lib/workspace/twin";
import { PAPER_LABEL } from "../../../../../../packages/engine/src/office/types";
import { useWorkspace } from "../context";
import { ICON_STROKE } from "../Sidebar";
import { PositionLogo } from "../tabs/PositionLogo";
import { FALCON_COLOR, TwinChart, YOURS_COLOR, useTwinHistory } from "./TwinChart";
import { useDuo } from "./duo-store";

/**
 * The Today page's portfolio card, "Falcon vs Yours", beside the main column
 * on wide panes (under it on narrow ones; placed by TodayHome). Two
 * portfolios side by side: the member's, and Falcon Duo, a paper copy of it
 * that Falcon improves in the member's own style (the Analyst Office's Twin).
 * While Duo is off (duo-store.ts) the card shows only the member's side and a
 * quiet Start Duo, which opens the Activate popup at the top of Today. Once
 * on, until Falcon's first changes, it shows the member's portfolio on both
 * sides (lib/workspace/twin.ts falconTwin: same holdings, weights and value,
 * so the two match and "vs. You" is 0.00%); then Falcon Duo's own value,
 * weights and returns from the server (the equity answer's `falcon`), its
 * last trade named under the table with "On paper, not advice". The menu
 * beside the eye pauses, resumes or resets Duo (reset asks first). Nothing
 * here trades or advises.
 *
 * Top to bottom: both values; the chart (TwinChart.tsx: the member's real
 * history from their saved holdings x market prices, both lines ending at
 * the live totals) with its ranges (a range longer than the history is
 * disabled; All starts the day the portfolio was first saved); Portfolio
 * Value with the day's move, both returns (since what was paid when every
 * position has a cost basis, else over the range, tagged with it) and their
 * difference; the holdings with each portfolio's weight. Under it: the
 * positions without a cost basis (with a small form to add what was paid, on
 * screenshot and CSV accounts), which prices the values use, and where the
 * chart starts. The same stored holdings, live prices and logos as the rest
 * of the app (useWorkspace().holdings, lib/workspace/positions-view.ts);
 * every figure comes from code, never a model, and stays in this browser and
 * Falcon's server. The eye hides the money amounts (percentages stay),
 * remembered in this browser.
 */

const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-line/20";
const TONE_CLASS = { up: "text-up", down: "text-down", flat: "text-quiet" } as const;
/** Holding, Falcon, You: fixed number columns so the rows line up. */
const COLS = "grid grid-cols-[minmax(0,1fr)_72px_48px] items-center gap-x-2";
/** Holding, You: while Falcon Duo is off. */
const COLS_SOLO = "grid grid-cols-[minmax(0,1fr)_48px] items-center gap-x-2";
/** The Portfolio table's heights in px (header h-6, rows min-h-[34px]) and the rows it always shows beside the main column. */
const TABLE_HEAD_H = 24;
const ROW_H = 34;
const TABLE_MIN_ROWS = 3;
/** The chart's height beside the main column: 124px, down to 64px only once the table is down to its three rows. */
const CHART_H = 124;
const CHART_MIN_H = 64;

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

/** Whether the card's eye hides money amounts; the Today feed follows it too. */
export function useHiddenValues(): boolean {
  return useSyncExternalStore(subscribeHidden, readHidden, () => false);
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

/** The member's side of the comparison, from the overview: value, the day's move, the return since bought, and every holding's weight. */
export function yourSide(model: TodayPositionsModel): TwinSide {
  const day = model.indicator?.today ?? null;
  const holdings: TwinHolding[] = [
    ...model.groups
      .flatMap((g) => g.rows)
      .filter((r) => r.value !== null)
      .map((r) => ({ key: r.key, kind: r.kind, symbol: r.symbol, ticker: r.ticker, label: r.label, weight: r.weight })),
    ...model.cash.map((c) => ({ key: `cash:${c.currency}`, kind: "cash", symbol: c.currency, ticker: null, label: c.currency, weight: c.weight ?? null })),
  ];
  return {
    value: model.total ?? 0,
    day: day ? { amount: day.amount, pct: day.pct } : null,
    costReturn: model.allTime?.source === "live" ? model.allTime.pct : null,
    allTime: model.allTime,
    holdings,
  };
}

const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Dec 17", "Dec 17, 2025" in another year. */
function dateText(t: number): string {
  const d = new Date(t);
  return d.getFullYear() === new Date().getFullYear() ? `${MONTH_SHORT[d.getMonth()]} ${d.getDate()}` : `${MONTH_SHORT[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
}

const RANGE_WORDS: Record<TwinRange, string> = { "1D": "the day", "7D": "the past 7 days", "1M": "the past month", "3M": "the past 3 months", "1Y": "the past year", All: "all of your history" };

/**
 * `column`: beside the main column, where the card is held to the window's height and only the Portfolio table and
 * the notes under it scroll, the table's header sticking to their top (the card itself scrolls only on a window too
 * short for three rows and a 64px chart); else full width under the main column, nothing scrolling inside, the
 * company names shown beside the tickers.
 */
export function TodayPositions({ model, surface, column }: { model: TodayPositionsModel; surface: string; column: boolean }) {
  const { openTicker, holdings, saveImport } = useWorkspace();
  const hidden = useHiddenValues();
  const duo = useDuo();
  // Off (or not known yet, or nothing in US dollars to copy): only the member's side.
  const solo = duo.state !== "on" && duo.state !== "paused";
  const cur = model.currency;
  // The account's first day and Falcon's side, kept while another range loads, for the range buttons and the values.
  const [firstAt, setFirstAt] = useState<number | null>(null);
  const [keptFalcon, setKeptFalcon] = useState<FalconAnswer | null>(null);
  const [picked, setPicked] = useState<TwinRange>(DEFAULT_TWIN_RANGE);
  const on = twinRangesOn(firstAt, Date.now());
  const range: TwinRange = on[picked] ? picked : "All";
  const { answer, loading } = useTwinHistory(range, cur, true);
  useEffect(() => {
    if (!answer) return;
    setFirstAt(answer.firstAt);
    if (answer.falcon !== undefined) setKeptFalcon(answer.falcon);
  }, [answer]);
  const falcon = answer ? answer.falcon ?? null : keptFalcon;
  const twin = useMemo(() => falconTwin(yourSide(model), falcon, cur), [model, falcon, cur]);
  const rows = useMemo(() => twinRows(twin.falcon.holdings, twin.yours.holdings), [twin]);
  const names = useMemo(() => new Map(model.groups.flatMap((g) => g.rows).map((r) => [r.key, r.name])), [model.groups]);
  const lastTrade = twin.source === "twin" ? falcon?.trades[0] ?? null : null;
  const curves = useMemo(() => (answer ? twinCurves(answer.points, twin, Math.max(answer.at, Date.now()), answer.firstAt) : null), [answer, twin]);
  const drawn = curves !== null && curves.points.length > 1;
  const returns = twinReturns(twin, drawn ? curves : null);

  const editable = model.missing.filter((m) => m.editable);
  const day = model.indicator?.today ?? null;
  const big = (v: number) => (hidden ? HIDDEN : money(v, cur, { digits: Math.abs(v) >= 100_000 ? 0 : 2 }));
  const rangeTag = returns.basis === "range" ? range : null;
  const rangeTitle = `The change over ${RANGE_WORDS[range]}${range === "All" && firstAt ? `, since ${dateText(firstAt)}` : ""}. With what you paid for every holding, this shows the return since you bought.`;
  const allTime = twin.yours.allTime;
  const allTimeTitle = allTime
    ? allTime.source === "live"
      ? "Since what you paid, at the prices below"
      : `As your screenshot showed it${allTime.asOf ? ` on ${dateText(Date.parse(allTime.asOf))}` : ""}`
    : undefined;
  const historyNote = range === "All" && drawn && firstAt !== null ? `Chart since ${dateText(firstAt)}, when your portfolio was first saved.` : null;
  const chartH = useChartHeight(column);

  return (
    <section aria-label="Falcon vs Yours" className={`flex min-h-0 flex-col rounded-xl ${surface} ${column ? "overflow-y-auto" : ""}`}>
      <div className="shrink-0 px-4 pt-3.5">
        <div className="flex items-center justify-between">
          {/* The tooltip is placed from this row's left edge, so it stays inside the card (which clips what overflows it). */}
          <div className="relative flex items-center gap-1">
            <h2 className="text-fs-12 font-semibold uppercase tracking-[0.06em] text-quiet">Falcon vs Yours</h2>
            <InfoTip
              text={
                solo
                  ? "Falcon makes a paper copy of your portfolio and tries to improve it in your own style: the same kinds of assets, a similar level of risk, and your reasons for each stock. Every change comes with an explanation, and you'll see side by side how the copy does against yours."
                  : twin.source === "twin"
                    ? `Falcon Duo is a paper copy of your portfolio that Falcon improves in your own style: the same kinds of assets, a similar level of risk, and your reasons for each stock. Every change comes with an explanation. ${PAPER_LABEL}.`
                    : "Falcon Duo is a paper copy of your portfolio that Falcon improves in your own style: the same kinds of assets, a similar level of risk, and your reasons for each stock. Until Falcon makes its first changes, both sides show yours."
              }
            />
          </div>
          <div className="-mr-1.5 flex items-center">
          {solo ? null : <DuoMenu paused={duo.state === "paused"} busy={duo.busy} onChoose={(c) => void duo.choose(c)} />}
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
        </div>
        <div className="mt-1 grid grid-cols-2 gap-3">
          {solo ? (
            duo.state === "off" ? <DuoStart onStart={duo.open} /> : null
          ) : (
            <BigValue value={big(twin.falcon.value)} label="Falcon Duo" color={FALCON_COLOR} tag={duo.state === "paused" ? "Paused" : null} />
          )}
          <BigValue value={big(twin.yours.value)} label="Yours" color={YOURS_COLOR} />
        </div>
      </div>

      {/* Beside the main column the chart gives way (to 64px) only after the table is down to three rows. */}
      <div
        ref={chartH.ref}
        className={`mt-2.5 px-4 ${column ? "overflow-hidden" : "shrink-0"}`}
        style={column ? { flex: `0 1 ${CHART_H}px`, minHeight: CHART_MIN_H } : undefined}
      >
        {drawn ? (
          <TwinChart curves={curves} range={range} currency={cur} hidden={hidden} height={column ? chartH.height : 180} solo={solo} />
        ) : (
          <div className="flex items-center justify-center px-4 text-center text-fs-12 leading-fs-18 text-quiet" style={{ height: column ? chartH.height : 180 }}>
            {loading || !answer ? "Loading" : "Your chart starts when your portfolio is saved."}
          </div>
        )}
      </div>

      <div role="radiogroup" aria-label="Range" className="mt-2 flex shrink-0 gap-1 px-4">
        {TWIN_RANGES.map((r) => {
          const off = !on[r];
          const title = off
            ? `Your history starts ${firstAt !== null ? dateText(firstAt) : "later"}, so ${r} isn't full yet. All shows everything since then.`
            : r === "All" && firstAt !== null
              ? `Since ${dateText(firstAt)}, when your portfolio was first saved`
              : undefined;
          return (
            <button
              key={r}
              type="button"
              role="radio"
              aria-checked={r === range}
              disabled={off}
              onClick={() => setPicked(r)}
              title={title}
              className={`h-7 flex-1 rounded-full text-fs-12 font-medium tabular-nums transition-colors ${
                r === range ? "bg-fore text-surface" : off ? "cursor-default text-faint opacity-60" : "text-quiet hover:bg-line/[0.06] hover:text-fore"
              } ${FOCUS}`}
            >
              {r}
            </button>
          );
        })}
      </div>

      {solo ? (
        <div className="mx-4 mt-2.5 grid shrink-0 grid-cols-2 border-t border-line/[0.08]">
          <Stat label="Portfolio Value" title="Yours, cash included" className="border-r pr-3">
            <span className="text-fore">{big(twin.yours.value)}</span>
            {twin.yours.day ? (
              <Sub title={day?.when === "last session" ? "The last session's change" : "Today's change"}>
                <span className={TONE_CLASS[flat(twin.yours.day.amount)]}>
                  {hidden ? pctText(twin.yours.day.pct, 2) : `${signedMoney(twin.yours.day.amount, cur)} ${pctText(twin.yours.day.pct, 2)}`}
                </span>{" "}
                1D
              </Sub>
            ) : null}
          </Stat>
          <Stat label="Your Return" tag={rangeTag} title={returns.basis === "cost" ? "Your return since what you paid, at the prices below" : rangeTitle} className="pl-3">
            <Ret pct={returns.yours} />
            {allTime && !hidden ? (
              <Sub title={allTimeTitle}>
                <span className={TONE_CLASS[flat(allTime.amount)]}>{signedMoney(allTime.amount, cur)}</span> all time
              </Sub>
            ) : null}
          </Stat>
        </div>
      ) : (
      <div className="mx-4 mt-2.5 grid shrink-0 grid-cols-2 border-t border-line/[0.08]">
          <Stat label="Portfolio Value" title="Falcon Duo, cash included" className="border-b border-r pr-3">
            <span className="text-fore">{big(twin.falcon.value)}</span>
            {twin.falcon.day ? (
              <Sub title={day?.when === "last session" ? "The last session's change" : "Today's change"}>
                <span className={TONE_CLASS[flat(twin.falcon.day.amount)]}>
                  {hidden ? pctText(twin.falcon.day.pct, 2) : `${signedMoney(twin.falcon.day.amount, cur)} ${pctText(twin.falcon.day.pct, 2)}`}
                </span>{" "}
                1D
              </Sub>
            ) : null}
          </Stat>
          <Stat label="Total Return" tag={rangeTag} title={returns.basis === "cost" ? "Falcon Duo's return since what was paid, at the prices below" : rangeTitle} className="border-b pl-3">
            <Ret pct={returns.falcon} />
          </Stat>
          <Stat label="Your Return" tag={rangeTag} title={returns.basis === "cost" ? "Your return since what you paid, at the prices below" : rangeTitle} className="border-r pr-3">
            <Ret pct={returns.yours} />
            {allTime && !hidden ? (
              <Sub title={allTimeTitle}>
                <span className={TONE_CLASS[flat(allTime.amount)]}>{signedMoney(allTime.amount, cur)}</span> all time
              </Sub>
            ) : null}
          </Stat>
          <Stat label="vs. You" title="Falcon Duo's return minus yours, in percentage points" className="pl-3">
            <Ret pct={returns.vs} />
          </Stat>
        </div>
  
      )}

      <h3 className="mt-2.5 shrink-0 px-4 text-fs-13 font-semibold text-fore">Portfolio</h3>
      {/* Beside the main column only this part scrolls, and only when it does not fit: the table (its header sticking to
          the top) and the notes under it. It takes the height the rest of the card leaves, never more than it needs (no
          empty space) and never less than the header and three rows. Its large shrink factor makes it give way before
          the chart does. */}
      <div
        className={`mt-1 ${column ? "overflow-y-auto overscroll-contain" : ""}`}
        style={column ? { flex: "0 1000 auto", minHeight: TABLE_HEAD_H + Math.min(rows.length, TABLE_MIN_ROWS) * ROW_H } : undefined}
      >
        <div role="table" aria-label="Portfolio" className="px-4 pb-3 text-fs-13 leading-fs-20 tabular-nums">
          <div role="row" className={`${solo ? COLS_SOLO : COLS} h-6 pb-1 text-fs-12 text-quiet ${column ? "sticky top-0 z-[1] -mx-2 bg-surface px-2 dark:bg-raised" : ""}`}>
            <span role="columnheader">Holding</span>
            {solo ? null : (
              <span role="columnheader" className="text-right">
                Falcon
              </span>
            )}
            <span role="columnheader" className="text-right">
              You
            </span>
          </div>
          {rows.map((r) => (
            <HoldingRow key={r.holding.key} row={r} name={column ? null : names.get(r.holding.key) ?? null} openTicker={openTicker} solo={solo} />
          ))}
        </div>

        {model.missing.length || model.prices || historyNote || lastTrade ? (
          <div className="border-t border-line/[0.06] px-4 py-2.5 text-fs-12 leading-fs-18 text-quiet">
            {lastTrade ? (
              <p className={model.missing.length || model.prices || historyNote ? "mb-1" : undefined}>
                Falcon Duo&apos;s last trade: {lastTrade.verb} <span className="font-medium text-fore-4">{lastTrade.ticker}</span> on {dateText(lastTrade.at)}. {PAPER_LABEL}.
              </p>
            ) : null}
            {model.missing.length ? <MissingCostNote missing={model.missing} editable={editable} data={holdings.data} saveImport={saveImport} /> : null}
            {model.prices ? (
              <p className={model.missing.length ? "mt-1" : undefined} title="Values use these prices, so they can differ a little from your broker's app.">
                {model.prices}
              </p>
            ) : null}
            {historyNote ? <p className={model.missing.length || model.prices ? "mt-1" : undefined}>{historyNote}</p> : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}

const flat = (n: number): "up" | "down" | "flat" => (Math.abs(n) < 0.005 ? "flat" : tone(n));

/** The chart box's height beside the main column, measured, as the box shrinks on short windows; 124px elsewhere. */
function useChartHeight(column: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(CHART_H);
  useEffect(() => {
    const el = ref.current;
    if (!el || !column) {
      setHeight(CHART_H);
      return;
    }
    const measure = () => setHeight(Math.max(CHART_MIN_H, Math.min(CHART_H, Math.floor(el.clientHeight))));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [column]);
  return { ref, height };
}

function BigValue({ value, label, color, tag = null }: { value: string; label: string; color: string; tag?: string | null }) {
  return (
    <div className="min-w-0">
      <div className="truncate text-fs-20 font-semibold leading-fs-28 text-fore tabular-nums">{value}</div>
      <div className="flex items-center gap-1.5 text-fs-12 text-quiet">
        <span aria-hidden className="h-2 w-2 rounded-full" style={{ background: color }} />
        {label}
        {tag ? <span className="rounded bg-line/[0.06] px-1 text-fs-10.5 font-medium leading-fs-15 text-fore-4">{tag}</span> : null}
      </div>
    </div>
  );
}

/** Falcon Duo's place while it is off: a quiet Start Duo, which opens the Activate popup at the top of Today. */
function DuoStart({ onStart }: { onStart: () => void }) {
  return (
    <div className="min-w-0">
      <button
        type="button"
        onClick={onStart}
        className={`inline-flex h-7 items-center rounded-md border border-line/[0.12] px-2.5 text-fs-13 font-medium text-fore transition-colors hover:bg-line/[0.05] ${FOCUS}`}
      >
        Start Duo
      </button>
      <div className="flex items-center gap-1.5 text-fs-12 text-quiet">
        <span aria-hidden className="h-2 w-2 rounded-full" style={{ background: FALCON_COLOR }} />
        Falcon Duo
      </div>
    </div>
  );
}

/**
 * Falcon Duo's menu beside the eye: Pause Duo or Resume Duo, and Reset Duo,
 * which asks once more before it starts Duo over from the portfolio as it is
 * now (the old trades stay on record). Closes on a choice, Escape or a click
 * outside.
 */
function DuoMenu({ paused, busy, onChoose }: { paused: boolean; busy: boolean; onChoose: (c: "pause" | "resume" | "reset") => void }) {
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  const pick = (c: "pause" | "resume" | "reset") => {
    setOpen(false);
    setConfirm(false);
    onChoose(c);
  };
  const item = `flex h-8 w-full items-center rounded-md px-2.5 text-left text-fs-13 text-fore transition-colors hover:bg-line/[0.06] disabled:opacity-40 ${FOCUS}`;
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => {
          setOpen((o) => !o);
          setConfirm(false);
        }}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Falcon Duo options"
        title="Falcon Duo options"
        className={`inline-flex h-7 w-7 items-center justify-center rounded-md text-quiet transition-colors hover:bg-line/[0.06] hover:text-fore ${FOCUS}`}
      >
        <MoreHorizontal width={15} height={15} strokeWidth={ICON_STROKE} aria-hidden />
      </button>
      {open ? (
        <div role="menu" className="absolute right-0 top-8 z-30 w-[176px] rounded-lg border border-line/[0.08] bg-raised p-1 shadow-[0_8px_24px_-8px_rgba(0,0,0,0.25)]">
          {confirm ? (
            <div className="px-2.5 pb-1.5 pt-2">
              <p className="text-fs-13 font-medium text-fore">Reset Duo?</p>
              <div className="mt-2 flex gap-1.5">
                <button type="button" role="menuitem" disabled={busy} onClick={() => pick("reset")} className={`inline-flex h-7 items-center rounded-md bg-fore px-2.5 text-fs-12.5 font-medium text-surface disabled:opacity-40 ${FOCUS}`}>
                  Reset
                </button>
                <button type="button" role="menuitem" onClick={() => setConfirm(false)} className={`inline-flex h-7 items-center rounded-md px-2.5 text-fs-12.5 font-medium text-fore hover:bg-line/[0.06] ${FOCUS}`}>
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <>
              <button type="button" role="menuitem" disabled={busy} onClick={() => pick(paused ? "resume" : "pause")} className={item}>
                {paused ? "Resume Duo" : "Pause Duo"}
              </button>
              <button type="button" role="menuitem" disabled={busy} onClick={() => setConfirm(true)} className={item}>
                Reset Duo
              </button>
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}

/** The one info icon: what the comparison is, on hover or focus; its tooltip placed by the nearest positioned parent. */
function InfoTip({ text }: { text: string }) {
  return (
    <span className="group inline-flex">
      <button type="button" aria-label={text} className={`inline-flex h-5 w-5 items-center justify-center rounded-full text-faint transition-colors hover:text-fore ${FOCUS}`}>
        <Info width={13} height={13} strokeWidth={1.75} aria-hidden />
      </button>
      <span
        role="tooltip"
        className="pointer-events-none absolute left-0 top-full z-20 mt-1 hidden w-[248px] rounded-md bg-solid px-2.5 py-2 text-fs-12 leading-fs-17 text-solid-ink shadow-md group-focus-within:block group-hover:block"
      >
        {text}
      </span>
    </span>
  );
}

function Stat({ label, tag = null, title, className, children }: { label: string; tag?: string | null; title: string; className: string; children: ReactNode }) {
  return (
    <div className={`min-w-0 border-line/[0.08] py-2 ${className}`}>
      <div className="flex items-center gap-1 text-fs-12 text-quiet" title={title}>
        {label}
        {tag ? <span className="rounded bg-line/[0.06] px-1 text-fs-10.5 font-medium leading-fs-15 text-fore-4">{tag}</span> : null}
      </div>
      <div className="mt-0.5 text-fs-15 font-semibold leading-fs-22 tabular-nums">{children}</div>
    </div>
  );
}

function Sub({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <div className="truncate text-fs-11.5 font-normal leading-fs-17 text-quiet" title={title}>
      {children}
    </div>
  );
}

/** "↗ +14.60%" in the move's colour; "0.00%" flat; "-" when not known. */
function Ret({ pct }: { pct: number | null }) {
  if (pct === null) return <span className="text-quiet">-</span>;
  const t = Math.abs(pct) < 0.005 ? "flat" : tone(pct);
  const Arrow = t === "down" ? ArrowDownRight : ArrowUpRight;
  return (
    <span className={`inline-flex items-center gap-1 ${TONE_CLASS[t]}`}>
      {t === "flat" ? null : <Arrow width={14} height={14} strokeWidth={2.25} aria-hidden />}
      {pctText(t === "flat" ? 0 : pct, 2)}
    </span>
  );
}

/** A small pie of a weight, in Falcon's orange. */
function WeightPie({ weight }: { weight: number }) {
  const f = Math.min(1, Math.max(0, weight / 100));
  const r = 5;
  const a = f * 2 * Math.PI;
  const x = 6 + r * Math.sin(a);
  const y = 6 - r * Math.cos(a);
  return (
    <svg width={12} height={12} viewBox="0 0 12 12" aria-hidden className="shrink-0">
      <circle cx={6} cy={6} r={r} fill="rgb(var(--f-line) / 0.1)" />
      {f >= 0.999 ? <circle cx={6} cy={6} r={r} fill={FALCON_COLOR} /> : f > 0 ? <path d={`M6,6 L6,1 A${r},${r} 0 ${f > 0.5 ? 1 : 0} 1 ${x.toFixed(2)},${y.toFixed(2)} Z`} fill={FALCON_COLOR} /> : null}
    </svg>
  );
}

function HoldingRow({ row, name, openTicker, solo }: { row: TwinRow; name: string | null; openTicker: (t: string) => void; solo: boolean }) {
  const h = row.holding;
  const onOpen = h.ticker ? () => openTicker(h.ticker!) : null;
  const sym = currencySymbol(h.symbol) ?? h.symbol.slice(0, 1);
  return (
    <div role="row" onClick={onOpen ?? undefined} className={`${solo ? COLS_SOLO : COLS} -mx-2 min-h-[34px] rounded-lg px-2 ${onOpen ? "cursor-pointer hover:bg-line/[0.035]" : ""}`}>
      <span role="cell" className="flex min-w-0 items-center gap-2">
        {h.kind === "cash" ? (
          <span aria-hidden className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded bg-line/[0.07] text-[9.5px] font-semibold leading-none text-fore-4">
            {sym.slice(-1)}
          </span>
        ) : (
          <PositionLogo row={h} size={16} />
        )}
        {onOpen ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpen();
            }}
            className={`min-w-0 truncate rounded font-semibold text-fore ${name ? "shrink-0" : ""} ${FOCUS}`}
            title={name ? `${h.label}, ${name}` : h.label}
          >
            {h.label}
          </button>
        ) : (
          <span className={`min-w-0 truncate font-semibold text-fore ${name ? "shrink-0" : ""}`}>{h.kind === "cash" ? `Cash ${h.label}` : h.label}</span>
        )}
        {name ? <span className="min-w-0 truncate text-quiet">{name}</span> : null}
      </span>
      {solo ? null : (
        <span role="cell" className="flex items-center justify-end gap-1.5 text-fore">
          {row.falcon === null ? (
            <span className="text-quiet">-</span>
          ) : (
            <>
              <WeightPie weight={row.falcon} />
              {weightText(row.falcon)}
            </>
          )}
        </span>
      )}
      <span role="cell" className={`text-right ${row.yours === null ? "text-quiet" : "text-fore-4"}`}>
        {row.yours === null ? "-" : weightText(row.yours)}
      </span>
    </div>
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
