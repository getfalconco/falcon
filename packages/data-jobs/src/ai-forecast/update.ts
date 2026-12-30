/** Asks about the stocks to which something happened, one after the other. Without a budget it only says which, why and what it would cost. */

import { BudgetError, SpendGuard } from "@falcon/collectors";
import { usualOf, worstOf, type Ask } from "./call.ts";
import { whyAsk } from "./due.ts";
import { makeForecast, readyOf } from "./forecast.ts";
import type { Input } from "./inputs.ts";
import type { Settings } from "./settings.ts";
import type { Start } from "./start.ts";
import type { Store } from "./store.ts";

/** The owner's words: "the stocks I follow, at most 50". */
export const MOST_STOCKS = 50;
export const atMost = (ciks: readonly number[]): number[] => [...new Set(ciks)].slice(0, MOST_STOCKS);

type Deps = {
  /** Null: a dry run. There is no AI to ask then. */
  ask: Ask | null;
  settings: Settings; store: Store; maxUsd: number; now: () => number; log: (line: string) => void; pauseMs?: number;
  start: (cik: number) => Start | { none: string } | undefined;
  gather: (s: Start) => Promise<Input>;
  /** An earlier close in today's shares. */
  inTodaysShares: (cik: number, day: string, close: number) => number;
};

export async function update(d: Deps, followed: readonly number[]): Promise<{ due: number; made: number; usualUsd: number; worstUsd: number; spentUsd: number }> {
  const guard = new SpendGuard(d.maxUsd);
  const out = { due: 0, made: 0, usualUsd: 0, worstUsd: 0, spentUsd: 0 };
  for (const cik of atMost(followed)) {
    const s = d.start(cik);
    if (!s || "none" in s) {
      d.log(`${cik}: ${s?.none ?? "not in the pack"}`);
      continue;
    }
    const ready = readyOf(await d.gather(s), s, d.settings);
    const { asked, shown } = await d.store.newest(cik);
    const { why, changed } = whyAsk(asked && { ...asked, close: d.inTodaysShares(cik, asked.day, asked.close) }, { day: s.day, close: s.close, size: s.size, items: ready.input.items });
    if (!why.length) continue;
    out.due++;
    out.usualUsd += usualOf(ready.request, d.settings.price);
    out.worstUsd += worstOf(ready.request, d.settings.price);
    d.log(`${s.ticker}: ${why.join(", ")}`);
    if (!d.ask) continue;
    try {
      const row = await makeForecast({ ask: d.ask, settings: d.settings, run: guard, month: d.store, now: d.now, pauseMs: d.pauseMs }, s, ready, { why, changed, previous: shown });
      await d.store.save(row, JSON.stringify(ready.request));
      out.made++;
      out.spentUsd += row.cost_usd;
      d.log(`${s.ticker}: ${row.status}${row.reason && ` (${row.reason})`}`);
    } catch (err) {
      if (!(err instanceof BudgetError) && !/the month has/.test((err as Error).message)) throw err;
      d.log(`stopped: ${(err as Error).message}`);
      break;
    }
  }
  return out;
}
