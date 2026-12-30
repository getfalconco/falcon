/** ONLY FOR TESTS. A small market counted by hand: Monday 1 June to Friday 12 June 2026. */
import { openAt, tradingDays } from "../../market";
import type { Body, EventType, Flow } from "../model";
import type { Ended, Pack } from "../pack";

export const HOUR = 3_600_000;
export const DAYS = tradingDays("2026-06-01", "2026-06-12");
/** So many hours after the open of a day. The close is at 6.5. */
export const at = (day: number, hours: number) => openAt(DAYS[day]) + hours * HOUR;

/** Lines like "ab", or "aby" and "abn" for the two ways out of a split. */
export const flow = (boxes: Record<string, Body>, ...lines: string[]): Flow => ({
  boxes: Object.entries(boxes).map(([id, body]) => ({ id, ...body })),
  lines: lines.map((l) => ({ from: l[0], to: l[1], ...(l[2] && { output: l[2] === "y" ? ("yes" as const) : ("no" as const) }) })),
});

type Small = { prices?: Record<string, [number, number][]>; splits?: Record<string, [number, number][]>; breaks?: Record<string, number[]>; ended?: Record<string, Ended>; /** Others beside the three, at 10 each. */ more?: string[] };
/** Three companies of one sector at 100, 50 and 20, where `prices` does not say otherwise. Events: company, moment, and what happened if it is no impairment. */
export function small(events: [ticker: string, at: number, type?: EventType][], { prices = {}, splits = {}, breaks = {}, ended, more = [] }: Small = {}, days = DAYS): Pack {
  const tickers = ["AAA", "BBB", "CCC", ...more];
  const price = (t: string, d: number, which: 0 | 1) => (prices[t] ? (prices[t][d]?.[which] ?? NaN) : ({ AAA: 100, BBB: 50, CCC: 20 }[t] ?? 10));
  const numbers = (of: (t: string, d: number) => number) => Float32Array.from(tickers.flatMap((t) => days.map((_, d) => of(t, d))));
  const ordered = [...events].sort((a, b) => a[1] - b[1]);
  return {
    ...{ days, sessions: tradingDays("2026-06-01", "2026-07-31"), opens: days.map(openAt), closes: days.map((d) => openAt(d) + 6.5 * HOUR) },
    ...{ tickers, names: tickers, sectors: tickers.map(() => "Energy"), first: tickers.map(() => 0), length: tickers.map(() => days.length), start: tickers.map((_, i) => i * days.length) },
    ...{ open: numbers((t, d) => price(t, d, 0)), close: numbers((t, d) => price(t, d, 1)), volume: numbers(() => 1e6), typical: numbers(() => 10e6) },
    ...{ splits: tickers.map((t) => splits[t] ?? []), breaks: tickers.map((t) => breaks[t] ?? []), index: days.map(() => 100), benchmark: null },
    recorded: ordered.map(([t, at, type = "impairment"]) => ({ type, company: tickers.indexOf(t), at })),
    filing: (n) => ({ id: `${ordered[n][0]}-${ordered[n][1]}`, text: "It happened.", url: `https://www.sec.gov/Archives/${ordered[n][0]}` }),
    offer: { boxes: { "event:impairment": "real", "event:late": "real" }, sectors: ["Energy"], details: false },
    lot: (company) => company,
    ...(ended && { ended: tickers.map((t) => ended[t] ?? null) }),
  };
}
