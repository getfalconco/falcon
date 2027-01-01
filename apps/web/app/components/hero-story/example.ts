/**
 * What the home page's scroll story shows: an invented company with invented
 * numbers. Prices are licensed for internal use, so nothing here may ever be
 * market data (app/page.test.ts). The closes and the past outcomes are drawn
 * from a seed; what the text says about them is counted from them.
 */

import { mulberry32 } from "./frames";

const TICKER = "EXMP";
const IMPLIED = 0.092;
const MODEL = 0.068;
const pct0 = (x: number) => `${Math.round(x * 100)}%`;
const pct1 = (x: number) => (x * 100).toFixed(1);

const rng = mulberry32(21);
const gauss = () => (rng() + rng() + rng() - 1.5) * 2;

/** 60 closes up to the report, then 10 after it that no step draws: they only keep the room on the right. */
const EVENT = 59;
const closes = (() => {
  const out = [100];
  for (let i = 1; i < 70; i++) out.push(out[i - 1]! * (1 + 0.0006 + gauss() * 0.011));
  return out;
})();

/** How 180 similar events went, positive when the stock moved the same way. */
const outcomes = Array.from({ length: 180 }, () => gauss() * 0.062 - 0.004);
const n = outcomes.length;
const hitRate = outcomes.filter((x) => x > 0).length / n;
/** The 95% Wilson interval of the hit rate. */
const [lo, hi] = (() => {
  const z = 1.96;
  const mid = (hitRate + (z * z) / (2 * n)) / (1 + (z * z) / n);
  const half = (z * Math.sqrt((hitRate * (1 - hitRate)) / n + (z * z) / (4 * n * n))) / (1 + (z * z) / n);
  return [mid - half, mid + half];
})();

const portfolio = [
  { ticker: TICKER, weight: 0.22 },
  { ticker: "AAPL", weight: 0.23 },
  { ticker: "MSFT", weight: 0.2 },
  { ticker: "NVDA", weight: 0.15 },
  { ticker: "AMD", weight: 0.2 },
].map((h) => ({ ...h, weightLabel: pct0(h.weight) }));

const quote = {
  before: "Total revenues for the third quarter were ",
  key: "$412.6 million",
  after: ", up from $349.7 million one year ago, an increase of 18% year over year.",
};

export const EXAMPLE = {
  ticker: TICKER,
  closes,
  eventIndex: EVENT,
  filed: "Dec 3, 16:05 ET, Example Corp files its",
  form: "8-K",
  quote,
  summary:
    "Example Corp grew third quarter revenue 18% from a year earlier to $412.6 million, and its finance chief said the results exceeded guidance on all metrics. Its outlook for the fourth quarter calls for total revenues between $411 and $414 million, about level with the quarter it just reported.",
  test: { n, hitLabel: pct0(hitRate), lo, hi, loLabel: pct0(lo), hiLabel: pct0(hi), outcomes, thisEvent: -0.135 },
  options: { implied: IMPLIED, model: MODEL, impliedLabel: pct1(IMPLIED), modelLabel: pct1(MODEL) },
  portfolio,
  weightLabel: portfolio[0]!.weightLabel,
  note: { time: "08:30", day: "Dec 4", headline: `Example Corp beat its own guidance. Options price a ${pct1(IMPLIED)}% move, Falcon expects ${pct1(MODEL)}%.` },
  sources: [
    { figure: quote.key, source: "8-K, Dec 3, 16:05 ET" },
    { figure: `${EVENT + 1} daily closes`, source: "Price data, Sep 10 to Dec 3" },
    { figure: `${n} past events`, source: "Earnings history, Jul 31 to Nov 11" },
    { figure: `${pct1(IMPLIED)}% and ${pct1(MODEL)}%`, source: "Options data, Dec 3, 15:45 ET" },
  ],
};
export type Example = typeof EXAMPLE;
