"use client";

import { useMemo } from "react";
import { NOTHING_CLEARED, anyClearsBar, cardStrength, type RippleCard } from "@falcon/ripple";
import { buildTodaySummary, mixByType, touchesPortfolio } from "@/lib/workspace/feed";
import { useWorkspace } from "../context";
import { NetRing, SERIF, feedEmpty } from "../parts";
import { HowToReadButton, todaySentence } from "../explain";

/**
 * Today's feed summary for the compact (below lg) layout, CompactToday.tsx.
 * The desktop Dashboard (Today, Metrics) is an empty canvas while it is rebuilt.
 */

/** True when the feed is in and no card clears the publishing bar (only Watch-tier cards, or none). */
export function useNothingCleared(): boolean {
  const { feed, feedStatus } = useWorkspace();
  return feedStatus === "ready" && !anyClearsBar(feed?.cards ?? []);
}

export function useToday() {
  const { feed, portfolio } = useWorkspace();
  return useMemo(() => buildTodaySummary(feed, portfolio.map((f) => f.ticker)), [feed, portfolio]);
}

/** The empty "Hitting your portfolio" title; says so when only Watching cards touch the portfolio. */
export function usePortfolioEmptyTitle(): string {
  const { feed, feedStatus, portfolio, portfolioSet } = useWorkspace();
  const nothingCleared = useNothingCleared();
  const watching = useMemo(
    () => (feed?.cards ?? []).filter((c) => touchesPortfolio(c, portfolioSet) && cardStrength(c).level === "watching").length,
    [feed, portfolioSet],
  );
  if (!portfolio.length) return feedEmpty(feedStatus, "Your portfolio is empty");
  if (watching) {
    return feedEmpty(
      feedStatus,
      `Nothing backed by evidence touches your portfolio. ${watching === 1 ? "1 Sighting under Watching does" : `${watching} Sightings under Watching do`}.`,
    );
  }
  return feedEmpty(feedStatus, nothingCleared ? NOTHING_CLEARED : "Nothing is hitting your portfolio");
}

/** Rows in a "Latest sightings" list. */
export const LATEST_ROWS = 10;

/** The newest cards, all strength levels mixed, no one event type over half of them while others exist. */
export function latestMix(cards: readonly RippleCard[], rows: number): RippleCard[] {
  return mixByType(cards, rows).slice(0, rows);
}

/** Titles of the Today sections that list only cards backed by evidence (no Watching cards). */
export const EVIDENCE_TITLES = {
  portfolio: "Hitting your portfolio, backed by evidence",
  opportunities: "Opportunities, backed by evidence",
} as const;

function longDate(iso: string) {
  const d = new Date(`${iso}T12:00:00`);
  return d.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
}

/** The ring, today's one-sentence summary and the date: the top of Today. */
export function TodayHeader({ compact = false }: { compact?: boolean }) {
  const summary = useToday();
  const { feed, feedStatus, portfolioSet } = useWorkspace();
  const sentence = useMemo(() => todaySentence(feed?.cards ?? [], portfolioSet), [feed, portfolioSet]);
  const why = feedStatus === "ready" ? sentence : feedStatus === "loading" ? "Loading today's sightings." : "Today's sightings are not in yet.";
  return (
    <div className={`flex items-center ${compact ? "flex-col gap-5 text-center" : "gap-7"}`}>
      <NetRing value={summary.metric.value} size={compact ? 168 : 148} label={summary.metric.label} />
      <div className="min-w-0">
        <p className="text-fs-12 text-faint">{longDate(summary.date)}</p>
        <div className={`mt-1 flex items-center gap-2.5 ${compact ? "justify-center" : ""}`}>
          <h1 className="text-fs-26 leading-fs-34 text-fore" style={{ fontFamily: SERIF }}>
            Today
          </h1>
          <HowToReadButton />
        </div>
        <p className="mt-2 max-w-[440px] text-fs-14 leading-fs-21 text-fore-4">{why}</p>
      </div>
    </div>
  );
}
