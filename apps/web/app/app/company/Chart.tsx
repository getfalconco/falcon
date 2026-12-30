"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { monthsBefore } from "../chart-range";
import Simple, { type Ahead } from "./Simple";
import Technical, { useDaily } from "./Technical";
import styles from "./company.module.css";
import { rangeOf } from "./daily";
import type { Mark } from "./marks";
import type { Closes } from "./prices";
import { TOOLS, useSetting, type Tool } from "./setting";

const RANGES = { "1M": 1, "6M": 6, "1Y": 12, All: 0 } as const;
type Range = keyof typeof RANGES;

/** A day on which one of the reader's workflows or the reader traded it: "You bought". */
export type Trade = { day: string; text: string; href: string };
/** Everything there is to see on one day. */
export type Shown = Mark & { trades: Trade[] };

const Tell = createContext<(trades: Trade[]) => void>(() => {});
/** The reader's own trades are counted after the page is there (later.tsx) and then join the chart. */
export function Trades({ all }: { all: Trade[] }) {
  const tell = useContext(Tell);
  useEffect(() => tell(all), [tell, all]);
  return null;
}

type Props = Closes & { marks: Mark[]; name: string; cik: string; ahead: Ahead | null; children?: ReactNode };

/** Only for those who may see prices: the page sends nobody else any closes. */
export default function Chart({ days, closes, cuts, marks, name, cik, ahead, children }: Props) {
  const last = closes.length - 1;
  const from = (range: Range) => (range === "All" ? 0 : Math.max(0, days.findIndex((d) => d >= monthsBefore(days[last], RANGES[range]))));
  const isThere = (range: Range) => range === "All" || days[0] <= monthsBefore(days[last], RANGES[range]);
  const [range, setRange] = useState<Range>(isThere("1Y") ? "1Y" : "All");
  const [{ technical, off }, put] = useSetting();
  const [trades, setTrades] = useState<Trade[]>([]);

  const own = new Map<number, Trade[]>();
  for (const trade of trades) {
    const at = days.indexOf(trade.day);
    if (at >= 0) own.set(at, [...(own.get(at) ?? []), trade]);
  }
  const shown: Shown[] = [...marks.map((m) => ({ ...m, trades: own.get(m.at) ?? [] })), ...[...own].filter(([at]) => !marks.some((m) => m.at === at)).map(([at, trades]) => ({ at, filed: [], trades }))].sort((a, b) => a.at - b.at);
  const first = Math.min(from(range), last - 1);
  // A line that would begin in the middle of the chart is not drawn, and its button says why. That goes by the candles
  // themselves: they can be fewer than the closes. Until they are there it says nothing.
  const daily = useDaily(cik, technical);
  const drawn = daily && daily !== "failed" ? rangeOf(daily.days, days[first], range === "All") : null;
  const isKnown = (tool: Tool) => tool === "volume" || !drawn || drawn.isKnown(tool);

  return (
    <>
      <div className={styles.controls}>
        <div role="group" aria-label="Kind of chart" className={styles.kinds}>
          {[false, true].map((kind) => (
            <button key={String(kind)} type="button" aria-pressed={kind === technical} onClick={() => put({ technical: kind, off })}>
              {kind ? "Technical" : "Simple"}
            </button>
          ))}
        </div>
        {technical && (
          <div role="group" aria-label="Tools" className={styles.tools}>
            {TOOLS.map(({ id, name }) => (
              <button key={id} type="button" aria-pressed={isKnown(id) && !off.includes(id)} disabled={!isKnown(id)} data-tool={id} onClick={() => put({ technical, off: off.includes(id) ? off.filter((t) => t !== id) : [...off, id] })}>
                <i aria-hidden />
                {isKnown(id) ? name : `${name}, too few days`}
              </button>
            ))}
          </div>
        )}
        <div role="group" aria-label="Range" className={styles.ranges}>
          {(Object.keys(RANGES) as Range[]).map((r) => (
            <button key={r} type="button" aria-pressed={r === range} disabled={!isThere(r)} onClick={() => setRange(r)}>
              {r}
            </button>
          ))}
        </div>
      </div>
      {technical ? <Technical daily={daily} name={name} first={drawn?.first ?? 0} off={off} shown={shown.map((m) => ({ ...m, day: days[m.at] }))} /> : <Simple {...{ days, closes, cuts, name, ahead, first }} marks={shown.filter((m) => m.at >= first)} />}
      <Tell.Provider value={setTrades}>{children}</Tell.Provider>
    </>
  );
}
