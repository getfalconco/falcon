"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import { pickAlert } from "@/lib/markets/alerts";
import { longDate } from "@/lib/markets/ask";
import { DEFAULT_TABS, MARKETS, MARKET_IDS, chartTabs, localDate, marketForTicker, nextDay, rankMarkets, sessionStatus, tradedToday, type MarketId } from "@/lib/markets/exchanges";
import { useExchanges, useNow, useOverview, useWeekCalendar } from "@/lib/markets/feed";
import { weekDays } from "@/lib/markets/week";
import { AlertCard, useClosedAlerts } from "./AlertCard";
import { chooseMainMarket, dismissMarketQuestion, setDetectedMarkets, useMainMarket } from "@/lib/markets/main-market";
import { useWorkspace } from "../context";
import { useTodayPositions } from "../today/TodayPositions";
import { CandleChart } from "./CandleChart";
import { Card, FOCUS, sessionText, viewerZone } from "./parts";
import { SectorHeat } from "./SectorHeat";
import { ThisWeek } from "./ThisWeek";
import { TopMovers } from "./TopMovers";
import { WhatsMoving } from "./WhatsMoving";
import { WorldStrip } from "./WorldStrip";

/**
 * The Markets page, built around the market the member invests in
 * (docs: "Falcon Markets sayfası – spesifikasyon", Dec 20, 2026):
 *
 *   alert    one card on a day that matters (lib/markets/alerts.ts), else none
 *   top      the exchange's candle chart (2/3) beside What's moving (1/3)
 *   middle   the selected exchange's sectors, top movers and this week
 *   bottom   the world's most followed indices; a card moves the chart
 *
 * The main market is the member's pick, else where most of their portfolio's
 * value trades (each holding's exchange from Yahoo, lib/markets/exchanges.ts),
 * else the S&P 500 after asking once. On a phone everything stacks: chart,
 * What's moving, then the rest.
 */
export function MarketsView() {
  const { portfolio, portfolioLoaded, openTicker } = useWorkspace();
  const { model } = useTodayPositions();
  const now = useNow(30_000);

  /* ---------------------------------------------- the member's markets */

  const holdings = useMemo(() => {
    const byTicker = new Map<string, number | null>();
    for (const r of model?.groups.flatMap((g) => g.rows) ?? []) if (r.ticker) byTicker.set(r.ticker, (byTicker.get(r.ticker) ?? 0) + (r.value ?? 0));
    for (const p of portfolio) if (!byTicker.has(p.ticker)) byTicker.set(p.ticker, model ? 0 : null);
    return byTicker;
  }, [model, portfolio]);
  const tickers = useMemo(() => [...holdings.keys()], [holdings]);
  const held = useMemo(() => new Set(tickers), [tickers]);
  const codes = useExchanges(tickers);
  const marketOf = useMemo(() => new Map(tickers.map((t) => [t, marketForTicker(t, codes?.[t] ?? null)])), [codes, tickers]);
  const detected = useMemo(
    () => (codes && portfolioLoaded ? rankMarkets(tickers.map((t) => ({ ticker: t, market: marketOf.get(t) ?? null, value: holdings.get(t) ?? null }))) : null),
    [codes, holdings, marketOf, portfolioLoaded, tickers],
  );
  useEffect(() => setDetectedMarkets(detected), [detected]);
  const mm = useMainMarket();
  const main = mm.main;
  const own = useMemo(() => new Set<MarketId>([...(detected ?? []), ...(mm.choice ? [mm.choice] : [])]), [detected, mm.choice]);

  /* ---------------------------------------------- the selected exchange */

  const [picked, setPicked] = useState<MarketId | null>(null);
  // A new main market (picked, or found in the portfolio) brings the chart to it.
  useEffect(() => setPicked(null), [main]);
  const market = picked ?? main;
  const [extra, setExtra] = useState<MarketId | null>(null);
  const tabs = useMemo(() => chartTabs(main, detected ?? [], extra), [detected, extra, main]);
  const top = useRef<HTMLDivElement>(null);
  const pick = (id: MarketId, scroll = false) => {
    setPicked(id);
    if (!DEFAULT_TABS.includes(id) && !(detected ?? []).includes(id) && id !== main) setExtra(id);
    if (scroll) top.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const heldHere = useMemo(() => tickers.filter((t) => marketOf.get(t) === market), [market, marketOf, tickers]);

  const overview = useOverview();
  const quotes = useMemo(() => overview.data?.quotes ?? {}, [overview.data]);
  const askFirst = portfolioLoaded && !detected?.length && mm.source === "default" && !mm.asked;

  /* ---------------------------------------------- this week, and today's alert */

  const days = useMemo(() => weekDays(now), [now]);
  const usTickers = useMemo(() => tickers.filter((t) => !t.includes(".")), [tickers]);
  const cal = useWeekCalendar(days[0]!, days[4]!, usTickers);
  const today = localDate(main, now);
  const moves = useMemo(() => new Map((model?.groups.flatMap((g) => g.rows) ?? []).filter((r) => r.ticker).map((r) => [r.ticker!, r.changePct ?? null])), [model]);
  const [closed, closeAlert] = useClosedAlerts();
  const alert = useMemo(() => {
    const events = cal.data?.events ?? [];
    const localTime = (e: (typeof events)[number]) => (e.allDay ? e.timeLabel : new Date(e.start).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }));
    return pickAlert(
      {
        today,
        tomorrow: nextDay(today),
        main,
        mainLabel: MARKETS[main].label,
        // A quote's day change is today's only once its exchange has traded today.
        holdings: tickers.flatMap((t) => {
          const m = marketOf.get(t);
          return m && tradedToday(m, now) ? [{ ticker: t, changePct: moves.get(t) ?? null }] : [];
        }),
        earnings: events.filter((e) => e.type === "earnings" && e.ticker && held.has(e.ticker)).map((e) => ({ ticker: e.ticker!, date: e.date, time: e.timeLabel })),
        macro: MARKETS[main].us ? events.filter((e) => e.type === "macro").map((e) => ({ title: e.title, date: e.date, time: localTime(e) })) : [],
        indexChangePct: tradedToday(main, now) ? quotes[main]?.changePct ?? null : null,
      },
      closed,
    );
  }, [cal.data, closed, held, main, marketOf, moves, now, quotes, tickers, today]);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto bg-[#FAFAF9] px-6 pb-10 pt-5 dark:bg-surface-3 max-lg:px-3 max-lg:pt-3">
      <div ref={top} className="mx-auto flex max-w-[1280px] scroll-mt-4 flex-col gap-4">
        {alert ? <AlertCard alert={alert} onClose={() => closeAlert(alert.id)} /> : null}
        {askFirst ? <AskMarket onPick={(id) => chooseMainMarket(id)} onSkip={dismissMarketQuestion} /> : null}

        <div className="flex flex-wrap gap-4">
          <div className="min-w-0 flex-[2_1_560px]">
            {mm.settled ? (
              <CandleChart tabs={tabs} own={own} market={market} onMarket={(id) => pick(id)} quote={quotes[market] ?? null} heldHere={heldHere} samplePortfolio={portfolioLoaded && tickers.length === 0} />
            ) : (
              // The member's market is not known yet (their holdings' exchanges are loading): no S&P 500 in the meantime.
              <section aria-label="Market chart" className="flex h-[452px] items-center justify-center rounded-xl border border-line/[0.08] bg-surface text-fs-13 text-quiet max-sm:h-[392px]">
                Loading your market…
              </section>
            )}
          </div>
          <div className="min-w-0 flex-[1_1_300px]">
            <WhatsMoving main={main} held={held} today={longDate(today)} />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 px-1">
          <h2 className="text-fs-17 font-semibold text-fore">{MARKETS[market].label}</h2>
          <MainMarketPicker main={main} source={mm.source} />
        </div>

        {MARKETS[market].us ? (
          <div className="flex flex-wrap gap-4">
            <SectorHeat sectors={overview.data?.sectors ?? null} loading={overview.loading} />
            <TopMovers movers={overview.data?.movers ?? null} loading={overview.loading} held={held} onTicker={openTicker} date={longDate(localDate("SPX", now))} />
            <ThisWeek held={held} days={days} cal={cal} />
          </div>
        ) : (
          <Card label={`${MARKETS[market].label} details`} dashed>
            <p className="text-fs-13 leading-fs-20 text-quiet">
              Sectors, top movers and the calendar for {MARKETS[market].label} are coming soon. Falcon covers them for the US markets today; the chart above is live for{" "}
              {MARKETS[market].exchange}.
            </p>
          </Card>
        )}

        <WorldStrip quotes={quotes} selected={market} onPick={(id) => pick(id, true)} nowMs={now} />
        {overview.data?.stale ? <p className="px-1 text-fs-11 text-quiet">Prices are the last saved ones; live data is unavailable right now.</p> : null}
      </div>
    </div>
  );
}

/** "Your market: Nasdaq ▾": the member's own pick, remembered in this browser; "Automatic" goes back to the portfolio's. */
function MainMarketPicker({ main, source }: { main: MarketId; source: "choice" | "portfolio" | "default" }) {
  return (
    <label className="flex items-center gap-2 text-fs-12 text-quiet">
      Your market
      <select
        value={source === "choice" ? main : "auto"}
        onChange={(e) => chooseMainMarket(e.target.value === "auto" ? null : (e.target.value as MarketId))}
        className={`h-8 rounded-lg border border-line/[0.1] bg-surface px-2 text-fs-12 text-fore dark:bg-raised ${FOCUS}`}
      >
        <option value="auto">{source === "choice" ? "Automatic" : `${MARKETS[main].label} (${source === "portfolio" ? "from your portfolio" : "default"})`}</option>
        {MARKET_IDS.map((id) => (
          <option key={id} value={id}>
            {MARKETS[id].label}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Asked once when there is no portfolio to read the market from; "Not now" keeps the S&P 500. */
function AskMarket({ onPick, onSkip }: { onPick: (id: MarketId) => void; onSkip: () => void }) {
  return (
    <Card label="Which market do you follow?" className="relative">
      <button type="button" aria-label="Not now" onClick={onSkip} className={`absolute right-3 top-3 inline-flex h-7 w-7 items-center justify-center rounded-full text-quiet hover:bg-line/[0.06] hover:text-fore ${FOCUS}`}>
        <X size={15} />
      </button>
      <h2 className="text-fs-15 font-semibold text-fore">Which market do you follow?</h2>
      <p className="mt-0.5 text-fs-13 text-quiet">Falcon puts it first: the chart, the news and the movers. Connect a portfolio and it finds it for you.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {DEFAULT_TABS.map((id) => (
          <button key={id} type="button" onClick={() => onPick(id)} className={`h-8 rounded-full border border-line/[0.12] px-3 text-fs-13 text-fore transition-colors hover:bg-line/[0.05] ${FOCUS}`}>
            {MARKETS[id].label}
          </button>
        ))}
        <button type="button" onClick={onSkip} className={`h-8 rounded-full px-3 text-fs-13 text-quiet hover:text-fore ${FOCUS}`}>
          Not now
        </button>
      </div>
    </Card>
  );
}

/** The page header's badge: the member's main market and its session ("Nasdaq · Pre-market · opens in 2h 58m"). */
export function MarketsBadge() {
  const { main, settled } = useMainMarket();
  const now = useNow(30_000);
  if (!settled) return null;
  const s = sessionStatus(main, now);
  const dot = s.state === "open" ? "bg-up" : s.state === "pre" ? "bg-iris" : "bg-quiet";
  const box = s.state === "open" ? "bg-up/[0.1] text-up" : s.state === "pre" ? "bg-iris/[0.1] text-iris" : "bg-line/[0.06] text-quiet";
  return (
    <span
      title={`Times in your time zone (${viewerZone()})`}
      className={`ml-2 inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-fs-12 font-medium max-sm:max-w-[60vw] max-sm:truncate ${box}`}
    >
      <span className={`h-[7px] w-[7px] shrink-0 rounded-full ${dot}`} />
      {MARKETS[main].label} · {sessionText(s, now)}
    </span>
  );
}
