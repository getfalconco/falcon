"use client";

import { useMemo, useState } from "react";
import { MARKETS_DEMO } from "@/lib/features";
import { askMover } from "@/lib/markets/ask";
import { whyFor } from "@/lib/markets/fixture";
import type { Mover, MoverTab } from "@/lib/markets/types";
import { askFalconAI } from "../lab/app-bridge";
import { AskWhy, Card, CardTitle, DemoTag, FOCUS, YoursTag, num, pct, tone } from "./parts";

const TABS: Array<{ id: MoverTab; label: string }> = [
  { id: "gainers", label: "Gainers" },
  { id: "losers", label: "Losers" },
  { id: "unusual", label: "Unusual volume" },
];

/**
 * US top movers (Yahoo's screeners, names trading at least 500K shares), in
 * three tabs, the member's holdings first and lightly highlighted. Every row
 * has a "Why?" button that asks Falcon AI; with MARKETS_DEMO on, the Why
 * column also shows Falcon's sample note. The table scrolls sideways on a phone.
 */
export function TopMovers({
  movers,
  loading,
  held,
  onTicker,
  date,
}: {
  movers: Record<MoverTab, Mover[]> | null;
  loading: boolean;
  held: ReadonlySet<string>;
  onTicker: (t: string) => void;
  /** Today, for the questions ("Dec 18, 2026"). */
  date: string;
}) {
  const [tab, setTab] = useState<MoverTab>("gainers");
  const rows = useMemo(() => {
    const list = movers?.[tab] ?? [];
    return [...list.filter((m) => held.has(m.ticker)), ...list.filter((m) => !held.has(m.ticker))];
  }, [held, movers, tab]);
  return (
    <Card label="Top movers" className="flex-[2_1_480px]">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <CardTitle>Top movers</CardTitle>
        <div role="tablist" aria-label="Movers" className="flex gap-1 rounded-lg bg-line/[0.05] p-[3px]">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={t.id === tab}
              onClick={() => setTab(t.id)}
              className={`min-h-8 rounded-md px-3 text-fs-12 transition-colors ${FOCUS} ${
                t.id === tab ? "bg-surface font-semibold text-fore shadow-[0_1px_2px_rgba(0,0,0,0.06)] dark:bg-raised" : "font-medium text-quiet hover:text-fore"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>
      <div className="-mx-4 mt-2 overflow-x-auto px-4 sm:-mx-5 sm:px-5">
        <table className={`w-full border-separate border-spacing-0 text-fs-13 ${MARKETS_DEMO ? "min-w-[600px]" : "min-w-[420px]"}`}>
          <thead>
            <tr className="text-left text-fs-11 font-semibold uppercase tracking-[0.04em] text-quiet">
              <th scope="col" className="border-b border-line/[0.08] py-2.5 pr-2 font-semibold">Ticker</th>
              <th scope="col" className="border-b border-line/[0.08] px-2 py-2.5 font-semibold">Price</th>
              <th scope="col" className="border-b border-line/[0.08] px-2 py-2.5 font-semibold">Change</th>
              <th scope="col" className={`border-b border-line/[0.08] py-2.5 pl-2 font-semibold ${MARKETS_DEMO ? "w-[48%]" : ""}`}>
                <span className="inline-flex items-center gap-1.5">
                  Why {MARKETS_DEMO ? <DemoTag title="Falcon's notes are sample text until the AI brief is connected" /> : null}
                </span>
              </th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {rows.map((m, i) => {
              const yours = held.has(m.ticker);
              const why = MARKETS_DEMO ? whyFor(m.ticker) : null;
              const last = i === rows.length - 1;
              const cell = `${last ? "" : "border-b border-line/[0.06]"} py-2.5 align-top ${yours ? "bg-iris/[0.05]" : ""}`;
              return (
                <tr key={m.ticker}>
                  <th scope="row" className={`${cell} pr-2 text-left font-semibold text-fore ${yours ? "rounded-l-md pl-1.5" : ""}`}>
                    <button type="button" onClick={() => onTicker(m.ticker)} title={m.name ?? m.ticker} className={`rounded hover:underline ${FOCUS}`}>
                      {m.ticker}
                    </button>
                    {yours ? (
                      <span className="ml-1.5 align-middle">
                        <YoursTag>Yours</YoursTag>
                      </span>
                    ) : null}
                    {m.name ? <div className="max-w-[140px] truncate text-fs-11 font-normal text-quiet">{m.name}</div> : null}
                  </th>
                  <td className={`${cell} px-2 text-fore`}>${num(m.price)}</td>
                  <td className={`${cell} px-2 font-semibold ${tone(m.changePct)}`}>{pct(m.changePct, 1)}</td>
                  <td className={`${cell} pl-2 font-sans text-fore-4 ${yours ? "rounded-r-md" : ""}`}>
                    {tab === "unusual" && m.relVolume !== null ? <span className="font-medium text-fore">{m.relVolume.toFixed(1)}× usual volume. </span> : null}
                    {why ? <span>{why} </span> : null}
                    <AskWhy variant="chip" className="align-middle" onClick={() => askFalconAI(askMover({ ticker: m.ticker, name: m.name, changePct: m.changePct, date }))} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!rows.length ? <p className="py-6 text-center text-fs-13 text-quiet">{loading ? "Loading movers…" : movers ? "Nothing here today." : "Movers are unavailable right now."}</p> : null}
      </div>
    </Card>
  );
}
