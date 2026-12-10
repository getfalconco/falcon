/**
 * Part d of the Today brief: one line per reader on what touches their
 * holdings or watchlist this week (earnings with Falcon's expected move in
 * dollars on their position, and the analyzed stories naming them). Code
 * only, no model; built in the browser from the reader's own portfolio, so
 * nothing personal reaches the shared brief.
 *
 * Pure: no fetch, no clock.
 */

import type { Part } from "./brief.ts";
import { addDays } from "../../../../packages/engine/src/study/abnormal.ts";
import { mondayOf, weekday } from "./market-session.ts";

export type PortfolioPosition = { ticker: string | null; kind: string; value: number | null; currency: string | null };
export type PortfolioEvent = { type: string; ticker: string | null; date: string; details: Record<string, unknown> };

export type PortfolioInput = {
  /** New York date. */
  today: string;
  /** Holdings and watchlist tickers. */
  tickers: readonly string[];
  positions: readonly PortfolioPosition[];
  /** Calendar events covering the week (the Today page's calendar read). */
  events: readonly PortfolioEvent[];
  /** The shared brief's analyzed stories by primary ticker. */
  tickerStories: readonly { ticker: string; storyId: string; headline: string }[];
};

/** Kinds whose value moves with the company's shares. */
const SHARE_KINDS = new Set(["stock", "etf", "fund", "adr"]);
const MAX_ITEMS = 3;

/** Today to Friday; on a weekend, next Monday to Friday. Pure. */
export function weekWindow(today: string): { from: string; to: string } {
  const w = new Date(`${today}T12:00:00Z`).getUTCDay();
  if (w === 0 || w === 6) {
    const mon = addDays(mondayOf(today), 7);
    return { from: mon, to: addDays(mon, 4) };
  }
  return { from: today, to: addDays(mondayOf(today), 4) };
}

function money(v: number, currency: string): string {
  const abs = Math.abs(v);
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: abs >= 100 ? 0 : 2 }).format(abs);
  } catch {
    return `${abs.toFixed(abs >= 100 ? 0 : 2)} ${currency}`;
  }
}

const b = (text: string): Part => ({ text, bold: true });
const t = (text: string): Part => ({ text });
const WHEN: Record<string, string> = { before_open: " before the open", after_close: " after the close" };

/** The line, or null when the reader lists no ticker. Pure. */
export function portfolioLine(input: PortfolioInput): Part[] | null {
  const mine = new Set(input.tickers);
  if (!mine.size) return null;
  const { from, to } = weekWindow(input.today);
  const seen = new Set<string>();
  const earnings = input.events
    .filter((e) => e.type === "earnings" && e.ticker && mine.has(e.ticker) && e.date >= from && e.date <= to)
    .sort((a, c) => a.date.localeCompare(c.date) || a.ticker!.localeCompare(c.ticker!))
    .filter((e) => !seen.has(e.ticker!) && (seen.add(e.ticker!), true));

  const parts: Part[] = [];
  if (earnings.length) {
    parts.push(t("This week, "));
    earnings.slice(0, MAX_ITEMS).forEach((e, i) => {
      if (i > 0) parts.push(t("; "));
      const day = e.date === input.today ? "today" : weekday(e.date);
      parts.push(b(e.ticker!), t(" reports "), b(day), t(WHEN[String(e.details.time)] ?? ""));
      const em = e.details.expectedMove as { expected?: unknown; optionsImplied?: unknown } | undefined;
      const expected = typeof em?.expected === "number" && Number.isFinite(em.expected) && em.expected > 0 ? em.expected : null;
      const options = typeof em?.optionsImplied === "number" && Number.isFinite(em.optionsImplied) && em.optionsImplied > 0;
      const noOptions = options ? "" : "; no options data";
      if (expected === null) {
        parts.push(t(" (no expected move yet" + noOptions + ")"));
        return;
      }
      // The dollar move on the reader's own shares of the company, by currency (the largest holding's currency).
      const held = input.positions.filter((p) => p.ticker === e.ticker && SHARE_KINDS.has(p.kind) && typeof p.value === "number" && Number.isFinite(p.value));
      const byCur = new Map<string, number>();
      for (const p of held) byCur.set(p.currency ?? "USD", (byCur.get(p.currency ?? "USD") ?? 0) + Math.abs(p.value!));
      const top = [...byCur.entries()].sort((x, y) => y[1] - x[1])[0];
      if (top && top[1] > 0) parts.push(t(", a typical move of about "), b(money(top[1] * expected, top[0])), t(" on your position (Falcon expects about "), b(`${(expected * 100).toFixed(1)}%`), t(`${noOptions})`));
      else parts.push(t(" (Falcon expects a move of about "), b(`${(expected * 100).toFixed(1)}%`), t(`${noOptions})`));
    });
    parts.push(t(earnings.length > MAX_ITEMS ? ", among others." : "."));
  }

  const named = [...new Set(input.tickerStories.filter((s) => mine.has(s.ticker)).map((s) => s.ticker))].slice(0, MAX_ITEMS);
  if (named.length) {
    if (parts.length) parts.push(t(" "));
    parts.push(t(earnings.length ? "New analyses name " : "No earnings on your list this week; new analyses name "));
    named.forEach((tk, i) => {
      if (i > 0) parts.push(t(i === named.length - 1 ? " and " : ", "));
      parts.push(b(tk));
    });
    parts.push(t("."));
  }
  if (!parts.length) parts.push(t("Nothing on Falcon's calendar or in today's analyses touches your list this week."));
  return parts;
}
