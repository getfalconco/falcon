/**
 * FOR TESTS ONLY, never on the page. The second sample: 15 trades in real companies, made by a fixed rule and a seed and
 * not a view on anything. demo-store.ts recognises it in rows saved then, so it must stay as it is.
 *
 * One trade for each company. The seed puts the companies in order, makes ten of them long and five short, and gives
 * each 40, 60, 80 or 100 trading days. One is decided every eighth trading day, half an hour after the close.
 */
import { mulberry32 } from "../components/hero-story/frames";
import type { DemoPortfolio } from "./demo-portfolio";
import { sessionOf, tradingDays } from "./market";
import type { Signal } from "./portfolio";
import { COMPANIES } from "./sample-trades";

const START = "2026-06-22";
const SEED = 20260622;
const EVERY = 8;
const HORIZONS = [40, 60, 80, 100];
const SHORTS = 5;
const HALF_HOUR = 1_800_000;

const REASON = "Sample trade. A fixed rule chose the company, the direction, the day and the length. It is not based on news, a filing or an opinion about the company.";

function sampleSignals(): Signal[] {
  const random = mulberry32(SEED);
  const shuffled = <T>(items: T[]) => {
    const list = [...items];
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
  };
  const tickers = shuffled(Object.keys(COMPANIES));
  const shorts = new Set(shuffled(tickers).slice(0, SHORTS));
  const days = tradingDays(START, "2026-12-24");
  return tickers.map((ticker, i) => ({
    id: `sample-2-${i + 1}`,
    ticker,
    company: COMPANIES[ticker].company,
    direction: shorts.has(ticker) ? "short" : "long",
    horizonDays: HORIZONS[Math.floor(random() * HORIZONS.length)],
    lockedAt: new Date(sessionOf(days[1 + i * EVERY]).at(-1)!.at + HALF_HOUR).toISOString(),
    reason: REASON,
  }));
}

export const secondSample = (): DemoPortfolio => ({ startingCash: 100_000, startDate: START, signals: sampleSignals() });
