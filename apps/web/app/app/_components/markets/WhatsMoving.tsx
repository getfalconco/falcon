"use client";

import { useMemo } from "react";
import { MARKETS_DEMO } from "@/lib/features";
import { askImpact } from "@/lib/markets/ask";
import { MARKETS, type MarketId } from "@/lib/markets/exchanges";
import { useHeadlines, useNow } from "@/lib/markets/feed";
import { BRIEF, orderBrief } from "@/lib/markets/fixture";
import { agoText, orderHeadlines } from "@/lib/markets/headlines";
import { askFalconAI } from "../lab/app-bridge";
import { AskWhy, Card, CardTitle, DemoTag, FOCUS, YoursTag } from "./parts";

type Line = { key: string; text: string; sources: { label: string; url: string }[]; yours: string | null; meta: string | null };

/**
 * What is moving markets, 3 to 5 lines with their sources: stories on the
 * member's holdings first ("In your portfolio · NVDA", lightly highlighted),
 * then their main market's, then the world's. Real data: stored headlines
 * (lib/markets/headlines.ts). With MARKETS_DEMO on: Falcon's sample brief.
 * Each line asks Falcon AI how it touches the member's holdings.
 */
export function WhatsMoving({ main, held, today }: { main: MarketId; held: ReadonlySet<string>; today: string }) {
  const now = useNow(60_000);
  const news = useHeadlines([...held], !MARKETS_DEMO);
  const lines = useMemo((): Line[] => {
    if (MARKETS_DEMO) return orderBrief(BRIEF.items, main, held).map((i) => ({ key: i.id, text: i.text, sources: i.sources, yours: i.yours, meta: null }));
    return orderHeadlines(news.personal, news.general, held, now).map((h) => ({ key: h.key, text: h.text, sources: [h.source], yours: h.yours, meta: agoText(h.at, now) }));
  }, [held, main, news.general, news.personal, now]);

  return (
    <Card label="What's moving markets" className="flex flex-col">
      <CardTitle right={MARKETS_DEMO ? <><span>{BRIEF.label}</span><DemoTag title="Falcon's AI brief is sample text until it is connected to the news feed" /></> : <span>Latest news</span>}>
        What&apos;s moving
      </CardTitle>
      {lines.length ? (
        <ol className="mt-3.5 flex flex-col gap-3">
          {lines.map((l, n) => (
            <li key={l.key} className={`-mx-2 flex gap-3 rounded-lg px-2 py-1.5 ${l.yours ? "bg-iris/[0.05]" : ""}`}>
              <span className="flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-md bg-line/[0.05] text-fs-12 font-semibold tabular-nums text-fore-4">{n + 1}</span>
              <div className="min-w-0">
                <p className="text-fs-14 leading-fs-21 text-fore">{l.text}</p>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  {l.yours ? <YoursTag>In your portfolio · {l.yours.replace(/\.[A-Z]+$/, "")}</YoursTag> : null}
                  {l.sources.map((s) => (
                    <a
                      key={s.url}
                      href={s.url}
                      target="_blank"
                      rel="noreferrer noopener"
                      className={`max-w-full truncate rounded-md border border-line/[0.1] px-2 py-0.5 text-fs-11 text-quiet transition-colors hover:border-line/[0.2] hover:text-fore ${FOCUS}`}
                    >
                      {s.label}
                    </a>
                  ))}
                  {l.meta ? <span className="text-fs-11 text-faint">{l.meta}</span> : null}
                </div>
                <AskWhy
                  className="mt-1.5"
                  label="How does this affect my holdings?"
                  onClick={() => askFalconAI(askImpact({ text: l.text, source: l.sources[0]?.label ?? "", market: MARKETS[main].label, date: today }))}
                />
              </div>
            </li>
          ))}
        </ol>
      ) : (
        <p className="mt-3 text-fs-13 leading-fs-20 text-quiet">
          {news.loading ? "Loading the news…" : news.failed ? "The news feed is unavailable right now." : "No major stories in the last few days."}
        </p>
      )}
    </Card>
  );
}
